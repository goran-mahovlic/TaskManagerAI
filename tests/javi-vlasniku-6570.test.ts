/**
 * TASK-6570: ruta kojom razina 2 revizije blokiranih pita vlasnika čvora (kanal ploče čvora).
 */
import { describe, test, expect } from 'bun:test'
import { javiVlasniku, vlasniciCvora } from '../src/core/JaviVlasniku'

const poslano: string[] = []
const posalji = async (t: string) => { poslano.push(t); return { ok: true } }

describe('javiVlasniku', () => {
  test('samo daemon s ključem — agent/razgovor dobiva 403 i ništa se ne šalje', async () => {
    poslano.length = 0
    for (const p of ['ostali', 'covjek'] as const) {
      const r = await javiVlasniku({ taskId: 'TASK-1', pozivatelj: p, tijelo: { tekst: 'x' }, postoji: () => true, posalji })
      expect(r.status).toBe(403)
    }
    expect(poslano).toEqual([])
  })

  test('daemon: tekst se escapea (HTML parse_mode) i šalje', async () => {
    poslano.length = 0
    const r = await javiVlasniku({ taskId: 'TASK-1', pozivatelj: 'daemon', tijelo: { tekst: 'A <b> & B' }, postoji: () => true, posalji })
    expect(r.status).toBe(200)
    expect(poslano).toEqual(['A &lt;b&gt; &amp; B'])
  })

  test('prazan tekst 400, nepostojeći zadatak 404, kvar kanala 502', async () => {
    expect((await javiVlasniku({ taskId: 'T', pozivatelj: 'daemon', tijelo: {}, postoji: () => true, posalji })).status).toBe(400)
    expect((await javiVlasniku({ taskId: 'T', pozivatelj: 'daemon', tijelo: { tekst: 'x' }, postoji: () => false, posalji })).status).toBe(404)
    const pad = await javiVlasniku({ taskId: 'T', pozivatelj: 'daemon', tijelo: { tekst: 'x' }, postoji: () => true,
      posalji: async () => ({ ok: false, greska: 'chatId nije postavljen' }) })
    expect(pad.status).toBe(502)
    expect(pad.tijelo.greska).toBe('chatId nije postavljen')
  })
})

describe('vlasniciCvora', () => {
  test('samo daemon; nebrojčani unosi ispadaju', () => {
    expect(vlasniciCvora('ostali', () => ['1']).status).toBe(403)
    expect(vlasniciCvora('daemon', () => ['8935983220', '@ime', '']).tijelo).toEqual({ uid: ['8935983220'] })
  })
})
