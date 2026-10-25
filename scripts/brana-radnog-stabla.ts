#!/usr/bin/env bun
/**
 * TASK-5339 — brana prije restarta ploče: je li radno stablo iz kojeg ploča vozi na
 * dozvoljenoj grani (main) i nije li src/ iza paketa.
 *
 *   bun scripts/brana-radnog-stabla.ts [mapa]            # provjera; exit 1 = ne restartaj
 *   bun scripts/brana-radnog-stabla.ts [mapa] --json
 *   bun scripts/brana-radnog-stabla.ts [mapa] --ugradi   # + git hook koji odbija checkout grane
 *
 * Zadana mapa je korijen ovog paketa. Pozivaju ga `scripts/start.sh` (prije zaustavljanja
 * stare ploče) i `tm-cvor-azuriraj.sh`; razlog je NALAZ TASK-5337 (07.10.2026.).
 */
import { resolve } from 'path'
import { provjeriRadnoStablo, sazetakPresude, ugradiHook } from '../src/core/BranaRadnogStabla'

const argv = process.argv.slice(2)
const json = argv.includes('--json')
const ugradi = argv.includes('--ugradi')
const dir = resolve(argv.find(a => !a.startsWith('--')) || resolve(import.meta.dir, '..'))

if (ugradi) {
  const r = ugradiHook(dir)
  if (!json) console.log(r.ugradeno ? `hook ugrađen: ${r.put}` : `hook NIJE ugrađen: ${r.razlog}`)
  if (!r.ugradeno) process.exit(2)
}

const p = provjeriRadnoStablo(dir)
if (json) console.log(JSON.stringify(p, null, 2))
else {
  console.log(sazetakPresude(p).split(' | ').join('\n  '))
  if (!p.ok) console.log('BRANA: restart ploče iz ovog stabla učitao bi krivi kod — prvo popravi stablo.')
}
process.exit(p.ok ? 0 : 1)
