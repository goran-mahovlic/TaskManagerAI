// TASK-5339 — radno stablo iz kojeg vozi ploča ne smije biti na grani zadatka.
//
// Incident (07.10.2026.): agent je u glavnom stablu paketa napravio
// `git checkout zadatak/TASK-194` i ostavio ga; restart ploče učitao je stariji src/
// (bez TASK-5300/5305) i bot-potez je pao s model_not_found.
//
// Testovi rade nad PRAVIM git repozitorijima u os.tmpdir() — brana i hook su git-razina,
// pa bi lažni git dokazao samo lažni git.
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  procijeniRadnoStablo, ocitajRadnoStablo, provjeriRadnoStablo, ugradiHook, HOOK_PUT,
} from '../src/core/BranaRadnogStabla'
import { gitBranchCommands, WORKFLOW_STEPS } from '../src/core/WorkflowTemplate'

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_NOSYSTEM: '1',
}
function git(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(['git', ...args], { cwd, env: GIT_ENV, stdout: 'pipe', stderr: 'pipe' })
  return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() }
}

let dir: string
let repo: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brana-stabla-'))
  repo = join(dir, 'TaskManagerAI')
  mkdirSync(join(repo, 'src'), { recursive: true })
  git(dir, 'init', '-q', '-b', 'main', repo)
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const v = 1\n')
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'v1')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('procijeniRadnoStablo (čista presuda)', () => {
  test('main bez razlike → ok', () => {
    const p = procijeniRadnoStablo({ grana: 'main', dozvoljena: 'main', srcIzaPaketa: [], srcRazlikaPremaDozvoljenoj: false })
    expect(p.ok).toBe(true)
  })
  test('grana zadatak/* → pad s kodom grana-zadatka', () => {
    const p = procijeniRadnoStablo({ grana: 'zadatak/TASK-194', dozvoljena: 'main', srcIzaPaketa: [], srcRazlikaPremaDozvoljenoj: true })
    expect(p.ok).toBe(false)
    expect(p.nalazi.map(n => n.kod)).toContain('grana-zadatka')
    expect(p.nalazi[0].poruka).toContain('git checkout main')
  })
  test('odvojeni HEAD → pad', () => {
    const p = procijeniRadnoStablo({ grana: null, dozvoljena: 'main', srcIzaPaketa: [], srcRazlikaPremaDozvoljenoj: false })
    expect(p.ok).toBe(false)
    expect(p.nalazi.map(n => n.kod)).toContain('odvojeni-head')
  })
  test('src/ iza paketa → pad s kodom regresija-src', () => {
    const p = procijeniRadnoStablo({ grana: 'main', dozvoljena: 'main', srcIzaPaketa: ['abc1234 TASK-5300 nešto'], srcRazlikaPremaDozvoljenoj: false })
    expect(p.ok).toBe(false)
    expect(p.nalazi.map(n => n.kod)).toContain('regresija-src')
  })
})

