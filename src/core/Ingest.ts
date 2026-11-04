/**
 * Ingest — generički ulaz `POST /api/ingest` (U6 / TASK-4266).
 *
 * Razrada: `docs/RAZRADA-3691_workflow_i_pragovi.md` §1 (položaji), §2 (pragovi), §4 (koraci).
 *
 * ŠTO JE OVDJE NOVO. U1–U5 su ulaz gradili oko Telegrama: `chatId`, `senderId`, ime grupe,
 * povratak u „istu grupu". Ovdje toga nema. Poruka je pet polja koja ne znaju za kanal:
 *
 *   source      — odakle je stigla: `email`, `telegram`, `konzola`, `sms`… (ključ postavki)
 *   externalId  — oznaka razgovora/pretinca unutar kanala; za paket je neproziran niz
 *   replyTo     — kamo ide odgovor; paket ga NE tumači i NE šalje, samo zapisuje uz zadatak
 *   text        — sam zahtjev
 *   senderName  — tko je poslao, za trag u opisu
 *
 * Telegram, e-pošta i konzola time postaju obični pozivatelji: most koji je dosad sam
 * ocjenjivao poruku sada radi jedan `curl` i dobiva natrag odluku.
 *
 * ŠTO OVAJ MODUL NAMJERNO NE RADI:
 *   • ne stvara zadatak — vraća PRIJEDLOG zadatka, a stvara ga `handleCreateTask`, jedini
 *     ingress ploče. Drugi stvaratelj značio bi granu koja zaobilazi vratare (anti-echo,
 *     prazan opis, strop stvaranja) i dvije istine o tome tko je zadatak otvorio;
 *   • ne zove nijedan model — ocjena je determinističa (`ModeClassifier` + `WeightScore`),
 *     jer stoji na vrućem putu svake dolazne poruke (pouka TASK-2559: model kao vratar
 *     krivo je skretao 92 % prometa);
 *   • ne šalje ništa natrag na `replyTo` — dojavu radi korak 9, kanalom koji je izvan paketa;
 *     iznimka (TASK-5363): Telegram chat ide u oznaku `chat:<id>`, pa ploča dokumente iz
 *     rezultata (`[[SEND_DOC: …]]`) pri zatvaranju šalje u taj chat.
 *
 * Autorica: Jelena (Engineer), TASK-4266.
 */

