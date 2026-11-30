/**
 * Isporuka datoteke — PDF, audio, xlsx… kao predmet provjere (TASK-5366, nalaz TASK-5360).
 *
 * KVAR KOJI OVO ZATVARA (izmjereno na čvoru, data/critic_gate.jsonl od 2026-10-07T10:00Z):
 *   25 od 26 presuda kritičara bilo je UNVERIFIABLE s `checks=0` („nijedna nije kod ni test
 *   ni dokument … nema što prevesti"). Kritičar je znao samo kod, JSON i dokument, a isporuke
 *   tog čvora su PDF, mp3 i xlsx — i to u radnoj mapi zadatka i u privitcima,
 *   izvan nadziranog stabla. Istodobno je git-commit-gate takve zadatke zatvarao kao
 *   `no_commit`, pa je agent radio `git init` u radnoj mapi samo da prođe vratar.
 *
 * ŠTO SE PROVJERAVA (od jeftinog prema skupljem, svaki korak ima VLASTITI razlog pada):
 *   1. postoji, obična datoteka, nije prazna;
 *   2. potpis (magični bajtovi) odgovara ekstenziji — HTML preimenovan u .pdf nije PDF;
 *   3. Office/OpenDocument: zip mora nositi `[Content_Types].xml` / `mimetype`;
 *   4. PDF → `pdftotext` (izlaz 0), audio/video → `ffprobe` (trajanje > 0) — AKO je alat
 *      instaliran. Bez alata provjera ostaje na potpisu i to izričito kaže u izlazu.
 *
 * SIGURNOST: put može doći iz agentova izvještaja, ali izvještaj NIJE dokaz nego kandidat —
 *   put se prihvaća samo unutar dopuštenih korijena (realpath, bez `..` bijega), samo s
 *   ekstenzijom isporuke i samo ako je datoteka izmijenjena nakon starta spawna. Naredbe su
 *   zatvoren rječnik (`pdftotext`, `ffprobe`) s putom kao argumentom, bez ljuske.
 */

import { existsSync, lstatSync, readdirSync, readSync, openSync, closeSync, realpathSync, statSync } from 'fs'
import { extname, join, resolve, basename } from 'path'
import { homedir } from 'os'
import { TM_ROOT } from './paths'
import { tmpKorijen } from './TmpOkolina'

export const DEFAULT_ISPORUKA_EKSTENZIJE = [
  '.pdf',
  '.mp3', '.wav', '.ogg', '.opus', '.m4a', '.flac',
  '.mp4', '.webm', '.mkv',
  '.xlsx', '.docx', '.pptx', '.odt', '.ods', '.odp',
  '.png', '.jpg', '.jpeg', '.zip',
]

const AUDIO_VIDEO = new Set(['.mp3', '.wav', '.ogg', '.opus', '.m4a', '.flac', '.mp4', '.webm', '.mkv'])
/** Demuxer po ekstenziji — ffprobe ne pogađa format iz sadržaja (TASK-5366, sigurnosni pregled). */
const FFPROBE_FORMAT: Record<string, string> = {
  '.mp3': 'mp3', '.wav': 'wav', '.ogg': 'ogg', '.opus': 'ogg', '.flac': 'flac',
  '.m4a': 'mov', '.mp4': 'mov', '.webm': 'matroska', '.mkv': 'matroska',
}
const OOXML = new Set(['.xlsx', '.docx', '.pptx'])
const ODF = new Set(['.odt', '.ods', '.odp'])

function home(): string { return process.env.HOME || homedir() }

export function expandHome(p: string): string {
  return p.startsWith('~/') || p === '~' ? home() + p.slice(1) : p
}

/**
 * Baza mapa zadataka i dopušteni korijeni isporuka. Prazna postavka = raspored PAKETA u trenutku
 * suda: tmp korijen (`TM_TMP_ROOT`, inače `$TM_HOME/tmp`) i `$TM_HOME/privitci` — ne mape
 * jednog stroja upisane u zadano (ADR-0001 §8).
 */
export function korijeniIsporuke(cfg: { isporukaTmpBaza: string; isporukaKorijeni: string[] }): { baza: string; korijeni: string[] } {
  const baza = cfg.isporukaTmpBaza || tmpKorijen()
  const korijeni = cfg.isporukaKorijeni.length ? cfg.isporukaKorijeni : [tmpKorijen(), join(TM_ROOT, 'privitci')]
  return { baza, korijeni }
}

