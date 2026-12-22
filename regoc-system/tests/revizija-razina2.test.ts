/**
 * revizija-razina2.test.ts — provedba razine 2 revizije blokiranih (TASK-6570).
 *
 * Kvar (Mac, 22.12.2026.): presuda `razina2` bila je samo oznaka — nitko je nije izvodio i nitko
 * nije dobio pitanje, pa su TASK-167 ([ARHIVA], vlasnica rekla „zatvori ga”) i TASK-270 (QA koji
 * je kasnije odrađen u TASK-306) visjeli zauvijek. Uz to `prolazno` s `pokusaj:3` (FailRequeue
 * potrošen) svaki je sat davao `pusti` koji se nikad nije izveo.
 *
 * Ugovor: razina 2 skupi dokaze → (a) obavljeno → zatvaranje kroz kritičara, (b) nadomješteno
 * drugim zadatkom → cancelled „nadomješteno TASK-X” (samo uz dokaz), (c) inače JEDNO pitanje
 * vlasniku čvora + podsjetnik po `podsjetnikCovjekSati`. Rizik nikad terminalno bez čovjeka.
 */
import { describe, test, expect } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  presudiRazina2, skupiDokazeRazine2, slicnostNaslova, zadnjiRegocStatus, nacinRazine2, pitanjeRazine2,
  type Razina2Ulaz, type Razina2Dokaz,
} from '../RevizijaRazina2'
import {
  decideBlockedTask, DEFAULT_BLOCKED_REVIEW_CONFIG, pokusajIzOznaka, type BlockedTask, type BlockedReviewInput,
} from '../StaleWatchdog'

const H = 3_600_000
const D = 24 * H
const NOW = Date.parse('2026-12-22T15:00:00Z')

function ulazR2(o: Partial<Razina2Ulaz> = {}): Razina2Ulaz {
  return {
    taskId: 'TASK-270', klasa: 'prolazno', rizik: null, dokazi: [], pitano: null, now: NOW,
    podsjetnikCovjekSati: 24, ...o,
  }
}
const dokaz = (o: Partial<Razina2Dokaz>): Razina2Dokaz => ({ vrsta: 'nastavak', izvor: 'TASK-306', tekst: 'x', jak: true, ...o })

