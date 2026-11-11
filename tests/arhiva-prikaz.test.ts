/**
 * TASK-6060: kvačica „sakrij arhivirane” — definicija „arhiviran” na jednom mjestu (oznaka `arhiva`,
 * zastarjelo: prefiks `[ARHIVA]`), bez obzira na status; postavka `ui.sakrij_arhivirane` s auditom.
 */
import { describe, test, expect } from 'bun:test'
import { Database } from 'bun:sqlite'
import {
  jeArhiviran, razlogArhive, razlogSkrivanja, povezaniSArhivom, arhiviraniProjekti, skrijArhivirane, skriptaArhive, ugradiArhivu, OZNAKA_SKRIPTE_ARHIVE, saOznakomArhive,
  citajSakrijArhivu, postaviSakrijArhivu, povijestSakrijArhivu, parsirajSakrij, SAKRIJ_ARHIVU_KLJUC,
} from '../src/core/ArhivaPrikaz'

const t = (id: string, status: string, title: string, tags: string[] = []) => ({ id, status, title, tags })

describe('jeArhiviran', () => {
  test('oznaka arhiva (izvor istine) ili prefiks [ARHIVA] — bilo koji status', () => {
    for (const s of ['blocked', 'cancelled', 'completed', 'pending', 'in_progress']) {
      expect(jeArhiviran(t('A', s, 'Cubes', ['cubes', 'arhiva']))).toBe(true)
      expect(jeArhiviran(t('A', s, '[ARHIVA] stari posao'))).toBe(true)
    }
    expect(jeArhiviran(t('A', 'blocked', '  [arhiva] x'))).toBe(true)
    expect(jeArhiviran(t('A', 'blocked', 'posao', [' Arhiva ']))).toBe(true)
    expect(jeArhiviran(t('A', 'blocked', 'posao [ARHIVA] u sredini'))).toBe(false)
    expect(jeArhiviran(t('A', 'blocked', 'posao', ['arhivabla', 'nearhiva']))).toBe(false)
    expect(jeArhiviran({ id: 'X', status: 'blocked' } as any)).toBe(false)
    expect(jeArhiviran({ id: 'X', status: 'blocked', title: 'x', tags: 'a,arhiva' } as any)).toBe(true)
    expect(jeArhiviran(null as any)).toBe(false)
  })
  test('skrij ON: nijedan arhivirani ne ostaje, brojač točan; OFF: svi, isti niz', () => {
    const zadaci = [
      ...Array.from({ length: 42 }, (_, i) => t(`C${i}`, 'cancelled', `c${i}`, ['arhiva'])),
      t('D', 'completed', 'd', ['arhiva']),
      ...Array.from({ length: 10 }, (_, i) => t(`M${i}`, 'blocked', `MUSZG ${i}`, ['muszg', 'arhiva'])),
      ...Array.from({ length: 9 }, (_, i) => t(`A${i}`, 'blocked', `[ARHIVA] a${i}`)),
      ...Array.from({ length: 30 }, (_, i) => t(`Z${i}`, i % 2 ? 'blocked' : 'pending', `živi ${i}`)),
    ]
    const on = skrijArhivirane(zadaci, true)
    expect(on.skriveno).toBe(62)
    expect(on.zadaci.length).toBe(30)
    expect(on.zadaci.some(jeArhiviran)).toBe(false)
    const off = skrijArhivirane(zadaci, false)
    expect(off).toEqual({ zadaci, skriveno: 0, oznaka: 0, projekt: 0, povezani: 0 })
    expect(off.zadaci).toBe(zadaci)
  })
  test('arhivirani projekt (projects.status = archived): skriven bez oznake, brojač razdvaja razlog', () => {
    const arhP = ['CUBES_2026', 'PRJ-001']
    const cubes = Array.from({ length: 9 }, (_, i) => ({ ...t(`TASK-${2461 + i}`, 'blocked', `Cubes ${i}`), projectId: 'CUBES_2026' }))
    const zadaci = [
      ...cubes,
      { ...t('X1', 'blocked', '[ARHIVA] x'), projectId: 'CUBES_2026' },     // oznaka ima prednost
      { ...t('X2', 'pending', 'snake'), project_id: 'PRJ-001' },           // snake_case iz baze
      { ...t('Z1', 'blocked', 'živi'), projectId: 'PRJ-048' },
      t('Z2', 'pending', 'bez projekta'),
    ]
    expect(razlogArhive(cubes[0], arhP)).toBe('projekt')
    expect(razlogArhive(cubes[0], [])).toBeNull()
    expect(razlogArhive(cubes[0])).toBeNull()
    expect(razlogArhive(zadaci[9], arhP)).toBe('oznaka')
    const on = skrijArhivirane(zadaci, true, arhP)
    expect(on).toMatchObject({ skriveno: 11, oznaka: 1, projekt: 10 })
    expect(on.zadaci.map(z => z.id)).toEqual(['Z1', 'Z2'])
    expect(skrijArhivirane(zadaci, false, arhP).zadaci.length).toBe(13)
  })
  test('arhiviraniProjekti čita projects.status; bez tablice prazno', () => {
    const d = new Database(':memory:')
    expect(arhiviraniProjekti(d)).toEqual([])
    d.exec("CREATE TABLE projects (id TEXT PRIMARY KEY, status TEXT); INSERT INTO projects VALUES ('B','archived'),('A','archived'),('C','active')")
    expect(arhiviraniProjekti(d)).toEqual(['A', 'B'])
  })
  test('saOznakomArhive dodaje arhiva jednom', () => {
    expect(saOznakomArhive(['a'])).toEqual(['a', 'arhiva'])
    expect(saOznakomArhive(['a', 'Arhiva'])).toEqual(['a', 'Arhiva'])
    expect(saOznakomArhive(undefined)).toEqual(['arhiva'])
    expect(saOznakomArhive('x, y')).toEqual(['x', 'y', 'arhiva'])
  })
})