describe('provjeriRadnoStablo nad pravim repozitorijem', () => {
  test('main → prolazi', () => {
    expect(provjeriRadnoStablo(repo).ok).toBe(true)
  })

  test('KRITERIJ: stablo ploče na grani zadatak/* → brana PADA', () => {
    // isti oblik kao incident: grana zadatka nosi samo data/, a main je u međuvremenu dobio kod
    git(repo, 'checkout', '-q', '-b', 'zadatak/TASK-194')
    mkdirSync(join(repo, 'data')); writeFileSync(join(repo, 'data', 'x.md'), 'izlaz\n')
    git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'TASK-194 data')
    git(repo, 'checkout', '-q', 'main')
    writeFileSync(join(repo, 'src', 'a.ts'), 'export const v = 2 // TASK-5300\n')
    git(repo, 'commit', '-q', '-am', 'TASK-5300 kod')
    git(repo, 'checkout', '-q', 'zadatak/TASK-194')

    const p = provjeriRadnoStablo(repo)
    expect(p.ok).toBe(false)
    const kodovi = p.nalazi.map(n => n.kod)
    expect(kodovi).toContain('grana-zadatka')
    expect(kodovi).toContain('src-razlika-prema-main')
  })

  test('src/ iza paketa (refs/remotes/paket/main) → pad, i nakon povratka na paket prolazi', () => {
    git(repo, 'branch', 'stari')
    writeFileSync(join(repo, 'src', 'a.ts'), 'export const v = 3\n')
    git(repo, 'commit', '-q', '-am', 'TASK-5305 kod paketa')
    git(repo, 'update-ref', 'refs/remotes/paket/main', 'HEAD')
    git(repo, 'checkout', '-q', '-B', 'main', 'stari')   // main vraćen na stari kod

    const p = provjeriRadnoStablo(repo)
    expect(p.ok).toBe(false)
    expect(p.nalazi.map(n => n.kod)).toContain('regresija-src')
    expect(p.nalazi.find(n => n.kod === 'regresija-src')!.poruka).toContain('TASK-5305')

    git(repo, 'checkout', '-q', '-B', 'main', 'paket/main')
    expect(provjeriRadnoStablo(repo).ok).toBe(true)
  })

  test('tm.granaPloce mijenja dozvoljenu granu', () => {
    git(repo, 'checkout', '-q', '-b', 'stabilna')
    git(repo, 'config', 'tm.granaPloce', 'stabilna')
    expect(ocitajRadnoStablo(repo).dozvoljena).toBe('stabilna')
    expect(provjeriRadnoStablo(repo).ok).toBe(true)
  })

  test('direktorij koji nije git → nije-git, pad', () => {
    const p = provjeriRadnoStablo(dir)
    expect(p.ok).toBe(false)
    expect(p.nalazi.map(n => n.kod)).toContain('nije-git')
  })
})

