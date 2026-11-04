/**
 * PodjelaKvote — procjena veličine zadatka u % kvote sesije i podjela na dijelove koji stanu u kvotu
 * (TASK-5959, nalog vlasnika 4. 11. 2026.: „zadaci se moraju, ako je predviđeno da će biti veći,
 * podijeliti u više zadataka, tako će se svaki odraditi unutar kvote”).
 *
 * Povod: TASK-131 (Manda, 60 priča) potrošio je sesiju 28 → 100 % za 28 min i pao na 429 bez commita.
 * Ručno je podijeljen na 3 × 20 priča koji idu redom. Ovo je isto, strojno, na ulazu ploče.
 *
 * PROCJENA (`procijeniKvotu`), redom:
 *   1. opis ima broj jedinica posla („60 priča”) i agent ima uzorke s jedinicama →
 *      medijan (pomak % / jedinica) × broj jedinica;
 *   2. opis ima jedinice, uzoraka po jedinici nema → `zadanoPostoPoJedinici` × broj
 *      (2,5 %: TASK-131 je za < 60 priča potrošio ≥ 72 pp, pa 60 priča ≈ 150 % sesije);
 *   3. bez jedinica: medijan pomaka po spawnu za agenta (≥ 3 uzorka), pa za sve agente, pa zadano.
 * Uzorak je redak `run_log.jsonl` s `session_percent_prije/poslije` (pomak > 0, isti prozor).
 * Spawn koji je udario u zid (poslije ≥ 100) je DONJA granica — ulazi kakav jest.
 *
 * PODJELA (`planPodjele`): dijelova = ⌈procjena / prag⌉ (prag = postavka `podjela.kvota_po_zadatku`,
 * zadano 50 % sesije), najviše `maxDijelova`. Jedinice se dijele ravnomjerno (60 → 20/20/20).
 * U bazi (`podijeliZadatak`): izvorni zadatak postaje dio 1, ostali nastaju s `blockedBy` na
 * prethodni dio (createTask upisuje i `blocks` roditelja — lanac je u OBA smjera), svi nose
 * oznaku `podjela:<izvorni ID>`. Svaki dio commita svoj dio i ne prelazi svoj raspon.
 * Ostale zadatke drže postojeća vrata autonomije (kvota iznad praga → čekaju u pending).
 *
 * Autorica: Jelena (Engineer) · TASK-5959
 */
import type { Database } from 'bun:sqlite'
import { existsSync, readFileSync } from 'fs'
import { ensureSettingsSchema } from './ConcurrencySetting'

// ─── Postavka (uživo, tablica settings + audit) ───────────────────────────────────
export interface PodjelaPostavke {
  /** Uključena automatska podjela na ulazu ploče. */
  ukljuceno: boolean
  /** Najveći dopušteni udio kvote sesije po zadatku (%); iznad toga se zadatak dijeli. */
  kvotaPoZadatkuPosto: number
}

export const PODJELA_KLJUCEVI: Record<keyof PodjelaPostavke, string> = {
  ukljuceno: 'podjela.ukljuceno',
  kvotaPoZadatkuPosto: 'podjela.kvota_po_zadatku',
}

export const PODJELA_ZADANO = Object.freeze({
  ukljuceno: true,
  kvotaPoZadatkuPosto: 50,
  /** Mjereno TASK-131 (4. 11. 2026.): ≥ 72 pp za < 60 priča → ~2,5 % po jedinici. */
  zadanoPostoPoJedinici: 2.5,
  /** Bez povijesti: tipičan spawn (TASK-132 grga 0 → 43 %). */
  zadanoPostoPoSpawnu: 30,
  maxDijelova: 6,
  minUzoraka: 3,
})

export function getPodjelaPostavke(db: Database): PodjelaPostavke {
  ensureSettingsSchema(db)
  const r = (k: string) => (db.query('SELECT value FROM settings WHERE key = ?').get(k) as { value: string } | null)?.value
  const u = r(PODJELA_KLJUCEVI.ukljuceno)
  const k = Number(r(PODJELA_KLJUCEVI.kvotaPoZadatkuPosto))
  return {
    ukljuceno: u === undefined ? PODJELA_ZADANO.ukljuceno : u === '1' || u === 'true',
    kvotaPoZadatkuPosto: Number.isInteger(k) && k >= 10 && k <= 100 ? k : PODJELA_ZADANO.kvotaPoZadatkuPosto,
  }
}

