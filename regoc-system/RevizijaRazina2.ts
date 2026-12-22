/**
 * RevizijaRazina2 — provedba razine 2 revizije blokiranih (TASK-6570).
 *
 * ZATEČENO (Mac, 22.12.2026., revizija_blokiranih.jsonl, način live): presuda `razina2` bila je
 * samo oznaka. `izvediPresuduRevizije` za nju nije imao granu, pa je TASK-167 ([ARHIVA], vlasnica
 * 11.11. rekla „zatvori ga, to smo sve prebacili u xcode i testflight”) 44 dana bio „razina 2:
 * prijedlog [ARHIVA] ili pitanje” svaki sat — a pitanje nije dobio nitko. Bot čvora zatvaranje
 * ispravno odbija (ADR-0012: status ne postavlja razgovor), pa je zadatak visio zauvijek.
 *
 * RAZINA 2 = provjera „je li posao obavljen ili nadomješten”, iz DOKAZA (nikad iz dojma):
 *   izlaz-agenta     zadnji REGOC-STATUS zadatka je DONE                     → obavljeno (jak)
 *   commit           commit iz gita s ID-em zadatka                          → obavljeno (jak)
 *   isporuka         datoteka iz opisa postoji i mlađa je od zadatka         → obavljeno (jak)
 *   nalog-vlasnika   razgovor u kojem vlasnik kaže „zatvori/ne treba…”, a
 *                    odgovor razgovora imenuje baš ovaj zadatak              → nadomješteno (jak)
 *   nastavak         completed zadatak „ponovljeni/umjesto/preuzima TASK-X”,
 *                    ili svi dijelovi podjele `podjela:TASK-X` completed      → nadomješteno (jak)
 *   slican-nasljednik completed zadatak istog nositelja i projekta, mlađi, naslov
 *                    ≥ PRAG_SLICNOSTI sličan                                → nadomješteno (SLAB)
 *
 * ISHODI:
 *   obavljeno     → zatvaranje kroz ISTOG kritičara kao put zahtjeva zatvaranja (B3, kriticarZaZahtjev
 *                   + vratar teksta + presudaZahtjeva); pad kritičara vraća zadatak u blocked i
 *                   pamti se, pa se isti dokaz ne pokušava ponovno.
 *   nadomjesteno  → cancelled „nadomješteno TASK-X” s popisom dokaza. Slab dokaz vrijedi SAMO za
 *                   strojni prekid (`prolazno`) — zadatak koji čeka čovjeka po sličnosti naslova se
 *                   ne zatvara.
 *   pitanje       → JEDNO pitanje vlasniku čvora (POST /pitanje + dojava kanalom ploče čvora),
 *   podsjetnik    → … pa podsjetnik svakih `podsjetnikCovjekSati`, nikad novo pitanje.
 *   ceka          → pitanje postavljeno, rok podsjetnika još nije prošao.
 * Rizik (sustav/sigurnost/novac/vanjsko ili pogodak rizika) nikad nije terminalan bez čovjeka:
 * ishod je uvijek pitanje, i uz jak dokaz (koji se u pitanju navodi).
 *
 * Ovaj modul je ČIST osim `skupiDokazeRazine2` (čita bazu ploče i datotečni sustav — isti ulaz za
 * daemon i alat izvještaja) i stanja pitanja (data/revizija_razina2.json).
 * Prekidači (features.json, uživo): `revizijaRazina2` (sjena: presuda + dokazi u dnevnik, ništa se
 * ne mijenja) i `revizijaRazina2Live` (izvedba; uz to mora biti uživo i `revizijaBlokiranihLive`).
 */
import { existsSync, readFileSync, writeFileSync, statSync, mkdirSync, renameSync } from 'fs'
import { join, dirname, isAbsolute, resolve } from 'path'
import { homedir } from 'os'
import { UGRADJENI_AGENTI } from './AgentIds'

const HOME = process.env.HOME || homedir()
const H_MS = 3_600_000

