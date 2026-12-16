/**
 * TASK-6500 — mirujući pg Pool ne smije držati proces živim.
 * Bez `allowExitOnIdle` svaki CLI nad pgvectorom visi idleTimeoutMillis (30 s)
 * nakon zadnjeg upita (izmjereno u glavnom stablu: rag-query 30,5 s → 0,28 s).
 * Provjera se radi lažnim `pg` modulom koji bilježi opcije Poola — bez mreže.
 */
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { PgVectorAdapter, postaviPgModulZaTest } from '../src/rag/adapters/pgvector-adapter'

afterAll(() => postaviPgModulZaTest('pg'))

test('PgVectorAdapter stvara Pool s allowExitOnIdle: true (CLI ne visi 30 s)', async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'pgizlaz-'))
  const lazni = join(dir, 'lazni-pg.ts')
  writeFileSync(lazni, `
    export class Pool {
      constructor(opts) { globalThis.__pgOpcije = opts }
      on() {}
      async query() { return { rows: [{ version: 'PostgreSQL 18', extversion: '0.8' }] } }
      async end() {}
    }`)
  postaviPgModulZaTest(lazni)
  const a = new PgVectorAdapter({ host: '127.0.0.1', port: 1, database: 'v', user: 'u', password: 'x' })
  await a.healthCheck()
  const o = (globalThis as any).__pgOpcije
  expect(o).toBeDefined()
  expect(o.allowExitOnIdle).toBe(true)
  expect(o.idleTimeoutMillis).toBe(30000)
})
