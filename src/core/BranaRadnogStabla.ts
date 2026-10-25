// src/core/BranaRadnogStabla.ts
//
// TASK-5339 — radno stablo iz kojeg vozi ploča mora biti na dozvoljenoj grani (main)
// i ne smije imati src/ STARIJI od paketa.
//
// ZAŠTO (NALAZ TASK-5337, 07.10.2026.): agent je u glavnom stablu paketa napravio
// `git checkout zadatak/TASK-194` (reflog HEAD@{10:45:38}) i ostavio ga. Grana je nosila
// samo data/ izlaze, bez koda TASK-5300/5305, pa je restart ploče (regoc-taskmanager)
// učitao stariji kod i bot-potez razgovora pao je s model_not_found.
//
// DVA SLOJA:
//   1. prevencija — git hook `post-checkout` (hooks/git/) vraća glavno stablo na
//      dozvoljenu granu i ruši checkout; agent na grani radi u zasebnom `git worktree add`.
//      (`reference-transaction` je odbačen: okida se TEK nakon što checkout prepiše
//      datoteke, pa odbijanje ostavi HEAD na main, a stablo s datotekama grane —
//      izmjereno na čvoru 07.10.2026., 252 datoteke.)
//   2. brana — `provjeriRadnoStablo()` prije restarta (scripts/start.sh,
//      scripts/brana-radnog-stabla.ts) i pri pokretanju ploče (/health → radnoStablo).
//
// Dozvoljena grana: `git config tm.granaPloce` (zadano main). „Paket" je
// refs/remotes/paket/<grana> koji ostavlja tm-cvor-azuriraj.sh (git bundle).

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { dirname, join, resolve } from 'path'

/** Praćena datoteka hooka u paketu — ugrađuje se KOPIJOM (vidi `ugradiHook`). */
export const HOOK_PUT = resolve(import.meta.dir, '..', '..', 'hooks', 'git', 'post-checkout')

/** Po ovome se prepoznaje NAŠ hook — tuđi se ne prepisuje. */
const OZNAKA_HOOKA = 'TASK-5339'

export type KodNalaza =
  | 'nije-git' | 'grana-zadatka' | 'kriva-grana' | 'odvojeni-head'
  | 'regresija-src' | 'src-razlika-prema-main'

export interface Nalaz { kod: KodNalaza; poruka: string }

export interface StanjeStabla {
  /** null = odvojeni HEAD */
  grana: string | null
  dozvoljena: string
  /** commiti paketa koji diraju src/, a nisu u HEAD-u (`git log HEAD..paket/<grana> -- src`) */
  srcIzaPaketa: string[]
  /** razlikuje li se src/ HEAD-a od src/ dozvoljene grane (bitno kad HEAD nije na njoj) */
  srcRazlikaPremaDozvoljenoj: boolean
  nijeGit?: boolean
  dir?: string
  head?: string
}

export interface Presuda { ok: boolean; nalazi: Nalaz[]; stanje: StanjeStabla }

/** Čista presuda — bez gita, da se može testirati svaki oblik kvara. */
export function procijeniRadnoStablo(s: StanjeStabla): Presuda {
  const nalazi: Nalaz[] = []
  const vrati = `vrati: git checkout ${s.dozvoljena}`
  if (s.nijeGit) {
    nalazi.push({ kod: 'nije-git', poruka: `${s.dir ?? 'stablo'} nije git repozitorij — ne može se provjeriti koji kod ploča učitava` })
    return { ok: false, nalazi, stanje: s }
  }
  if (s.grana === null) {
    nalazi.push({ kod: 'odvojeni-head', poruka: `HEAD je odvojen (${s.head ?? '?'}) — ploča bi učitala kod izvan grane ${s.dozvoljena}; ${vrati}` })
  } else if (s.grana.startsWith('zadatak/')) {
    nalazi.push({ kod: 'grana-zadatka', poruka: `stablo ploče je na grani zadatka ${s.grana} (agent je napravio checkout i ostavio ga); ${vrati} — za rad na grani: git worktree add` })
  } else if (s.grana !== s.dozvoljena) {
    nalazi.push({ kod: 'kriva-grana', poruka: `stablo ploče je na grani ${s.grana}, a ploča vozi s ${s.dozvoljena}; ${vrati}` })
  }
  if (s.grana !== s.dozvoljena && s.srcRazlikaPremaDozvoljenoj) {
    nalazi.push({ kod: 'src-razlika-prema-main', poruka: `src/ se razlikuje od grane ${s.dozvoljena} — restart bi učitao drukčiji kod od isporučenog` })
  }
  if (s.srcIzaPaketa.length) {
    const prikaz = s.srcIzaPaketa.slice(0, 5).join('; ') + (s.srcIzaPaketa.length > 5 ? ` … (+${s.srcIzaPaketa.length - 5})` : '')
    nalazi.push({ kod: 'regresija-src', poruka: `src/ je IZA paketa za ${s.srcIzaPaketa.length} commit(a): ${prikaz} — ažuriraj čvor (tm-cvor-azuriraj.sh) ili git merge paket/${s.dozvoljena}` })
  }
  return { ok: nalazi.length === 0, nalazi, stanje: s }
}

