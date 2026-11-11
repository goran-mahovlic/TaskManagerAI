// ─── ArhivaPrikaz (TASK-6060) ────────────────────────────────────────────────
// JEDNA kvačica na Config stranici: skriva li pregled zadataka (ploča, popis zadataka projekta)
// ARHIVIRANE zadatke — bez obzira na status (blocked, cancelled, completed, pending…).
//
// „Arhiviran” je ovdje definiran JEDNOM (`razlogArhive`):
//   • 'oznaka'  — oznaka `arhiva` (izvor istine — tjedni pregled blokiranih i gumb „[ARHIVA]” je
//                 dodaju) ili, kao zastarjeli zapis iste stvari, naslov koji počinje s `[ARHIVA]`;
//   • 'projekt' — projekt zadatka ima `projects.status = archived`. Izvodi se iz statusa projekta
//                 (zadacima se NE dopisuje oznaka), pa arhiviranje projekta vrijedi odmah.
// Ploča u pregledniku dobiva IZVOR ovih funkcija (`skriptaArhive`), ne prepisanu kopiju.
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

type ZadatakArhive = { title?: string; tags?: unknown; projectId?: string | null; project_id?: string | null }

/** 'oznaka' | 'projekt' | null. `arhiviraniProjekti` = ID-jevi projekata sa status = archived. */
export function razlogArhive(t: ZadatakArhive | null | undefined, arhiviraniProjekti?: string[] | null): 'oznaka' | 'projekt' | null {
  if (!t) return null
  var tags: any = t.tags
  var popis: unknown[] = Array.isArray(tags) ? tags : (typeof tags === 'string' ? tags.split(',') : [])
  for (var i = 0; i < popis.length; i++) {
    if (String(popis[i]).trim().toLowerCase() === 'arhiva') return 'oznaka'
  }
  if (/^\s*\[ARHIVA\]/i.test(String(t.title || ''))) return 'oznaka'
  var pid = t.projectId || t.project_id
  if (pid && arhiviraniProjekti && arhiviraniProjekti.indexOf(pid) >= 0) return 'projekt'
  return null
}

export function jeArhiviran(t: ZadatakArhive | null | undefined, arhiviraniProjekti?: string[] | null): boolean {
  return razlogArhive(t, arhiviraniProjekti) !== null
}

type ZadatakVeze = ZadatakArhive & { id?: unknown; status?: unknown; blockedBy?: unknown; blocks?: unknown }

/**
 * TASK-6062 pravilo (c) POVEZANI: ID-jevi OTVORENIH (nije completed/cancelled) nearhiviranih
 * zadataka povezanih s arhiviranim — tranzitivno. Veze: `blockedBy`, `blocks`, oznaka
 * `parent:<ID>` (oba smjera) i zajednička oznaka `lanac:<x>` (voditelj lanca i članovi).
 * Izvor je svaki arhivirani zadatak (bilo koji status); zatvoren nearhivirani zadatak se ne
 * skriva i lanac kroz njega ne ide dalje (njegov nastavak je novi posao).
 */