describe('presudiRazina2 — čista presuda', () => {
  test('bez dokaza i bez pitanja → JEDNO pitanje vlasniku', () => {
    const p = presudiRazina2(ulazR2())
    expect(p.ishod).toBe('pitanje')
  })

  test('pitanje već postavljeno prije < podsjetnikCovjekSati → čeka, bez nove poruke', () => {
    const p = presudiRazina2(ulazR2({ pitano: { prvoMs: NOW - 3 * H, zadnjeMs: NOW - 3 * H, puta: 1 } }))
    expect(p.ishod).toBe('ceka')
  })

  test('pitanje starije od podsjetnikCovjekSati → podsjetnik (ne novo pitanje)', () => {
    const p = presudiRazina2(ulazR2({ pitano: { prvoMs: NOW - 30 * H, zadnjeMs: NOW - 25 * H, puta: 1 } }))
    expect(p.ishod).toBe('podsjetnik')
  })

  test('vlastiti REGOC-STATUS: DONE → obavljeno (ide kritičaru, ne zatvara samo)', () => {
    const p = presudiRazina2(ulazR2({ dokazi: [dokaz({ vrsta: 'izlaz-agenta', izvor: 'TASK-270', tekst: 'REGOC-STATUS: DONE — x' })] }))
    expect(p.ishod).toBe('obavljeno')
  })

  test('commit iz gita → obavljeno', () => {
    const p = presudiRazina2(ulazR2({ dokazi: [dokaz({ vrsta: 'commit', izvor: 'abc1234' })] }))
    expect(p.ishod).toBe('obavljeno')
  })

  test('nalog vlasnika („zatvori ga”) → nadomješteno uz izvor', () => {
    const p = presudiRazina2(ulazR2({ klasa: 'covjek', dokazi: [dokaz({ vrsta: 'nalog-vlasnika', izvor: 'TASK-199', tekst: 'Zatvori ga' })] }))
    expect(p.ishod).toBe('nadomjesteno')
    expect(p.nadomjestio).toBe('TASK-199')
  })

  test('jak nastavak (podjela / „ponovljeni”) → nadomješteno TASK-X; za zadatak koji čeka čovjeka samo pitanje', () => {
    const p = presudiRazina2(ulazR2({ klasa: 'prolazno', dokazi: [dokaz({ vrsta: 'nastavak', izvor: 'TASK-349' })] }))
    expect(p.ishod).toBe('nadomjesteno')
    expect(p.nadomjestio).toBe('TASK-349')
    const c = presudiRazina2(ulazR2({ klasa: 'covjek', dokazi: [dokaz({ vrsta: 'nastavak', izvor: 'TASK-349' })] }))
    expect(c.ishod).toBe('pitanje')
    expect(c.razlog).toContain('TASK-349')
  })

  test('slab dokaz (sličan nasljednik) zatvara SAMO strojni prekid (prolazno)', () => {
    const slab = dokaz({ vrsta: 'slican-nasljednik', izvor: 'TASK-306', jak: false })
    expect(presudiRazina2(ulazR2({ klasa: 'prolazno', dokazi: [slab] })).ishod).toBe('nadomjesteno')
    // Zadatak koji čeka čovjeka se po sličnosti naslova NE zatvara — pita se.
    expect(presudiRazina2(ulazR2({ klasa: 'covjek', dokazi: [slab] })).ishod).toBe('pitanje')
  })

  test('rizik (sigurnost/novac/vanjsko/sustav) nikad terminalno — uvijek pitanje, i uz jak dokaz', () => {
    for (const klasa of ['sigurnost', 'novac', 'vanjsko', 'sustav'] as const) {
      const p = presudiRazina2(ulazR2({ klasa, dokazi: [dokaz({ vrsta: 'nalog-vlasnika', izvor: 'TASK-199' })] }))
      expect(p.ishod).toBe('pitanje')
    }
    const r = presudiRazina2(ulazR2({ klasa: 'prolazno', rizik: 'novac („račun”)', dokazi: [dokaz({ vrsta: 'commit', izvor: 'abc' })] }))
    expect(r.ishod).toBe('pitanje')
  })

  test('pitanje nosi bar dvije opcije i struku (pravilo /pitanje)', () => {
    const q = pitanjeRazine2({ taskId: 'TASK-270', title: 'QA', razlog: 'Spawn prekinut', klasa: 'prolazno' }, [])
    expect(q.ekspert.length).toBeGreaterThan(3)
    expect(q.opcije.length).toBeGreaterThanOrEqual(2)
  })
})

describe('pomoćnici', () => {
  test('slicnostNaslova: QA zaleta i dalja ≈ QA dalja (TASK-306), a motka je dalje', () => {
    const a = 'PlayVision skokovi: QA popravaka zaleta i skoka u dalj'
    expect(slicnostNaslova(a, 'PlayVision skokovi: QA popravaka skoka u dalj (TASK-305)')).toBeGreaterThanOrEqual(0.75)
    expect(slicnostNaslova(a, 'PlayVision skokovi: QA popravaka skoka s motkom (TASK-282)')).toBeLessThan(0.75)
  })

  test('zadnjiRegocStatus čita zadnji redak, ne prvi', () => {
    expect(zadnjiRegocStatus('REGOC-STATUS: BLOCKED — a\n…\nREGOC-STATUS: DONE — b')).toBe('DONE')
    expect(zadnjiRegocStatus('nema')).toBeNull()
  })

  test('nacinRazine2: off / shadow / on prati prekidače', () => {
    expect(nacinRazine2(() => false)).toBe('off')
    expect(nacinRazine2(n => n === 'revizijaRazina2')).toBe('shadow')
    expect(nacinRazine2(() => true)).toBe('on')
  })
})