export function jeIsporuka(path: string, ekstenzije: readonly string[] = DEFAULT_ISPORUKA_EKSTENZIJE): boolean {
  return ekstenzije.includes(extname(path).toLowerCase())
}

// ─── Potpis ──────────────────────────────────────────────────────────────────

function citajPocetak(path: string, n: number): Uint8Array {
  const buf = new Uint8Array(n)
  const fd = openSync(path, 'r')
  try {
    const procitano = readSync(fd, buf, 0, n, 0)
    return buf.subarray(0, procitano)
  } finally { closeSync(fd) }
}

function pocinje(b: Uint8Array, sig: number[], od = 0): boolean {
  if (b.length < od + sig.length) return false
  return sig.every((x, i) => b[od + i] === x)
}

const ASCII = (s: string) => Array.from(s, (c) => c.charCodeAt(0))

/** Odgovara li sadržaj ekstenziji. Ekstenzija bez poznatog potpisa prolazi (nema što reći). */
export function provjeriPotpis(path: string): { ok: boolean; razlog: string } {
  const ext = extname(path).toLowerCase()
  let b: Uint8Array
  try { b = citajPocetak(path, 16) } catch (e: any) { return { ok: false, razlog: `ne mogu čitati: ${e?.message || e}` } }
  const zip = pocinje(b, [0x50, 0x4b, 0x03, 0x04])
  let ok = true
  if (ext === '.pdf') ok = pocinje(b, ASCII('%PDF-'))
  else if (ext === '.png') ok = pocinje(b, [0x89, 0x50, 0x4e, 0x47])
  else if (ext === '.jpg' || ext === '.jpeg') ok = pocinje(b, [0xff, 0xd8, 0xff])
  else if (ext === '.mp3') ok = pocinje(b, ASCII('ID3')) || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0)
  else if (ext === '.wav') ok = pocinje(b, ASCII('RIFF'))
  else if (ext === '.ogg' || ext === '.opus') ok = pocinje(b, ASCII('OggS'))
  else if (ext === '.flac') ok = pocinje(b, ASCII('fLaC'))
  else if (ext === '.m4a' || ext === '.mp4') ok = pocinje(b, ASCII('ftyp'), 4)
  else if (ext === '.webm' || ext === '.mkv') ok = pocinje(b, [0x1a, 0x45, 0xdf, 0xa3])
  else if (ext === '.zip' || OOXML.has(ext) || ODF.has(ext)) ok = zip
  return ok ? { ok: true, razlog: '' } : { ok: false, razlog: `potpis datoteke ne odgovara ekstenziji ${ext}` }
}

// ─── Puna provjera ───────────────────────────────────────────────────────────

export interface PokretanjeIshod { status: number | null; stdout: string; stderr: string }
export type Pokretac = (argv: string[], timeoutMs: number) => PokretanjeIshod

const pravoPokretanje: Pokretac = (argv, timeoutMs) => {
  const { spawnSync } = require('child_process') as typeof import('child_process')
  const r = spawnSync(argv[0], argv.slice(1), { timeout: timeoutMs, killSignal: 'SIGKILL', encoding: 'utf-8', maxBuffer: 2 * 1024 * 1024 })
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || (r.error ? String(r.error.message) : '') }
}

const _alatCache = new Map<string, boolean>()
/** Je li alat u PATH-u (keš po procesu — instalacija alata traži restart, kao i svaki kod). */
export function imaAlat(ime: string): boolean {
  if (_alatCache.has(ime)) return _alatCache.get(ime)!
  let ima = false
  for (const d of (process.env.PATH || '').split(':')) {
    if (d && existsSync(join(d, ime))) { ima = true; break }
  }
  _alatCache.set(ime, ima)
  return ima
}

export interface IsporukaOpts {
  alati?: { pdftotext?: boolean; ffprobe?: boolean }
  pokreni?: Pokretac
  timeoutMs?: number
}

export interface IsporukaIshod { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }

const pad = (razlog: string): IsporukaIshod => ({ exitCode: 1, stdout: '', stderr: `error: ${razlog}`, timedOut: false })

/**
 * Provjeri jednu isporuku. Oblik izlaza je isti kao kod naredbe kritičara (`RunOutput`), pa
 * sud, potpis kvara i trag ne trebaju ništa novo.
 */
