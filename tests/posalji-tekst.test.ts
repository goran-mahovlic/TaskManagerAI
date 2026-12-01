// TASK-6308: dojava alata čvora (restart_kad_mirno.sh) — tekst u chat čvora tokenom OVE instalacije.
// Prije: alat je zvao ~/.claude/regoc/tools/telegram/tg_send.py, koji na čvoru ne postoji
// (node-A 23.11.2026.: „can't open file … tg_send.py”), pa je svaka dojava tiho pala.
// Ispit ne šalje ništa: samo --suho i odbijanja (Bot API se ne dira).
import { describe, test, expect } from 'bun:test'
import { mkdtempSync, writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'

const PAKET = join(import.meta.dir, '..')
const SKRIPTA = join(PAKET, 'scripts', 'posalji-tekst.ts')
const TMP = join(process.env.HOME || '/tmp', '.tmp')

function konfig(chatId: string) {
  mkdirSync(TMP, { recursive: true })
  const d = mkdtempSync(join(TMP, 'posalji-tekst-'))
  const p = join(d, 'telegram.json')
  writeFileSync(p, JSON.stringify({ chatId, botTokenEnv: 'ISPIT_BOT_TOKEN' }), { mode: 0o600 })
  return p
}

function pokreni(args: string[], env: Record<string, string>) {
  const r = Bun.spawnSync(['bun', SKRIPTA, ...args], {
    cwd: PAKET, env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '', ...env },
    stdout: 'pipe', stderr: 'pipe',
  })
  return { kod: r.exitCode, izlaz: r.stdout.toString() + r.stderr.toString() }
}

describe('scripts/posalji-tekst.ts (TASK-6308)', () => {
  test('bez --tekst → uporaba, izlaz 1', () => {
    const r = pokreni([], { TM_TELEGRAM_CONFIG: konfig('-100') })
    expect(r.kod).toBe(1)
    expect(r.izlaz).toContain('uporaba')
  })

  test('--suho: chat iz postavki čvora (zadani chatId) + token postoji → izlaz 0, ništa poslano', () => {
    const r = pokreni(['--tekst', 'proba', '--suho'], { TM_TELEGRAM_CONFIG: konfig('-100777'), ISPIT_BOT_TOKEN: '1:x' })
    expect(r.kod).toBe(0)
    expect(r.izlaz).toContain('✓ suho')
    expect(r.izlaz).toContain('-100777')
    expect(r.izlaz).not.toContain('1:x')          // token se nikad ne ispisuje
  })

  test('chat koji nije u postavkama → odbijeno, izlaz 1', () => {
    const r = pokreni(['--tekst', 'proba', '--chat', '-999', '--suho'], { TM_TELEGRAM_CONFIG: konfig('-100777'), ISPIT_BOT_TOKEN: '1:x' })
    expect(r.kod).toBe(1)
    expect(r.izlaz).toContain('nije u postavkama')
  })

  test('nema tokena → izlaz 1 s razlogom', () => {
    const r = pokreni(['--tekst', 'proba', '--suho'], { TM_TELEGRAM_CONFIG: konfig('-100777') })
    expect(r.kod).toBe(1)
    expect(r.izlaz).toContain('nema bot tokena')
  })
})
