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
    body: JSON.stringify({ title, description: 'test TASK-6060 — skrivanje arhiviranih iz pregleda', assignee: 'goran', tags, ...(projectId ? { projectId } : {}) }) })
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
    expect((await (await fetch(`${p.url}${RUTA}`)).json() as any).poRazlogu).toEqual({ oznaka: 4, projekt: 0 })
    expect((await fetch(`${p.url}/api/projects/${pid}`, { method: 'PUT', headers: json, body: JSON.stringify({ status: 'archived' }) })).status).toBe(200)

    const g0 = await (await fetch(`${p.url}${RUTA}`)).json() as any
    expect(g0).toMatchObject({ kljuc: 'ui.sakrij_arhivirane', sakrij: true, zadano: true, oznaka: 'arhiva', arhiviranih: 6, povijest: [],
      poRazlogu: { oznaka: 4, projekt: 2 }, arhiviraniProjekti: [pid] })
    expect(g0.poStatusu).toEqual({ blocked: 4, cancelled: 1, pending: 1 })
    // oznaka se zadatku NE dopisuje
    const zc = await (await fetch(`${p.url}/api/tasks/${c1}`)).json() as any
    expect(((zc.task || zc).tags || []).includes('arhiva')).toBe(false)

    const r1 = await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: false, by: 'goran', source: 'config' }) })
    expect(r1.status).toBe(200)
    expect((await r1.json() as any)).toMatchObject({ sakrij: false, updatedBy: 'goran', change: { oldValue: null, newValue: false, changed: true } })
    expect((await (await fetch(`${p.url}${RUTA}`)).json() as any).sakrij).toBe(false)

    // isti upis ne puni audit; nevaljano 400 bez upisa
    await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: false, by: 'goran' }) })
    expect((await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: 'da' }) })).status).toBe(400)
    expect((await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: '{ne json' })).status).toBe(400)
    await fetch(`${p.url}${RUTA}`, { method: 'PUT', headers: json, body: JSON.stringify({ sakrij: true, by: 'jelena', source: 'api' }) })

    expect(povijest()).toEqual([
      { key: 'ui.sakrij_arhivirane', old_value: null, new_value: 'false', changed_by: 'goran', source: 'config' },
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
