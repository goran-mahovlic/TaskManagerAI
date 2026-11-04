/**
 * NacinNaplate — plaća li čvor Claude po potrošnji (API ključ) ili je na pretplati (OAuth), TASK-5959.
 *
 * Zašto: na pretplati `total_cost_usd` iz CLI-ja NIJE naplata nego procjena po cjeniku API-ja.
 * Mac čvor 4. 11. 2026.: TASK-131 „potrošio” 10,55 USD → revizija blokiranih ga je predala čovjeku
 * kao novac (blok:novac), a pravi uzrok je bila kvota sesije 100 % (429). Na pretplati je mjerilo
 * postotak kvote (session_usage), na API ključu USD strop ostaje.
 *
 * Redoslijed (prvi pogodak odlučuje):
 *   1. izričita postavka `pretplata` | `kljuc` (config/stale-watchdog.json, `blocked.nacinNaplate`);
 *   2. token pretplate `CLAUDE_CODE_OAUTH_TOKEN` u okolini ili spremištu tajni → pretplata;
 *   3. mjerilo kvote sesije ima postotak (rate-limit zaglavlja postoje samo na pretplati) → pretplata;
 *   4. `ANTHROPIC_API_KEY` → kljuc;
 *   5. ništa od toga → kljuc: kad se ne zna, novčana vrata ostaju (fail-closed).
 *
 * Ista datoteka živi u paketu (src/core) i u kompletu (regoc-system) — test drži da su jednake.
 * Bez putanja i bez I/O-a: sve se predaje.
 */

export type NacinNaplate = 'pretplata' | 'kljuc'
export type PostavkaNaplate = 'auto' | NacinNaplate

export interface UlazNaplate {
  /** `auto` (zadano), `pretplata` ili `kljuc`; sve ostalo znači `auto`. */
  postavka?: unknown
  env?: Record<string, string | undefined>
  /** Čitač spremišta tajni čvora (ime → vrijednost ili null). */
  tajna?: (ime: string) => string | null | undefined
  /** Zadnji poznati postotak sesije iz mjerila (session_usage), ili null. */
  postotakSesije?: number | null
}

export function postavkaNaplate(v: unknown): PostavkaNaplate {
  return v === 'pretplata' || v === 'kljuc' ? v : 'auto'
}

const ima = (v: unknown) => typeof v === 'string' && v.trim().length > 0

export function odrediNacinNaplate(u: UlazNaplate): { nacin: NacinNaplate; izvor: string } {
  const p = postavkaNaplate(u.postavka)
  if (p !== 'auto') return { nacin: p, izvor: `postavka nacinNaplate=${p}` }
  const env = u.env || {}
  const tajna = (ime: string) => { try { return u.tajna ? u.tajna(ime) : null } catch { return null } }
  if (ima(env.CLAUDE_CODE_OAUTH_TOKEN)) return { nacin: 'pretplata', izvor: 'token pretplate u okolini' }
  if (ima(tajna('CLAUDE_CODE_OAUTH_TOKEN'))) return { nacin: 'pretplata', izvor: 'token pretplate u spremištu' }
  if (typeof u.postotakSesije === 'number' && Number.isFinite(u.postotakSesije)) {
    return { nacin: 'pretplata', izvor: 'mjerilo kvote sesije (rate-limit zaglavlja pretplate)' }
  }
  if (ima(env.ANTHROPIC_API_KEY) || ima(tajna('ANTHROPIC_API_KEY'))) return { nacin: 'kljuc', izvor: 'API ključ' }
  return { nacin: 'kljuc', izvor: 'nepoznato — USD strop ostaje' }
}

/** Iznos za zapis i poruke: na pretplati jasno označen kao ekvivalent API-ja, ne naplata. */
export function oznakaUsd(usd: number, nacin: NacinNaplate | undefined): string {
  const s = `${(Number(usd) || 0).toFixed(2)} USD`
  return nacin === 'pretplata' ? `${s} ekv. API (pretplata, bez naplate)` : s
}