function git(dir: string, ...args: string[]): { code: number; out: string } {
  try {
    const r = Bun.spawnSync(['git', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
    return { code: r.exitCode ?? 1, out: r.stdout.toString().trim() }
  } catch {
    return { code: 127, out: '' }
  }
}

/** Očitaj stanje stabla gitom (samo čitanje). */
export function ocitajRadnoStablo(dir: string): StanjeStabla {
  const dozvoljena = git(dir, 'config', '--get', 'tm.granaPloce').out || 'main'
  if (git(dir, 'rev-parse', '--is-inside-work-tree').out !== 'true') {
    return { grana: null, dozvoljena, srcIzaPaketa: [], srcRazlikaPremaDozvoljenoj: false, nijeGit: true, dir }
  }
  const grana = git(dir, 'symbolic-ref', '--quiet', '--short', 'HEAD').out || null
  const head = git(dir, 'rev-parse', '--short', 'HEAD').out
  const imaDozvoljenu = git(dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${dozvoljena}`).code === 0
  const srcRazlikaPremaDozvoljenoj = grana !== dozvoljena && imaDozvoljenu
    && git(dir, 'diff', '--quiet', `refs/heads/${dozvoljena}`, 'HEAD', '--', 'src').code === 1
  const paket = `refs/remotes/paket/${dozvoljena}`
  let srcIzaPaketa: string[] = []
  if (git(dir, 'rev-parse', '--verify', '--quiet', paket).code === 0) {
    // Isporuke na čvor znaju ići ZAKRPOM (drugi SHA, isti sadržaj), pa „nije predak" sam
    // po sebi nije regresija — regresija je kad se src/ STVARNO razlikuje od paketa.
    const razlika = git(dir, 'diff', '--quiet', paket, 'HEAD', '--', 'src').code === 1
    if (razlika) {
      srcIzaPaketa = git(dir, 'log', '--oneline', '--no-decorate', `HEAD..${paket}`, '--', 'src').out
        .split('\n').filter(Boolean)
    }
  }
  return { grana, dozvoljena, srcIzaPaketa, srcRazlikaPremaDozvoljenoj, dir, head }
}

export function provjeriRadnoStablo(dir: string): Presuda {
  return procijeniRadnoStablo(ocitajRadnoStablo(dir))
}

/** Jedan redak za log/health. */
export function sazetakPresude(p: Presuda): string {
  const s = p.stanje
  if (p.ok) return `radno stablo OK: ${s.grana}@${s.head ?? '?'}`
  return `RADNO STABLO NIJE ISPRAVNO (${s.dir ?? '?'}, ${s.grana ?? 'odvojeni HEAD'}@${s.head ?? '?'}): `
    + p.nalazi.map(n => `[${n.kod}] ${n.poruka}`).join(' | ')
}

/**
 * Ugradi hook u `.git/hooks/` glavnog stabla. KOPIJA, ne poveznica: hook mora raditi i kad
 * se paket ažurira ili privremeno nema praćene datoteke (stariji commit), a ponovna ugradnja
 * je idempotentna. Uz postavljen `core.hooksPath` ugrađuje se ondje. Tuđi `post-checkout`
 * se ne prepisuje; prijašnji naš `reference-transaction` (prva inačica) se uklanja.
 */
export function ugradiHook(dir: string): { ugradeno: boolean; put: string; razlog?: string } {
  const hooksPath = git(dir, 'config', '--get', 'core.hooksPath').out
  const commonDir = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir').out
  if (!commonDir) return { ugradeno: false, put: '', razlog: `${dir} nije git repozitorij` }
  const mapa = hooksPath ? resolve(dir, hooksPath) : join(commonDir, 'hooks')
  const put = join(mapa, 'post-checkout')
  if (!existsSync(HOOK_PUT)) return { ugradeno: false, put, razlog: `nema ${HOOK_PUT}` }
  const nas = (f: string) => { try { return readFileSync(f, 'utf-8').includes(OZNAKA_HOOKA) } catch { return false } }
  if (existsSync(put) && !nas(put)) return { ugradeno: false, put, razlog: `${put} već postoji i nije naš — spoji ručno` }
  const stari = join(mapa, 'reference-transaction')
  if (existsSync(stari) && nas(stari)) rmSync(stari)
  mkdirSync(dirname(put), { recursive: true })
  copyFileSync(HOOK_PUT, put)
  chmodSync(put, 0o755)
  return { ugradeno: true, put }
}
