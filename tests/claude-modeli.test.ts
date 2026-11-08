// TASK-6031: izričiti Claude modeli u izboru — nudi se samo ono što instalirani `claude` CLI podržava.
import { describe, expect, test } from 'bun:test'
import { claudeModeliZaCli, usporediVerzije, procitajVerziju } from '../src/core/models/ClaudeModeli'

const specovi = (v: string | null) => claudeModeliZaCli(v).map(m => m.spec)

describe('ClaudeModeli (TASK-6031)', () => {
  test('usporedba inačica po brojevima, ne po nizu', () => {
    expect(usporediVerzije('2.1.215', '2.1.251')).toBeLessThan(0)
    expect(usporediVerzije('2.1.280', '2.1.251')).toBeGreaterThan(0)
    expect(usporediVerzije('2.1.280', '2.1.280')).toBe(0)
    expect(usporediVerzije('2.10.0', '2.9.9')).toBeGreaterThan(0)
  })

  test('procitajVerziju čita izlaz `claude --version`', () => {
    expect(procitajVerziju('2.1.215 (Claude Code)\n')).toBe('2.1.215')
    expect(procitajVerziju('neočekivano')).toBeNull()
  })

  test('node-A (CLI 2.1.215): stari Opusi i Sonnet 5 da, Opus 5.5 i Fable 5.1 ne', () => {
    const s = specovi('2.1.215')
    for (const m of ['claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-sonnet-5', 'claude-fable-5'])
      expect(s).toContain(`anthropic:${m}`)
    expect(s).not.toContain('anthropic:claude-opus-5-5')
    expect(s).not.toContain('anthropic:claude-fable-5-1')
  })

  test('CLI 2.1.251: Fable 5.1 da, Opus 5.5 još ne', () => {
    const s = specovi('2.1.251')
    expect(s).toContain('anthropic:claude-fable-5-1')
    expect(s).not.toContain('anthropic:claude-opus-5-5')
  })

  test('CLI 2.1.280: svi', () => {
    expect(specovi('2.1.280')).toContain('anthropic:claude-opus-5-5')
  })

  test('nepoznata inačica: modeli s donjom granicom CLI-ja se ne nude (neispravne ne nuditi)', () => {
    const s = specovi(null)
    expect(s).toContain('anthropic:claude-opus-5')
    expect(s).not.toContain('anthropic:claude-opus-5-5')
    expect(s).not.toContain('anthropic:claude-fable-5-1')
  })

  test('nepostojeći ID-evi 5.1/5.2 nisu u ponudi; svi su spawnable s ispravnim tierom', () => {
    const svi = claudeModeliZaCli('9.9.9')
    expect(svi.map(m => m.model)).not.toContain('claude-opus-5-1')
    expect(svi.map(m => m.model)).not.toContain('claude-opus-5-2')
    for (const m of svi) {
      expect(m.spawnable).toBe(true)
      expect(m.provider).toBe('anthropic')
      expect(m.tier).toBe(m.model.includes('opus') ? 'frontier' : 'strong')
    }
    expect(svi.find(m => m.model === 'claude-opus-5')?.label).toBe('Claude Opus 5')
  })
})