export function provjeriIsporuku(path: string, opts: IsporukaOpts = {}): IsporukaIshod {
  const ime = basename(path)
  const ext = extname(path).toLowerCase()
  let st: ReturnType<typeof statSync>
  try { st = statSync(path) } catch { return pad(`${ime} ne postoji`) }
  if (!st.isFile()) return pad(`${ime} nije obična datoteka`)
  if (st.size === 0) return pad(`${ime} je prazna (0 bajtova)`)
  const potpis = provjeriPotpis(path)
  if (!potpis.ok) return pad(`${ime}: ${potpis.razlog}`)

  const opis: string[] = [`${ime}: ${st.size} B, potpis ${ext} ispravan`]
  if (OOXML.has(ext) || ODF.has(ext)) {
    let tekst = ''
    try { tekst = new TextDecoder('latin1').decode(citajPocetak(path, Math.min(st.size, 4 * 1024 * 1024))) } catch {}
    const trazi = OOXML.has(ext) ? '[Content_Types].xml' : 'mimetype'
    if (!tekst.includes(trazi)) return pad(`${ime}: zip nema ${trazi} — nije ${ext} dokument`)
    opis.push(`sadrži ${trazi}`)
  }

  const pokreni = opts.pokreni ?? pravoPokretanje
  const rok = opts.timeoutMs ?? 20_000
  const imaPdf = opts.alati?.pdftotext ?? imaAlat('pdftotext')
  const imaFf = opts.alati?.ffprobe ?? imaAlat('ffprobe')

  if (ext === '.pdf') {
    if (!imaPdf) opis.push('pdftotext nije dostupan — provjeren samo potpis')
    else {
      const r = pokreni(['pdftotext', '-l', '20', path, '-'], rok)
      if (r.status === null) return { exitCode: null, stdout: '', stderr: `pdftotext nije završio (rok ${rok} ms)`, timedOut: true }
      if (r.status !== 0) return pad(`pdftotext ${ime}: ${(r.stderr || `izlaz ${r.status}`).trim().split('\n')[0]}`)
      const znakova = r.stdout.replace(/\s+/g, '').length
      // Skenirani PDF legitimno nema teksta — to je napomena, ne pad.
      opis.push(`pdftotext: ${znakova} znakova teksta${znakova === 0 ? ' (bez tekstnog sloja — skenirano?)' : ''}`)
    }
  } else if (AUDIO_VIDEO.has(ext)) {
    if (!imaFf) opis.push('ffprobe nije dostupan — provjeren samo potpis')
    else {
      // Demuxer je prikovan uz ekstenziju i dopušten je samo protokol `file`: datoteka koja
      // se predstavlja kao zvuk ne smije ffprobe navesti na mrežu (playlist/concat reference).
      const r = pokreni(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-f', FFPROBE_FORMAT[ext],
        '-show_entries', 'format=duration', '-of', 'csv=p=0', path], rok)
      if (r.status === null) return { exitCode: null, stdout: '', stderr: `ffprobe nije završio (rok ${rok} ms)`, timedOut: true }
      if (r.status !== 0) return pad(`ffprobe ${ime}: ${(r.stderr || `izlaz ${r.status}`).trim().split('\n')[0]}`)
      const trajanje = parseFloat(r.stdout.trim())
      if (!Number.isFinite(trajanje) || trajanje <= 0) return pad(`ffprobe ${ime}: trajanje ${r.stdout.trim() || 'nepoznato'} — zapis je prazan`)
      opis.push(`ffprobe: trajanje ${r.stdout.trim()} s`)
    }
  }
  return { exitCode: 0, stdout: opis.join('; '), stderr: '', timedOut: false }
}

// ─── Putovi iz teksta ────────────────────────────────────────────────────────

/** `ISPORUKA: <put>` — izričita oznaka isporuke u izvještaju (i za git-commit-gate). */
export const ISPORUKA_OZNAKA_RE = /^[ \t>*-]*\[?ISPORUKA\]?\s*:\s*`?([~/][^\s`'"\]]+)`?/gim

export function izvuciOznakeIsporuke(text?: string | null): string[] {
  const out: string[] = []
  for (const m of String(text || '').matchAll(ISPORUKA_OZNAKA_RE)) {
    const p = expandHome(m[1].replace(/[.,;:)]+$/, ''))
    if (!out.includes(p)) out.push(p)
  }
  return out
}