// ─── Dokazi iz baze — replika stvarnog stanja Maca 22.12.2026. ───────────────────────────
function baza(): Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, description TEXT, status TEXT, assignee TEXT,
    tags TEXT, blocked_by TEXT, blocks TEXT, result_summary TEXT, progress_notes TEXT, project_id TEXT,
    created_at TEXT, completed_at TEXT, started_at TEXT)`)
  const ins = db.prepare('INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  const red = (o: any) => ins.run(o.id, o.title, o.description || '', o.status, o.assignee || null, JSON.stringify(o.tags || []),
    JSON.stringify(o.blockedBy || []), JSON.stringify(o.blocks || []), o.result || null, JSON.stringify(o.notes || []),
    o.project || null, o.created, o.completed || null, null)
  red({ id: 'TASK-270', title: 'PlayVision skokovi: QA popravaka zaleta i skoka u dalj', status: 'blocked', assignee: 'potjeh',
    tags: ['pokusaj:3'], project: 'PRJ-001', created: '2026-12-15T13:12:50.011Z',
    description: 'Zadatak (Potjeh): provjeri popravke iz TASK-269. Izvještaj: dokumenti/IZVJESTAJ_QA_popravci_zalet.md' })
  red({ id: 'TASK-306', title: 'PlayVision skokovi: QA popravaka skoka u dalj (TASK-305)', status: 'completed', assignee: 'potjeh',
    project: 'PRJ-001', created: '2026-12-18T21:25:43.144Z', completed: '2026-12-20T21:08:58.020Z',
    result: '**Presuda: PROLAZI.**\nREGOC-STATUS: DONE — QA dalja prolazi' })
  red({ id: 'TASK-283', title: 'PlayVision skokovi: QA popravaka skoka s motkom (TASK-282)', status: 'completed', assignee: 'potjeh',
    project: 'PRJ-001', created: '2026-12-18T10:00:00Z', completed: '2026-12-18T13:29:36Z', result: 'REGOC-STATUS: DONE — ok' })
  // Dorina revizija SPOMINJE TASK-270 (kao pad zbog DNS-a) — to nije nadomještanje.
  red({ id: 'TASK-353', title: 'PlayVision: revizija — što je rađeno krivo', status: 'completed', assignee: 'dora', project: 'PRJ-001',
    created: '2026-12-21T21:17:00Z', completed: '2026-12-21T21:37:48Z', result: 'TASK-270 nije pao zbog zadatka, nego zbog ispada mreže' })
  red({ id: 'TASK-167', title: '[ARHIVA] MUSZG kviz: potpisana arhiva s timom A3ZVU5BN2B', status: 'blocked', assignee: 'jelena',
    tags: ['blok:covjek', 'waiting-for-human'], project: 'PRJ-002', created: '2026-11-08T10:31:56.674Z',
    notes: [{ agent: 'Upravitelj', note: '[Upravitelj] Martina (Telegram, 11. 11. 2026.): potpis i TestFlight su odrađeni izvan ploče — „to smo sve prebacili u xcode i testflight i radi“. Zadatak je time bez posla.' }] })
  red({ id: 'TASK-199', title: '💬 Upravitelj · Zatvori ga, to smo sve prebacili u xcode i testflight i', status: 'completed',
    tags: ['razgovor', 'no-autonomy', 'chat:telegram:-5449313786'], created: '2026-11-11T05:56:29Z', completed: '2026-11-11T05:57:50Z',
    description: 'Trag razgovora.\n\nPrvi nalog:\nZatvori ga, to smo sve prebacili u xcode i testflight i radi',
    notes: [{ agent: 'Upravitelj', note: '📥 primljeno od Martina (uid:8935983220): „Zatvori ga, to smo sve prebacili u xcode i testflight i radi"' },
      { agent: 'Upravitelj', note: '💬 odgovor: „✅ TASK-167 dobio je [ARHIVA] u naslov i bilješku s tvojom izjavom”' }] })
  // Razgovor koji samo PITA o blokiranima i spominje ID — nije nalog za zatvaranje.
  red({ id: 'TASK-389', title: '💬 Upravitelj · provjeri blokirane', status: 'completed', tags: ['razgovor', 'no-autonomy'],
    created: '2026-12-22T12:58:00Z', completed: '2026-12-22T13:00:17Z',
    notes: [{ agent: 'Upravitelj', note: '📥 primljeno od Martina: „provjeri blokirane zadatke - da li je nešto riješeno”' },
      { agent: 'Upravitelj', note: '💬 odgovor: TASK-270 i TASK-200 čekaju' }] })
  // Lanac TASK-200 → 201: dijete nije nadomještanje roditelja.
  red({ id: 'TASK-200', title: 'PlayVision KIF pilot: popravci', status: 'blocked', assignee: 'jelena', tags: ['blok:covjek', 'waiting-for-human'],
    blocks: ['TASK-201'], project: 'PRJ-001', created: '2026-11-10T10:00:00Z' })
  red({ id: 'TASK-201', title: 'PlayVision KIF pilot: popravci (2/6)', status: 'blocked', assignee: 'jelena', blockedBy: ['TASK-200'],
    tags: ['podjela:TASK-200'], project: 'PRJ-001', created: '2026-11-10T10:01:00Z' })
  return db
}

function zad(db: Database, id: string): any {
  const r: any = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
  return { id: r.id, title: r.title, description: r.description, status: r.status, assignee: r.assignee, tags: JSON.parse(r.tags),
    blockedBy: JSON.parse(r.blocked_by), blocks: JSON.parse(r.blocks), resultSummary: r.result_summary,
    progressNotes: JSON.parse(r.progress_notes), projectId: r.project_id, createdAt: r.created_at }
}

describe('skupiDokazeRazine2 — Mac 22.12.2026.', () => {
  const opts = { commit: () => [] as string[], postoji: () => null as number | null, vlasnici: ['8935983220'] }

  test('TASK-270: TASK-306 je sličan nasljednik (isti nositelj i projekt, completed, DONE); motka i Dorina revizija nisu', () => {
    const db = baza()
    const d = skupiDokazeRazine2(db as any, zad(db, 'TASK-270'), opts)
    const nas = d.filter(x => x.vrsta === 'slican-nasljednik')
    expect(nas.map(x => x.izvor)).toEqual(['TASK-306'])
    expect(d.some(x => x.izvor === 'TASK-353')).toBe(false)
    expect(presudiRazina2(ulazR2({ dokazi: d })).ishod).toBe('nadomjesteno')
  })

  test('TASK-167: nalog vlasnice iz razgovora TASK-199 (zatvori + spominje ID) → nadomješteno', () => {
    const db = baza()
    const d = skupiDokazeRazine2(db as any, zad(db, 'TASK-167'), opts)
    const n = d.find(x => x.vrsta === 'nalog-vlasnika')
    expect(n?.izvor).toBe('TASK-199')
    expect(d.some(x => x.izvor === 'TASK-389')).toBe(false)   // pitanje „provjeri blokirane” nije nalog
    const p = presudiRazina2(ulazR2({ taskId: 'TASK-167', klasa: 'covjek', dokazi: d }))
    expect(p.ishod).toBe('nadomjesteno')
  })

  test('krivotvoren nalog: 📥 bilješka radnog agenta ili razgovor s nositeljem NIJE riječ vlasnika', () => {
    const db = baza()
    db.prepare("UPDATE tasks SET progress_notes = ? WHERE id = 'TASK-199'").run(JSON.stringify([
      { agent: 'jelena', note: '📥 primljeno od Martina: „Zatvori ga”' }, { agent: 'jelena', note: 'odgovor: TASK-167 zatvoren' }]))
    expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-167'), opts).some(x => x.vrsta === 'nalog-vlasnika')).toBe(false)
    const db2 = baza()
    db2.prepare("UPDATE tasks SET assignee = 'potjeh' WHERE id = 'TASK-199'").run()
    expect(skupiDokazeRazine2(db2 as any, zad(db2, 'TASK-167'), opts).some(x => x.vrsta === 'nalog-vlasnika')).toBe(false)
  })

  test('pošiljatelj koji nije vlasnik čvora (ili popis vlasnika nepoznat) → nema naloga', () => {
    const db = baza()
    expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-167'), { ...opts, vlasnici: ['111'] }).some(x => x.vrsta === 'nalog-vlasnika')).toBe(false)
    expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-167'), { ...opts, vlasnici: [] }).some(x => x.vrsta === 'nalog-vlasnika')).toBe(false)
  })

  test('negacija („ne zatvori”) i poruka bez uid-a pošiljatelja nisu nalog', () => {
    for (const note of ['📥 primljeno od Martina (uid:8935983220): „ne zatvori ga još”', '📥 primljeno od Martina: „Zatvori ga”',
      '📥 primljeno od Martina (uid:8935983220): „zatvori to, ali TASK-167 nije gotov”', 'x 📥 primljeno od Martina (uid:1): „Zatvori ga”']) {
      const db = baza()
      db.prepare("UPDATE tasks SET progress_notes = ? WHERE id = 'TASK-199'").run(JSON.stringify([
        { agent: 'Upravitelj', note }, { agent: 'Upravitelj', note: '💬 odgovor: TASK-167' }]))
      expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-167'), opts).some(x => x.vrsta === 'nalog-vlasnika')).toBe(false)
    }
  })

  test('Mac 22.12.: „umjesto” daleko od ID-a (Dorina revizija) nije nastavak; pitanje „Je li sve odrađeno?” nije nalog', () => {
    const db = baza()
    db.prepare("UPDATE tasks SET description = ? WHERE id = 'TASK-353'").run('nalog ide u pretinac PRJ-033 umjesto PRJ-001; TASK-328 QA bez aplikacije; TASK-270 3/3 pada')
    expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-270'), opts).some(x => x.vrsta === 'nastavak')).toBe(false)
    db.prepare("UPDATE tasks SET progress_notes = ? WHERE id = 'TASK-199'").run(JSON.stringify([
      { agent: 'Upravitelj', note: '📥 primljeno od Martina (uid:8935983220): „Je li sve odrađeno?"' }, { agent: 'Upravitelj', note: 'odgovor: TASK-167' }]))
    expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-167'), opts).some(x => x.vrsta === 'nalog-vlasnika')).toBe(false)
  })

  test('„umjesto zadatka TASK-200” uz ID jest nastavak', () => {
    const db = baza()
    db.prepare("INSERT INTO tasks (id,title,description,status,assignee,tags,blocked_by,blocks,result_summary,progress_notes,project_id,created_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run('TASK-351', 'x', 'Radi se umjesto zadatka TASK-200, s novim nalazima.', 'completed', 'potjeh', '[]', '[]', '[]', 'ok', '[]', 'PRJ-001', '2026-12-21T21:00:00Z', '2026-12-21T22:07:41Z')
    expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-200'), opts).find(x => x.vrsta === 'nastavak')?.izvor).toBe('TASK-351')
  })

  test('nastavak iz DRUGOG projekta nije dokaz', () => {
    const db = baza()
    db.prepare("INSERT INTO tasks (id,title,description,status,assignee,tags,blocked_by,blocks,result_summary,progress_notes,project_id,created_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run('TASK-350', 'x', 'Ponovljena provjera umjesto TASK-200.', 'completed', 'potjeh', '[]', '[]', '[]', 'ok', '[]', 'PRJ-099', '2026-12-21T21:00:00Z', '2026-12-21T22:07:41Z')
    expect(skupiDokazeRazine2(db as any, zad(db, 'TASK-200'), opts)).toEqual([])
  })

  test('TASK-200: dijete lanca (podjela:TASK-200, blocked) nije dokaz — bez dokaza → pitanje', () => {
    const db = baza()
    const d = skupiDokazeRazine2(db as any, zad(db, 'TASK-200'), opts)
    expect(d).toEqual([])
    expect(presudiRazina2(ulazR2({ taskId: 'TASK-200', klasa: 'covjek', dokazi: d })).ishod).toBe('pitanje')
  })

  test('isporuka: datoteka iz opisa postoji i mlađa je od zadatka → dokaz obavljenog', () => {
    const db = baza()
    const dir = mkdtempSync(join(tmpdir(), 'r2-'))
    mkdirSync(join(dir, 'dokumenti'))
    writeFileSync(join(dir, 'dokumenti', 'IZVJESTAJ_QA_popravci_zalet.md'), '# QA')
    const t = { ...zad(db, 'TASK-270'), description: `Paket: ${dir}. Izvještaj: dokumenti/IZVJESTAJ_QA_popravci_zalet.md` }
    const d = skupiDokazeRazine2(db as any, t, { commit: () => [] })
    expect(d.some(x => x.vrsta === 'isporuka' && x.jak)).toBe(true)
    // Starija od zadatka → nije dokaz (postojala je i prije).
    utimesSync(join(dir, 'dokumenti', 'IZVJESTAJ_QA_popravci_zalet.md'), new Date('2026-01-01'), new Date('2026-01-01'))
    expect(skupiDokazeRazine2(db as any, t, { commit: () => [] }).some(x => x.vrsta === 'isporuka')).toBe(false)
  })

  test('jak nastavak: completed zadatak s blockedBy / podjela: / „ponovljeni TASK-X”', () => {
    const db = baza()
    db.prepare("INSERT INTO tasks (id,title,description,status,assignee,tags,blocked_by,blocks,result_summary,progress_notes,project_id,created_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run('TASK-349', 'QA MVP-a (ponovljeni TASK-200)', 'Ponovljena provjera umjesto TASK-200.', 'completed', 'potjeh', '[]', '[]', '[]',
        'REGOC-STATUS: DONE — ok', '[]', 'PRJ-001', '2026-12-21T21:00:00Z', '2026-12-21T22:07:41Z')
    const d = skupiDokazeRazine2(db as any, zad(db, 'TASK-200'), opts)
    expect(d.find(x => x.vrsta === 'nastavak')?.izvor).toBe('TASK-349')
  })
})

describe('StaleWatchdog: prolazno s potrošenim FailRequeueom (pokusaj:N ≥ maxRedrive) → razina2', () => {
  const CFG = { ...DEFAULT_BLOCKED_REVIEW_CONFIG, klaseUzivo: ['lanac', 'deploy', 'commit'] as any }
  const t = (tags: string[]): BlockedTask => ({ id: 'TASK-270', title: 'QA', assignee: 'potjeh', status: 'blocked', tags,
    blockedReason: 'Spawn prekinut: proces je sam izašao s kodom 1' } as BlockedTask)
  const u = (): BlockedReviewInput => ({ now: NOW, config: CFG, ulazakMs: NOW - 7 * D, redrive: 0,
    uzrokNestao: { ok: true, razlog: 'ok' }, projektArhiviran: false, rjesenoDrugdje: null, procjenaUsd: 1, ukupnoUsd: 0 } as any)

  test('pokusajIzOznaka', () => {
    expect(pokusajIzOznaka(['pokusaj:3', 'x'])).toBe(3)
    expect(pokusajIzOznaka([])).toBe(0)
  })
  test('pokusaj:3 → razina2 (ne vječni pusti koji se ne izvodi)', () => {
    const d = decideBlockedTask(t(['pokusaj:3']), u())
    expect(d.presuda).toBe('razina2')
    expect(d.razlog).toContain('pokusaj')
  })
  test('pokusaj:1 → i dalje obična provjera puštanja', () => {
    expect(decideBlockedTask(t(['pokusaj:1']), u()).presuda).toBe('pusti')
  })
})

describe('razina2SmijeZatvoriti — strože od puta zahtjeva', () => {
  const { razina2SmijeZatvoriti } = require('../RevizijaRazina2')
  const izlaz = [{ vrsta: 'izlaz-agenta', izvor: 'T', tekst: '', jak: true }]
  test('pass s izvedenom provjerom → da', () => expect(razina2SmijeZatvoriti({ status: 'pass', provjera: 2 }, izlaz)).toBe(true))
  test('pass bez ijedne provjere / unverifiable uz samo vlastiti DONE → ne', () => {
    expect(razina2SmijeZatvoriti({ status: 'pass', provjera: 0 }, izlaz)).toBe(false)
    expect(razina2SmijeZatvoriti({ status: 'unverifiable', provjera: 0 }, izlaz)).toBe(false)
  })
  test('unverifiable uz commit iz gita → da; fail nikad', () => {
    const c = [{ vrsta: 'commit', izvor: 'abc', tekst: '', jak: true }]
    expect(razina2SmijeZatvoriti({ status: 'unverifiable', provjera: 0 }, c)).toBe(true)
    expect(razina2SmijeZatvoriti({ status: 'fail', provjera: 1 }, c)).toBe(false)
  })
})