export type Razina2Ishod = 'obavljeno' | 'nadomjesteno' | 'pitanje' | 'podsjetnik' | 'ceka'
export type Razina2Vrsta = 'izlaz-agenta' | 'commit' | 'isporuka' | 'nalog-vlasnika' | 'nastavak' | 'slican-nasljednik'
export interface Razina2Dokaz { vrsta: Razina2Vrsta; izvor: string; tekst: string; jak: boolean }

export interface StanjePitanja { prvoMs: number; zadnjeMs: number; puta: number; kriticarPaoMs?: number }

export interface Razina2Ulaz {
  taskId: string
  klasa: string
  /** Pogodak rizika (`naziv („pogodak”)`) ili null. */
  rizik: string | null
  dokazi: Razina2Dokaz[]
  pitano: StanjePitanja | null
  now: number
  podsjetnikCovjekSati: number
}
export interface Razina2Presuda {
  ishod: Razina2Ishod
  razlog: string
  /** ID zadatka koji je posao preuzeo (nadomjesteno). */
  nadomjestio?: string
  dokazi: Razina2Dokaz[]
}

const RIZICNE = ['sustav', 'sigurnost', 'novac', 'vanjsko']
const LJUDSKE = ['covjek', 'odluka', 'nepoznato']
const OBAVLJENO: Razina2Vrsta[] = ['izlaz-agenta', 'commit', 'isporuka']
const NADOMJESTENO: Razina2Vrsta[] = ['nalog-vlasnika', 'nastavak', 'slican-nasljednik']
export const PRAG_SLICNOSTI = 0.75

export type NacinRazine2 = 'off' | 'shadow' | 'on'
export function nacinRazine2(isEnabled: (name: string) => boolean): NacinRazine2 {
  if (!isEnabled('revizijaRazina2')) return 'off'
  return isEnabled('revizijaRazina2Live') ? 'on' : 'shadow'
}

const opisDokaza = (d: Razina2Dokaz) => `${d.vrsta} ${d.izvor}${d.tekst ? `: ${d.tekst.slice(0, 160)}` : ''}`

export function presudiRazina2(u: Razina2Ulaz): Razina2Presuda {
  const dokazi = u.dokazi || []
  const odl = (ishod: Razina2Ishod, razlog: string, extra: Partial<Razina2Presuda> = {}): Razina2Presuda => ({ ishod, razlog, dokazi, ...extra })
  const pitajIliCekaj = (zasto: string): Razina2Presuda => {
    if (!u.pitano) return odl('pitanje', zasto)
    const rok = u.pitano.zadnjeMs + u.podsjetnikCovjekSati * H_MS
    if (u.now >= rok) return odl('podsjetnik', `${zasto} — pitanje bez odgovora od ${new Date(u.pitano.prvoMs).toISOString().slice(0, 16)}Z (podsjetnik ${u.pitano.puta + 1})`)
    return odl('ceka', `${zasto} — pitanje postavljeno, sljedeći podsjetnik ${new Date(rok).toISOString().slice(0, 16)}Z`)
  }

  if (RIZICNE.includes(u.klasa) || u.rizik) {
    const nav = dokazi.length ? ` (dokazi za vlasnika: ${dokazi.map(opisDokaza).join('; ')})` : ''
    return pitajIliCekaj(`rizik ${u.rizik || u.klasa} — razina 2 ne zatvara sama${nav}`.slice(0, 600))
  }
  // Kritičar je već jednom oborio „obavljeno” — isti dokaz se ne vrti svaki sat.
  const obavljeno = u.pitano?.kriticarPaoMs ? [] : dokazi.filter(d => OBAVLJENO.includes(d.vrsta) && d.jak)
  if (obavljeno.length > 0) return odl('obavljeno', `posao dokazan: ${obavljeno.map(opisDokaza).join('; ')}`.slice(0, 600))

  // Zadatak koji čeka čovjeka terminalno zatvara samo riječ vlasnika; nastavak/podjela ide u pitanje kao dokaz.
  const ljudska = LJUDSKE.includes(u.klasa)
  const jaki = dokazi.filter(d => NADOMJESTENO.includes(d.vrsta) && d.jak && (!ljudska || d.vrsta === 'nalog-vlasnika'))
  const slabi = u.klasa === 'prolazno' ? dokazi.filter(d => d.vrsta === 'slican-nasljednik') : []
  const nad = jaki[0] || slabi[0]
  if (nad) return odl('nadomjesteno', `nadomješteno ${nad.izvor} — ${opisDokaza(nad)}`.slice(0, 600), { nadomjestio: nad.izvor })

  const slabiOstali = dokazi.filter(d => !d.jak)
  const sporedni = dokazi.filter(d => d.jak && NADOMJESTENO.includes(d.vrsta))
  if (sporedni.length) return pitajIliCekaj(`zadatak čeka čovjeka — nastavak/podjela nije dovoljan za samo-zatvaranje (${sporedni.map(opisDokaza).join('; ')})`.slice(0, 600))
  return pitajIliCekaj(slabiOstali.length
    ? `samo slab dokaz (${slabiOstali.map(opisDokaza).join('; ')}) — za zadatak koji čeka čovjeka nije dovoljan`.slice(0, 600)
    : 'nema dokaza da je posao obavljen ili nadomješten')
}