import { appendFileSync, existsSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'

import { TM_DATA } from './paths'
import { KLASIFIKATOR_ZADANI, getModeClassifier, type EffortTier } from './ModeClassifier'
import { countFiles, routeByWeight, scoreWeight, weightTag, type Postupak } from './WeightScore'
import { CHAIN_TAG, TEXT_ONLY_TAG, isTextOnly } from './WorkflowTemplate'
import { naslovIzPoruke, renderirajOpis } from './IngestTemplate'
import { allAgents } from '../types/task-types'
import { KonfiguracijskiRegistar } from './orchestrator/AgentRegistry'
import type { AgentDirectory } from './orchestrator/Ports'
import {
  ZADANE_POSTAVKE, loadIngestConfig, nacinZaIzvor, projektZaIzvor,
  type IngestPostavke, type Nacin,
} from './IngestConfig'

/** Inačica zapisa — izvještaj mora znati po kojim je pravilima redak nastao. */
export const INGEST_VERZIJA = 1

/** Dnevnik ulaza (jedan JSON po retku). Uz bazu, jer je to podatak instalacije. */
export const INGEST_LOG_PATH = process.env.TM_INGEST_LOG || join(TM_DATA, 'ingest.jsonl')

/** Koliko znakova poruke ide u zapis. */
export const ISJECAK_ZNAKOVA = 200

/** Gornja granica teksta. Iznad toga je datoteka, ne poruka — i ruši granicu opisa u shemi. */
export const MAX_TEKST = 20000

/** Naziv izvora ide u ključ postavki i u oznaku zadatka, pa je uzak namjerno. */
const RE_SOURCE = /^[a-z0-9][a-z0-9_.\-]{0,31}$/i

// ─── Zahtjev ─────────────────────────────────────────────────────────────────

export interface IngestZahtjev {
  source: string
  externalId?: string
  replyTo?: string
  text: string
  senderName?: string
  /** Izričit projekt — ima prednost pred postavkama izvora. */
  projectId?: string
  /** Izričit nositelj; provjerava ga tek `handleCreateTask` (popis `$TM_AGENTS`). */
  assignee?: string
  /** Izvršitelj kad ga ni ruting ni vrsta posla ne odrede (npr. `ulaz.zadaniIzvrsitelj`). */
  zadaniIzvrsitelj?: string
  tags?: string[]
  /** Vrijeme prijema (ISO); zadano „sada". */
  receivedAt?: string
  /**
   * Pozivatelj ima razgovorni sloj koji će odgovoriti (TASK-5285). Tada jednostavan posao
   * (ispod praga B, tj. jedan izvršitelj) ide u razgovor, osim kad poruka izrijekom traži zadatak.
   */
  razgovor?: boolean
}

export interface ProvjeraZahtjeva {
  ok: boolean
  greske: string[]
  zahtjev?: IngestZahtjev
}

function niz(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : ''
}

/**
 * Provjeri i očisti tijelo zahtjeva. Obavezni su samo `source` i `text` — sve ostalo je
 * pomoć pozivatelju, a ulaz koji traži pet polja prestaje biti generički.
 */
export function validirajZahtjev(tijelo: unknown): ProvjeraZahtjeva {
  const greske: string[] = []
  if (!tijelo || typeof tijelo !== 'object' || Array.isArray(tijelo)) {
    return { ok: false, greske: ['Očekivan je JSON objekt s poljima source, text (i po želji externalId, replyTo, senderName)'] }
  }
  const t = tijelo as Record<string, unknown>

  const source = String(t.source ?? '').trim()
  if (!source) greske.push('source je obavezan (npr. "telegram", "email", "konzola")')
  else if (!RE_SOURCE.test(source)) {
    greske.push('source smije imati samo slova, brojke, točku, crticu i podvlaku (do 32 znaka)')
  }

  const text = typeof t.text === 'string' ? t.text : ''
  if (!text.trim()) greske.push('text je obavezan i ne smije biti prazan')
  else if (text.length > MAX_TEKST) greske.push(`text je dulji od ${MAX_TEKST} znakova`)

  if (t.tags !== undefined && !Array.isArray(t.tags)) greske.push('tags mora biti polje nizova')

  if (greske.length) return { ok: false, greske }

  return {
    ok: true,
    greske: [],
    zahtjev: {
      source: source.toLowerCase(),
      externalId: niz(t.externalId, 200).trim() || undefined,
      replyTo: niz(t.replyTo, 500).trim() || undefined,
      text,
      senderName: niz(t.senderName, 120).trim() || undefined,
      projectId: niz(t.projectId, 40).trim() || undefined,
      assignee: niz(t.assignee, 64).trim() || undefined,
      zadaniIzvrsitelj: niz(t.zadaniIzvrsitelj, 64).trim() || undefined,
      tags: Array.isArray(t.tags) ? t.tags.map(x => String(x).trim()).filter(Boolean).slice(0, 20) : undefined,
      receivedAt: niz(t.receivedAt, 40).trim() || undefined,
      razgovor: t.razgovor === true ? true : undefined,
    },
  }
}

// ─── Čišćenje teksta ─────────────────────────────────────────────────────────

const RE_BILJEG_OD = /\[OD:\s*[^\]]*\]\s*/g
const RE_PRETHODNI_KONTEKST = /\[PRETHODNI KONTEKST[\s\S]*?\]\s*/g

/**
 * Skini biljege koje dodaju pozivatelji (most, pretinac) prije nego što tekst ode u ocjenu.
 * Bez ovoga bi klasifikator mjerio TUĐI tekst — biljeg s prethodnim kontekstom zna biti
 * dulji od same poruke.
 */
