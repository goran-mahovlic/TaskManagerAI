// ─── ArhivaPrikaz (TASK-6060) ────────────────────────────────────────────────
// JEDNA kvačica na Config stranici: skriva li pregled zadataka (ploča, popis zadataka projekta)
// ARHIVIRANE zadatke — bez obzira na status (blocked, cancelled, completed, pending…).
//
// „Arhiviran” je ovdje definiran JEDNOM: oznaka `arhiva` (izvor istine — tjedni pregled
// blokiranih i gumb „[ARHIVA]” na kartici je dodaju) ili, kao zastarjeli zapis iste stvari,
// naslov koji počinje s `[ARHIVA]`. Ploča u pregledniku dobiva IZVOR ovih funkcija
// (`skriptaArhive`), ne prepisanu kopiju.
//
// Filtar je SAMO prikaz: status se ne mijenja, `/api/tasks` vraća sve kao i prije, a daemon,
// StaleWatchdog i tjedni pregled blokiranih ovu postavku ne čitaju.
//
// Postavka živi u `settings` (ključ `ui.sakrij_arhivirane`, zadano: SAKRIJ), svaka promjena
// je redak u `settings_history` u istoj transakciji — kao `agents.max_concurrent`.

import type { Database } from 'bun:sqlite'
import { ensureSettingsSchema } from './ConcurrencySetting'

export const ARHIVA_OZNAKA = 'arhiva'
export const SAKRIJ_ARHIVU_KLJUC = 'ui.sakrij_arhivirane'
export const SAKRIJ_ARHIVU_ZADANO = true
export const OZNAKA_SKRIPTE_ARHIVE = '/*__ARHIVA_PRIKAZ__*/'

// Funkcije ispod idu u preglednik kao izvor (`.toString()`): bez uvoza i vanjskih imena
// osim međusobnih poziva.

export function jeArhiviran(t: { title?: string; tags?: unknown } | null | undefined): boolean {
  if (!t) return false
  var tags: any = t.tags
  var popis: unknown[] = Array.isArray(tags) ? tags : (typeof tags === 'string' ? tags.split(',') : [])
  for (var i = 0; i < popis.length; i++) {
    if (String(popis[i]).trim().toLowerCase() === 'arhiva') return true
  }
  return /^\s*\[ARHIVA\]/i.test(String(t.title || ''))
}

export function skrijArhivirane<T extends { title?: string; tags?: unknown }>(
  zadaci: T[], sakrij: boolean,
): { zadaci: T[]; skriveno: number } {
  if (!sakrij) return { zadaci: zadaci, skriveno: 0 }
  var ostali: T[] = []
  var skriveno = 0
  for (var i = 0; i < zadaci.length; i++) {
    if (jeArhiviran(zadaci[i])) skriveno++
    else ostali.push(zadaci[i])
  }
  return { zadaci: ostali, skriveno: skriveno }
}

/** Skripta za ploču: iste funkcije kao na poslužitelju. */
export function skriptaArhive(): string {
  return [jeArhiviran.toString(), skrijArhivirane.toString(), saOznakomArhive.toString()].join('\n')
}

export function ugradiArhivu(html: string): string {
  return html.replace(OZNAKA_SKRIPTE_ARHIVE, () => skriptaArhive())
}

/** Oznake zadatka s dodanom `arhiva` (bez dvostrukih) — za radnju „arhiviraj”. */
export function saOznakomArhive(tags: unknown): string[] {
  var ulaz: unknown[] = Array.isArray(tags) ? tags : (typeof tags === 'string' ? tags.split(',') : [])
  var popis: string[] = []
  var ima = false
  for (var i = 0; i < ulaz.length; i++) {
    var o = String(ulaz[i]).trim()
    if (!o) continue
    if (o.toLowerCase() === 'arhiva') ima = true
    popis.push(o)
  }
  if (!ima) popis.push('arhiva')
  return popis
}

// ─── Postavka ────────────────────────────────────────────────────────────────

export type SakrijArhivu = { sakrij: boolean; updatedBy: string | null; updatedAt: string | null }
export type PromjenaSakrij = { oldValue: boolean | null; newValue: boolean; changedBy: string; changed: boolean }

export function parsirajSakrij(raw: unknown): { ok: true; value: boolean } | { ok: false; error: string } {
  if (typeof raw === 'boolean') return { ok: true, value: raw }
  if (raw === 'true' || raw === 'false') return { ok: true, value: raw === 'true' }
  return { ok: false, error: 'sakrij mora biti true ili false' }
}

/** Nepostojeća tablica ili redak = zadano (SAKRIJ). */
export function citajSakrijArhivu(db: Database): SakrijArhivu {
  try {
    const r = db.query('SELECT value, updated_by, updated_at FROM settings WHERE key = ?').get(SAKRIJ_ARHIVU_KLJUC) as any
    if (!r) return { sakrij: SAKRIJ_ARHIVU_ZADANO, updatedBy: null, updatedAt: null }
    return { sakrij: r.value !== 'false', updatedBy: r.updated_by ?? null, updatedAt: r.updated_at ?? null }
  } catch {
    return { sakrij: SAKRIJ_ARHIVU_ZADANO, updatedBy: null, updatedAt: null }
  }
}

export function postaviSakrijArhivu(db: Database, sakrij: boolean, by: string, source = 'api'): PromjenaSakrij {
  ensureSettingsSchema(db)
  return db.transaction(() => {
    const r = db.query('SELECT value FROM settings WHERE key = ?').get(SAKRIJ_ARHIVU_KLJUC) as any
    const staro = r ? r.value !== 'false' : null
    if (staro === sakrij) return { oldValue: staro, newValue: sakrij, changedBy: by, changed: false }
    db.query(`INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(SAKRIJ_ARHIVU_KLJUC, String(sakrij), by)
    db.query('INSERT INTO settings_history (key, old_value, new_value, changed_by, source) VALUES (?, ?, ?, ?, ?)')
      .run(SAKRIJ_ARHIVU_KLJUC, staro === null ? null : String(staro), String(sakrij), by, source)
    return { oldValue: staro, newValue: sakrij, changedBy: by, changed: true }
  })()
}

export function povijestSakrijArhivu(db: Database, n = 10): Array<Record<string, unknown>> {
  try {
    return db.query('SELECT key, old_value, new_value, changed_by, source, changed_at FROM settings_history WHERE key = ? ORDER BY id DESC LIMIT ?')
      .all(SAKRIJ_ARHIVU_KLJUC, n) as any
  } catch { return [] }
}
