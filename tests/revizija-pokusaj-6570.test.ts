/**
 * TASK-6570: ploča sudi isto kao daemon — `prolazno` s potrošenim FailRequeueom (pokusaj:N ≥ maxRedrive),
 * a `prolazno` nije uživo, ide na razinu 2 umjesto vječnog `pusti` koji se nikad ne izvede (TASK-270, Mac).
 */
import { describe, test, expect } from 'bun:test'
import {
  decideBlockedTask, DEFAULT_BLOCKED_REVIEW_CONFIG, pokusajIzOznaka, type BlockedTask, type BlockedReviewInput,
} from '../src/core/RevizijaBlokiranih'

const NOW = Date.parse('2026-12-22T15:00:00Z')
const t = (tags: string[]): BlockedTask => ({ id: 'TASK-270', title: 'QA', assignee: 'potjeh', status: 'blocked', tags,
  blockedReason: 'Spawn prekinut: proces je sam izašao s kodom 1' } as BlockedTask)
const u = (klaseUzivo: any[]): BlockedReviewInput => ({ now: NOW, config: { ...DEFAULT_BLOCKED_REVIEW_CONFIG, klaseUzivo },
  ulazakMs: NOW - 7 * 86_400_000, redrive: 0, uzrokNestao: { ok: true, razlog: 'ok' }, projektArhiviran: false,
  rjesenoDrugdje: null, procjenaUsd: 1, ukupnoUsd: 0 } as BlockedReviewInput)

describe('ploča: pokusaj:N i razina 2', () => {
  test('pokusajIzOznaka', () => { expect(pokusajIzOznaka(['pokusaj:3'])).toBe(3) })
  test('pokusaj:3, prolazno nije uživo → razina2', () => {
    expect(decideBlockedTask(t(['pokusaj:3']), u(['lanac', 'deploy'])).presuda).toBe('razina2')
  })
  test('pokusaj:3, prolazno JEST uživo → puštanje uz proračun (staro pravilo, redrive strop)', () => {
    expect(decideBlockedTask(t(['pokusaj:3']), u(['lanac', 'deploy', 'prolazno'])).presuda).toBe('pusti')
  })
})