export function ocistiTekst(tekst: string): string {
  return String(tekst || '')
    .replace(RE_PRETHODNI_KONTEKST, '')
    .replace(RE_BILJEG_OD, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ─── Druga polovica praga A: obično pitanje ─────────────────────────────────
//
// Razrada §2, prag A: „Ispod praga (pozdrav, PITANJE, „koliko je sati", razrada ideje)
// odgovor ide odmah i ploča ostaje čista." Razred E2 u klasifikatoru hvata SVE što nije
// kratko i nije pozdrav, pa je „Zašto se mora ići u terensku provjeru?" ispadalo iznad
// praga A — obično pitanje koje bi otvorilo zadatak.
//
// Uska vrata, tri uvjeta zajedno: (1) JEDNA rečenica koja završava upitnikom, (2) počinje
// pravom upitnom riječi (`možeš li` NIJE — to je uljudan imperativ), (3) nema glagola
// naloga, provjereno PO GRANICI RIJEČI (`\b…\w*`) da „provjeru" ne prođe kao „provjeri".

const UPITNE_RIJECI = /^(zašto|zasto|kako|koliko|kolika|koliki|kada|kad|gdje|tko|što|sto|šta|sta|čime|cime|čemu|cemu|otkud|odakle|kamo|koji|koja|koje|kojim|kojih|kojeg)\b/i

const GLAGOLI_NALOGA = new RegExp(
  '\\b(napravi|napiši|napisi|popravi|dodaj|pronađi|pronadji|obriši|obrisi|promijeni|promjeni|' +
  'provjeri|pokreni|zaustavi|pošalji|posalji|sredi|razradi|istraži|istrazi|implementiraj|' +
  'kreiraj|refaktoriraj|analiziraj|pripremi|dovrši|dovrsi|ispravi|prilagodi|osiguraj|izradi|' +
  'dostavi|prebaci|ukloni|zamijeni|testiraj|dokumentiraj)\\w*\\b', 'i')

export function jeObicnoPitanje(tekst: string): boolean {
  const s = String(tekst || '').trim()
  if (!s.endsWith('?')) return false
  if ((s.match(/[?!.;\n]/g) || []).length !== 1) return false
  if (/\s[-–—]\s/.test(s)) return false
  if (!UPITNE_RIJECI.test(s)) return false
  return !GLAGOLI_NALOGA.test(s)
}

// ─── Odluka ──────────────────────────────────────────────────────────────────

export type IngestAkcija = 'odbijeno' | 'preskoceno' | 'sjena' | 'odgovor' | 'zadatak'
/** `cvor` = `defaultProject` instalacije koji nije pretinac (TASK-5367: projekt čvora). */
export type IzvorProjekta = 'zahtjev' | 'izvor' | 'cvor' | 'pretinac'

/** Razlozi — stalni nizovi, jer ulaze u dnevnik i u testove. */
export const RAZLOG = {
  ISKLJUCEN: 'izvor je u položaju off — zadatak se ne otvara',
  SJENA: 'izvor je u položaju shadow — ocjena se zapisuje, zadatak se ne otvara',
  ISPOD_PRAGA: 'ispod praga A — odgovor, ploča se ne dira',
  PITANJE: 'obično pitanje — odgovor, ploča se ne dira',
  RAZGOVOR: 'jednostavan posao uz uključen razgovor — odgovara razgovor, ploča se ne dira',
} as const

// ─── Izričito traženje zadatka (TASK-5285) ───────────────────────────────────

/**
 * Traži li poruka IZRIJEKOM zadatak na ploči: `zadatak:` ili `/zadatak` na početku, ili
 * „otvori/napravi/stvori/kreiraj zadatak" bilo gdje. Uz uključen razgovor to je jedini način
 * da jednostavan posao (E1–E2) postane zadatak; spomen riječi („kako napreduje zadatak 5?") nije.
 */
export function trazeZadatak(tekst: string): boolean {
  const t = String(tekst || '').trim().toLowerCase()
  if (/^\/zadatak\b/.test(t) || /^zadatak\s*[:\-–—]/.test(t)) return true
  return /\b(otvori|napravi|stvori|kreiraj|otvorite|napravite)\s+(novi\s+)?zadatak\b/.test(t)
}

// ─── Ne-kodni nalog (TASK-5367) ──────────────────────────────────────────────

/** Isporuka koja nije kod: dokument, zvuk, slika, tablica. */
const ISPORUKA_NEKODNA = /\b(pdf|mp3|wav|ogg|docx?|xlsx?|pptx?|odt|csv|png|jpe?g|svg)\b|\b(glas\w*|zvu[kč]\w*|audio|snimk\w*|slik\w*|dokument\w*|tablic\w*|prezentacij\w*|izvje[šs]taj\w*|sa[žz]et\w*|prijevod\w*|prevedi)\b/u
/** Bilo kakav trag koda, repozitorija ili pogona — tada ostaje git obveza. */
const TRAG_KODA = /\b(kod\w*|test\w*|commit\w*|git|gran[aeiu]|repo\w*|bug\w*|gre[šs]k\w*|popravi|ispravi|implementir\w*|funkcij\w*|skript\w*|modul\w*|api|endpoint\w*|daemon\w*|servis\w*|refaktor\w*|migracij\w*|deploy\w*|baz[aeiu]|sql|konfiguracij\w*|ugradi|programir\w*)\b|\.(ts|tsx|js|py|sh|json|md|sql|yaml|yml|toml|c|h|cpp|rs|go)\b/u

/**
 * Nalog koji traži dokument/zvuk/sliku i nema traga koda → „samo tekst" (korak 4): ne traži
 * granu ni commit. Konzervativno: oba uvjeta moraju vrijediti, inače git obveza ostaje.
 */
export function izgledaNekodno(tekst: string): boolean {
  const t = String(tekst || '').toLowerCase()
  if (countFiles(t) > 0) return false
  return ISPORUKA_NEKODNA.test(t) && !TRAG_KODA.test(t)
}

/** Izlaz je razrada, analiza, plan ili pravilo — tekst, ali s gitom (odluka vlasnika „git uvijek"). */
const ISPORUKA_ANALIZE = /\b(razrad\w*|analiz\w*|prijedlog\w*|workflow\w*|tijek\w*|proces\w*|plan\w*|specifikacij\w*|pravil\w*|smjernic\w*|odluk\w*|procjen\w*|pregled\w*|dokument\w*|izvje[šs]taj\w*)\b/u
/** Trag IZMJENE koda — uži od `TRAG_KODA`: razrada procesa smije spominjati testiranje ili API. */
const TRAG_IZMJENE_KODA = /\b(commit\w*|git|repo\w*|bug\w*|gre[šs]k\w*|ispravi|implementir\w*|funkcij\w*|skript\w*|modul\w*|endpoint\w*|refaktor\w*|migracij\w*|deploy\w*|sql|ugradi|programir\w*)\b|\.(ts|tsx|js|py|sh|json|sql|yaml|yml|toml|c|h|cpp|rs|go)\b/u

/**
 * Korak 4 (TASK-070): nalog kojem je izlaz dokument ili analiza, a ne izmjena koda. Git ostaje
 * obvezan, ali dobiva repozitorij dokumenata (`git-commit-gate.json` → `repoDokumenata`) — bez
 * njega izvršitelj nije znao kamo commitati, pa je vratar blokirao gotov rad (TASK-061, TASK-063).
 */
export function izgledaDokument(tekst: string): boolean {
  const t = String(tekst || '').toLowerCase()
  if (countFiles(t) > 0) return false
  return ISPORUKA_ANALIZE.test(t) && !TRAG_IZMJENE_KODA.test(t)
}

/** Oznaka koraka 4 za zadatak-dokument (TASK-070). */
export const DOKUMENT_TAG = 'vrsta:dokument'

// ─── Izvršitelj (TASK-5285) ──────────────────────────────────────────────────

export interface OdabirIzvrsitelja {
  /** Izričit nositelj iz zahtjeva — pobjeđuje sve. */
  izricit?: string
  /** Tekst za ruting po ključnim riječima (`config/agents.json`). */
  tekst?: string
  /** Prijedlozi klasifikatora po vrsti posla, redom. */
  prijedlozi?: string[]
  /** Zadani izvršitelj kanala (npr. `ulaz.zadaniIzvrsitelj`). */
  zadani?: string
  /** Popis dopuštenih nositelja (prazno = popis nije zatvoren). */
  dopusteni?: string[]
  registar?: AgentDirectory
}

/**
 * Tko radi zadatak iz ulaza. Bez izvršitelja zadatak ostaje na ploči i nitko ga ne pokrene
 * (izmjereno na čvoru 06.10.: pet zadataka iz chata `no-assignee`). Redom:
 *   1. izričit nositelj iz zahtjeva;
 *   2. ruting po ključnim riječima iz `config/agents.json` (najdulja riječ, bez `*`);
 *   3. zadani izvršitelj kanala — izbor vlasnika instalacije (TASK-5367: riječ „QA" u nalogu
 *      za PDF dala je QA agenta umjesto zadanog izvršitelja);
 *   4. prvi prijedlog klasifikatora koji postoji u ovoj instalaciji — osim „nitko posebno";
 *   5. catch-all (`*`) iz registra, pa prvi dopušteni nositelj.
 * Imena dolaze iz konfiguracije instalacije, ne iz koda.
 */
export function odaberiIzvrsitelja(o: OdabirIzvrsitelja = {}): string | undefined {
  const x = String(o.izricit || '').trim().toLowerCase()
  if (x) return x
  const popis = (o.dopusteni ?? allAgents()).map(a => a.toLowerCase())
  const postoji = (a: string) => !popis.length || popis.includes(a)
  const registar = o.registar ?? KonfiguracijskiRegistar.izDatoteke()
  const ruta = o.tekst ? registar.route(o.tekst) : null
  if (ruta && !ruta.razlog.startsWith('catch-all')) return ruta.agentId.toLowerCase()
  const zadani = String(o.zadani || '').trim().toLowerCase()
  if (zadani) return zadani
  const izPrijedloga = (o.prijedlozi || []).map(a => a.toLowerCase())
    .find(a => a !== KLASIFIKATOR_ZADANI && postoji(a))
  if (izPrijedloga) return izPrijedloga
  if (ruta) return ruta.agentId.toLowerCase()
  return popis.find(a => a !== KLASIFIKATOR_ZADANI)
}

export interface IngestZapis {
  ts: string
  source: string
  externalId: string
  senderName: string
  /** Prvih 200 znakova očišćene poruke. */
  poruka: string
  duljina: number
  effort: EffortTier
  tezina: number
  tezinaRazlog: string
  projectId: string
  projectSource: IzvorProjekta
  nacin: Nacin
  akcija: IngestAkcija
  postupak: Postupak
  trebaPotvrdu: boolean
  razlog: string
  pragovi: { A: number; B: number; C: number }
  verzija: number
}

/** Prijedlog zadatka — tijelo za `POST /api/tasks`, ne zapis u bazi. */
export interface PrijedlogZadatka {
  title: string
  description: string
  projectId: string
  tags: string[]
  createdBy: string
  assignee?: string
}

export interface IngestOdluka {
  akcija: IngestAkcija
  nacin: Nacin
  postupak: Postupak
  effort: EffortTier
  tezina: number
  tezinaRazlog: string
  projectId: string
  projectSource: IzvorProjekta
  trebaPotvrdu: boolean
  razlog: string
  /** Postoji samo uz `akcija: 'zadatak'`. */
  zadatak?: PrijedlogZadatka
  zapis: IngestZapis
}

function odrediProjekt(z: IngestZahtjev, cfg: IngestPostavke): { projectId: string; projectSource: IzvorProjekta } {
  if (z.projectId) return { projectId: z.projectId, projectSource: 'zahtjev' }
  const izPostavki = projektZaIzvor(cfg, z.source, z.externalId)
  if (izPostavki) return { projectId: izPostavki, projectSource: 'izvor' }
  return { projectId: cfg.defaultProject, projectSource: cfg.defaultProject === ZADANE_POSTAVKE.defaultProject ? 'pretinac' : 'cvor' }
}

/**
 * Što ulaz radi s ovom porukom. Čista funkcija (osim vremenskog žiga): bez mreže, bez
 * modela, bez diska — ista poruka i iste postavke uvijek daju istu odluku.
 *
 * Redoslijed grana JE pravilo: prvo sve što NE otvara zadatak (isključeno, sjena, ispod
 * praga, obično pitanje), tek na kraju prijedlog zadatka.
 */
export function procijeniIngest(z: IngestZahtjev, cfg: IngestPostavke = loadIngestConfig()): IngestOdluka {
  const cisto = ocistiTekst(z.text)
  const razred = getModeClassifier().classifyMessage(cisto)
  const ocjena = scoreWeight({ effort: razred.effort, planSteps: 0, files: countFiles(cisto), retried: false })
  const put = routeByWeight({
    score: ocjena.score, pragA: cfg.pragA, pragB: cfg.pragB, pragC: cfg.pragC, planSteps: 0,
  })
  const nacin = nacinZaIzvor(cfg, z.source, z.externalId)
  const { projectId, projectSource } = odrediProjekt(z, cfg)

  let akcija: IngestAkcija
  let razlog: string
  if (nacin === 'off') { akcija = 'preskoceno'; razlog = RAZLOG.ISKLJUCEN }
  else if (nacin === 'shadow') { akcija = 'sjena'; razlog = RAZLOG.SJENA }
  else if (put.postupak === 'odgovor') { akcija = 'odgovor'; razlog = RAZLOG.ISPOD_PRAGA }
  else if (jeObicnoPitanje(cisto.slice(0, ISJECAK_ZNAKOVA))) { akcija = 'odgovor'; razlog = RAZLOG.PITANJE }
  // Nalog koji imenuje nositelja (TASK-5293) je zadatak i uz razgovor.
  else if (z.razgovor && !z.assignee && put.postupak === 'jedan-izvrsitelj' && !trazeZadatak(cisto)) { akcija = 'odgovor'; razlog = RAZLOG.RAZGOVOR }
  else { akcija = 'zadatak'; razlog = put.reason }

  const zapis: IngestZapis = {
    ts: z.receivedAt || new Date().toISOString(),
    source: z.source,
    externalId: z.externalId || '',
    senderName: z.senderName || '',
    poruka: cisto.slice(0, ISJECAK_ZNAKOVA),
    duljina: cisto.length,
    effort: ocjena.effort,
    tezina: ocjena.score,
    tezinaRazlog: ocjena.reason,
    projectId,
    projectSource,
    nacin,
    akcija,
    postupak: put.postupak,
    trebaPotvrdu: put.trebaPotvrdu,
    razlog,
    pragovi: { A: cfg.pragA, B: cfg.pragB, C: cfg.pragC },
    verzija: INGEST_VERZIJA,
  }

  const odluka: IngestOdluka = {
    akcija, nacin,
    postupak: put.postupak,
    effort: ocjena.effort,
    tezina: ocjena.score,
    tezinaRazlog: ocjena.reason,
    projectId, projectSource,
    trebaPotvrdu: put.trebaPotvrdu,
    razlog,
    zapis,
  }
  if (akcija !== 'zadatak') return odluka

  const uLancu = put.postupak === 'lanac' || put.postupak === 'lanac-uz-potvrdu'
  const samoTekst = isTextOnly(z.tags) || izgledaNekodno(cisto)
  const dokument = !samoTekst && izgledaDokument(cisto)
  const oznake = [
    'ulaz',
    `izvor:${z.source}`,
    weightTag(ocjena.score),
    ...(uLancu ? [CHAIN_TAG] : []),
    ...(samoTekst ? [TEXT_ONLY_TAG] : []),
    ...(dokument ? [DOKUMENT_TAG] : []),
    // TASK-5363: chat naloga putuje uz zadatak — `[[SEND_DOC: …]]` iz rezultata ide onamo.
    ...(z.source === 'telegram' && /^-?\d{1,20}$/.test(z.replyTo || '') ? [`chat:${z.replyTo}`] : []),
    ...(z.tags || []),
  ]
  odluka.zadatak = {
    title: naslovIzPoruke(cisto),
    description: renderirajOpis({
      message: z.text,
      weight: ocjena.score,
      source: z.source,
      externalId: z.externalId,
      replyTo: z.replyTo,
      senderName: z.senderName,
      projectId,
      pragB: cfg.pragB,
      textOnly: samoTekst,
      dokument,
      receivedAt: zapis.ts,
    }),
    projectId,
    tags: [...new Set(oznake)],
    createdBy: `ingest:${z.source}`,
  }
  const tko = odaberiIzvrsitelja({
    izricit: z.assignee, tekst: cisto, prijedlozi: razred.suggestedAgents || [], zadani: z.zadaniIzvrsitelj,
  })
  if (tko) odluka.zadatak.assignee = tko
  return odluka
}

// ─── Dnevnik ─────────────────────────────────────────────────────────────────

/**
 * Dopiši redak. Namjerno `appendFileSync` bez brave: jedan redak JSON-a je ispod
 * PIPE_BUF, a `O_APPEND` u jezgri jamči da se dva pisca ne izmiješaju usred retka.
 * Nikad ne baca — dnevnik ne smije srušiti prijem poruke.
 */
export function zapisiUlaz(zapis: IngestZapis, logPath: string = INGEST_LOG_PATH): void {
  try {
    const dir = dirname(logPath)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    appendFileSync(logPath, JSON.stringify(zapis) + '\n', 'utf-8')
  } catch { /* dnevnik je trag, ne uvjet */ }
}

// ─── Nositelj iz naloga (TASK-5293) ──────────────────────────────────────────

const normIme = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
/** Riječi kojima se posao daje nekome: „neka Ana…", „dodijeli Ani…", „zaduži Anu…". */
const NALOG = /(?:^|[^\p{L}])(?:neka|dodijeli|zaduzi|zadaj|proslijedi|predaj)\s+(\p{L}+)(?:\s+(\p{L}+))?/gu
const MAX_NASTAVAK_IMENA = 3

/** Pogađa li riječ ime agenta: id točno, ili korijen imena (bez završnog samoglasnika) uz ≤3 slova padeža. */
function jeIme(rijec: string, a: { id: string; ime: string }): boolean {
  if (rijec === normIme(a.id)) return true
  const ime = normIme(a.ime)
  const korijen = ime.length >= 3 && /[aeiou]$/.test(ime) ? ime.slice(0, -1) : ime
  return rijec.startsWith(korijen) && rijec.length - korijen.length <= MAX_NASTAVAK_IMENA
}

/**
 * Nositelj kojeg nalog IZRIČITO imenuje: `@id`, „neka/dodijeli/zaduži… <ime>" (ime može biti
 * i druga riječ: „neka to Ana…") ili obraćanje na početku („Ana, napravi…"). Ime bez naloga
 * („Anin kod je spor") ne određuje nositelja; dva različita agenta = dvosmisleno → `undefined`,
 * pa nositelja i dalje bira orkestrator.
 */
export function nositeljIzPoruke(tekst: string, agenti: Array<{ id: string; ime: string }>): string | undefined {
  if (!agenti.length) return undefined
  const t = normIme(tekst)
  const nadjeni = new Set<string>()
  const provjeri = (rijec: string | undefined) => {
    if (!rijec) return
    for (const a of agenti) if (jeIme(rijec, a)) nadjeni.add(a.id)
  }
  for (const m of t.matchAll(NALOG)) { provjeri(m[1]); provjeri(m[2]) }
  for (const m of t.matchAll(/(?:^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_-]+)/gu)) {
    for (const a of agenti) if (m[1] === normIme(a.id)) nadjeni.add(a.id)
  }
  const obracanje = t.match(/^\s*(\p{L}+)\s*,/u)
  if (obracanje) provjeri(obracanje[1])
  return nadjeni.size === 1 ? [...nadjeni][0] : undefined
}