/** Pitanje u obliku POST /api/tasks/:id/pitanje (struka + ≥ 2 opcije). */
export function pitanjeRazine2(t: { taskId: string; title: string; razlog: string; klasa: string }, dokazi: Razina2Dokaz[]) {
  const nav = dokazi.length ? ` Dokazi koje je sustav našao: ${dokazi.map(opisDokaza).join('; ')}.` : ' Sustav nije našao dokaz da je posao obavljen ili nadomješten.'
  return {
    ekspert: 'vlasnik projekta (opseg i prioritet posla)',
    pitanje: `Objasni mi sa svog stajališta je li ${t.taskId} „${t.title.slice(0, 90)}” još potreban i pomozi mi da odlučim što s njim. ` +
      `Blokiran je (${t.klasa}): ${t.razlog.slice(0, 200)}.${nav}`.slice(0, 900),
    opcije: [
      'zatvori — posao je obavljen ili više nije potreban (sustav ga zatvara kao nadomješten)',
      'nastavi — vrati ga agentu u rad (sustav ga pušta u red)',
      'čekaj — i dalje čeka mene; podsjeti me kasnije',
    ],
    preporuka: dokazi.length ? 'A — dokazi gore upućuju da je posao već pokriven' : 'C — bez dokaza sustav ga ne zatvara sam',
  }
}

// ─── Pomoćnici ───────────────────────────────────────────────────────────────────────────
const STOP = new Set(['i', 'u', 's', 'na', 'za', 'od', 'do', 'se', 'je', 'a', 'o', 'po', 'iz', 'the', 'and', 'of'])
function rijeci(t: string): Set<string> {
  return new Set(String(t || '').toLowerCase().replace(/\btask-\d+\b/g, ' ').replace(/\[[^\]]*\]/g, ' ')
    .split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 2 && !STOP.has(w)))
}
/** Jaccard sličnost riječi naslova (bez ID-eva, oznaka u [ ] i veznika). */
export function slicnostNaslova(a: string, b: string): number {
  const x = rijeci(a), y = rijeci(b)
  if (x.size === 0 || y.size === 0) return 0
  let p = 0
  for (const w of x) if (y.has(w)) p++
  return p / (x.size + y.size - p)
}

/** Zadnji `REGOC-STATUS: X` u tekstu (DONE/BLOCKED/NEEDS_CONTEXT) ili null. */
export function zadnjiRegocStatus(tekst: string | null | undefined): string | null {
  const m = Array.from(String(tekst || '').matchAll(/REGOC-STATUS:\s*([A-Z_]+)/g))
  return m.length ? m[m.length - 1]![1]! : null
}