describe('hook post-checkout (prevencija)', () => {
  test('ugradiHook kopira hook u .git/hooks i izvršiv je', () => {
    const r = ugradiHook(repo)
    expect(r.ugradeno).toBe(true)
    expect(existsSync(r.put)).toBe(true)
    expect(readFileSync(r.put, 'utf-8')).toContain('TASK-5339')
  })

  test('checkout na zadatak/* u stablu ploče je ODBIJEN: grana main, stablo = main (ne datoteke grane)', () => {
    ugradiHook(repo)
    // grana s DRUKČIJIM sadržajem — inače se ne bi vidjelo da su datoteke prepisane
    git(repo, 'branch', 'zadatak/TASK-194')
    const wt = join(dir, 'pomocni')
    git(repo, 'worktree', 'add', '-q', wt, 'zadatak/TASK-194')
    writeFileSync(join(wt, 'src', 'a.ts'), 'export const v = 0 // STARO\n')
    mkdirSync(join(wt, 'data')); writeFileSync(join(wt, 'data', 'izlaz.md'), 'x\n')
    git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'TASK-194 data + stari src')
    git(repo, 'worktree', 'remove', '--force', wt)

    const r = git(repo, 'checkout', 'zadatak/TASK-194')
    expect(r.code).not.toBe(0)
    expect(r.err).toContain('stablo ploče')
    expect(r.err).toContain('git worktree add')
    expect(git(repo, 'branch', '--show-current').out).toBe('main')
    expect(git(repo, 'status', '--porcelain').out).toBe('')
    expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf-8')).toBe('export const v = 1\n')
    expect(existsSync(join(repo, 'data', 'izlaz.md'))).toBe(false)

    const s = git(repo, 'switch', 'zadatak/TASK-194')
    expect(s.code).not.toBe(0)
    expect(git(repo, 'branch', '--show-current').out).toBe('main')

    const b = git(repo, 'checkout', '-b', 'zadatak/TASK-195')
    expect(b.code).not.toBe(0)
    expect(git(repo, 'branch', '--show-current').out).toBe('main')
    expect(git(repo, 'status', '--porcelain').out).toBe('')
  })

  test('neprebačene lokalne izmjene preživljavaju odbijeni checkout', () => {
    ugradiHook(repo)
    git(repo, 'branch', 'zadatak/TASK-8')
    writeFileSync(join(repo, 'src', 'a.ts'), 'export const v = 42 // u radu\n')
    expect(git(repo, 'checkout', 'zadatak/TASK-8').code).not.toBe(0)
    expect(git(repo, 'branch', '--show-current').out).toBe('main')
    expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf-8')).toBe('export const v = 42 // u radu\n')
  })

  test('tuđi post-checkout se ne prepisuje; naš stari reference-transaction se uklanja', () => {
    const hooks = join(repo, '.git', 'hooks')
    writeFileSync(join(hooks, 'reference-transaction'), '#!/bin/sh\n# TASK-5339 prva inačica\n')
    expect(ugradiHook(repo).ugradeno).toBe(true)
    expect(existsSync(join(hooks, 'reference-transaction'))).toBe(false)
    writeFileSync(join(hooks, 'post-checkout'), '#!/bin/sh\necho tuđi\n')
    const r = ugradiHook(repo)
    expect(r.ugradeno).toBe(false)
    expect(readFileSync(join(hooks, 'post-checkout'), 'utf-8')).toContain('tuđi')
  })

  test('rad NA main prolazi: commit, merge grane zadatka, checkout -f -B main (tm-cvor-azuriraj)', () => {
    ugradiHook(repo)
    writeFileSync(join(repo, 'src', 'a.ts'), 'export const v = 9\n')
    expect(git(repo, 'commit', '-q', '-am', 'na main').code).toBe(0)
    git(repo, 'branch', 'zadatak/TASK-7')
    expect(git(repo, 'merge', '-q', '--no-edit', 'zadatak/TASK-7').code).toBe(0)
    git(repo, 'update-ref', 'refs/remotes/paket/main', 'HEAD')
    expect(git(repo, 'checkout', '-q', '-f', '-B', 'main', 'paket/main').code).toBe(0)
    expect(git(repo, 'branch', '--show-current').out).toBe('main')
  })

  test('zasebni worktree za zadatak smije na granu zadatak/* (to je put za agente)', () => {
    ugradiHook(repo)
    const wt = join(dir, 'TaskManagerAI-TASK-194')
    const r = git(repo, 'worktree', 'add', '-q', '-b', 'zadatak/TASK-194', wt)
    expect(r.code).toBe(0)
    expect(git(wt, 'branch', '--show-current').out).toBe('zadatak/TASK-194')
    // i u njemu se može mijenjati grana
    expect(git(wt, 'checkout', '-q', '-b', 'zadatak/TASK-194b').code).toBe(0)
    expect(git(repo, 'branch', '--show-current').out).toBe('main')
  })

  test('izlaz za nuždu TM_DOPUSTI_GRANU=1', () => {
    ugradiHook(repo)
    git(repo, 'branch', 'popravak')
    const r = Bun.spawnSync(['git', 'checkout', '-q', 'popravak'], {
      cwd: repo, env: { ...GIT_ENV, TM_DOPUSTI_GRANU: '1' }, stdout: 'pipe', stderr: 'pipe',
    })
    expect(r.exitCode).toBe(0)
  })

  test('HOOK_PUT pokazuje na praćenu datoteku paketa', () => {
    expect(existsSync(HOOK_PUT)).toBe(true)
  })
})

describe('korak 5 tijeka otvara granu u zasebnom worktreeju', () => {
  test('doslovne naredbe koraka 5 ostavljaju glavno stablo na main', () => {
    ugradiHook(repo)
    const naredbe = gitBranchCommands('TASK-194')
    expect(naredbe).not.toContain('checkout -b')
    const r = Bun.spawnSync(['bash', '-c', `${naredbe}\npwd; git branch --show-current`], {
      cwd: repo, env: GIT_ENV, stdout: 'pipe', stderr: 'pipe',
    })
    expect(r.exitCode).toBe(0)
    const [pwd, grana] = r.stdout.toString().trim().split('\n').slice(-2)
    expect(pwd).toBe(`${repo}-TASK-194`)
    expect(grana).toBe('zadatak/TASK-194')
    expect(git(repo, 'branch', '--show-current').out).toBe('main')
    expect(provjeriRadnoStablo(repo).ok).toBe(true)
  })
  test('opis koraka 5 više ne propisuje checkout -b', () => {
    expect(WORKFLOW_STEPS.find(s => s.key === 'grana')!.what).toContain('worktree add')
  })
})
