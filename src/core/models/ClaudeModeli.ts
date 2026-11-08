// ─── Izričiti Claude modeli u izbornicima ploče (TASK-6031) ──────────────────────────────
// Uz aliase (opus/sonnet/…) vlasnik može prikovati točnu generaciju — npr. stariji Opus kad je
// novi loš. Novije modele stariji `claude` CLI odbija ("Claude Code 2.1.215 does not support this
// model; version 2.1.280 …"), pa se model s donjom granicom nudi SAMO kad je instalirani CLI dovoljno nov.
// Nepostojeći ID-evi (claude-opus-5-1, claude-opus-5-2 → unrecognized_model) se ne nude.
//
// Autorica: Jelena (Engineer), TASK-6031.
import { spawnSync } from 'child_process'

export interface ClaudeModel {
  spec: string
  provider: 'anthropic'
  model: string
  tier: string
  label: string
  spawnable: boolean
}

/** [model, tier, oznaka, najniža inačica CLI-ja]. Provjereno `claude --print --model <id>` 08.11.2026. */
const MODELI: Array<[string, string, string, string?]> = [
  ['claude-opus-5-5', 'frontier', 'Claude Opus 5.5', '2.1.280'],
  ['claude-opus-5', 'frontier', 'Claude Opus 5'],
  ['claude-opus-4-8', 'frontier', 'Claude Opus 4.8'],
  ['claude-opus-4-7', 'frontier', 'Claude Opus 4.7'],
  ['claude-sonnet-5', 'strong', 'Claude Sonnet 5'],
  ['claude-fable-5-1', 'strong', 'Claude Fable 5.1', '2.1.251'],
  ['claude-fable-5', 'strong', 'Claude Fable 5'],
]

export function usporediVerzije(a: string, b: string): number {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d !== 0) return d
  }
  return 0
}

export function procitajVerziju(izlaz: string): string | null {
  return /^\s*(\d+\.\d+\.\d+)/.exec(izlaz)?.[1] ?? null
}

/** Nepoznata inačica CLI-ja → modeli s donjom granicom se ne nude (bolje manje nego neispravno). */
export function claudeModeliZaCli(verzija: string | null): ClaudeModel[] {
  return MODELI
    .filter(([, , , min]) => !min || (verzija !== null && usporediVerzije(verzija, min) >= 0))
    .map(([model, tier, label]) => ({ spec: `anthropic:${model}`, provider: 'anthropic', model, tier, label, spawnable: true }))
}

let _kes: { verzija: string | null; do: number } | null = null

/** `claude --version` instaliranog CLI-ja, keširano 10 min (CLI se nadograđuje rijetko). */
export function verzijaClaudeCli(bin: string): string | null {
  const sad = Date.now()
  if (_kes && _kes.do > sad) return _kes.verzija
  let verzija: string | null = null
  try {
    const r = spawnSync(bin, ['--version'], { encoding: 'utf-8', timeout: 5000 })
    verzija = procitajVerziju(r.stdout || '')
  } catch {}
  _kes = { verzija, do: sad + 10 * 60_000 }
  return verzija
}
