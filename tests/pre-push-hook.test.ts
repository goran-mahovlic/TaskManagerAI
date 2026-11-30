/**
 * Vratar pusha — TASK-6297.
 *
 * Nalaz (QA, TASK-5767): u glavnom stablu je `core.hooksPath=.githooks` (install.sh K2.11), a
 * pre-push s provjerom tajni i pravilom „samo main” ležao je u `.git/hooks/pre-push`. Git uz
 * postavljen `core.hooksPath` ne gleda `.git/hooks`, pa kuka nije radila: push commita s
 * probnom tajnom prošao je s izlazom 0 i origin ga je primio.
 *
 * Zato kuka živi u `.githooks/` (isporučuje se s paketom), a sve što je NAŠE ide u git config
 * klona — paket je javan i ne smije nositi naše putanje:
 *     git config taskmanagerai.pushSamoGrana main
 *     git config taskmanagerai.prepushProvjera "<naredba koja prima raspon i --repo <put>>"
 * Bez postavki kuka ne radi ništa (svjež klon pusha kao i prije).
 *
 * Mjeri se ponašanje pravog `git push` nad privremenim repozitorijem i bare originom.
 */
import { describe, expect, test, afterAll } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

const KORIJEN = join(import.meta.dir, '..')
const HOOKS = join(KORIJEN, '.githooks')

const privremeni: string[] = []
afterAll(() => {
  for (const p of privremeni) rmSync(p, { recursive: true, force: true })
})

function git(put: string, ...a: string[]) {
  const r = Bun.spawnSync(['git', '-C', put, ...a])
  return {
    kod: r.exitCode,
    izlaz: new TextDecoder().decode(r.stdout) + new TextDecoder().decode(r.stderr),
  }
}

// `/tmp` je u kontejneru `noexec` i mali — privremeni repozitoriji idu u ~/.tmp (kao commit-msg test).
function noviRepo(postavke: Record<string, string> = {}) {
  mkdirSync(join(homedir(), '.tmp'), { recursive: true })
  const baza = mkdtempSync(join(homedir(), '.tmp', 'tmai-prepush-'))
  privremeni.push(baza)
  const origin = join(baza, 'origin.git')
  const put = join(baza, 'klon')
  Bun.spawnSync(['git', 'init', '-q', '--bare', '-b', 'main', origin])
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main', put])
  git(put, 'config', 'user.email', 'vlasnik@example.com')
  git(put, 'config', 'user.name', 'Vlasnik')
  git(put, 'config', 'commit.gpgsign', 'false')
  git(put, 'config', 'core.hooksPath', HOOKS)
  git(put, 'remote', 'add', 'origin', origin)
  for (const [k, v] of Object.entries(postavke)) git(put, 'config', k, v)
  writeFileSync(join(put, 'a.txt'), 'a\n')
  git(put, 'add', 'a.txt')
  git(put, 'commit', '-q', '-m', 'TASK-1: prvi')
  return { baza, origin, put }
}

/** Lažna provjera: zapisuje argumente; pada ako commit u rasponu sadrži „TAJNA”. */
function laznaProvjera(baza: string): { naredba: string; zapis: string } {
  const zapis = join(baza, 'provjera.log')
  const skripta = join(baza, 'provjera.sh')
  writeFileSync(skripta, `#!/usr/bin/env bash
echo "$@" >> "${zapis}"
raspon="$1"; repo="$3"
if git -C "$repo" log -p "$raspon" | grep -q TAJNA; then echo "nalaz: tajna" >&2; exit 1; fi
exit 0
`)
  chmodSync(skripta, 0o755)
  return { naredba: skripta, zapis }
}

function vrhOrigina(origin: string, grana = 'main') {
  return git(origin, 'rev-parse', '-q', '--verify', `refs/heads/${grana}`).izlaz.trim()
}

describe('pre-push — kuka je tamo gdje je git traži', () => {
  test('uz core.hooksPath=.githooks `git rev-parse --git-path hooks/pre-push` pokazuje na postojeću izvršnu datoteku', () => {
    const { put } = noviRepo()
    const p = git(put, 'rev-parse', '--git-path', 'hooks/pre-push').izlaz.trim()
    expect(p).toBe(join(HOOKS, 'pre-push'))
    expect(existsSync(p)).toBe(true)
    expect(statSync(p).mode & 0o111).not.toBe(0)
  })

  test('kuka ne nosi naše putanje ni adrese (paket je javan)', () => {
    const t = readFileSync(join(HOOKS, 'pre-push'), 'utf8')
    expect(t).not.toMatch(/\/home\/|\.claude\/regoc|192\.168\./)
  })
})

