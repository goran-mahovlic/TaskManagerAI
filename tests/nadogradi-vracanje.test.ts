/**
 * ADR-0025 P1 (TASK-5770): scripts/nadogradi.sh --vrati-na-pad.
 *
 * Isti lažni čvor kao tests/nadogradi.test.ts (lažni systemctl + bun poslužitelj nad bazom):
 *   • pad N8 (bootcheck samo na novoj inačici) → checkout -f STARO, restart, ponovna N8 → izlaz 20 „CVOR VRACENO",
 *   • pad N7 (usluga se ne digne na novoj inačici, izlaz 17) → isto vraćanje → 20,
 *   • pad i nakon vraćanja → izlaz 21 „CVOR VRACANJE PALO",
 *   • druga baza → baza se NE vraća (samo gotova naredba), izlaz 21,
 *   • bez zastavice isti pad ostaje izlaz 1 / 17, HEAD na novom commitu (ponašanje kao prije).
 */
import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { tmpdir } from 'os'

const KORIJEN = join(import.meta.dir, '..')
const BUN_DIR = dirname(process.execPath)
const radna = () => process.env.TMPDIR || tmpdir()
mkdirSync(radna(), { recursive: true })

const POSLUZITELJ = `
import { Database } from 'bun:sqlite'
const db = new Database(process.env.TM_DB)   // drži bazu otvorenom kao ploča (koristi je u svakom zahtjevu)
Bun.serve({ port: Number(process.env.VRATA), hostname: '127.0.0.1', fetch: () => new Response(String((db.query('select count(*) n from tasks').get() as any).n)) })
`

function okruzje(ime: string) {
  const k = mkdtempSync(join(radna(), `tm-nadog-${ime}-`))
  const home = join(k, 'home'), izvor = join(k, 'izvor'), cvor = join(home, 'TaskManagerAI'), lazni = join(k, 'lazni')
  for (const d of [home, izvor, lazni, join(k, 'tmp')]) mkdirSync(d, { recursive: true })
  const g = (cwd: string, ...a: string[]) => {
    const r = Bun.spawnSync(['git', '-c', 'user.name=proba', '-c', 'user.email=proba@example.invalid', ...a], { cwd })
    return r.stdout.toString().trim()
  }
  writeFileSync(join(izvor, 'README.md'), 'v1\n'); writeFileSync(join(izvor, 'bun.lock'), '{}\n')
  writeFileSync(join(izvor, '.gitignore'), 'config/postavke.env\nnode_modules\n')
  g(izvor, 'init', '-q', '-b', 'main'); g(izvor, 'add', '-A'); g(izvor, 'commit', '-q', '-m', 'v1')
  const stari = g(izvor, 'rev-parse', 'HEAD')
  g(k, 'clone', '-q', izvor, cvor)
  mkdirSync(join(cvor, 'config')); writeFileSync(join(cvor, 'config', 'postavke.env'), 'TM_PORT=1\n')   // lokalno, ignorirano
  writeFileSync(join(izvor, 'README.md'), 'v2\n'); writeFileSync(join(izvor, 'novo.txt'), 'novo\n')
  g(izvor, 'add', '-A'); g(izvor, 'commit', '-q', '-m', 'v2')
  const novi = g(izvor, 'rev-parse', 'HEAD')
  const bundle = join(home, 'paket.bundle')
  g(izvor, 'bundle', 'create', '-q', bundle, 'main')
  // baza koju „usluga" drži (kao na node-A: TM_DB izvan $TM_HOME)
  const db = join(k, 'regoc', 'data', 'regoc.db'); mkdirSync(dirname(db), { recursive: true })
  const d = new Database(db); d.exec('create table tasks (id text); insert into tasks values (1),(2),(3)'); d.close()
  const vrata = 20000 + Math.floor(Math.random() * 20000)
  writeFileSync(join(k, 'posluzitelj.ts'), POSLUZITELJ)
  // lažni systemctl: show → PID iz datoteke; restart → ugasi stari, digni novi (TM_DB iz datoteke baza.txt)
  writeFileSync(join(k, 'baza.txt'), db)
  writeFileSync(join(lazni, 'systemctl'), `#!/bin/bash
P=${k}/pid
case "$*" in
  *show*MainPID*) cat "$P" 2>/dev/null || echo 0 ;;
  *restart*) S="$(cat "$P" 2>/dev/null)"; [ "\${S:-0}" != 0 ] && kill "$S" 2>/dev/null; sleep 0.3; echo x >> ${k}/restarta   # nikad „kill 0" (grupa procesa)
    [ -f ${k}/padni17 ] && [ -f ${cvor}/novo.txt ] && { echo 0 > "$P"; exit 0; }
    TM_DB="$(cat ${k}/baza.txt)" VRATA=${vrata} setsid ${process.execPath} ${k}/posluzitelj.ts >/dev/null 2>&1 < /dev/null & echo $! > "$P" ;;
esac
exit 0
`)
  chmodSync(join(lazni, 'systemctl'), 0o755)
  const start = Bun.spawnSync(['bash', join(lazni, 'systemctl'), '--user', 'restart', 'regoc-proba'])
  expect(start.exitCode).toBe(0)
  return { k, home, cvor, bundle, stari, novi, db, vrata, lazni, g }
}
type O = ReturnType<typeof okruzje>