// TASK-6062 (c) POVEZANI: otvoren zadatak povezan s arhiviranim (blockedBy, blocks, parent:<ID>,
// zajednički lanac:<x>) skriva se — tranzitivno; zatvoreni (completed/cancelled) se ne skrivaju i ne vode dalje.
type Z = { id: string; status: string; title: string; tags?: string[]; blockedBy?: string[]; blocks?: string[]; projectId?: string }
const z = (id: string, status: string, o: Partial<Z> = {}): Z => ({ id, status, title: id, tags: [], blockedBy: [], blocks: [], ...o })

describe('povezani s arhiviranim (pravilo c)', () => {
  // Umjetni lanac: A (arhiva, blocked) → B → C (blocks), D ima blockedBy A, E dijete (parent:C),
  // F u istom lanac:x kao A, G zatvoren između A i H, I potpuno odvojen, J ciklus s B.
  const lanac: Z[] = [
    z('A', 'blocked', { tags: ['arhiva', 'lanac:x', 'voditelj-lanca'], blocks: ['B'] }),
    z('B', 'blocked', { blockedBy: ['A'], blocks: ['C', 'J'] }),
    z('C', 'pending', { blockedBy: ['B'] }),
    z('D', 'in_progress', { blockedBy: ['A'] }),
    z('E', 'pending', { tags: ['parent:C'] }),
    z('F', 'pending', { tags: ['lanac:x'] }),
    z('G', 'completed', { blockedBy: ['A'], blocks: ['H'] }),
    z('H', 'pending', { blockedBy: ['G'] }),
    z('I', 'blocked'),
    z('J', 'blocked', { blockedBy: ['B'], blocks: ['B'] }),
    z('K', 'cancelled', { blockedBy: ['A'] }),
  ]
  test('tranzitivno preko blocks/blockedBy/parent/lanac; zatvoreni prekidaju lanac; ciklus ne vrti', () => {
    expect(povezaniSArhivom(lanac).sort()).toEqual(['B', 'C', 'D', 'E', 'F', 'J'])
  })
  test('veza u oba smjera: dijete arhiviranog roditelja i roditelj arhiviranog djeteta', () => {
    expect(povezaniSArhivom([z('P', 'pending'), z('Q', 'blocked', { tags: ['parent:P', 'arhiva'] })])).toEqual(['P'])
    expect(povezaniSArhivom([z('P', 'pending', { tags: ['arhiva'] }), z('Q', 'blocked', { tags: ['parent:P'] })])).toEqual(['Q'])
  })
  test('zatvoren arhivirani izvor i dalje skriva otvorene povezane; arhivirani projekt je izvor', () => {
    expect(povezaniSArhivom([z('A', 'cancelled', { tags: ['arhiva'], blocks: ['B'] }), z('B', 'pending')])).toEqual(['B'])
    expect(povezaniSArhivom([z('A', 'blocked', { projectId: 'P0', blocks: ['B'] }), z('B', 'pending')], ['P0'])).toEqual(['B'])
    expect(povezaniSArhivom([z('A', 'blocked', { projectId: 'P0', blocks: ['B'] }), z('B', 'pending')], [])).toEqual([])
  })
  test('veza na nepostojeći zadatak ne ruši; bez arhiviranih prazno', () => {
    expect(povezaniSArhivom([z('A', 'pending', { blockedBy: ['NEMA'], tags: ['parent:NEMA'] })])).toEqual([])
    expect(povezaniSArhivom([])).toEqual([])
  })
  test('ID/oznake s imenima prototipa ne ruše izračun', () => {
    const zz = [z('A', 'blocked', { tags: ['arhiva', 'parent:constructor', 'lanac:__proto__'], blocks: ['toString'] }),
      z('constructor', 'pending'), z('__proto__', 'pending', { tags: ['lanac:__proto__'] }), z('B', 'pending', { blockedBy: ['hasOwnProperty'] })]
    expect(povezaniSArhivom(zz).sort()).toEqual(['__proto__', 'constructor'])
  })
  test('razlogSkrivanja: vlastiti razlog ima prednost pred povezanim', () => {
    const pov = povezaniSArhivom(lanac)
    expect(razlogSkrivanja(lanac[0], null, pov)).toBe('oznaka')
    expect(razlogSkrivanja(lanac[1], null, pov)).toBe('povezani')
    expect(razlogSkrivanja(lanac[8], null, pov)).toBeNull()
  })
  test('skrijArhivirane: brojač po razlogu (oznaka, projekt, povezani); OFF ništa', () => {
    const on = skrijArhivirane(lanac, true)
    expect(on).toMatchObject({ skriveno: 7, oznaka: 1, projekt: 0, povezani: 6 })
    expect(on.zadaci.map(t => t.id)).toEqual(['G', 'H', 'I', 'K'])
    // izvan prikazanog popisa: povezani dolaze s poslužitelja (ploča drži samo dio zatvorenih)
    expect(skrijArhivirane([z('C', 'pending'), z('I', 'blocked')], true, null, ['C'])).toMatchObject({ skriveno: 1, povezani: 1 })
    expect(skrijArhivirane(lanac, false).zadaci).toBe(lanac)
  })
})