describe('pre-push — bez postavki ne radi ništa', () => {
  test('svjež klon pusha bilo koju granu', () => {
    const { put, origin } = noviRepo()
    git(put, 'checkout', '-q', '-b', 'znacajka')
    expect(git(put, 'push', '-q', 'origin', 'znacajka').kod).toBe(0)
    expect(vrhOrigina(origin, 'znacajka')).not.toBe('')
  })
})

describe('pre-push — taskmanagerai.pushSamoGrana', () => {
  test('druga grana je odbijena, origin je ne dobiva', () => {
    const { put, origin } = noviRepo({ 'taskmanagerai.pushSamoGrana': 'main' })
    git(put, 'checkout', '-q', '-b', 'znacajka')
    const r = git(put, 'push', 'origin', 'znacajka')
    expect(r.kod).not.toBe(0)
    expect(r.izlaz).toContain('refs/heads/znacajka')
    expect(vrhOrigina(origin, 'znacajka')).toBe('')
  })

  test('main prolazi', () => {
    const { put, origin } = noviRepo({ 'taskmanagerai.pushSamoGrana': 'main' })
    expect(git(put, 'push', '-q', 'origin', 'main').kod).toBe(0)
    expect(vrhOrigina(origin)).toBe(git(put, 'rev-parse', 'main').izlaz.trim())
  })

  test('brisanje main je odbijeno', () => {
    const { put, origin } = noviRepo({ 'taskmanagerai.pushSamoGrana': 'main' })
    git(put, 'push', '-q', 'origin', 'main')
    const r = git(put, 'push', 'origin', ':main')
    expect(r.kod).not.toBe(0)
    expect(vrhOrigina(origin)).not.toBe('')
  })
})

describe('pre-push — taskmanagerai.prepushProvjera', () => {
  test('commit s tajnom: push odbijen, origin nepromijenjen', () => {
    const r0 = noviRepo()
    const p = laznaProvjera(r0.baza)
    git(r0.put, 'config', 'taskmanagerai.prepushProvjera', p.naredba)
    writeFileSync(join(r0.put, 'b.txt'), 'TAJNA=abc\n')
    git(r0.put, 'add', 'b.txt')
    git(r0.put, 'commit', '-q', '-m', 'TASK-1: tajna')
    const r = git(r0.put, 'push', 'origin', 'main')
    expect(r.kod).not.toBe(0)
    expect(r.izlaz).toContain('nalaz: tajna')
    expect(vrhOrigina(r0.origin)).toBe('')
  })

  test('čist commit prolazi; provjera dobiva raspon i --repo (nova grana = sam vrh, inače stari..novi)', () => {
    const r0 = noviRepo()
    const p = laznaProvjera(r0.baza)
    git(r0.put, 'config', 'taskmanagerai.prepushProvjera', p.naredba)
    const prvi = git(r0.put, 'rev-parse', 'HEAD').izlaz.trim()
    expect(git(r0.put, 'push', '-q', 'origin', 'main').kod).toBe(0)
    writeFileSync(join(r0.put, 'c.txt'), 'c\n')
    git(r0.put, 'add', 'c.txt')
    git(r0.put, 'commit', '-q', '-m', 'TASK-1: drugi')
    const drugi = git(r0.put, 'rev-parse', 'HEAD').izlaz.trim()
    expect(git(r0.put, 'push', '-q', 'origin', 'main').kod).toBe(0)
    const zapis = readFileSync(p.zapis, 'utf8').trim().split('\n')
    expect(zapis[0]).toBe(`${prvi} --repo ${r0.put}`)
    expect(zapis[1]).toBe(`${prvi}..${drugi} --repo ${r0.put}`)
  })

  test('postavljena provjera koja ne postoji: push odbijen (zatvoreno, ne tiho propušteno)', () => {
    const { put, origin } = noviRepo({ 'taskmanagerai.prepushProvjera': '/nepostojeca/provjera.sh' })
    const r = git(put, 'push', 'origin', 'main')
    expect(r.kod).not.toBe(0)
    expect(vrhOrigina(origin)).toBe('')
  })
})

describe('post-checkout (TASK-5339) uz core.hooksPath=.githooks', () => {
  // `ugradiHook` uz postavljen core.hooksPath KOPIRA hooks/git/post-checkout u .githooks/.
  // Ta kopija nije izvor (izvor je hooks/git/post-checkout) i ne smije završiti u commitu.
  test('.githooks/post-checkout je ignoriran u paketu', () => {
    expect(git(KORIJEN, 'check-ignore', '-q', '.githooks/post-checkout').kod).toBe(0)
  })
  test('pre-push i commit-msg NISU ignorirani', () => {
    expect(git(KORIJEN, 'check-ignore', '-q', '.githooks/pre-push').kod).not.toBe(0)
    expect(git(KORIJEN, 'check-ignore', '-q', '.githooks/commit-msg').kod).not.toBe(0)
  })
})
