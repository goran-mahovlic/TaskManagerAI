/**
 * TASK-066: dojava potrošnje (`session_usage.py --hook stop`) ide u chat kroz izlazni pretinac
 * ploče, a sesija → chat čita se iz `razgovor/sesije.json` (stari `chat_sessions.json` je rezerva).
 * Najviše jedna dojava po potezu; nemapirane (agentske) sesije ostaju SKIP.
 */
import { describe, expect, test, afterAll } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import os from 'os'
import { IzlazniPretinac } from '../src/razgovor/IzlazniPretinac'

const privremene: string[] = []
function privremenaMapa(): string { const d = mkdtempSync(join(os.tmpdir(), 'tm-su-dojava-')); privremene.push(d); return d }
afterAll(() => { for (const d of privremene) rmSync(d, { recursive: true, force: true }) })

const SKRIPTA = join(import.meta.dir, '..', 'tools', 'session_usage.py')
const TEKST = '📊 Sesija (5h): 41% · Tjedan (7d): 12% · reset sesije za 2h 3min'

/** Pozove `send_telegram` iz skripte pod `TM_HOME=home` (bez mreže, bez tokena). */
function posalji(home: string, sessionId: string, potez = '', env: Record<string, string> = {}): void {
  const kod = [
    'import importlib.util, sys',
    `spec = importlib.util.spec_from_file_location("su", ${JSON.stringify(SKRIPTA)})`,
    'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
    'm.send_telegram(sys.argv[1], sys.argv[2], sys.argv[3])',
  ].join('\n')
  const r = Bun.spawnSync(['python3', '-c', kod, TEKST, sessionId, potez], {
    env: { PATH: process.env.PATH ?? '', HOME: '/nepostojeci', TM_HOME: home, ...env },
  })
  if (r.exitCode !== 0) throw new Error(r.stderr.toString())
}

function pripremi(): { home: string; pretinac: string } {
  const home = privremenaMapa()
  const razgovor = join(home, 'data', 'razgovor')
  mkdirSync(razgovor, { recursive: true })
  writeFileSync(join(razgovor, 'sesije.json'), JSON.stringify({
    'telegram:-1001234567890': { sessionId: 'ses-grupa', zadnjiMs: 1, teme: [] },
    'konzola:lokalno': { sessionId: 'ses-konzola', zadnjiMs: 1, teme: [] },
  }))
  return { home, pretinac: join(razgovor, 'izlazni_pretinac') }
}

const stavke = (dir: string) => existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')) : []
const log = (home: string) => readFileSync(join(home, 'data', 'session_usage.telegram.log'), 'utf8')

