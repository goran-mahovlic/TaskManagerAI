/**
 * TASK-6060: kvačica „sakrij arhivirane” — definicija „arhiviran” na jednom mjestu (oznaka `arhiva`,
 * zastarjelo: prefiks `[ARHIVA]`), bez obzira na status; postavka `ui.sakrij_arhivirane` s auditom.
 */
import { describe, test, expect } from 'bun:test'
import { Database } from 'bun:sqlite'
import {
  jeArhiviran, skrijArhivirane, skriptaArhive, ugradiArhivu, OZNAKA_SKRIPTE_ARHIVE, saOznakomArhive,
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
    expect(off).toEqual({ zadaci, skriveno: 0 })
    expect(off.zadaci).toBe(zadaci)
  })
  test('saOznakomArhive dodaje arhiva jednom', () => {
    expect(saOznakomArhive(['a'])).toEqual(['a', 'arhiva'])
    expect(saOznakomArhive(['a', 'Arhiva'])).toEqual(['a', 'Arhiva'])
    expect(saOznakomArhive(undefined)).toEqual(['arhiva'])
    expect(saOznakomArhive('x, y')).toEqual(['x', 'y', 'arhiva'])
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
    expect(postaviSakrijArhivu(d, false, 'goran', 'config')).toMatchObject({ oldValue: null, newValue: false, changed: true })
    expect(citajSakrijArhivu(d)).toMatchObject({ sakrij: false, updatedBy: 'goran' })
    expect(postaviSakrijArhivu(d, false, 'goran', 'config').changed).toBe(false)
    postaviSakrijArhivu(d, true, 'jelena', 'api')
    const h = povijestSakrijArhivu(d, 10)
    expect(h.length).toBe(2)
    expect(h[0]).toMatchObject({ key: SAKRIJ_ARHIVU_KLJUC, old_value: 'false', new_value: 'true', changed_by: 'jelena', source: 'api' })
    expect(h[1]).toMatchObject({ old_value: null, new_value: 'false', changed_by: 'goran', source: 'config' })
  })
  test('parsiranje ulaza: samo boolean (ili "true"/"false")', () => {
    expect(parsirajSakrij(true)).toEqual({ ok: true, value: true })
    expect(parsirajSakrij('false')).toEqual({ ok: true, value: false })
    expect(parsirajSakrij(1).ok).toBe(false)
    expect(parsirajSakrij(undefined).ok).toBe(false)
  })
})
