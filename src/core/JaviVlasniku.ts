/**
 * JaviVlasniku — `POST /api/tasks/:id/javi-vlasniku {tekst}` (TASK-6570).
 *
 * Razina 2 revizije blokiranih pita VLASNIKA ČVORA (grupa iz telegram.json ploče, ista kao obavijesti
 * zadataka), a ne grupu glavnog sustava. Daemon čvora nema vlastiti Telegram (na Macu je
 * `chatRegoc` = 0, pa su dosadašnje dojave revizije išle nikamo) — zato šalje kroz ploču.
 *
 * Pravo slanja ima SAMO daemon s ključem zatvarača (`X-REGOC-Zatvara: daemon` + token): ruta ne smije
 * postati način da agent ili razgovorni bot šalje vlasniku poruke mimo vlastitog kanala.
 */
export const MAX_TEKST = 3500

export interface JaviIshod { status: number; tijelo: Record<string, unknown> }

export async function javiVlasniku(a: {
  taskId: string
  pozivatelj: 'daemon' | 'covjek' | 'ostali'
  tijelo: unknown
  postoji: (taskId: string) => boolean
  posalji: (tekstHtml: string) => Promise<{ ok: boolean; greska?: string }>
  log?: (m: string) => void
}): Promise<JaviIshod> {
  if (a.pozivatelj !== 'daemon') return { status: 403, tijelo: { error: 'Samo daemon (ključ zatvarača) javlja vlasniku čvora.' } }
  const tekst = String((a.tijelo as any)?.tekst ?? '').trim()
  if (!tekst) return { status: 400, tijelo: { error: 'tekst je obavezan' } }
  if (!a.postoji(a.taskId)) return { status: 404, tijelo: { error: 'Task not found' } }
  const html = tekst.slice(0, MAX_TEKST).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const r = await a.posalji(html).catch((e: unknown) => ({ ok: false, greska: String(e) }))
  a.log?.(`[API] javi-vlasniku ${a.taskId}: ${r.ok ? 'poslano' : `NIJE poslano (${r.greska})`}`)
  return r.ok ? { status: 200, tijelo: { ok: true } } : { status: 502, tijelo: { ok: false, greska: r.greska || 'slanje nije uspjelo' } }
}

/**
 * `GET /api/vlasnici-cvora` — uid-ovi vlasnika čvora (primatelji koda za tajne, TASK-5373) SAMO za daemon.
 * Razina 2 prihvaća „nalog vlasnika” iz traga razgovora samo ako je pošiljatelj na ovom popisu.
 */
export function vlasniciCvora(pozivatelj: 'daemon' | 'covjek' | 'ostali', uid: () => string[]): JaviIshod {
  if (pozivatelj !== 'daemon') return { status: 403, tijelo: { error: 'Samo daemon (ključ zatvarača).' } }
  let v: string[] = []
  try { v = uid().map(String).filter(x => /^\d+$/.test(x)) } catch { v = [] }
  return { status: 200, tijelo: { uid: v } }
}