const ID_RE = /\bTASK-\d+\b/g
/** Vlasnikova poruka koja zatvara (imperativ ili izjava da je posao gotov / ne treba). */
/** Svaka negacija u poruci poništava nalog — tada se pita (tekst nije strukturiran odgovor). */
const NEGACIJA = /(^|[^\p{L}])(ne|nije|nisu|nismo|nemoj|nemojte|nikako|još|jos)(?![\p{L}])/iu
/** Usidren oblik zapisa sloja razgovora: `📥 primljeno od <ime> (uid:<n>): „<poruka>”`. */
const PORUKA_KORISNIKA = /^📥 primljeno od (?!bota\b)[^:(„\n]{1,60} \(uid:(\d+)\): „([^\n]*)$/u
const NALOG_ZATVARANJA = /\b(zatvori(te)?|zatvorite ga|arhiviraj|otkaži|otkazi|ne treba(mo)?|nije (više )?potreban|više ne treba|odustaj(emo)?|prebacili|odrađeno|riješeno izvan|obriši)\b/i
/**
 * Riječ zamjene mora UPRAVLJATI ID-om: najviše dvije riječi prije njega („ponovljeni TASK-X”, „umjesto
 * zadatka TASK-X”, „preuzima posao TASK-X”). Mac 22.12.: „PRJ-033 umjesto PRJ-001 … TASK-270 3/3 pada”
 * u Dorinoj reviziji TASK-353 nije nadomještanje.
 */
const nadomjesta = (id: string) =>
  new RegExp(`(ponovljen\\p{L}*|ponavlja|umjesto|nadomje[sš]ta\\p{L}*|zamjenjuje|zamjena za|preuzima)\\s+(?:[\\p{L}\\p{N}.,:-]+\\s+){0,2}\\(?${id}\\b`, 'iu')

function nizBiljeski(raw: unknown): string[] {
  return biljeskeSAutorom(raw).map(b => b.note)
}
function biljeskeSAutorom(raw: unknown): Array<{ agent: string; note: string; ts: number }> {
  let v: any = raw
  if (typeof raw === 'string') { try { v = JSON.parse(raw) } catch { return [{ agent: '', note: raw }] } }
  return Array.isArray(v) ? v.map(b => ({ agent: String(b?.agent ?? '').trim().toLowerCase(), note: String(b?.note ?? b ?? ''), ts: ms(b?.timestamp) || 0 })) : []
}
/** Bilješku koju je upisao radni agent (PUT progressNotes) razina 2 ne smije čitati kao riječ vlasnika. */
const AGENT = new Set(UGRADJENI_AGENTI.map(a => a.toLowerCase()))
function oznake(raw: unknown): string[] {
  let v: any = raw
  if (typeof raw === 'string') { try { v = JSON.parse(raw) } catch { return [] } }
  return Array.isArray(v) ? v.map(String) : []
}
const ms = (s: unknown) => {
  if (typeof s !== 'string' || !s) return NaN
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z')
}

type Db = { prepare: (sql: string) => { get: (...a: any[]) => any; all: (...a: any[]) => any[] } }

export interface ZadatakR2 {
  id: string; title?: string; description?: string; assignee?: string | null; tags?: unknown
  resultSummary?: string | null; progressNotes?: unknown; projectId?: string | null; createdAt?: string | null
}

/**
 * Dokazi za razinu 2 iz baze ploče (stupci tablice `tasks`) i diska. `commit` daje SHA-ove iz gita
 * (daemon: `provjeriCommit` — samo commit pronađen u repozitoriju), `postoji` mtime datoteke ili null.
 */
export function skupiDokazeRazine2(db: Db, t: ZadatakR2, o: {
  commit?: (taskId: string) => string[]
  postoji?: (put: string) => number | null
  /** uid-ovi vlasnika čvora (ploča: GET /api/vlasnici-cvora). Prazno/nepoznato = nema naloga vlasnika (fail-closed). */
  vlasnici?: string[]
} = {}): Razina2Dokaz[] {
  const id = t.id
  const out: Razina2Dokaz[] = []
  const nastao = ms(t.createdAt) || 0
  const reId = new RegExp(`\\b${id}\\b`)
  const vlasnici = new Set((o.vlasnici || []).map(String))

  // 1. Vlastiti izlaz agenta.
  const vlastito = [...nizBiljeski(t.progressNotes), String(t.resultSummary || '')].join('\n')
  if (zadnjiRegocStatus(vlastito) === 'DONE') out.push({ vrsta: 'izlaz-agenta', izvor: id, tekst: 'zadnji REGOC-STATUS je DONE', jak: true })

  // 2. Commit iz gita.
  try { for (const sha of (o.commit?.(id) || []).slice(0, 3)) out.push({ vrsta: 'commit', izvor: sha, tekst: `commit s ${id}`, jak: true }) } catch { /* bez gita */ }

  // 3. Isporuka: putovi iz opisa (apsolutni, ili relativni uz „Paket: <mapa>”), mlađi od zadatka.
  const opis = String(t.description || '')
  const paket = /Paket:\s*(\/[^\s,;)]+?)[.,;)]?(?=\s|$)/.exec(opis)?.[1]
  const postoji = o.postoji ?? ((p: string) => { try { return existsSync(p) ? statSync(p).mtimeMs : null } catch { return null } })
  const putovi = new Set<string>()
  for (const m of opis.matchAll(/(?:^|[\s(`„"])((?:\/|~\/)?[\w.\-]+(?:\/[\w.\-]+)+\.(?:md|pdf|html|csv|json|ipa|zip))(?=[\s)`"”,.;:]|$)/g)) {
    let p = m[1]!.replace(/[.,;:]$/, '')
    if (p.startsWith('~/')) p = join(HOME, p.slice(2))
    else if (!isAbsolute(p)) { if (!paket) continue; p = resolve(paket, p) }
    putovi.add(p)
  }
  for (const p of putovi) {
    const mt = postoji(p)
    if (mt !== null && mt > nastao) out.push({ vrsta: 'isporuka', izvor: p.replace(HOME, '~'), tekst: `datoteka isporuke postoji (${new Date(mt).toISOString().slice(0, 16)}Z)`, jak: true })
  }

  // 4–6. Drugi zadaci koji ga navode.
  let kandidati: any[] = []
  try {
    kandidati = db.prepare(
      "SELECT id, title, description, status, assignee, tags, blocked_by, result_summary, progress_notes, project_id, created_at FROM tasks " +
      "WHERE id != ? AND (description LIKE '%' || ? || '%' OR result_summary LIKE '%' || ? || '%' OR progress_notes LIKE '%' || ? || '%' " +
      "OR tags LIKE '%' || ? || '%' OR blocked_by LIKE '%' || ? || '%') ORDER BY created_at LIMIT 200",
    ).all(id, id, id, id, id, id)
  } catch { kandidati = [] }
  const podjela: any[] = []
  for (const k of kandidati) {
    const tg = oznake(k.tags).map(x => x.toLowerCase())
    const biljeske = nizBiljeski(k.progress_notes)
    if (tg.includes(`podjela:${id.toLowerCase()}`)) { podjela.push(k); continue }
    if (k.status !== 'completed') continue
    if (tg.includes('razgovor')) {
      // Nalog vlasnika: trag razgovora (oznaka razgovor, bez nositelja — piše ga sloj razgovora ploče),
      // vlasnikova poruka (📥, od razgovornog bota, ne od radnog agenta) zatvara, a odgovor razgovora
      // imenuje baš ovaj zadatak (najviše 3 ID-a — inače je to pregled stanja, ne nalog za njega).
      if (String(k.assignee || '').trim()) continue
      const svi = biljeskeSAutorom(k.progress_notes).filter(b => !AGENT.has(b.agent))
      // Poruka korisnika: sloj razgovora je bilježi s uid-om pošiljatelja; mora biti mlađa od zadatka.
      const poruke = svi.filter(b => !(b.ts && nastao && b.ts <= nastao))
        .map(b => PORUKA_KORISNIKA.exec(b.note.trim())).filter(m => !!m && vlasnici.has(m[1]!)).map(m => m![2]!)
      const odgovori = svi.filter(b => !b.note.trim().startsWith('📥')).map(b => b.note).join('\n')
      const idjevi = new Set(odgovori.match(ID_RE) || [])
      // Pitanje („Je li sve odrađeno?”) nije nalog — samo izjava ili imperativ.
      const nalog = poruke.find(p => NALOG_ZATVARANJA.test(p) && !NEGACIJA.test(p) && !/\?\s*["“”»]?\s*$/.test(p.trim()) && !/^\s*(je li|jel|da li|što|sto|kako|zašto)\b/i.test(p))
      if (nalog && reId.test(odgovori) && idjevi.size <= 3) {
        out.push({ vrsta: 'nalog-vlasnika', izvor: String(k.id), tekst: nalog.replace(/\s+/g, ' ').trim().slice(0, 200), jak: true })
      }
      continue
    }
    if ((ms(k.created_at) || 0) <= nastao) continue
    // Nastavak samo unutar istog projekta (kad su oba zadatka u projektu).
    if (t.projectId && k.project_id && String(t.projectId) !== String(k.project_id)) continue
    const tekst = `${k.title || ''}\n${k.description || ''}`
    const m = nadomjesta(id).exec(tekst)
    if (m && zadnjiRegocStatus(k.result_summary) !== 'BLOCKED') {
      out.push({ vrsta: 'nastavak', izvor: String(k.id), tekst: tekst.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40).replace(/\s+/g, ' ').trim().slice(0, 200), jak: true })
    }
  }
  if (podjela.length > 0 && podjela.every(k => k.status === 'completed' && (!t.projectId || !k.project_id || String(k.project_id) === String(t.projectId)))) {
    out.push({ vrsta: 'nastavak', izvor: String(podjela[podjela.length - 1].id), tekst: `svi dijelovi podjele (${podjela.map(k => k.id).join(', ')}) completed`, jak: true })
  }

  // 6. Sličan nasljednik (slab): isti nositelj i projekt, completed, mlađi, sličan naslov.
  if (t.assignee && t.projectId && t.title) {
    try {
      const nas = db.prepare(
        "SELECT id, title, result_summary, created_at, tags FROM tasks WHERE status = 'completed' AND id != ? AND assignee = ? AND project_id = ? AND created_at > ? ORDER BY created_at",
      ).all(id, t.assignee, t.projectId, t.createdAt || '')
      let najbolji: { id: string; s: number } | null = null
      for (const k of nas) {
        if (oznake(k.tags).includes('razgovor') || zadnjiRegocStatus(k.result_summary) === 'BLOCKED') continue
        const s = slicnostNaslova(String(t.title), String(k.title || ''))
        if (s >= PRAG_SLICNOSTI && (!najbolji || s >= najbolji.s)) najbolji = { id: String(k.id), s }
      }
      if (najbolji && !out.some(d => d.izvor === najbolji!.id)) {
        out.push({ vrsta: 'slican-nasljednik', izvor: najbolji.id, tekst: `isti nositelj i projekt, completed, sličnost naslova ${najbolji.s.toFixed(2)}`, jak: false })
      }
    } catch { /* heuristika */ }
  }
  return out
}

// ─── Stanje pitanja (jedno pitanje + podsjetnici) ────────────────────────────────────────
export const putStanjaRazine2 = () => join(HOME, '.claude', 'regoc', 'data', 'revizija_razina2.json')

export function citajStanjeRazine2(put: string = putStanjaRazine2()): Record<string, StanjePitanja> {
  try { return existsSync(put) ? JSON.parse(readFileSync(put, 'utf-8')) || {} : {} } catch { return {} }
}
export function zapisiStanjeRazine2(s: Record<string, StanjePitanja>, put: string = putStanjaRazine2()): void {
  mkdirSync(dirname(put), { recursive: true })
  const tmp = `${put}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 1))
  renameSync(tmp, put)
}

/**
 * Razina 2 zatvara kao `completed` STROŽE od puta zahtjeva: kritičar `pass` s barem jednom izvedenom
 * provjerom, ili commit pronađen u gitu. `unverifiable`/`partial` ovdje NE prolazi (sigurnosni pregled
 * TASK-6570): vlastiti REGOC-STATUS i mtime datoteke sami ne smiju zatvoriti zadatak.
 */
export function razina2SmijeZatvoriti(sud: { status: string; provjera: number }, dokazi: Razina2Dokaz[]): boolean {
  if (sud.status === 'fail') return false
  if (sud.status === 'pass' && sud.provjera > 0) return true
  return dokazi.some(d => d.vrsta === 'commit' && d.jak)
}
