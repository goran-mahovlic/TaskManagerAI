/**
 * TASK-6060: GET/PUT /api/config/arhiva na PRAVOJ ploči (prazna instalacija).
 *  • zadano SAKRIJ; PUT uživo (bez restarta) + redak u settings_history;
 *  • arhiviran = oznaka `arhiva` ili prefiks `[ARHIVA]`, bez obzira na status;
 *  • /api/tasks bez novog parametra vraća SVE (filtar je samo prikaz na ploči);
 *  • stranica nosi izvor jeArhiviran/skrijArhivirane (oznaka zamijenjena), karticu i brojač.
 */
import { describe, test, expect, afterAll } from 'bun:test'
import { Database } from 'bun:sqlite'
import { join } from 'path'
import { podigni, spusti, type Posluzitelj } from './helpers/posluzitelj'

let p: Posluzitelj | null = null
afterAll(() => spusti(p))

const RUTA = '/api/config/arhiva'
const json = { 'Content-Type': 'application/json' }

function povijest(): Array<any> {
  const db = new Database(join(p!.dom, 'data', 'tasks.db'), { readonly: true })
  try { return db.query("SELECT key, old_value, new_value, changed_by, source FROM settings_history WHERE key = 'ui.sakrij_arhivirane' ORDER BY id").all() as any } finally { db.close() }
}

async function zadatak(title: string, status: string, tags: string[] = [], projectId?: string): Promise<string> {
  const r = await fetch(`${p!.url}/api/tasks`, { method: 'POST', headers: json,
    body: JSON.stringify({ title, description: 'test TASK-6060 — skrivanje arhiviranih iz pregleda', assignee: 'vlasnik', tags, ...(projectId ? { projectId } : {}) }) })
  const t = await r.json() as any
  const id = t.id || t.task?.id
  expect(id).toBeTruthy()
  if (status !== 'pending') {
    const u = await fetch(`${p!.url}/api/tasks/${id}`, { method: 'PUT', headers: json, body: JSON.stringify({ status, blockedReason: 'test', resultSummary: 'test' }) })
    expect(u.status).toBe(200)
  }
  return id
}

describe('HTTP /api/config/arhiva', () => {
  test('zadano sakrij → PUT isključi/uključi uživo, audit, /api/tasks netaknut', async () => {
    p = await podigni()
    await zadatak('[ARHIVA] stari blokirani', 'blocked')
    await zadatak('Cubes otkazan', 'cancelled', ['cubes', 'arhiva'])
    await zadatak('MUSZG blokiran', 'blocked', ['muszg', 'arhiva'])
    await zadatak('stari pending', 'pending', ['arhiva'])
    await zadatak('živi blokirani', 'blocked')
    await zadatak('živi pending', 'pending')
    // arhivirani projekt: zadaci se skrivaju po statusu projekta, BEZ oznake
    const pr = await (await fetch(`${p.url}/api/projects`, { method: 'POST', headers: json, body: JSON.stringify({ id: 'CUBES_TEST', name: 'Cubes test' }) })).json() as any
    const pid = pr.id || pr.project?.id || 'CUBES_TEST'
    const c1 = await zadatak('Cubes blokiran 1', 'blocked', [], pid)
    await zadatak('Cubes blokiran 2', 'blocked', [], pid)
    expect((await (await fetch(`${p.url}${RUTA}`)).json() as any).poRazlogu).toEqual({ oznaka: 4, projekt: 0, povezani: 0 })
    expect((await fetch(`${p.url}/api/projects/${pid}`, { method: 'PUT', headers: json, body: JSON.stringify({ status: 'archived' }) })).status).toBe(200)

    const g0 = await (await fetch(`${p.url}${RUTA}`)).json() as any
    expect(g0).toMatchObject({ kljuc: 'ui.sakrij_arhivirane', sakrij: true, zadano: true, oznaka: 'arhiva', arhiviranih: 6, povijest: [],
      poRazlogu: { oznaka: 4, projekt: 2, povezani: 0 }, arhiviraniProjekti: [pid] })
    expect(g0.poStatusu).toEqual({ blocked: 4, cancelled: 1, pending: 1 })
    // oznaka se zadatku NE dopisuje
    const zc = await (await fetch(`${p.url}/api/tasks/${c1}`)).json() as any
    expect(((zc.task || zc).tags || []).includes('arhiva')).toBe(false)

    const r1 = await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: false, by: 'vlasnik', source: 'config' }) })
    expect(r1.status).toBe(200)
    expect((await r1.json() as any)).toMatchObject({ sakrij: false, updatedBy: 'vlasnik', change: { oldValue: null, newValue: false, changed: true } })
    expect((await (await fetch(`${p.url}${RUTA}`)).json() as any).sakrij).toBe(false)

    // isti upis ne puni audit; nevaljano 400 bez upisa
    await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: false, by: 'vlasnik' }) })
    expect((await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: 'da' }) })).status).toBe(400)
    expect((await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: '{ne json' })).status).toBe(400)
    await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: true, by: 'jelena', source: 'api' }) })

    expect(povijest()).toEqual([
      { key: 'ui.sakrij_arhivirane', old_value: null, new_value: 'false', changed_by: 'vlasnik', source: 'config' },
      { key: 'ui.sakrij_arhivirane', old_value: 'false', new_value: 'true', changed_by: 'jelena', source: 'api' },
    ])

    // filtar je SAMO prikaz: /api/tasks i dalje vraća sve, statusi isti
    const svi = await (await fetch(`${p.url}/api/tasks`)).json() as any
    const popis = Array.isArray(svi) ? svi : svi.tasks
    expect(popis.length).toBe(8)
    expect(popis.filter((t: any) => t.status === 'blocked').length).toBe(2 + 1 + 2)
  }, 30000)

  test('stranica: izvor funkcija ugrađen, kartica s kvačicom i brojač', async () => {
    const html = await (await fetch(`${p!.url}/`)).text()
    expect(html).not.toContain('/*__ARHIVA_PRIKAZ__*/')
    expect(html).toContain('function jeArhiviran')
    expect(html).toContain('function razlogArhive')
    expect(html).toContain('function skrijArhivirane')
    expect(html).toContain('function saOznakomArhive')
    expect(html).toContain('id="info-arhiva-card"')
    expect(html).toContain('id="arhiva-skriveno"')
  })
})