/** Promjena s ploče/API-ja. Baca na nevaljanu vrijednost — tada se ne upisuje ništa. */
export function setPodjelaPostavke(db: Database, z: Partial<PodjelaPostavke>, by: string, source = 'api'): PodjelaPostavke {
  if (z.kvotaPoZadatkuPosto !== undefined &&
      !(Number.isInteger(z.kvotaPoZadatkuPosto) && z.kvotaPoZadatkuPosto >= 10 && z.kvotaPoZadatkuPosto <= 100)) {
    throw new Error('kvotaPoZadatkuPosto mora biti cijeli postotak 10–100')
  }
  if (z.ukljuceno !== undefined && typeof z.ukljuceno !== 'boolean') throw new Error('ukljuceno mora biti true/false')
  ensureSettingsSchema(db)
  const prije = getPodjelaPostavke(db)
  const who = (by || 'unknown').slice(0, 64)
  db.transaction(() => {
    for (const polje of Object.keys(PODJELA_KLJUCEVI) as Array<keyof PodjelaPostavke>) {
      if (z[polje] === undefined || z[polje] === prije[polje]) continue
      const v = polje === 'ukljuceno' ? (z.ukljuceno ? '1' : '0') : String(z[polje])
      const staro = polje === 'ukljuceno' ? (prije.ukljuceno ? '1' : '0') : String(prije[polje])
      db.query(`INSERT INTO settings(key, value, updated_by, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .run(PODJELA_KLJUCEVI[polje], v, who)
      db.query('INSERT INTO settings_history(key, old_value, new_value, changed_by, source) VALUES (?, ?, ?, ?, ?)')
        .run(PODJELA_KLJUCEVI[polje], staro, v, who, source)
    }
  })()
  return getPodjelaPostavke(db)
}

// ─── Procjena ─────────────────────────────────────────────────────────────────────
export interface Jedinice { broj: number; jedinica: string }

const JEDINICE = /(\d{1,4})\s+(priča|price|pitanja|pitanje|zadataka|stranica|slika|ilustracija|lekcija|kartica|stavki|primjera|testova|datoteka|poglavlja|članaka|clanaka|recepata|odgovora|prijevoda|opisa|videa|scena|razina)\b/iu

/** Broj jedinica posla iz opisa („oko 60 priča”) ili null. Manje od 2 nije podjela. */
export function jedinicePosla(opis: string | null | undefined): Jedinice | null {
  const m = JEDINICE.exec(String(opis || ''))
  if (!m) return null
  const broj = Number(m[1])
  return broj >= 2 ? { broj, jedinica: m[2]!.toLowerCase() } : null
}

export interface UzorakKvote {
  agent: string
  taskId: string | null
  /** Pomak postotka sesije tijekom spawna (pp). */
  postotak: number
  /** Spawn je udario u zid (poslije ≥ 100) — pomak je donja granica. */
  zid: boolean
  jedinica: string | null
  jedinica_broj: number | null
}

/** Uzorci iz redaka `run_log.jsonl`; `opis(taskId)` daje opis zadatka za jedinice. */
export function uzorciKvote(redovi: any[], opis: (taskId: string) => string | null): UzorakKvote[] {
  const out: UzorakKvote[] = []
  for (const r of redovi || []) {
    const a = r?.session_percent_prije, b = r?.session_percent_poslije
    if (typeof a !== 'number' || typeof b !== 'number' || !(b > a)) continue
    const taskId = typeof r.task_id === 'string' ? r.task_id : null
    const j = taskId ? jedinicePosla(opis(taskId)) : null
    out.push({
      agent: String(r.agent || '').toLowerCase(), taskId, postotak: Math.round((b - a) * 10) / 10, zid: b >= 100,
      jedinica: j?.jedinica ?? null, jedinica_broj: j?.broj ?? null,
    })
  }
  return out
}

const medijan = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export interface ProcjenaKvote { postotak: number; izvor: string; jedinice: Jedinice | null; uzoraka: number }

export function procijeniKvotu(o: {
  agent: string; opis: string | null | undefined; uzorci: UzorakKvote[]
  zadanoPostoPoJedinici?: number; zadanoPostoPoSpawnu?: number; minUzoraka?: number
}): ProcjenaKvote {
  const agent = String(o.agent || '').toLowerCase()
  const poJed = o.zadanoPostoPoJedinici ?? PODJELA_ZADANO.zadanoPostoPoJedinici
  const poSpawnu = o.zadanoPostoPoSpawnu ?? PODJELA_ZADANO.zadanoPostoPoSpawnu
  const min = o.minUzoraka ?? PODJELA_ZADANO.minUzoraka
  const j = jedinicePosla(o.opis)
  const agentovi = o.uzorci.filter(u => u.agent === agent)
  if (j) {
    const sJed = agentovi.filter(u => u.jedinica_broj && u.jedinica_broj > 0)
    if (sJed.length > 0) {
      const p = medijan(sJed.map(u => u.postotak / u.jedinica_broj!)) * j.broj
      return { postotak: Math.round(p), izvor: `po jedinici: medijan ${sJed.length} uzoraka agenta ${agent}${sJed.some(u => u.zid) ? ' (uz zid — donja granica)' : ''} × ${j.broj} ${j.jedinica}`, jedinice: j, uzoraka: sJed.length }
    }
    return { postotak: Math.round(poJed * j.broj), izvor: `po jedinici: zadano ${poJed} % × ${j.broj} ${j.jedinica}`, jedinice: j, uzoraka: 0 }
  }
  if (agentovi.length >= min) return { postotak: Math.round(medijan(agentovi.map(u => u.postotak))), izvor: `medijan po spawnu agenta ${agent} (${agentovi.length})`, jedinice: null, uzoraka: agentovi.length }
  if (o.uzorci.length >= min) return { postotak: Math.round(medijan(o.uzorci.map(u => u.postotak))), izvor: `medijan po spawnu svih agenata (${o.uzorci.length})`, jedinice: null, uzoraka: o.uzorci.length }
  return { postotak: poSpawnu, izvor: `zadano po spawnu (${poSpawnu} %)`, jedinice: null, uzoraka: 0 }
}

// ─── Plan i opis dijela ───────────────────────────────────────────────────────────
export interface PlanPodjele { dijelova: number; velicine: number[] | null; jedinica: string | null }

export function planPodjele(o: { postotak: number; pragPosto: number; jedinice: Jedinice | null; maxDijelova?: number }): PlanPodjele | null {
  if (!(o.pragPosto > 0) || !(o.postotak > o.pragPosto)) return null
  let k = Math.min(o.maxDijelova ?? PODJELA_ZADANO.maxDijelova, Math.ceil(o.postotak / o.pragPosto))
  if (o.jedinice) k = Math.min(k, o.jedinice.broj)
  if (k < 2) return null
  if (!o.jedinice) return { dijelova: k, velicine: null, jedinica: null }
  const n = o.jedinice.broj
  const velicine = Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0))
  return { dijelova: k, velicine, jedinica: o.jedinice.jedinica }
}

export interface DioOpis { i: number; od: number; velicina: number | null; prije: number; ukupno: number | null; jedinica: string | null }

export function opisDijela(izvorni: string, d: DioOpis): string {
  const raspon = d.velicina && d.ukupno && d.jedinica
    ? `Ovaj dio radi SAMO ${d.jedinica} ${d.prije + 1}.–${d.prije + d.velicina}. od ${d.ukupno} (${d.velicina} komada) i ne prelazi taj broj.`
    : `Napravi otprilike 1/${d.od} posla: nastavi točno ondje gdje je stao prethodni dio (pročitaj njegov rezultat i commitove), a u rezultatu napiši što je ostalo za sljedeći dio.`
  return [
    `PODJELA PO KVOTI (TASK-5959): dio ${d.i}/${d.od} — zadatak je procijenjen veći od udjela kvote po zadatku, pa je razložen na ${d.od} dijelova koji idu redom.`,
    raspon,
    'Svaki dio DODAJE svoj rad (ne prepisuje rad prethodnih dijelova), na kraju napravi commit svog dijela; ako kvota ponestane, commitaj ono što je gotovo i javi koliko je ostalo.',
    '',
    izvorni,
  ].join('\n')
}

// ─── Primjena u bazi ──────────────────────────────────────────────────────────────
type Tm = {
  getTask: (id: string) => any
  createTask: (input: any) => any
  updateTask: (id: string, u: any, opts?: { changedBy?: string }) => any
  getTasks?: (...a: any[]) => any[]
}

export const OZNAKA_PODJELE = 'podjela-kvota'

/** Izvorni zadatak postaje dio 1, ostali se stvaraju redom s `blockedBy` na prethodni dio. */
export function podijeliZadatak(tm: Tm, taskId: string, plan: PlanPodjele, info: { procjenaPosto: number; pragPosto: number; izvor?: string }): { dijelovi: string[] } {
  const t = tm.getTask(taskId)
  if (!t) throw new Error(`zadatak ${taskId} ne postoji`)
  const izvorniOpis = String(t.description || '')
  const ukupno = plan.velicine ? plan.velicine.reduce((a, b) => a + b, 0) : null
  const oznake = (stare: string[]) => Array.from(new Set([...(stare || []), OZNAKA_PODJELE, `podjela:${taskId}`]))
  const dijelovi: string[] = [taskId]
  let prije = 0
  for (let i = 1; i <= plan.dijelova; i++) {
    const velicina = plan.velicine ? plan.velicine[i - 1]! : null
    const opis = opisDijela(izvorniOpis, { i, od: plan.dijelova, velicina, prije, ukupno, jedinica: plan.jedinica })
    const naslov = `${String(t.title || '').slice(0, 180)} (dio ${i}/${plan.dijelova})`
    if (i === 1) {
      tm.updateTask(taskId, {
        title: naslov, description: opis, tags: oznake(t.tags),
        progressNotes: [`Podjela po kvoti: procjena ${info.procjenaPosto} % sesije > prag ${info.pragPosto} % po zadatku${info.izvor ? ` (${info.izvor})` : ''} → ${plan.dijelova} dijelova redom.`],
      }, { changedBy: 'podjela-kvote' })
    } else {
      const d = tm.createTask({
        title: naslov, description: opis, priority: t.priority, assignee: t.assignee, projectId: t.projectId,
        blockedBy: [dijelovi[i - 2]!], tags: oznake(t.tags), createdBy: 'podjela-kvote',
      })
      dijelovi.push(d.id)
    }
    if (velicina) prije += velicina
  }
  return { dijelovi }
}

/** Korak lanca koji čeka podijeljeni zadatak mora čekati SVE njegove dijelove. */
export function prosiriBlockedBy(tm: Tm, blockedBy: string[] | null | undefined, sviZadaci?: any[]): string[] {
  const ulaz = Array.from(new Set((blockedBy || []).filter(Boolean)))
  const svi = sviZadaci ?? (tm.getTasks ? tm.getTasks() : [])
  const out = new Set(ulaz)
  for (const id of ulaz) {
    const t = tm.getTask(id)
    const tag = (t?.tags || []).find((x: string) => /^podjela:TASK-\d+$/.test(x))
    if (!tag) continue
    for (const z of svi) if ((z.tags || []).includes(tag)) out.add(z.id)
  }
  return Array.from(out)
}

/** Rep `run_log.jsonl` (više mogućih putanja: podaci daemona, komplet) — poluzapis se preskače. */
export function citajRunLog(putanje: string[], maxBajtova = 2_000_000): any[] {
  const out: any[] = []
  for (const p of Array.from(new Set(putanje))) {
    try {
      if (!existsSync(p)) continue
      const s = readFileSync(p, 'utf-8')
      for (const l of (s.length > maxBajtova ? s.slice(s.length - maxBajtova) : s).split('\n')) {
        if (!l.trim()) continue
        try { out.push(JSON.parse(l)) } catch { /* poluzapis */ }
      }
    } catch { /* nečitljivo = bez uzoraka */ }
  }
  return out
}