describe('session_usage — dojava kroz izlazni pretinac ploče', () => {
  test('sesija iz razgovor/sesije.json → jedna stavka u pretincu, log OK', () => {
    const { home, pretinac } = pripremi()
    posalji(home, 'ses-grupa', 'potez-1')
    const imena = stavke(pretinac)
    expect(imena.length).toBe(1)
    const s = JSON.parse(readFileSync(join(pretinac, imena[0]!), 'utf8'))
    expect(s.chatId).toBe('-1001234567890')
    expect(s.tekst).toBe(TEKST)
    expect(s.pokusaji).toBe(0)
    expect(s.sljedeciPokusaj).toBeLessThanOrEqual(Date.now())
    expect(log(home)).toContain('OK chat=-1001234567890 :: predano izlaznom pretincu')
    expect(log(home)).not.toContain('TM_TELEGRAM_SEND')
  })

  test('pretinac ploče stavku isporučuje u chat (isti oblik kao IzlazniPretinac)', async () => {
    const { home, pretinac } = pripremi()
    posalji(home, 'ses-grupa', 'potez-1')
    const poslano: [string, string][] = []
    const p = new IzlazniPretinac({ dir: pretinac })
    const r = await p.obradi(async (c, t) => { poslano.push([c, t]); return true }, async () => true)
    expect(r.poslano).toBe(1)
    expect(poslano).toEqual([['-1001234567890', TEKST]])
    expect(stavke(pretinac).length).toBe(0)
  })

  test('najviše jedna dojava po potezu (isti potez i rafal bez oznake poteza)', () => {
    const { home, pretinac } = pripremi()
    posalji(home, 'ses-grupa', 'potez-1')
    posalji(home, 'ses-grupa', 'potez-1')
    posalji(home, 'ses-grupa', '')
    expect(stavke(pretinac).length).toBe(1)
    expect(log(home)).toContain('SKIP chat=-1001234567890 (dojava za ovaj potez je već poslana)')
    // novi potez nakon razmaka prolazi
    posalji(home, 'ses-grupa', 'potez-2', { TM_SESSION_USAGE_RAZMAK_S: '0' })
    expect(stavke(pretinac).length).toBe(2)
  })

  test('agentska (nemapirana) sesija i ne-telegram kanal ostaju SKIP', () => {
    const { home, pretinac } = pripremi()
    posalji(home, 'agent-sesija', 'p')
    posalji(home, 'ses-konzola', 'p')
    posalji(home, '', 'p')
    expect(stavke(pretinac).length).toBe(0)
    expect(log(home)).toContain('SKIP session=agent-sesija (nije mapirana na chat)')
    expect(log(home)).toContain('SKIP session=ses-konzola kanal=konzola')
  })

  test('stari chat_sessions.json je rezerva kad sesije.json ne zna sesiju', () => {
    const { home, pretinac } = pripremi()
    writeFileSync(join(home, 'data', 'chat_sessions.json'), JSON.stringify({ '-100777': { sessionId: 'ses-stara' } }))
    posalji(home, 'ses-stara', 'p')
    const imena = stavke(pretinac)
    expect(imena.length).toBe(1)
    expect(JSON.parse(readFileSync(join(pretinac, imena[0]!), 'utf8')).chatId).toBe('-100777')
  })

  test('--hook stop: oznaka poteza iz transkripta (rezultat alata ne otvara novi potez)', () => {
    const { home } = pripremi()
    const tr = join(home, 't.jsonl')
    writeFileSync(tr, [
      JSON.stringify({ type: 'user', uuid: 'u-1', message: { content: 'pitanje' } }),
      JSON.stringify({ type: 'assistant', uuid: 'a-1', message: { content: [] } }),
      JSON.stringify({ type: 'user', uuid: 'u-2', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    ].join('\n') + '\n')
    const kod = [
      'import importlib.util',
      `spec = importlib.util.spec_from_file_location("su", ${JSON.stringify(SKRIPTA)})`,
      'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
      `print(m._potez_iz_transkripta(${JSON.stringify(tr)}) + "|" + m._potez_iz_transkripta("/nema"))`,
    ].join('\n')
    const r = Bun.spawnSync(['python3', '-c', kod], { env: { PATH: process.env.PATH ?? '', TM_HOME: home } })
    expect(r.stdout.toString().trim()).toBe('u-1|')
  })

  test('TASK-077: --hook stop iz razgovora — oznaka poteza iz stdina, poruka sa satom reseta i tjednom', () => {
    const { home, pretinac } = pripremi()
    // probe bez mreže: podmetnuti rate-limit headeri (5h reset 18:00 UTC = 19:00 Zagreb, 7d 5. 11. 08:00 UTC)
    const kod = [
      'import importlib.util, sys',
      `spec = importlib.util.spec_from_file_location("su", ${JSON.stringify(SKRIPTA)})`,
      'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
      'm.probe_with_reload = lambda: {"anthropic-ratelimit-unified-5h-utilization": "0.41", "anthropic-ratelimit-unified-7d-utilization": "0.12",',
      '  "anthropic-ratelimit-unified-5h-reset": "1793469600", "anthropic-ratelimit-unified-7d-reset": "1793865600"}',
      'sys.argv = ["session_usage.py", "--hook", "stop"]',
      'm.main()',
    ].join('\n')
    const pokreni = () => Bun.spawnSync(['python3', '-c', kod], {
      env: { PATH: process.env.PATH ?? '', HOME: '/nepostojeci', TM_HOME: home },
      stdin: new TextEncoder().encode(JSON.stringify({ session_id: 'ses-grupa', potez: '4711' })),
    })
    expect(pokreni().exitCode).toBe(0)
    expect(pokreni().exitCode).toBe(0)            // isti potez drugi put → SKIP
    const imena = stavke(pretinac)
    expect(imena.length).toBe(1)
    const tekst = JSON.parse(readFileSync(join(pretinac, imena[0]!), 'utf8')).tekst as string
    expect(tekst).toMatch(/^📊 Sesija \(5h\): 41%, reset u 19:00 \(.+\) · Tjedan \(7d\): 12%, reset 5\. 11\. 09:00$/)
    expect(log(home)).toContain('OK chat=-1001234567890')
    expect(log(home)).toContain('SKIP chat=-1001234567890 (dojava za ovaj potez je već poslana)')
    expect(JSON.parse(readFileSync(join(home, 'data', 'session_usage.telegram.state.json'), 'utf8'))['telegram:-1001234567890'].potez).toBe('4711')
  })
})

describe('TASK-077 — dojaviPotrosnjuSesije (ploča pokreće --hook stop)', () => {
  test('pokrene skriptu s --hook stop, session_id i potezom na stdinu i mapama razgovora; ne čeka', async () => {
    const { dojaviPotrosnjuSesije } = await import('../src/SessionUsage')
    const d = privremenaMapa()
    const izlaz = join(d, 'poziv.json')
    const skripta = join(d, 'lazna.py')
    writeFileSync(skripta, [
      'import json, os, sys',
      `json.dump({"argv": sys.argv[1:], "stdin": json.loads(sys.stdin.read()), "sesije": os.environ.get("TM_RAZGOVOR_SESIJE"),`,
      `  "pretinac": os.environ.get("TM_IZLAZNI_PRETINAC"), "tm_home": os.environ.get("TM_HOME")}, open(${JSON.stringify(izlaz)}, "w"))`,
    ].join('\n'))
    const t = Date.now()
    dojaviPotrosnjuSesije({ sessionId: 'ses-grupa', potez: '4711', dataDir: join(d, 'data') },
      { skripta, env: { PATH: process.env.PATH, HOME: d, TM_HOME: d } })
    expect(Date.now() - t).toBeLessThan(200)
    for (let i = 0; i < 100 && !existsSync(izlaz); i++) await new Promise(r => setTimeout(r, 50))
    expect(JSON.parse(readFileSync(izlaz, 'utf8'))).toEqual({
      argv: ['--hook', 'stop'], stdin: { session_id: 'ses-grupa', potez: '4711' },
      sesije: join(d, 'data', 'razgovor', 'sesije.json'), pretinac: join(d, 'data', 'razgovor', 'izlazni_pretinac'), tm_home: d,
    })
  })

  test('skripta koja visi se ubija nakon roka i javlja u log', async () => {
    const { dojaviPotrosnjuSesije } = await import('../src/SessionUsage')
    const d = privremenaMapa()
    const skripta = join(d, 'visi.py')
    writeFileSync(skripta, 'import time\ntime.sleep(30)\n')
    const log: string[] = []
    dojaviPotrosnjuSesije({ sessionId: 's', potez: 'p', dataDir: d }, { skripta, rokMs: 100, env: { PATH: process.env.PATH, HOME: d }, log: r => log.push(r) })
    for (let i = 0; i < 60 && !log.length; i++) await new Promise(r => setTimeout(r, 50))
    expect(log[0]).toContain('session_usage.py exit')
  })
})