/** Svi apsolutni (ili `~/`) putovi s ekstenzijom isporuke spomenuti u tekstu. */
export function izvuciPutoveIsporuka(text?: string | null, ekstenzije: readonly string[] = DEFAULT_ISPORUKA_EKSTENZIJE): string[] {
  const out: string[] = []
  const re = /(?:^|[\s`'"(\[:=])((?:~\/|\/)[^\s`'"()\[\]<>|]+)/g
  for (const m of String(text || '').matchAll(re)) {
    const p = expandHome(m[1].replace(/[.,;:]+$/, ''))
    if (jeIsporuka(p, ekstenzije) && !out.includes(p)) out.push(p)
  }
  return out
}

/** Je li put (nakon realpatha) unutar jednog od korijena — bez `..` i symlink bijega. */
export function unutarKorijena(path: string, korijeni: readonly string[]): boolean {
  let stvarni: string
  try { stvarni = realpathSync(path) } catch { stvarni = resolve(path) }
  return korijeni.some((k) => {
    if (!k) return false
    let kk: string
    try { kk = realpathSync(expandHome(k)) } catch { kk = resolve(expandHome(k)) }
    return stvarni === kk || stvarni.startsWith(kk + '/')
  })
}

// ─── Veza isporuke sa zadatkom (TASK-5785) ───────────────────────────────────

/**
 * Korijeni isporuke su ZAJEDNIČKI (tmp korijen, privitci), pa „unutar korijena" ne kaže ČIJA
 * je datoteka — bez veze agent navede svježu isporuku drugog zadatka (sigurnosni pregled
 * TASK-5777). Veza se čita iz puta i vremena:
 *   `vlastita` — put ispod korijena ima mapu ovog zadatka (`TASK-id/` ili `TASK-id_ime/`),
 *   `tuda`     — ima mapu DRUGOG zadatka; ne vrijedi ni kad je svježa (zadaci rade usporedno),
 *   `svjeza` / `stara` — zajednički dio korijena: mtime ≥ start zadatka − skew, odnosno manji,
 *   `nepoznato` — zajednički dio korijena, a start zadatka nije poznat.
 * Prihvatljive su samo `vlastita` i `svjeza`.
 */
export type VezaIsporuke = 'vlastita' | 'tuda' | 'svjeza' | 'stara' | 'nepoznato'

const MAPA_ZADATKA_RE = /^(TASK-\d+)(?![0-9])/i

function stvarniPut(p: string): string {
  try { return realpathSync(expandHome(p)) } catch { return resolve(expandHome(p)) }
}

/** Zadatak čija je mapa na putu ispod korijena (prva sastavnica `TASK-<n>…`), ili null. */
export function zadatakIzPuta(path: string, korijeni: readonly string[]): string | null {
  const stvarni = stvarniPut(path)
  for (const k of korijeni) {
    if (!k) continue
    const kk = stvarniPut(k)
    if (stvarni !== kk && !stvarni.startsWith(kk + '/')) continue
    for (const dio of stvarni.slice(kk.length).split('/')) {
      const m = MAPA_ZADATKA_RE.exec(dio)
      if (m) return m[1].toUpperCase()
    }
    return null
  }
  return null
}

export function vezaIsporuke(
  path: string,
  o: { taskId: string | null | undefined; sinceMs?: number | null; skewMs?: number; korijeni: readonly string[] },
): { veza: VezaIsporuke; zadatak: string | null } {
  const zadatak = zadatakIzPuta(path, o.korijeni)
  if (zadatak) return { veza: zadatak === String(o.taskId || '').toUpperCase() ? 'vlastita' : 'tuda', zadatak }
  if (typeof o.sinceMs !== 'number' || !Number.isFinite(o.sinceMs) || o.sinceMs <= 0) return { veza: 'nepoznato', zadatak: null }
  let mtime = 0
  try { mtime = statSync(path).mtimeMs } catch { return { veza: 'stara', zadatak: null } }
  return { veza: mtime >= o.sinceMs - (o.skewMs ?? 0) ? 'svjeza' : 'stara', zadatak: null }
}

export const vezaPrihvatljiva = (v: VezaIsporuke): boolean => v === 'vlastita' || v === 'svjeza'

// ─── Otkrivanje isporuka ovog spawna ─────────────────────────────────────────

export interface IsporukaCfg {
  isporukaEkstenzije: string[]
  isporukaKorijeni: string[]
  isporukaTmpBaza: string
  mtimeSkewMs: number
  maxFiles: number
}

export interface NadjenaIsporuka { path: string; mtimeMs: number; sizeBytes: number }

const PRESKOCI_MAPE = new Set(['node_modules', '.git', 'venv', '.venv', '__pycache__', 'site-packages', '.cache'])

/** Podmape u kojima se traže mape zadataka: sama baza i `zadaci/` ($REGOC_TASK_DIR, CLAUDE.md pr. 26). */
const MAPE_ZADATAKA = ['', 'zadaci']

/**
 * Mape zadatka `id` pod bazom: `TASK-id/` i `TASK-id_ime/`, izravno ili pod `zadaci/`.
 * Poveznica nije mapa zadatka (lstat) — inače `<baza>/TASK-id -> /etc` uvodi tuđe stablo.
 */
function mapeZadatka(baza: string, id: string): string[] {
  const out: string[] = []
  for (const pod of MAPE_ZADATAKA) {
    const d = join(baza, pod)
    let unosi: string[] = []
    try { unosi = readdirSync(d) } catch { continue }
    for (const u of unosi) {
      const m = MAPA_ZADATKA_RE.exec(u)
      if (!m || m[1].toUpperCase() !== id) continue
      try { if (lstatSync(join(d, u)).isDirectory()) out.push(join(d, u)) } catch {}
    }
  }
  return out
}

/**
 * Isporuke koje je OVAJ spawn ostavio izvan nadziranog stabla:
 *   (1) mapa zadatka `<isporukaTmpBaza>/[zadaci/]<TASK-id>[_ime]/` (CLAUDE.md pr. 26 — radne
 *       datoteke idu tamo); šetnja NE prati poveznice (TASK-6295: symlink na tuđu isporuku ili
 *       na `/etc` nije rad ovog spawna), a nađeno mora ostati u bazi i ne smije biti tuđe,
 *   (2) putovi spomenuti u izvještaju, ali samo unutar `isporukaKorijeni`.
 * Obje grane traže mtime ≥ start spawna − skew: stara datoteka nije rad ovog spawna.
 */
export function nadjiIsporuke(
  input: { taskId: string | null; sinceMs: number; resultText?: string },
  cfg: IsporukaCfg,
): NadjenaIsporuka[] {
  const granica = input.sinceMs - cfg.mtimeSkewMs
  const out: NadjenaIsporuka[] = []
  const vidjeno = new Set<string>()
  const uzmi = (p: string) => {
    if (out.length >= cfg.maxFiles) return
    let st: ReturnType<typeof statSync>
    try { st = statSync(p) } catch { return }
    if (!st.isFile() || st.mtimeMs < granica) return
    let kljuc = p
    try { kljuc = realpathSync(p) } catch {}
    if (vidjeno.has(kljuc)) return
    vidjeno.add(kljuc)
    out.push({ path: p, mtimeMs: st.mtimeMs, sizeBytes: st.size })
  }
  const nijeTuda = (p: string, korijeni: readonly string[]) =>
    unutarKorijena(p, korijeni) && vezaIsporuke(p, { taskId: input.taskId, korijeni }).veza !== 'tuda'

  const { baza, korijeni } = korijeniIsporuke(cfg)
  const id = String(input.taskId || '').toUpperCase()
  if (/^TASK-\d+$/.test(id)) {
    const bazaPut = expandHome(baza)
    const setaj = (d: string, dubina: number) => {
      if (dubina > 3) return
      let unosi: string[] = []
      try { unosi = readdirSync(d) } catch { return }
      for (const u of unosi) {
        if (PRESKOCI_MAPE.has(u)) continue
        const p = join(d, u)
        let st: ReturnType<typeof lstatSync>
        try { st = lstatSync(p) } catch { continue }
        if (st.isSymbolicLink()) continue
        if (st.isDirectory()) setaj(p, dubina + 1)
        else if (jeIsporuka(p, cfg.isporukaEkstenzije) && nijeTuda(p, [bazaPut])) uzmi(p)
      }
    }
    for (const mapa of mapeZadatka(bazaPut, id)) setaj(mapa, 0)
  }

  // Put iz izvještaja u mapi DRUGOG zadatka nije rad ovog spawna ni kad je svjež (TASK-5785).
  for (const p of izvuciPutoveIsporuka(input.resultText, cfg.isporukaEkstenzije)) {
    if (nijeTuda(p, korijeni)) uzmi(p)
  }
  return out
}
