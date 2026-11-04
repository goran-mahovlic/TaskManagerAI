/**
 * TASK-5959 — strop po kvoti pretplate umjesto USD + podjela velikih zadataka da stanu u kvotu.
 *
 * Povod (Mac čvor, 4. 11. 2026.): TASK-131 (agent pisac, 60 priča) radio je 1674 s na Opusu, sesija
 * 28 → 100 % → 429. CLI je vratio exit 0, num_turns=0 i total_cost_usd 10,55 (procjena po cjeniku
 * API-ja — čvor je na pretplati, naplate nema). Daemon je to zapisao kao „no-turns” (ulaz odbijen),
 * a revizija blokiranih kao „zadatak je već potrošio 10.55 USD (> 10)” → blok:novac + waiting-for-human.
 *
 * Tri točke naloga, svaka svojim blokom:
 *   1) način naplate: pretplata ne odlučuje po USD (revizija u daemonu i na ploči), API ključ da;
 *   2) 429 / kvota usred rada → „prekid: kvota sesije 100 % (429)”, povrat u pending;
 *   3) procjena veličine zadatka u % kvote i podjela na dijelove koji idu redom.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import * as NaplataPaket from '../src/core/NacinNaplate'
import * as NaplataKomplet from '../regoc-system/NacinNaplate'
import * as RevPaket from '../src/core/RevizijaBlokiranih'
import * as RevKomplet from '../regoc-system/StaleWatchdog'
import { classifySpawnOutcome } from '../regoc-system/HookBlockGuard'
import { parseSpawnOutput } from '../regoc-system/SpawnTelemetry'
import {
  jedinicePosla, uzorciKvote, procijeniKvotu, planPodjele, opisDijela, podijeliZadatak, prosiriBlockedBy,
  getPodjelaPostavke, setPodjelaPostavke, PODJELA_ZADANO,
} from '../src/core/PodjelaKvote'
import { TaskManagerSQL } from '../src/core/TaskManagerSQL'
import { createEmptyTaskDb } from './helpers/db-fixture'
import { podigni, spusti, type Posluzitelj } from './helpers/posluzitelj'

const PAKET = join(import.meta.dir, '..')
const mape: string[] = []
const novaMapa = () => { const d = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'tm-5959-')); mape.push(d); return d }
const novaBaza = () => { const p = join(novaMapa(), 'tasks.db'); createEmptyTaskDb(p); return new TaskManagerSQL(p) }
afterEach(() => { for (const d of mape.splice(0)) rmSync(d, { recursive: true, force: true }) })

// ─── 1) Način naplate ─────────────────────────────────────────────────────────
describe('NacinNaplate — pretplata (OAuth) vs API ključ', () => {
  for (const [ime, N] of [['paket', NaplataPaket], ['komplet', NaplataKomplet]] as const) {
    describe(ime, () => {
      test('izričita postavka preteže', () => {
        expect(N.odrediNacinNaplate({ postavka: 'kljuc', env: { CLAUDE_CODE_OAUTH_TOKEN: 'x' } }).nacin).toBe('kljuc')
        expect(N.odrediNacinNaplate({ postavka: 'pretplata', env: { ANTHROPIC_API_KEY: 'k' } }).nacin).toBe('pretplata')
      })
      test('auto: token pretplate (okolina ili spremište) → pretplata', () => {
        expect(N.odrediNacinNaplate({ env: { CLAUDE_CODE_OAUTH_TOKEN: 'x' } }).nacin).toBe('pretplata')
        expect(N.odrediNacinNaplate({ env: {}, tajna: n => n === 'CLAUDE_CODE_OAUTH_TOKEN' ? 'x' : null }).nacin).toBe('pretplata')
      })
      test('auto: mjerilo kvote sesije postoji (rate-limit zaglavlja pretplate) → pretplata', () => {
        const r = N.odrediNacinNaplate({ env: {}, postotakSesije: 28 })
        expect(r.nacin).toBe('pretplata')
        expect(r.izvor).toContain('kvot')
      })
      test('auto: samo API ključ → kljuc; ništa poznato → kljuc (USD strop ostaje, fail-closed)', () => {
        expect(N.odrediNacinNaplate({ env: { ANTHROPIC_API_KEY: 'k' } }).nacin).toBe('kljuc')
        expect(N.odrediNacinNaplate({ env: {} }).nacin).toBe('kljuc')
      })
      test('nevaljana postavka = auto', () => {
        expect(N.odrediNacinNaplate({ postavka: 'besplatno', env: { CLAUDE_CODE_OAUTH_TOKEN: 'x' } }).nacin).toBe('pretplata')
      })
      test('oznaka iznosa: na pretplati „ekv. API”, uz ključ obični USD', () => {
        expect(N.oznakaUsd(10.554, 'pretplata')).toBe('10.55 USD ekv. API (pretplata, bez naplate)')
        expect(N.oznakaUsd(10.554, 'kljuc')).toBe('10.55 USD')
      })
    })
  }
  test('paket i komplet nose istu datoteku (jedno pravilo, dvije mape)', () => {
    const a = readFileSync(join(PAKET, 'src/core/NacinNaplate.ts'), 'utf-8')
    const b = readFileSync(join(PAKET, 'regoc-system/NacinNaplate.ts'), 'utf-8')
    expect(b).toBe(a)
  })
})

// ─── 1) Revizija blokiranih: novčana vrata na pretplati ne odlučuju po USD ───────
const H = 3_600_000
const D = 24 * H
const sad = Date.parse('2026-11-04T11:13:43Z')
const task131 = {
  id: 'TASK-131', title: 'MUSZG kviz v3 2/6: sadržaj — priče', assignee: 'pisac', status: 'blocked',
  blockedReason: 'no-turns', tags: [] as string[],
}

for (const [ime, R] of [['paket (ploča)', RevPaket], ['komplet (daemon)', RevKomplet]] as const) {
  describe(`revizija blokiranih — ${ime}`, () => {
    const cfg = { ...R.DEFAULT_BLOCKED_REVIEW_CONFIG, klaseUzivo: [...R.DEFAULT_BLOCKED_REVIEW_CONFIG.klaseUzivo] }
    const ulaz = (o: Record<string, unknown> = {}): any => ({
      now: sad, config: cfg, ulazakMs: sad - 2 * D, redrive: 0, uzrokNestao: { ok: true, razlog: 'disk ok' },
      projektArhiviran: false, rjesenoDrugdje: null, procjenaUsd: 6, ukupnoUsd: 10.55, ...o,
    })

    test('API ključ: 10,55 USD > 10 → strop, blok:novac (staro ponašanje ostaje)', () => {
      const d = (R as any).decideBlockedTask(task131, ulaz({ naplata: 'kljuc' }))
      expect(d.presuda).toBe('strop')
      expect(d.oznake).toContain('blok:novac')
    })
    test('bez podatka o naplati = API ključ (stari pozivatelji)', () => {
      expect((R as any).decideBlockedTask(task131, ulaz()).presuda).toBe('strop')
    })
    test('pretplata: USD ne odlučuje — nema blok:novac ni waiting-for-human, razlog nosi „ekv. API”', () => {
      const d = (R as any).decideBlockedTask(task131, ulaz({ naplata: 'pretplata' }))
      expect(d.presuda).not.toBe('strop')
      expect(d.presuda).not.toBe('covjeku')
      expect(d.oznake || []).not.toContain('blok:novac')
      expect(d.oznake || []).not.toContain('waiting-for-human')
      expect(d.razlog).toContain('ekv. API')
    })
    test('pretplata: kvota je mjerilo — vrata autonomije zatvorena → čeka (ne čovjeku)', () => {
      const d = (R as any).decideBlockedTask(task131, ulaz({ naplata: 'pretplata', uzrokNestao: { ok: false, razlog: 'vrata autonomije zatvorena: sesija 100 %' } }))
      expect(d.presuda).toBe('ceka')
      expect(d.razlog).toContain('sesija 100 %')
    })
    test('pretplata: dnevni USD proračun ne zaustavlja puštanje', () => {
      const t = { ...task131, id: 'TASK-9', blockedReason: 'Spawn prekinut' }
      const opts = { now: sad, config: { ...cfg, maxUsdDnevno: 1 }, budzet: { pustenoUsdDanas: 0, pustenoBrojDanas: 0, spawnova24h: 100 } }
      const kljuc = (R as any).evaluateBlockedTasks([t], { ...opts, ulaz: () => ulaz({ ukupnoUsd: 0, procjenaUsd: 3, naplata: 'kljuc' }) })
      const pretplata = (R as any).evaluateBlockedTasks([t], { ...opts, naplata: 'pretplata', ulaz: () => ulaz({ ukupnoUsd: 0, procjenaUsd: 3, naplata: 'pretplata' }) })
      expect(kljuc[0].presuda).toBe('ceka')
      expect(kljuc[0].razlog).toContain('proračun')
      expect(pretplata[0].presuda).toBe('pusti')
    })
    test('zapis revizije nosi način naplate', () => {
      const d = (R as any).decideBlockedTask(task131, ulaz({ naplata: 'pretplata' }))
      expect((R as any).zapisRevizije(d, 'on', true, sad).naplata).toBe('pretplata')
    })
    test('razlog „kvota-429” je prolazno', () => {
      expect((R as any).klasificirajBlokadu({ blockedReason: 'kvota-429' }).klasa).toBe('prolazno')
    })
    test('postavka nacinNaplate iz config/stale-watchdog.json (blocked), nevaljana → auto', () => {
      expect(cfg.nacinNaplate).toBe('auto')
    })
  })
}

// ─── 2) 429 / kvota usred rada = prolazno, povrat u pending ─────────────────────
describe('HookBlockGuard — prekid zbog kvote', () => {
  test('TASK-131: exit 0, num_turns=0, sesija poslije 100 % → kvota-429, ne no-turns; povrat u pending', () => {
    const o = classifySpawnOutcome(0, '', '', { numTurns: 0, sessionPercentAfter: 100 })
    expect(o.kind).toBe('blocked')
    expect(o.block.code).toBe('kvota-429')
    const tekst = JSON.stringify(o.taskUpdate)
    expect(tekst).toContain('prekid: kvota sesije 100 % (429)')
    expect(tekst).not.toContain('no-turns')
    expect(tekst).not.toContain('ulaz je odbijen')
    expect(o.povratUPending?.reason).toContain('kvota sesije 100 % (429)')
    // Pozivatelji bez povrata (AgentDaemon) i dalje dobivaju prolazni razlog koji revizija pušta.
    expect((o.taskUpdate as any).blockedReason).toBe('kvota-429')
  })
  test('exit 1 i „API Error: 429” u stderr → kvota-429 (postotak iz mjerila kad ga ima)', () => {
    const o = classifySpawnOutcome(1, '', 'API Error: 429 {"type":"rate_limit_error"}', { numTurns: null, sessionPercentAfter: 97 })
    expect(o.block.code).toBe('kvota-429')
    expect(JSON.stringify(o.taskUpdate)).toContain('prekid: kvota sesije 97 % (429)')
  })
  test('poruka CLI-ja „usage limit reached” uz num_turns=0 → kvota-429 (mjerilo nepoznato = 100 %)', () => {
    const o = classifySpawnOutcome(0, 'Claude AI usage limit reached|1762264800', '', { numTurns: 0 })
    expect(o.block.code).toBe('kvota-429')
    expect(JSON.stringify(o.taskUpdate)).toContain('prekid: kvota sesije 100 % (429)')
  })
  test('uspješan rad koji SPOMINJE 429 ostaje completed', () => {
    const o = classifySpawnOutcome(0, 'Popravio sam obradu 429 grešaka.\nREGOC-STATUS: DONE — x', '', { numTurns: 12, sessionPercentAfter: 100 })
    expect(o.kind).toBe('completed')
  })
  test('num_turns=0 bez traga kvote ostaje no-turns', () => {
    const o = classifySpawnOutcome(0, '', '', { numTurns: 0, sessionPercentAfter: 40 })
    expect(o.block.code).toBe('no-turns')
    expect(o.povratUPending).toBeUndefined()
  })
  test('hook blokade sesije (session-budget) ostaje svoja', () => {
    const o = classifySpawnOutcome(0, 'UserPromptSubmit operation blocked by hook:\n⛔ Potrošnja sesije je 99% (prag 97%).', '', { numTurns: 0, sessionPercentAfter: 99 })
    expect(o.block.code).toBe('session-budget')
  })
  test('model koji je radio (num_turns>0) i pao s exit 1 ne izaziva kvotu svojim tekstom; stderr da', () => {
    expect(classifySpawnOutcome(1, 'u izvještaju piše 429 rate limit', '', { numTurns: 7, sessionPercentAfter: 60 }).block.code).not.toBe('kvota-429')
    expect(classifySpawnOutcome(1, 'x', 'API Error: 429', { numTurns: 7, sessionPercentAfter: 60 }).block.code).toBe('kvota-429')
  })
  test('2. pokušaj TASK-131: exit 1, num_turns 68, is_error, api_error_status 429 → kvota-429 (sesija 99 %)', () => {
    const omotnica = JSON.stringify({ type: 'result', subtype: 'success', is_error: true, api_error_status: 429, num_turns: 68,
      result: "You've hit your session limit · resets 8:50pm (Europe/Zagreb)", total_cost_usd: 7.1 })
    const env = parseSpawnOutput(omotnica)
    expect(env.apiErrorStatus).toBe(429)
    expect(env.strict).toBe(true)
    // JSON izvučen iz teksta (drugi CLI, model ga je napisao) nije stroga omotnica
    expect(parseSpawnOutput('evo: ' + omotnica).strict).not.toBe(true)
    const o = classifySpawnOutcome(1, env.resultText, '', { numTurns: env.numTurns, sessionPercentAfter: 99, isError: env.isError, apiErrorStatus: env.apiErrorStatus })
    expect(o.block.code).toBe('kvota-429')
    expect(JSON.stringify(o.taskUpdate)).toContain('prekid: kvota sesije 99 % (429)')
    // isti tekst bez api_error_status, uz is_error: result je poruka CLI-ja → i dalje kvota
    expect(classifySpawnOutcome(1, env.resultText, '', { numTurns: 68, isError: true }).block.code).toBe('kvota-429')
  })
  test('daemon: polja omotnice (is_error, api_error_status) samo iz stroge omotnice CLI-ja', () => {
    const src = readFileSync(join(PAKET, 'regoc-system/RegocDaemon.ts'), 'utf-8')
    expect(src).toContain('apiErrorStatus: envelope.strict ? (envelope.apiErrorStatus ?? null) : null')
  })
  test('daemon: povrat u pending samo na pretplati i najviše MAX_POVRATA_KVOTE puta (oznaka prekid-kvote:N)', () => {
    const src = readFileSync(join(PAKET, 'regoc-system/RegocDaemon.ts'), 'utf-8')
    expect(src).toMatch(/outcome\.povratUPending && nacinNaplateCvora\(\) === 'pretplata' && povratKvote < MAX_POVRATA_KVOTE/)
    expect(src).toContain('prekid-kvote:${povratKvote + 1}')
  })
  test('daemon za kvota-429 radi reclaim (in_progress → pending), ne PUT blocked', () => {
    const src = readFileSync(join(PAKET, 'regoc-system/RegocDaemon.ts'), 'utf-8')
    expect(src).toMatch(/povratUPending[\s\S]{0,2500}\/reclaim/)
  })
})

// ─── 3) Procjena veličine i podjela ─────────────────────────────────────────────
describe('PodjelaKvote — procjena u % kvote sesije', () => {
  test('jedinice posla iz opisa', () => {
    expect(jedinicePosla('PRVI OBUHVAT: oko 60 priča, razredi 1.–6.')).toEqual({ broj: 60, jedinica: 'priča' })
    expect(jedinicePosla('napiši 120 pitanja za kviz')).toEqual({ broj: 120, jedinica: 'pitanja' })
    expect(jedinicePosla('popravi gumb na ploči')).toBeNull()
  })

  // run_log s Maca (4. 11.): TASK-131 pisac 28→100 (zid), TASK-132 crtac 0→43.
  const runLog = [
    { ts: '2026-11-04T11:07:01Z', task_id: 'TASK-131', agent: 'pisac', outcome: 'blocked', session_percent_prije: 28, session_percent_poslije: 100 },
    { ts: '2026-11-04T15:27:49Z', task_id: 'TASK-132', agent: 'crtac', outcome: 'completed', session_percent_prije: 0, session_percent_poslije: 43 },
    { ts: '2026-11-04T16:00:00Z', task_id: 'TASK-140', agent: 'pisac', outcome: 'completed', session_percent_prije: 50, session_percent_poslije: 40 }, // obnova usred — nije uzorak
    { ts: '2026-11-04T16:10:00Z', task_id: 'TASK-141', agent: 'pisac', outcome: 'completed', session_percent_prije: null, session_percent_poslije: 40 },
  ]
  const opisi: Record<string, string> = { 'TASK-131': 'oko 60 priča', 'TASK-132': 'ilustracije', 'TASK-140': 'x', 'TASK-141': 'y' }

  test('uzorci: pozitivan pomak postotka, zid (100 %) označen kao donja granica, jedinice iz opisa', () => {
    const u = uzorciKvote(runLog, id => opisi[id] ?? null)
    expect(u).toEqual([
      { agent: 'pisac', taskId: 'TASK-131', postotak: 72, zid: true, jedinica: 'priča', jedinica_broj: 60 },
      { agent: 'crtac', taskId: 'TASK-132', postotak: 43, zid: false, jedinica: null, jedinica_broj: null },
    ])
  })
  test('procjena po jedinici iz povijesti agenta: 60 priča uz 72 pp/60 (zid) → ≥ 72 %', () => {
    const p = procijeniKvotu({ agent: 'pisac', opis: 'napiši 60 priča', uzorci: uzorciKvote(runLog, id => opisi[id] ?? null) })
    expect(p.postotak).toBeGreaterThanOrEqual(72)
    expect(p.izvor).toContain('po jedinici')
  })
  test('bez povijesti: zadano po jedinici (2,5 % — mjereno TASK-131) i zadano po spawnu', () => {
    expect(procijeniKvotu({ agent: 'novi', opis: '60 priča', uzorci: [] }).postotak).toBe(150)
    expect(procijeniKvotu({ agent: 'novi', opis: 'popravi gumb', uzorci: [] }).postotak).toBe(PODJELA_ZADANO.zadanoPostoPoSpawnu)
  })
  test('plan: 150 % uz prag 50 % → 3 dijela po 20 priča; ispod praga → bez podjele', () => {
    expect(planPodjele({ postotak: 150, pragPosto: 50, jedinice: { broj: 60, jedinica: 'priča' } })).toEqual({
      dijelova: 3, velicine: [20, 20, 20], jedinica: 'priča',
    })
    expect(planPodjele({ postotak: 40, pragPosto: 50, jedinice: null })).toBeNull()
    expect(planPodjele({ postotak: 900, pragPosto: 50, jedinice: null, maxDijelova: 6 })!.dijelova).toBe(6)
    expect(planPodjele({ postotak: 70, pragPosto: 50, jedinice: { broj: 7, jedinica: 'priča' } })!.velicine).toEqual([4, 3])
  })
  test('opis dijela: redni broj, raspon jedinica, commit svog dijela', () => {
    const t = opisDijela('IZVORNI OPIS', { i: 2, od: 3, velicina: 20, prije: 20, ukupno: 60, jedinica: 'priča' })
    expect(t).toContain('dio 2/3')
    expect(t).toContain('21.–40.')
    expect(t).toContain('commit')
    expect(t).toContain('IZVORNI OPIS')
  })
})

describe('PodjelaKvote — podjela u bazi (lanac u OBA smjera) i postavka uživo', () => {
  test('podijeliZadatak: roditelj = dio 1, ostali čekaju redom; blocks/blockedBy u bazi oba smjera', () => {
    const tm = novaBaza()
    const t = tm.createTask({ title: 'MUSZG: 60 priča', description: 'napiši 60 priča', assignee: 'pisac', createdBy: 'Upravitelj', priority: 2 } as any)
    const r = podijeliZadatak(tm, t.id, { dijelova: 3, velicine: [20, 20, 20], jedinica: 'priča' }, { procjenaPosto: 150, pragPosto: 50 })
    expect(r.dijelovi.length).toBe(3)
    const [d1, d2, d3] = r.dijelovi.map(id => tm.getTask(id)!)
    expect(d1.id).toBe(t.id)
    expect(d1.title).toContain('(dio 1/3)')
    expect(d1.description).toContain('1.–20.')
    expect(d1.status).toBe('pending')
    expect(d2.blockedBy).toEqual([d1.id])
    expect(d3.blockedBy).toEqual([d2.id])
    expect(d1.blocks).toContain(d2.id)
    expect(d2.blocks).toContain(d3.id)
    for (const d of [d1, d2, d3]) expect(d.tags).toContain(`podjela:${t.id}`)
    expect(d3.description).toContain('41.–60.')
  })
  test('prosiriBlockedBy: korak koji čeka podijeljeni zadatak čeka SVE njegove dijelove', () => {
    const tm = novaBaza()
    const t = tm.createTask({ title: 'X', description: '60 priča', assignee: 'pisac', createdBy: 'Upravitelj', priority: 2 } as any)
    const r = podijeliZadatak(tm, t.id, { dijelova: 3, velicine: [20, 20, 20], jedinica: 'priča' }, { procjenaPosto: 150, pragPosto: 50 })
    expect(prosiriBlockedBy(tm, [t.id, 'TASK-7']).sort()).toEqual([...r.dijelovi, 'TASK-7'].sort())
  })
  test('postavka uživo: zadano uključeno, 50 % sesije; nevaljana vrijednost se odbija', () => {
    const tm = novaBaza()
    const db = (tm as any).db
    expect(getPodjelaPostavke(db)).toMatchObject({ ukljuceno: true, kvotaPoZadatkuPosto: 50 })
    setPodjelaPostavke(db, { kvotaPoZadatkuPosto: 35 }, 'test')
    expect(getPodjelaPostavke(db).kvotaPoZadatkuPosto).toBe(35)
    expect(() => setPodjelaPostavke(db, { kvotaPoZadatkuPosto: 5 }, 'test')).toThrow()
    setPodjelaPostavke(db, { ukljuceno: false }, 'test')
    expect(getPodjelaPostavke(db).ukljuceno).toBe(false)
  })
  test('ingress ploče (POST /api/tasks) zove podjelu po kvoti i proširuje blockedBy', () => {
    const src = readFileSync(join(PAKET, 'src/TaskWebUI.ts'), 'utf-8')
    expect(src).toContain('mozdaPodijeliPoKvoti(')
    expect(src).toContain('prosiriBlockedBy(')
    expect(src).toContain("'/api/config/podjela-kvote'")
  })
})

// ─── 3) Ulaz prave ploče: POST /api/tasks razlaže, ključ API-ja ne ─────────────
describe('POST /api/tasks — podjela po kvoti na pravoj ploči', () => {
  let pretplata: Posluzitelj | null = null
  let kljuc: Posluzitelj | null = null
  beforeAll(async () => {
    pretplata = await podigni({}, { CLAUDE_CODE_OAUTH_TOKEN: 'test-token', ANTHROPIC_API_KEY: '' })
    kljuc = await podigni({}, { CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_API_KEY: 'test-kljuc' })
  }, 30_000)
  afterAll(() => { spusti(pretplata); spusti(kljuc) })
  const post = (p: Posluzitelj, tijelo: any) => fetch(`${p.url}/api/tasks`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(tijelo),
  }).then(async r => ({ status: r.status, j: await r.json() as any }))
  const get = (p: Posluzitelj, id: string) => fetch(`${p.url}/api/tasks/${id}`).then(r => r.json() as any)
  const zadatak = { title: 'MUSZG kviz: priče', description: 'Napiši oko 60 priča „Sportski trenutak” s izvorima.', assignee: 'pisac', createdBy: 'Upravitelj', priority: 2 }

  test('pretplata: 60 priča (≈150 % > 50 %) → 3 dijela redom, blocks/blockedBy u oba smjera', async () => {
    const { status, j } = await post(pretplata!, zadatak)
    expect(status).toBe(201)
    expect(j.podjela?.dijelovi?.length).toBe(3)
    expect(j.title).toContain('(dio 1/3)')
    const [a, b, c] = await Promise.all(j.podjela.dijelovi.map((id: string) => get(pretplata!, id)))
    expect(b.blockedBy).toEqual([a.id]); expect(c.blockedBy).toEqual([b.id])
    expect(a.blocks).toContain(b.id); expect(b.blocks).toContain(c.id)
    expect(a.status).toBe('pending'); expect(b.status).toBe('blocked')
    // Sljedeći korak lanca koji čeka samo izvorni ID čeka sve dijelove.
    const k = await post(pretplata!, { title: 'provjera priča', description: 'pregledaj priče', assignee: 'provjera', createdBy: 'Upravitelj', priority: 2, blockedBy: [a.id] })
    expect(k.j.blockedBy.sort()).toEqual([a.id, b.id, c.id].sort())
    expect((await get(pretplata!, c.id)).blocks).toContain(k.j.id)
  })
  test('podjelaKvote:false i mali zadatak se ne dijele', async () => {
    expect((await post(pretplata!, { ...zadatak, podjelaKvote: false })).j.podjela).toBeUndefined()
    expect((await post(pretplata!, { ...zadatak, description: 'popravi gumb' })).j.podjela).toBeUndefined()
  })
  test('postavka uživo: prag 100 % → 60 priča u 2 dijela; GET vraća način naplate', async () => {
    const r = await fetch(`${pretplata!.url}/api/config/podjela-kvote`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kvotaPoZadatkuPosto: 100, by: 'test' }) })
    expect(r.status).toBe(200)
    expect((await post(pretplata!, zadatak)).j.podjela.dijelovi.length).toBe(2)
    const g = await (await fetch(`${pretplata!.url}/api/config/podjela-kvote`)).json() as any
    expect(g).toMatchObject({ kvotaPoZadatkuPosto: 100, ukljuceno: true, naplata: 'pretplata' })
    const los = await fetch(`${pretplata!.url}/api/config/podjela-kvote`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kvotaPoZadatkuPosto: 3 }) })
    expect(los.status).toBe(400)
  })
  test('povrat daemona za kvota-429: in_progress → pending kroz /reclaim (bez blok:novac)', async () => {
    const { j } = await post(pretplata!, { ...zadatak, description: 'popravi gumb', podjelaKvote: false })
    await fetch(`${pretplata!.url}/api/tasks/${j.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'in_progress' }) })
    const o = classifySpawnOutcome(0, '', '', { numTurns: 0, sessionPercentAfter: 100 })
    const r = await fetch(`${pretplata!.url}/api/tasks/${j.id}/reclaim`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'in_progress', by: 'kvota-429', reason: o.povratUPending!.reason }) })
    expect(r.status).toBe(200)
    const t = await get(pretplata!, j.id)
    expect(t.status).toBe('pending')
    expect(t.tags || []).not.toContain('blok:novac')
    expect(t.tags || []).not.toContain('waiting-for-human')
  })
  test('API ključ: bez podjele po kvoti (vrijedi USD strop)', async () => {
    const { j } = await post(kljuc!, zadatak)
    expect(j.podjela).toBeUndefined()
    expect(j.title).not.toContain('(dio')
  })
})
