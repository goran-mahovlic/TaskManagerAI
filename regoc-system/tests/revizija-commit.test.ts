/**
 * revizija-commit.test.ts — klasa blokade `commit` (TASK-070).
 *
 * Kvar: GitCommitGate blokira s „BLOCKED: vratar commita (no_commit) …”, a revizija blokiranih
 * taj razlog nije prepoznavala (klasa `nepoznato`, razina 2, sljedeći pokušaj za 24 h). Commit
 * dodan poslije blokade (TASK-061, TASK-063) nije pokretao ništa.
 *
 * Ugovor: revizija u svakom prolazu ponovi `findTaskCommits`. Commit postoji → `zatvori-commit`
 * (bez novog rada agenta). Ne postoji → `vrati-commit` s uputom „commitaj u ~/app/<repo> s ID-em".
 */
import { describe, test, expect } from 'bun:test'
import {
  klasificirajBlokadu, decideBlockedTask, evaluateBlockedTasks, provjeriCommit, makeBlockedReviewLookup,
  DEFAULT_BLOCKED_REVIEW_CONFIG, PUSTANJA_SA_SPAWNOM, sljedecaRevizijaMs, skupinaBlokade, loadBlockedReviewConfig,
  type BlockedTask, type BlockedReviewInput,
} from '../StaleWatchdog'
import { DEFAULT_GIT_COMMIT_GATE_CONFIG, formatCommitUputa, type CommitRef, type GitCommitGateConfig } from '../GitCommitGate'

const H = 3_600_000
const NOW = Date.parse('2026-11-01T14:00:00Z')
const RAZLOG = 'BLOCKED: vratar commita (no_commit) — zadatak lanca nema nijedan commit — rad koji nije commitan nestaje s radnim stablom (pravilo 15)'
const CFG = { ...DEFAULT_BLOCKED_REVIEW_CONFIG, klaseUzivo: [...DEFAULT_BLOCKED_REVIEW_CONFIG.klaseUzivo] }
// Bez `~/app/*`: test ne smije ovisiti o repozitorijima stroja na kojem se vrti.
const GCFG: GitCommitGateConfig = { ...DEFAULT_GIT_COMMIT_GATE_CONFIG, repos: [], repoDokumenata: '~/app/tijekovi' }

function zadatak(o: Partial<BlockedTask> = {}): BlockedTask {
  return {
    id: 'TASK-061', title: 'razrada tijeka izrade aplikacija', assignee: 'kosjenka', status: 'blocked',
    tags: ['ulaz', 'izvor:telegram', 'tezina:71', 'lanac', 'nalog'], blockedReason: RAZLOG,
    description: 'Prijedlog tijeka rada kao dokument.', ...o,
  } as BlockedTask
}

const COMMITI: CommitRef[] = [{ sha: '64ac8b3', via: 'repo', repo: '/x/app/tijekovi' }]

function ulaz(t: BlockedTask, dokaz: CommitRef[], o: Partial<BlockedReviewInput> = {}): BlockedReviewInput {
  return {
    now: NOW, config: CFG, ulazakMs: NOW - 2 * H, redrive: 0,
    uzrokNestao: { ok: true, razlog: 'disk 50 %' }, projektArhiviran: false, rjesenoDrugdje: null,
    procjenaUsd: 1, ukupnoUsd: 0, commit: provjeriCommit(t, GCFG, () => dokaz), ...o,
  }
}

describe('klasa commit — prepoznavanje', () => {
  test('razlog vratara commita daje klasu commit, ne nepoznato', () => {
    const k = klasificirajBlokadu(zadatak(), { rizikPreteze: false })
    expect(k.klasa).toBe('commit')
    expect(k.izvor).toBe('GitCommitGate no_commit')
  })

  test('strojni kod COMMIT: također daje klasu commit', () => {
    expect(klasificirajBlokadu(zadatak({ blockedReason: 'COMMIT: čeka commit' }), { rizikPreteze: false }).klasa).toBe('commit')
  })

  test('oznaka blok:commit (nakon prvog prolaza) zadržava klasu', () => {
    expect(klasificirajBlokadu(zadatak({ blockedReason: '', tags: ['lanac', 'blok:commit'] }), { rizikPreteze: false }).klasa).toBe('commit')
  })

  test('commit je u klaseUzivo po zadanom i u skupini „ponovno”', () => {
    expect(DEFAULT_BLOCKED_REVIEW_CONFIG.klaseUzivo).toContain('commit')
    const t = zadatak()
    expect(skupinaBlokade(t, { klasa: 'commit', presuda: 'ceka' }, CFG)).toBe('ponovno')
  })

  test('sljedeća revizija je za sat, ne za 24 h (kao nepoznato)', () => {
    expect(sljedecaRevizijaMs('commit', 0, NOW, CFG)).toBe(NOW + H)
  })

  test('postavke bez commit u klaseUzivo ne ruše učitavanje', () => {
    const c = loadBlockedReviewConfig('/nepostoji/stale-watchdog.json')
    expect(c.klaseUzivo).toContain('commit')
  })
})

