/**
 * TASK-5361 — dvije zadnje ovisnosti paketa o datotekama glavnog sustava (nalaz TASK-5359).
 *
 * 1) Pometnja dojava (ReportBackSweepLive) čitala je token bota iz stare
 *    datoteke glavnog sustava; na čvoru bez nje slanje je tiho vraćalo false.
 *    Sad token daje postavka paketa (TelegramConfig + spremište tajni), stara datoteka
 *    je samo zadnji pokušaj.
 * 2) `znanje-cvora.ts` je mogućnost `rag` pitao PAI vještinu `rag-gate.ts`
 *    (izvan paketa). Sad pita memory-config paketa izravno.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { reportBackToken } from '../src/core/ReportBackSweepLive'
import { ragMogucnost } from '../scripts/znanje-cvora'

const dirs: string[] = []
function tmp(): string {
  const d = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'pbgs-'))
  dirs.push(d)
  return d
}
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }) })

const IME = 'TM_TEST_RB_TOKEN_5361'
const TAJNE = 'tajne.env'

describe('report-back token bez datoteke glavnog sustava', () => {
  test('token iz postavke paketa (ime u JSON-u, vrijednost u spremištu tajni)', () => {
    const d = tmp()
    writeFileSync(join(d, 'telegram.json'), JSON.stringify({ botTokenEnv: IME }))
    writeFileSync(join(d, TAJNE), `${IME}='111:paket'\n`)
    expect(reportBackToken({
      configPath: join(d, 'telegram.json'), credPath: join(d, TAJNE),
      legacyPath: join(d, 'nema', 'telegram.json'),
    })).toBe('111:paket')
  })

  test('paket bez tokena i bez stare datoteke → null (čvor bez glavnog sustava)', () => {
    const d = tmp()
    expect(reportBackToken({
      configPath: join(d, 'nema.json'), credPath: join(d, 'nema.env'),
      legacyPath: join(d, 'nema', 'telegram.json'),
    })).toBeNull()
  })

  test('paketni token ima prednost pred starom datotekom', () => {
    const d = tmp()
    writeFileSync(join(d, 'telegram.json'), JSON.stringify({ botTokenEnv: IME }))
    writeFileSync(join(d, TAJNE), `${IME}='111:paket'\n`)
    writeFileSync(join(d, 'stara.json'), JSON.stringify({ botToken: '222:stara' }))
    expect(reportBackToken({
      configPath: join(d, 'telegram.json'), credPath: join(d, TAJNE), legacyPath: join(d, 'stara.json'),
    })).toBe('111:paket')
  })

  test('stara datoteka samo kao zadnji pokušaj', () => {
    const d = tmp()
    writeFileSync(join(d, 'stara.json'), JSON.stringify({ botToken: '222:stara' }))
    expect(reportBackToken({
      configPath: join(d, 'nema.json'), credPath: join(d, 'nema.env'), legacyPath: join(d, 'stara.json'),
    })).toBe('222:stara')
  })

  test('izvor čita postavku paketa', () => {
    const izvor = readFileSync(join(import.meta.dir, '..', 'src', 'core', 'ReportBackSweepLive.ts'), 'utf-8')
    expect(izvor).toContain('loadTelegramConfig')
  })
})

describe('znanje-cvora: mogućnost rag iz memory-config paketa', () => {
  const stari = { ...process.env }
  afterEach(() => {
    for (const k of ['REGOC_MEMORY_CONFIG', 'REGOC_RAG_ENABLED']) {
      if (stari[k] === undefined) delete process.env[k]; else process.env[k] = stari[k]
    }
  })

  test('rag.enabled=true u memory-config → rag', () => {
    const d = tmp()
    writeFileSync(join(d, 'memory-config.json'), JSON.stringify({ rag: { enabled: true } }))
    process.env.REGOC_MEMORY_CONFIG = join(d, 'memory-config.json')
    delete process.env.REGOC_RAG_ENABLED
    expect(ragMogucnost({})).toBe(true)
  })

  test('rag.enabled=false i bez TM_CHROMA_HOST → nema rag-a', () => {
    const d = tmp()
    writeFileSync(join(d, 'memory-config.json'), JSON.stringify({ rag: { enabled: false } }))
    process.env.REGOC_MEMORY_CONFIG = join(d, 'memory-config.json')
    delete process.env.REGOC_RAG_ENABLED
    expect(ragMogucnost({})).toBe(false)
  })

  test('TM_CHROMA_HOST instance i dalje uključuje rag', () => {
    const d = tmp()
    process.env.REGOC_MEMORY_CONFIG = join(d, 'nema.json')
    delete process.env.REGOC_RAG_ENABLED
    expect(ragMogucnost({ TM_CHROMA_HOST: 'chroma.example' })).toBe(true)
  })

  test('izvor ne ovisi o PAI vještini rag-gate.ts', () => {
    const izvor = readFileSync(join(import.meta.dir, '..', 'scripts', 'znanje-cvora.ts'), 'utf-8')
    expect(izvor).not.toContain('rag-gate')
    expect(izvor).not.toMatch(/'skills'/)
  })
})