// TASK-6062: kvačica vrijedi i za popis odluka (/api/odluke) i za zadatke POVEZANE s arhiviranima.
describe('HTTP /api/odluke + pravilo (c) povezani', () => {
  test('ON: arhivirani i povezani nisu u odlukama, brojač po razlogu; OFF: svi, ali odlučitelj ih ne uzima', async () => {
    const odl = ['needs-decision']
    const a = await zadatak('arhivirana odluka', 'blocked', [...odl, 'arhiva'])
    const r = await fetch(`${p!.url}/api/tasks`, { method: 'POST', headers: json,
      body: JSON.stringify({ title: 'povezan s arhiviranim', description: 'test TASK-6062 — lanac na arhivirani', assignee: 'vlasnik', tags: odl, blockedBy: [a] }) })
    const b = ((await r.json()) as any).id
    // umjetni lanac dalje: C dijete od B (parent:B) — tranzitivno skriven
    const c = await zadatak('dijete povezanog', 'blocked', [...odl, `parent:${b}`])
    const zivi = await zadatak('živa odluka', 'blocked', odl)

    await fetch(`${p!.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: true, by: 'test' }) })
    const on = await (await fetch(`${p!.url}/api/odluke`)).json() as any
    const ids = on.zadatci.map((z: any) => z.id)
    expect(ids).toContain(zivi)
    for (const x of [a, b, c]) expect(ids).not.toContain(x)
    expect(on.zadatci.some((z: any) => (z.oznake || []).includes('arhiva'))).toBe(false)
    expect(on.ukupno).toBe(ids.length)
    expect(on.arhiva).toMatchObject({ sakrij: true, skriveno: 3, oznaka: 1, projekt: 0, povezani: 2 })
    const cfg = await (await fetch(`${p!.url}${RUTA}`)).json() as any
    expect(cfg.povezani).toEqual(expect.arrayContaining([b, c]))
    expect(cfg.poRazlogu.povezani).toBe(2)

    await fetch(`${p!.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: false, by: 'test' }) })
    const off = await (await fetch(`${p!.url}/api/odluke`)).json() as any
    const po = new Map(off.zadatci.map((z: any) => [z.id, z]))
    for (const x of [a, b, c, zivi]) expect(po.has(x)).toBe(true)
    expect(off.ukupno).toBe(on.ukupno + 3)
    expect(off.arhiva).toMatchObject({ sakrij: false, skriveno: 0 })
    // odlučitelj (odlucitelj.py čita zaOdlucitelja) NIKAD ne uzima arhivirane ni povezane
    for (const x of [a, b, c]) expect((po.get(x) as any).zaOdlucitelja).toBe(false)
    expect((po.get(a) as any).skrivanje).toBe('oznaka')
    expect((po.get(b) as any).skrivanje).toBe('povezani')
    // /api/tasks netaknut
    const svi = await (await fetch(`${p!.url}/api/tasks`)).json() as any
    expect((Array.isArray(svi) ? svi : svi.tasks).map((t: any) => t.id)).toEqual(expect.arrayContaining([a, b, c, zivi]))
  }, 30000)
})