describe('klasa commit — commit postoji → zatvori', () => {
  test('dokaz iz gita daje zatvori-commit s commitima i oznakom blok:commit', () => {
    const t = zadatak()
    const d = decideBlockedTask(t, ulaz(t, COMMITI))
    expect(d.klasa).toBe('commit')
    expect(d.presuda).toBe('zatvori-commit')
    expect(d.commiti?.map(c => c.sha)).toEqual(['64ac8b3'])
    expect(d.oznake).toContain('blok:commit')
    expect(d.razlog).toContain('64ac8b3')
  })

  test('zatvara odmah, i prije roka od sat vremena (nema novog rada)', () => {
    const t = zadatak()
    const d = decideBlockedTask(t, ulaz(t, COMMITI, { ulazakMs: NOW - 60_000 }))
    expect(d.presuda).toBe('zatvori-commit')
  })

  test('zatvaranje ne troši proračun puštanja', () => {
    expect(PUSTANJA_SA_SPAWNOM).not.toContain('zatvori-commit')
    const t = zadatak()
    const sve = evaluateBlockedTasks([t], {
      now: NOW, config: { ...CFG, maxPustanjaPoProlazu: 0 } as any, ulaz: x => ulaz(x, COMMITI),
      budzet: { pustenoUsdDanas: 999, pustenoBrojDanas: 999, spawnova24h: 0 },
    })
    expect(sve[0]!.presuda).toBe('zatvori-commit')
  })

  test('oznaka samo-tekst dodana poslije blokade također zatvara', () => {
    const t = zadatak({ tags: ['lanac', 'samo-tekst'] })
    const d = decideBlockedTask(t, ulaz(t, []))
    expect(d.presuda).toBe('zatvori-commit')
  })

  test('vratar isključen (live=false) — ploča bi pustila, pa revizija zatvara', () => {
    const t = zadatak()
    const c = provjeriCommit(t, { ...GCFG, live: false }, () => [])
    expect(c.prihvaca).toBe(true)
  })
})

describe('klasa commit — commita nema → vrati izvršitelju s uputom', () => {
  test('nakon roka: vrati-commit s uputom „commitaj u ~/app/<repo> s ID-em zadatka”', () => {
    const t = zadatak()
    const d = decideBlockedTask(t, ulaz(t, []))
    expect(d.presuda).toBe('vrati-commit')
    expect(d.uputa).toContain('commitaj ga u ~/app/<repo> s ID-em zadatka')
    expect(d.uputa).toContain('TASK-061')
    expect(d.uputa).toContain('~/app/tijekovi')
    expect(d.oznake).toContain('blok:commit')
    expect(d.oznake).toContain('redrive:1')
  })

  test('prije roka čeka — da commit može dodati netko drugi', () => {
    const t = zadatak()
    const d = decideBlockedTask(t, ulaz(t, [], { ulazakMs: NOW - 10 * 60_000 }))
    expect(d.presuda).toBe('ceka')
  })

  test('potrošeni povrati → strop (Goranu), ne beskrajna petlja', () => {
    const t = zadatak({ tags: ['lanac', 'redrive:3'] })
    const d = decideBlockedTask(t, ulaz(t, []))
    expect(d.presuda).toBe('strop')
    expect(d.oznake).toContain('waiting-for-human')
  })

  test('uzrok (disk, kvota, vrata) nije nestao → čeka', () => {
    const t = zadatak()
    const d = decideBlockedTask(t, ulaz(t, [], { uzrokNestao: { ok: false, razlog: 'disk 3 %' } }))
    expect(d.presuda).toBe('ceka')
  })

  test('assignee bez agenta → razina 2', () => {
    const t = zadatak({ assignee: 'regoc' })
    expect(decideBlockedTask(t, ulaz(t, [])).presuda).toBe('razina2')
  })

  test('povrat troši proračun prolaza (novi spawn)', () => {
    const t = zadatak()
    const sve = evaluateBlockedTasks([t], {
      now: NOW, config: { ...CFG, maxPustanjaPoProlazu: 0 } as any, ulaz: x => ulaz(x, []),
      budzet: { pustenoUsdDanas: 0, pustenoBrojDanas: 0, spawnova24h: 0 },
    })
    expect(sve[0]!.presuda).toBe('ceka')
    expect(sve[0]!.uputa).toBeUndefined()
  })

  test('git nije pregledan u prolazu → čeka', () => {
    const t = zadatak()
    expect(decideBlockedTask(t, ulaz(t, [], { commit: undefined })).presuda).toBe('ceka')
  })
})

describe('lookup ponovi findTaskCommits u svakom prolazu', () => {
  const db = { prepare: (_: string) => ({ get: () => undefined, all: () => [] }) }

  test('za klasu commit poziva dokaz iz gita i vraća ga u ulazu', () => {
    const pozvano: string[] = []
    const lookup = makeBlockedReviewLookup(db as any, {
      now: NOW, config: CFG, uzrok: { ok: true, razlog: '' }, gitConfig: GCFG,
      gitDokaz: (id) => { pozvano.push(id); return COMMITI },
    })
    const u = lookup(zadatak())
    expect(pozvano).toEqual(['TASK-061'])
    expect(u.commit?.prihvaca).toBe(true)
  })

  test('za druge klase git se ne pita', () => {
    const pozvano: string[] = []
    const lookup = makeBlockedReviewLookup(db as any, {
      now: NOW, config: CFG, uzrok: { ok: true, razlog: '' }, gitConfig: GCFG,
      gitDokaz: (id) => { pozvano.push(id); return [] },
    })
    expect(lookup(zadatak({ blockedReason: 'Spawn prekinut' })).commit).toBeUndefined()
    expect(pozvano).toEqual([])
  })
})

describe('uputa vratara commita', () => {
  test('imenuje repozitorij za dokumente iz postavke', () => {
    const u = formatCommitUputa('task-063', { ...GCFG, repoDokumenata: '~/app/drugo' })
    expect(u).toContain('TASK-063')
    expect(u).toContain('~/app/drugo')
    expect(u).toContain('REGOC-STATUS: DONE')
  })
})