describe('skripta za preglednik', () => {
  test('izvor ISTIH funkcija, radi u izoliranom opsegu', () => {
    const f = new Function(`${skriptaArhive()}; return { jeArhiviran, skrijArhivirane, saOznakomArhive };`)() as any
    expect(f.saOznakomArhive(['x'])).toEqual(['x', 'arhiva'])
    expect(f.jeArhiviran(t('A', 'cancelled', 'x', ['arhiva']))).toBe(true)
    expect(f.jeArhiviran(t('A', 'blocked', '[ARHIVA] x'))).toBe(true)
    expect(f.jeArhiviran(t('A', 'blocked', 'x'))).toBe(false)
    expect(f.skrijArhivirane([t('A', 'blocked', '[ARHIVA] x'), t('B', 'blocked', 'y')], true).skriveno).toBe(1)
    expect(f.skrijArhivirane([{ ...t('C', 'blocked', 'c'), projectId: 'P' }], true, ['P'])).toMatchObject({ skriveno: 1, projekt: 1 })
    // TASK-6062: pravilo (c) radi i u pregledniku
    expect(f.skrijArhivirane([z('A', 'blocked', { tags: ['arhiva'], blocks: ['B'] }), z('B', 'pending')], true)).toMatchObject({ skriveno: 2, povezani: 1 })
  })
  test('ugradiArhivu zamjenjuje oznaku', () => {
    const h = ugradiArhivu(`<script>${OZNAKA_SKRIPTE_ARHIVE}</script>`)
    expect(h).not.toContain(OZNAKA_SKRIPTE_ARHIVE)
    expect(h).toContain('function skrijArhivirane')
  })
})

describe('postavka', () => {
  test('zadano: SAKRIJ; nepostojeće tablice ne ruše čitanje', () => {
    expect(citajSakrijArhivu(new Database(':memory:'))).toMatchObject({ sakrij: true, updatedBy: null })
  })
  test('upis → settings + settings_history (staro→novo, tko, izvor); isti upis ne dodaje audit', () => {
    const d = new Database(':memory:')
    expect(postaviSakrijArhivu(d, false, 'vlasnik', 'config')).toMatchObject({ oldValue: null, newValue: false, changed: true })
    expect(citajSakrijArhivu(d)).toMatchObject({ sakrij: false, updatedBy: 'vlasnik' })
    expect(postaviSakrijArhivu(d, false, 'vlasnik', 'config').changed).toBe(false)
    postaviSakrijArhivu(d, true, 'jelena', 'api')
    const h = povijestSakrijArhivu(d, 10)
    expect(h.length).toBe(2)
    expect(h[0]).toMatchObject({ key: SAKRIJ_ARHIVU_KLJUC, old_value: 'false', new_value: 'true', changed_by: 'jelena', source: 'api' })
    expect(h[1]).toMatchObject({ old_value: null, new_value: 'false', changed_by: 'vlasnik', source: 'config' })
  })
  test('parsiranje ulaza: samo boolean (ili "true"/"false")', () => {
    expect(parsirajSakrij(true)).toEqual({ ok: true, value: true })
    expect(parsirajSakrij('false')).toEqual({ ok: true, value: false })
    expect(parsirajSakrij(1).ok).toBe(false)
    expect(parsirajSakrij(undefined).ok).toBe(false)
  })
})