function pokreni(o: O, argv: string[], kroz_stdin = false) {
  // NADOGRADI_POKUSAJA: pad 17 se inače čeka 45 × 2 s
  const env = { HOME: o.home, PATH: `${o.lazni}:${BUN_DIR}:/usr/bin:/bin`, TMPDIR: join(o.k, 'tmp'), LANG: 'C.UTF-8', NADOGRADI_POKUSAJA: '4' }
  const osnovno = ['--paket', o.cvor, '--usluga', 'regoc-proba', '--vrata', String(o.vrata), ...argv]
  const r = kroz_stdin
    ? Bun.spawnSync(['bash', '-s', '--', ...osnovno], { stdin: Buffer.from(readFileSync(join(KORIJEN, 'scripts', 'nadogradi.sh'))), cwd: o.home, env, stdout: 'pipe', stderr: 'pipe' })
    : Bun.spawnSync(['bash', join(KORIJEN, 'scripts', 'nadogradi.sh'), ...osnovno], { cwd: o.home, env, stdout: 'pipe', stderr: 'pipe' })
  return { kod: r.exitCode, izlaz: r.stdout.toString() + r.stderr.toString() }
}
// PID 0 bi bio cijela grupa procesa (i sam bun test) — nakon pada 17 lažna usluga upisuje 0
const ugasi = (o: O) => { try { const p = Number(readFileSync(join(o.k, 'pid'), 'utf-8')); if (p > 0) process.kill(p, 'SIGKILL') } catch {} }
const cekajHttp = async (o: O) => {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${o.vrata}/health`)).ok) return } catch {} await Bun.sleep(100) }
}

const rezultat = (o: O) => JSON.parse(readFileSync(join(o.home, '.taskmanager', 'log', 'nadogradnja', 'zadnji', 'nadogradnja-rezultat.json'), 'utf-8'))
const koraci = (o: O) => readFileSync(join(o.home, '.taskmanager', 'log', 'nadogradnja', 'zadnji', 'koraci.jsonl'), 'utf-8').trim().split('\n').map(l => JSON.parse(l))
const restarta = (o: O) => existsSync(join(o.k, 'restarta')) ? readFileSync(join(o.k, 'restarta'), 'utf-8').trim().split('\n').length : 0
// bootcheck prolazi samo na staroj inačici (README „v1")
const samoStara = (o: O) => `grep -q v1 ${o.cvor}/README.md`

describe('nadogradi.sh --vrati-na-pad', () => {
  test('pad bootchecka → vraćeno na STARO, restart, ponovna N8 → izlaz 20 CVOR VRACENO', async () => {
    const o = okruzje('vrati-ok')
    try {
      await cekajHttp(o)
      const r = pokreni(o, ['--bundle', o.bundle, '--grana', 'main', '--bootcheck', samoStara(o), '--vrati-na-pad'])
      expect(r.kod, r.izlaz).toBe(20)
      expect(r.izlaz).toContain('CVOR VRACENO')
      expect(r.izlaz).not.toContain('CVOR OK')
      expect(o.g(o.cvor, 'rev-parse', 'HEAD')).toBe(o.stari)
      expect(existsSync(join(o.cvor, 'novo.txt'))).toBe(false)
      expect(o.g(o.cvor, 'status', '--porcelain')).toBe('')
      expect(readFileSync(join(o.cvor, 'config', 'postavke.env'), 'utf-8')).toBe('TM_PORT=1\n')   // lokalno ostaje
      expect(restarta(o)).toBe(3)                                  // start okruženja + N7 + vraćanje
      const rez = rezultat(o)
      expect(rez.ishod).toBe('vraceno'); expect(rez.izlaz).toBe(20)
      expect(koraci(o).map(k => k.korak)).toEqual(['N1-izvor', 'N2-stanje', 'N3-kopija', 'N4-checkout', 'N5-ovisnosti', 'N6-brana',
        'N7-restart', 'N8-provjere', 'V1-vracanje', 'V2-provjere'])
      expect(koraci(o).at(-1).izlaz).toBe(0)
      const d = new Database(o.db, { readonly: true }); expect((d.query('select count(*) n from tasks').get() as any).n).toBe(3); d.close()
    } finally { ugasi(o); rmSync(o.k, { recursive: true, force: true }) }
  }, 90_000)

  test('usluga se ne digne na novoj inačici (izlaz 17) → vraćanje → 20', async () => {
    const o = okruzje('vrati-17')
    try {
      await cekajHttp(o)
      writeFileSync(join(o.k, 'padni17'), '1')
      const r = pokreni(o, ['--bundle', o.bundle, '--grana', 'main', '--vrati-na-pad'])
      expect(r.kod, r.izlaz).toBe(20)
      expect(r.izlaz).toContain('CVOR VRACENO')
      expect(o.g(o.cvor, 'rev-parse', 'HEAD')).toBe(o.stari)
      expect(rezultat(o).ishod).toBe('vraceno')
    } finally { ugasi(o); rmSync(o.k, { recursive: true, force: true }) }
  }, 150_000)

  test('pad i nakon vraćanja → izlaz 21 CVOR VRACANJE PALO', async () => {
    const o = okruzje('vrati-palo')
    try {
      await cekajHttp(o)
      const r = pokreni(o, ['--bundle', o.bundle, '--grana', 'main', '--bootcheck', 'false', '--vrati-na-pad'])
      expect(r.kod, r.izlaz).toBe(21)
      expect(r.izlaz).toContain('CVOR VRACANJE PALO')
      expect(o.g(o.cvor, 'rev-parse', 'HEAD')).toBe(o.stari)
      const rez = rezultat(o)
      expect(rez.ishod).toBe('vracanje-palo'); expect(rez.izlaz).toBe(21)
    } finally { ugasi(o); rmSync(o.k, { recursive: true, force: true }) }
  }, 90_000)

  test('druga baza: baza se NE vraća automatski — samo gotova naredba; izlaz 21', async () => {
    const o = okruzje('vrati-baza')
    try {
      await cekajHttp(o)
      const druga = join(o.k, 'prazna.db'); const d = new Database(druga); d.exec('create table tasks (id text)'); d.close()
      writeFileSync(join(o.k, 'baza.txt'), druga)
      const r = pokreni(o, ['--bundle', o.bundle, '--grana', 'main', '--vrati-na-pad'])
      expect(r.kod, r.izlaz).toBe(21)
      expect(r.izlaz).toContain('baza se ne vraća automatski')
      expect(r.izlaz).toMatch(/cp .*backup\/nadogradnja\/.*regoc\.db/)
      const db = new Database(o.db, { readonly: true }); expect((db.query('select count(*) n from tasks').get() as any).n).toBe(3); db.close()
      const pr = new Database(druga, { readonly: true }); expect((pr.query('select count(*) n from tasks').get() as any).n).toBe(0); pr.close()
    } finally { ugasi(o); rmSync(o.k, { recursive: true, force: true }) }
  }, 90_000)

  test('bez zastavice: isti pad ostaje izlaz 1 / 17, HEAD na novom commitu', async () => {
    const o = okruzje('bez-zastavice')
    try {
      await cekajHttp(o)
      const r = pokreni(o, ['--bundle', o.bundle, '--grana', 'main', '--bootcheck', samoStara(o)])
      expect(r.kod, r.izlaz).toBe(1)
      expect(r.izlaz).toContain('CVOR PAD')
      expect(r.izlaz).not.toContain('VRAC')
      expect(o.g(o.cvor, 'rev-parse', 'HEAD')).toBe(o.novi)
      expect(koraci(o).map(k => k.korak).at(-1)).toBe('N8-provjere')
    } finally { ugasi(o); rmSync(o.k, { recursive: true, force: true }) }
    const p = okruzje('bez-zastavice-17')
    try {
      await cekajHttp(p)
      writeFileSync(join(p.k, 'padni17'), '1')
      const r = pokreni(p, ['--bundle', p.bundle, '--grana', 'main'])
      expect(r.kod, r.izlaz).toBe(17)
      expect(p.g(p.cvor, 'rev-parse', 'HEAD')).toBe(p.novi)
    } finally { ugasi(p); rmSync(p.k, { recursive: true, force: true }) }
  }, 200_000)

  test('--help opisuje opciju', () => {
    const r = Bun.spawnSync(['bash', join(KORIJEN, 'scripts', 'nadogradi.sh'), '--help'])
    expect(r.stdout.toString()).toContain('--vrati-na-pad')
  })
})
