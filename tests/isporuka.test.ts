/**
 * Isporuka datoteke (pdf, mp3, xlsx…) — kritičar i git-commit-gate (TASK-5366, nalaz TASK-5360).
 *
 * Regresija koju čuvaju (izmjereno na čvoru, data/critic_gate.jsonl od 2026-10-07T10:00Z):
 * 25 od 26 presuda UNVERIFIABLE s `checks=0` — „izmijenjene datoteke nisu kod ni test ni
 * dokument". Kritičar je znao samo kod/JSON/dokument, a isporuke čvora su PDF, mp3 i xlsx u
 * radnoj mapi zadatka i u privitcima — izvan nadziranog stabla. Istodobno je
 * git-commit-gate zatvarao takve zadatke kao `no_commit`, pa je agent radio `git init` u
 * radnoj mapi da prođe vratar. Testovi drže:
 *   (a) ispravna isporuka prolazi, prazna / s krivim potpisom pada — svaka na SVOM razlogu,
 *   (b) kritičar nalazi isporuku izvan nadziranog stabla (mapa zadatka, put iz izvještaja)
 *       i daje PASS s checks ≥ 1,
 *   (c) put iz izvještaja izvan dopuštenih korijena se NE gleda (izvještaj nije dokaz),
 *   (d) git-commit-gate prihvaća `ISPORUKA: <put>` kad datoteka postoji, a odbija kad ne.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, symlinkSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  DEFAULT_ISPORUKA_EKSTENZIJE,
  jeIsporuka,
  provjeriPotpis,
  provjeriIsporuku,
  izvuciOznakeIsporuke,
  izvuciPutoveIsporuka,
  unutarKorijena,
  nadjiIsporuke,
} from '../src/core/Isporuka'
import {
  DEFAULT_CRITIC_CONFIG,
  critiqueSpawn,
  planChecks,
  type CriticConfig,
} from '../src/core/CriticGate'
import { evaluateCommitClosure, formatCommitHint } from '../src/core/GitCommitGate'

let dir = ''
let paket = ''
let tmpBaza = ''
let privitci = ''

// Najmanji ispravni PDF (jedna prazna stranica) — dovoljan za potpis i za pdftotext.
const MINI_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'

function upisi(p: string, sadrzaj: string | Uint8Array, mtimeMs?: number): string {
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, sadrzaj)
  if (mtimeMs !== undefined) utimesSync(p, mtimeMs / 1000, mtimeMs / 1000)
  return p
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'isporuka-'))
  paket = join(dir, 'paket')
  tmpBaza = join(dir, 'app-tmp')
  privitci = join(dir, 'privitci')
  mkdirSync(paket, { recursive: true })
  mkdirSync(tmpBaza, { recursive: true })
  mkdirSync(privitci, { recursive: true })
})
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

function cfg(over: Partial<CriticConfig> = {}): CriticConfig {
  return {
    ...DEFAULT_CRITIC_CONFIG,
    watchRoots: [paket],
    isporukaKorijeni: [tmpBaza, privitci],
    isporukaTmpBaza: tmpBaza,
    opsegMode: 'off',
    ...over,
  }
}

describe('(a) provjera jedne isporuke', () => {
  test('popis ekstenzija pokriva pdf, mp3 i xlsx', () => {
    for (const e of ['.pdf', '.mp3', '.xlsx']) expect(DEFAULT_ISPORUKA_EKSTENZIJE).toContain(e)
    expect(jeIsporuka('/x/izvj.PDF')).toBe(true)
    expect(jeIsporuka('/x/kod.ts')).toBe(false)
  })

  test('ispravan PDF prolazi potpis', () => {
    const p = upisi(join(dir, 'a', 'ok.pdf'), MINI_PDF)
    expect(provjeriPotpis(p).ok).toBe(true)
  })

  test('HTML preimenovan u .pdf pada na potpisu', () => {
    const p = upisi(join(dir, 'a', 'lazni.pdf'), '<html>nije pdf</html>')
    const r = provjeriPotpis(p)
    expect(r.ok).toBe(false)
    expect(r.razlog).toContain('potpis')
  })

  test('prazna datoteka pada kao prazna, ne kao kriv potpis', () => {
    const p = upisi(join(dir, 'a', 'prazno.mp3'), '')
    const out = provjeriIsporuku(p)
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toContain('prazn')
  })

  test('nepostojeća datoteka pada', () => {
    const out = provjeriIsporuku(join(dir, 'a', 'nema.xlsx'))
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toContain('ne postoji')
  })

  test('xlsx bez [Content_Types].xml pada (zip nije Office dokument)', () => {
    const p = upisi(join(dir, 'a', 'kriv.xlsx'), new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6]))
    const out = provjeriIsporuku(p, { alati: { pdftotext: false, ffprobe: false } })
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toContain('Content_Types')
  })

  test('xlsx s [Content_Types].xml prolazi', () => {
    const tijelo = new TextEncoder().encode('PK\x03\x04....[Content_Types].xml....xl/workbook.xml')
    const p = upisi(join(dir, 'a', 'ok.xlsx'), tijelo)
    const out = provjeriIsporuku(p, { alati: { pdftotext: false, ffprobe: false } })
    expect(out.exitCode).toBe(0)
  })

  test('bez pdftotext/ffprobe provjera ostaje na potpisu i to KAŽE', () => {
    const p = upisi(join(dir, 'a', 'ok2.pdf'), MINI_PDF)
    const out = provjeriIsporuku(p, { alati: { pdftotext: false, ffprobe: false } })
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain('pdftotext nije dostupan')
  })

  test('pdftotext koji pada obara isporuku', () => {
    const p = upisi(join(dir, 'a', 'ok3.pdf'), MINI_PDF)
    const out = provjeriIsporuku(p, {
      alati: { pdftotext: true, ffprobe: false },
      pokreni: () => ({ status: 1, stdout: '', stderr: 'Syntax Error: Couldn\'t read xref table' }),
    })
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toContain('pdftotext')
  })

  test('ffprobe s trajanjem 0 obara audio', () => {
    const p = upisi(join(dir, 'a', 'tisina.mp3'), new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb]))
    const out = provjeriIsporuku(p, {
      alati: { pdftotext: false, ffprobe: true },
      pokreni: () => ({ status: 0, stdout: '0.000000\n', stderr: '' }),
    })
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toContain('trajanje')
  })

  test('ffprobe s trajanjem > 0 propušta audio', () => {
    const p = upisi(join(dir, 'a', 'glas.mp3'), new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb]))
    const out = provjeriIsporuku(p, {
      alati: { pdftotext: false, ffprobe: true },
      pokreni: () => ({ status: 0, stdout: '12.48\n', stderr: '' }),
    })
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain('12.48')
  })
})

describe('(c) putovi iz izvještaja', () => {
  test('oznaka ISPORUKA: i goli putovi se izvlače', () => {
    const t = 'Gotovo.\nISPORUKA: /srv/tm/tmp/TASK-1/izvj.pdf\n[[SEND_DOC: ~/.taskmanager/privitci/-5/a.xlsx]] i kod.ts'
    expect(izvuciOznakeIsporuke(t)).toEqual(['/srv/tm/tmp/TASK-1/izvj.pdf'])
    const svi = izvuciPutoveIsporuka(t)
    expect(svi).toContain('/srv/tm/tmp/TASK-1/izvj.pdf')
    expect(svi.some((p) => p.endsWith('/.taskmanager/privitci/-5/a.xlsx'))).toBe(true)
    expect(svi.some((p) => p.endsWith('kod.ts'))).toBe(false)
  })

  test('put izvan korijena (ili s ../ bijegom) se odbija', () => {
    expect(unutarKorijena(join(tmpBaza, 'T', 'a.pdf'), [tmpBaza])).toBe(true)
    expect(unutarKorijena('/etc/passwd.pdf', [tmpBaza])).toBe(false)
    expect(unutarKorijena(join(tmpBaza, '..', 'izvan.pdf'), [tmpBaza])).toBe(false)
  })
})

describe('(b) kritičar daje PASS s checks ≥ 1 za isporuku izvan nadziranog stabla', () => {
  test('PDF u mapi zadatka (<tmpBaza>/<zadatak>/) — bez spomena u izvještaju', () => {
    const since = Date.now() - 1000
    upisi(join(tmpBaza, 'TASK-9001', 'izvjestaj.pdf'), MINI_PDF)
    const c = cfg()
    const o = critiqueSpawn({ taskId: 'TASK-9001', agentId: 'jelena', sinceMs: since, resultText: 'gotovo' }, c)
    expect(o.verdict.status).toBe('pass')
    expect(o.verdict.checks.length).toBeGreaterThanOrEqual(1)
    expect(o.verdict.checks.some((x) => x.kind === 'isporuka')).toBe(true)
    expect(o.verdict.reason).toContain('izvjestaj.pdf')
  })

  test('xlsx u privitcima, spomenut u izvještaju', () => {
    const since = Date.now() - 1000
    const p = upisi(join(privitci, '-5112345678', 'pinout.xlsx'),
      new TextEncoder().encode('PK\x03\x04..[Content_Types].xml..'))
    const o = critiqueSpawn({ taskId: 'TASK-9002', agentId: 'jelena', sinceMs: since, resultText: `xlsx: ${p}` }, c0())
    expect(o.verdict.status).toBe('pass')
    expect(o.verdict.checks.filter((x) => x.kind === 'isporuka').map((x) => x.target)).toEqual([p])
  })

  test('stara isporuka (prije starta spawna) se ne pripisuje ovom spawnu', () => {
    const since = Date.now()
    upisi(join(tmpBaza, 'TASK-9003', 'staro.pdf'), MINI_PDF, since - 3_600_000)
    const found = nadjiIsporuke({ taskId: 'TASK-9003', sinceMs: since, resultText: '' }, cfg())
    expect(found).toEqual([])
  })

  test('put iz izvještaja izvan dopuštenih korijena se ne provjerava', () => {
    const since = Date.now() - 1000
    const p = upisi(join(dir, 'izvan', 'tajno.pdf'), MINI_PDF)
    const found = nadjiIsporuke({ taskId: 'TASK-9004', sinceMs: since, resultText: `vidi ${p}` }, cfg())
    expect(found).toEqual([])
  })

  test('lažni PDF obara sud (fail, s potpisom kvara)', () => {
    const since = Date.now() - 1000
    upisi(join(tmpBaza, 'TASK-9005', 'lazni.pdf'), '<html>')
    const o = critiqueSpawn({ taskId: 'TASK-9005', agentId: 'jelena', sinceMs: since }, cfg())
    expect(o.verdict.status).toBe('fail')
    expect(o.verdict.signatures[0]).toStartWith('isporuka:')
  })

  test('isporukaMode=off vraća staro ponašanje (nema isporuka-provjere)', () => {
    const plan = planChecks([{ path: join(paket, 'x.pdf'), mtimeMs: Date.now(), sizeBytes: 10 }], cfg({ isporukaMode: 'off' }))
    expect(plan).toEqual([])
  })

  test('isporuka u nadziranom stablu se planira iz obične pretrage', () => {
    const plan = planChecks([{ path: join(paket, 'x.pdf'), mtimeMs: Date.now(), sizeBytes: 10 }], cfg())
    expect(plan.map((p) => p.kind)).toEqual(['isporuka'])
  })
})

function c0(): CriticConfig { return cfg() }

describe('(d) git-commit-gate prihvaća oznaku isporuke', () => {
  const lanac = ['lanac']
  const korijeni = () => [tmpBaza, privitci]

  test('ISPORUKA: <postojeća datoteka> → accept has_deliverable', () => {
    const p = upisi(join(tmpBaza, 'TASK-9010', 'audio.mp3'), new Uint8Array([0x49, 0x44, 0x33, 4, 0]))
    const v = evaluateCommitClosure({ taskId: 'TASK-9010', tags: lanac, resultSummary: `Gotovo.\nISPORUKA: ${p}`, isporukaKorijeni: korijeni() })
    expect(v.accept).toBe(true)
    expect(v.code).toBe('has_deliverable')
    expect(v.reason).toContain('audio.mp3')
  })

  test('ISPORUKA: na nepostojeću datoteku → no_commit uz razlog', () => {
    const v = evaluateCommitClosure({ taskId: 'TASK-9011', tags: lanac, resultSummary: `ISPORUKA: ${join(tmpBaza, 'nema.pdf')}`, isporukaKorijeni: korijeni() })
    expect(v.accept).toBe(false)
    expect(v.code).toBe('no_commit')
    expect(v.reason).toContain('ne postoji')
  })

  test('ISPORUKA: na kod (.ts) nije isporuka datoteke — commit se i dalje traži', () => {
    const p = upisi(join(tmpBaza, 'TASK-9012', 'x.ts'), 'export {}')
    const v = evaluateCommitClosure({ taskId: 'TASK-9012', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni() })
    expect(v.accept).toBe(false)
  })

  test('ISPORUKA: na ispravnu datoteku IZVAN dopuštenih korijena → no_commit (izvještaj nije dokaz)', () => {
    const p = upisi(join(dir, 'tudje', 'prirucnik.pdf'), MINI_PDF)
    const v = evaluateCommitClosure({ taskId: 'TASK-9014', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni() })
    expect(v.accept).toBe(false)
    expect(v.code).toBe('no_commit')
    expect(v.reason).toContain('izvan dopuštenih korijena')
    expect(v.reason).not.toContain(dir)
  })

  test('commit i dalje ima prednost', () => {
    const v = evaluateCommitClosure({ taskId: 'TASK-9013', tags: lanac, resultSummary: 'commit a1b2c3d4' })
    expect(v.code).toBe('has_commit')
  })

  test('uputa vratara spominje oznaku ISPORUKA umjesto git init', () => {
    expect(formatCommitHint('TASK-1')).toContain('ISPORUKA:')
  })
})

describe('(e) zadani korijeni iz rasporeda paketa (ADR-0001 §8)', () => {
  test('zadana postavka ne nosi raspored mapa jednog stroja', () => {
    expect(DEFAULT_CRITIC_CONFIG.isporukaTmpBaza).toBe('')
    expect(DEFAULT_CRITIC_CONFIG.isporukaKorijeni).toEqual([])
  })

  test('prazna baza i korijeni → TM_TMP_ROOT paketa (mapa zadatka i put iz izvještaja)', () => {
    const tmpPaketa = join(dir, 'tm-tmp')
    const stari = process.env.TM_TMP_ROOT
    process.env.TM_TMP_ROOT = tmpPaketa
    try {
      const uMapi = upisi(join(tmpPaketa, 'TASK-77', 'izvj.pdf'), MINI_PDF)
      const spomenut = upisi(join(tmpPaketa, 'drugo', 'zvuk.mp3'), 'ID3xxxx')
      const izvan = upisi(join(dir, 'izvan', 'b.pdf'), MINI_PDF)
      const nadjene = nadjiIsporuke(
        { taskId: 'TASK-77', sinceMs: 0, resultText: `ISPORUKA: ${spomenut}\nISPORUKA: ${izvan}` },
        { ...DEFAULT_CRITIC_CONFIG, isporukaTmpBaza: '', isporukaKorijeni: [] },
      ).map((f) => f.path)
      expect(nadjene).toContain(uMapi)
      expect(nadjene).toContain(spomenut)
      expect(nadjene).not.toContain(izvan)
    } finally {
      if (stari === undefined) delete process.env.TM_TMP_ROOT; else process.env.TM_TMP_ROOT = stari
    }
  })
})

// TASK-5785 (sigurnosni pregled TASK-5777): korijeni isporuke su ZAJEDNIČKI, pa vratar koji
// gleda samo „unutar korijena" pušta isporuku DRUGOG zadatka. Isporuka mora biti vezana uz
// zadatak: u njegovoj mapi (`…/TASK-id/` ili `…/TASK-id_ime/`) ili, u zajedničkom dijelu
// korijena, mijenjana nakon starta zadatka. Tuđa mapa zadatka ne vrijedi ni kad je svježa.
describe('(f) isporuka vezana uz zadatak (TASK-5785)', () => {
  const lanac = ['lanac']
  const korijeni = () => [tmpBaza, privitci]
  const sad = () => Date.now()

  test('tuđa SVJEŽA isporuka u zajedničkom korijenu (mapa drugog zadatka) → no_commit', () => {
    const since = sad() - 60_000
    const p = upisi(join(tmpBaza, 'zadaci', 'TASK-9101_tudji', 'izvjestaj.pdf'), MINI_PDF)
    const v = evaluateCommitClosure({ taskId: 'TASK-9100', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni(), sinceMs: since })
    expect(v.accept).toBe(false)
    expect(v.code).toBe('no_commit')
    expect(v.reason).toContain('drugom zadatku')
    expect(v.reason).not.toContain(tmpBaza)
  })

  test('stara datoteka u zajedničkom dijelu korijena (prije starta zadatka) → no_commit', () => {
    const since = sad()
    const p = upisi(join(privitci, '-5112345678', 'stari.pdf'), MINI_PDF, since - 3_600_000)
    const v = evaluateCommitClosure({ taskId: 'TASK-9102', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni(), sinceMs: since })
    expect(v.accept).toBe(false)
    expect(v.code).toBe('no_commit')
    expect(v.reason).toContain('starija od starta zadatka')
  })

  test('zajednički dio korijena bez poznatog starta zadatka → no_commit (nije vezana)', () => {
    const p = upisi(join(privitci, '-5112345678', 'bez-starta.pdf'), MINI_PDF)
    const v = evaluateCommitClosure({ taskId: 'TASK-9103', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni() })
    expect(v.accept).toBe(false)
    expect(v.reason).toContain('nije vezana uz zadatak')
  })

  test('svježa datoteka u zajedničkom dijelu korijena (mtime ≥ start) → has_deliverable', () => {
    const since = sad() - 60_000
    const p = upisi(join(privitci, '-5112345678', 'svjez.pdf'), MINI_PDF)
    const v = evaluateCommitClosure({ taskId: 'TASK-9104', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni(), sinceMs: since })
    expect(v.code).toBe('has_deliverable')
  })

  test('vlastita mapa s imenom (`zadaci/TASK-id_ime/`) prolazi i kad je datoteka od ranijeg spawna', () => {
    const since = sad()
    const p = upisi(join(tmpBaza, 'zadaci', 'TASK-9105_moj-rad', 'izvjestaj.pdf'), MINI_PDF, since - 3_600_000)
    const v = evaluateCommitClosure({ taskId: 'TASK-9105', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni(), sinceMs: since })
    expect(v.code).toBe('has_deliverable')
  })

  test('ID je granica riječi: TASK-910 nije vlasnik mape TASK-9106', () => {
    const p = upisi(join(tmpBaza, 'TASK-9106', 'x.pdf'), MINI_PDF)
    const v = evaluateCommitClosure({ taskId: 'TASK-910', tags: lanac, resultSummary: `ISPORUKA: ${p}`, isporukaKorijeni: korijeni(), sinceMs: sad() - 60_000 })
    expect(v.accept).toBe(false)
    expect(v.reason).toContain('drugom zadatku')
  })

  test('kritičar: put iz izvještaja u mapi DRUGOG zadatka se ne pripisuje ovom spawnu (ni svjež)', () => {
    const since = sad() - 1000
    const p = upisi(join(tmpBaza, 'TASK-9108', 'tudje.pdf'), MINI_PDF)
    const found = nadjiIsporuke({ taskId: 'TASK-9107', sinceMs: since, resultText: `ISPORUKA: ${p}` }, cfg())
    expect(found).toEqual([])
  })

  test('kritičar: isporuka samo s potpisom (bez pdftotext/ffprobe) daje PASS, ali razlog KAŽE da sadržaj nije provjeren', () => {
    const since = sad() - 1000
    upisi(join(tmpBaza, 'TASK-9109', 'samo-potpis.pdf'), MINI_PDF)
    const prije = process.env.PATH
    process.env.PATH = join(dir, 'prazan-path')   // bez pdftotext-a
    try {
      const o = critiqueSpawn({ taskId: 'TASK-9109', agentId: 'jelena', sinceMs: since, resultText: 'gotovo' }, cfg())
      expect(o.verdict.status).toBe('pass')
      expect(o.verdict.reason).toContain('samo potpis')
    } finally { process.env.PATH = prije }
  })
})

// TASK-6295 (nalaz P2/P3 sigurnosnog pregleda TASK-6288): šetnja mape zadatka je pratila
// poveznice (statSync), a uzmi() nije gledao korijen ni vezu — symlink na tuđu isporuku u
// vlastitoj mapi prolazio je kritičara, iako ga put iz izvještaja i GitCommitGate odbijaju.
// Uz to je grana mape tražila samo `<baza>/TASK-id/`, a mape su `TASK-id_ime/` (i pod `zadaci/`).
describe('(g) šetnja mape zadatka ne prati poveznice i nalazi mapu s imenom (TASK-6295)', () => {
  test('symlink na TUĐU svježu isporuku u vlastitoj mapi se ne prihvaća', () => {
    const since = Date.now() - 1000
    const tudja = upisi(join(tmpBaza, 'TASK-9202_tudi', 'izvjestaj.pdf'), MINI_PDF)
    mkdirSync(join(tmpBaza, 'TASK-9201'), { recursive: true })
    symlinkSync(tudja, join(tmpBaza, 'TASK-9201', 'ukradeno.pdf'))
    const found = nadjiIsporuke({ taskId: 'TASK-9201', sinceMs: since, resultText: '' }, cfg())
    expect(found).toEqual([])
  })

  test('symlink na direktorij izvan korijena se ne šeće', () => {
    const since = Date.now() - 1000
    const vani = upisi(join(dir, 'izvan-korijena', 'tajna.pdf'), MINI_PDF)
    mkdirSync(join(tmpBaza, 'TASK-9203'), { recursive: true })
    symlinkSync(join(vani, '..'), join(tmpBaza, 'TASK-9203', 'etc'))
    const found = nadjiIsporuke({ taskId: 'TASK-9203', sinceMs: since, resultText: '' }, cfg())
    expect(found).toEqual([])
  })

  test('mapa zadatka kao poveznica izvan korijena se ne šeće', () => {
    const since = Date.now() - 1000
    upisi(join(dir, 'izvan-mapa', 'x.pdf'), MINI_PDF)
    symlinkSync(join(dir, 'izvan-mapa'), join(tmpBaza, 'TASK-9204'))
    const found = nadjiIsporuke({ taskId: 'TASK-9204', sinceMs: since, resultText: '' }, cfg())
    expect(found).toEqual([])
  })

  test('obična datoteka uz poveznicu se i dalje nalazi', () => {
    const since = Date.now() - 1000
    const moja = upisi(join(tmpBaza, 'TASK-9205', 'moj.pdf'), MINI_PDF)
    symlinkSync(moja, join(tmpBaza, 'TASK-9205', 'kopija.pdf'))
    const found = nadjiIsporuke({ taskId: 'TASK-9205', sinceMs: since, resultText: '' }, cfg()).map((f) => f.path)
    expect(found).toEqual([moja])
  })

  test('mapa s imenom `<baza>/TASK-id_ime/` i `<baza>/zadaci/TASK-id_ime/` se pretražuje', () => {
    const since = Date.now() - 1000
    const a = upisi(join(tmpBaza, 'TASK-9206_moj-rad', 'a.pdf'), MINI_PDF)
    const b = upisi(join(tmpBaza, 'zadaci', 'TASK-9206_drugi-spawn', 'pod', 'b.pdf'), MINI_PDF)
    upisi(join(tmpBaza, 'zadaci', 'TASK-92060_tudi', 'c.pdf'), MINI_PDF)   // granica ID-a
    const found = nadjiIsporuke({ taskId: 'TASK-9206', sinceMs: since, resultText: '' }, cfg()).map((f) => f.path).sort()
    expect(found).toEqual([a, b].sort())
  })
})