export function povezaniSArhivom(svi: ZadatakVeze[], arhiviraniProjekti?: string[] | null): string[] {
  var popisOd = function (v: unknown): string[] {
    var a: unknown[] = Array.isArray(v) ? v : (typeof v === 'string' && v ? v.split(',') : [])
    var r: string[] = []
    for (var i = 0; i < a.length; i++) { var x = String(a[i]).trim(); if (x) r.push(x) }
    return r
  }
  // Object.create(null): ID ili oznaka poput `parent:constructor` / `__proto__` ne smije pogoditi prototip.
  var po: Record<string, ZadatakVeze> = Object.create(null)
  var susjedi: Record<string, string[]> = Object.create(null)
  var lanci: Record<string, string[]> = Object.create(null)
  var spoji = function (a: string, b: string) {
    if (a === b || !po[a] || !po[b]) return
    susjedi[a].push(b); susjedi[b].push(a)
  }
  for (var i = 0; i < svi.length; i++) {
    if (!svi[i] || svi[i].id == null) continue
    var id = String(svi[i].id)
    po[id] = svi[i]; susjedi[id] = []
  }
  for (var k in po) {
    var t = po[k]
    var veze = popisOd(t.blockedBy).concat(popisOd(t.blocks))
    var oznake = popisOd(t.tags)
    for (var j = 0; j < oznake.length; j++) {
      var o = oznake[j]
      if (o.indexOf('parent:') === 0) veze.push(o.slice(7).trim())
      else if (o.indexOf('lanac:') === 0) (lanci[o] = lanci[o] || []).push(k)
    }
    for (var j = 0; j < veze.length; j++) spoji(k, veze[j])
  }
  for (var l in lanci) for (var j = 1; j < lanci[l].length; j++) spoji(lanci[l][0], lanci[l][j])
  var vidjen: Record<string, boolean> = Object.create(null)
  var red: string[] = []
  for (var k in po) if (razlogArhive(po[k], arhiviraniProjekti)) { vidjen[k] = true; red.push(k) }
  var nadjeni: string[] = []
  while (red.length) {
    var x = red.pop() as string
    var ss = susjedi[x]
    for (var j = 0; j < ss.length; j++) {
      var y = ss[j]
      if (vidjen[y]) continue
      vidjen[y] = true
      var st = String(po[y].status || '')
      if (st === 'completed' || st === 'cancelled') continue
      nadjeni.push(y); red.push(y)
    }
  }
  return nadjeni
}

/** Zašto se zadatak skriva: vlastiti razlog (oznaka/projekt) ima prednost pred 'povezani'. */
export function razlogSkrivanja(t: ZadatakVeze | null | undefined, arhiviraniProjekti?: string[] | null, povezani?: string[] | null): 'oznaka' | 'projekt' | 'povezani' | null {
  var r = razlogArhive(t, arhiviraniProjekti)
  if (r) return r
  if (t && t.id != null && povezani && povezani.indexOf(String(t.id)) >= 0) return 'povezani'
  return null
}

/**
 * `povezani` (pravilo c) se računa nad `zadaci` ako nije zadan; ploča predaje uniju popisa
 * s poslužitelja (on vidi SVE zadatke) i lokalnog izračuna.
 */
export function skrijArhivirane<T extends ZadatakVeze>(
  zadaci: T[], sakrij: boolean, arhiviraniProjekti?: string[] | null, povezani?: string[] | null,
): { zadaci: T[]; skriveno: number; oznaka: number; projekt: number; povezani: number } {
  if (!sakrij) return { zadaci: zadaci, skriveno: 0, oznaka: 0, projekt: 0, povezani: 0 }
  var pov = povezani || povezaniSArhivom(zadaci, arhiviraniProjekti)
  var ostali: T[] = []
  var n = { oznaka: 0, projekt: 0, povezani: 0 }
  for (var i = 0; i < zadaci.length; i++) {
    var r = razlogSkrivanja(zadaci[i], arhiviraniProjekti, pov)
    if (r) n[r]++
    else ostali.push(zadaci[i])
  }
  return { zadaci: ostali, skriveno: n.oznaka + n.projekt + n.povezani, oznaka: n.oznaka, projekt: n.projekt, povezani: n.povezani }
}

/** Skripta za ploču: iste funkcije kao na poslužitelju. */
export function skriptaArhive(): string {
  return [razlogArhive.toString(), jeArhiviran.toString(), povezaniSArhivom.toString(), razlogSkrivanja.toString(), skrijArhivirane.toString(), saOznakomArhive.toString()].join('\n')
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

/** ID-jevi projekata sa status = archived (prazno ako tablice nema). */
export function arhiviraniProjekti(db: Database): string[] {
  try {
    return (db.query("SELECT id FROM projects WHERE status = 'archived' ORDER BY id").all() as any[]).map(r => String(r.id))
  } catch { return [] }
}

export function povijestSakrijArhivu(db: Database, n = 10): Array<Record<string, unknown>> {
  try {
    return db.query('SELECT key, old_value, new_value, changed_by, source, changed_at FROM settings_history WHERE key = ? ORDER BY id DESC LIMIT ?')
      .all(SAKRIJ_ARHIVU_KLJUC, n) as any
  } catch { return [] }
}
