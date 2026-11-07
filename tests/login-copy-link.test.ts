// TASK-6002 — Config → Prijave → „Copy link" na http ploči (nije secure context): kopira CIJELI
// link ili jasno kaže da nije. Pravi preglednik (Chromium + Firefox): tests/e2e/login_copy_link_e2e.py.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'TaskWebUI.ts'), 'utf8')
const fn = (ime: string) => {
  const i = SRC.indexOf(`    function ${ime}(`)
  expect(i).toBeGreaterThan(-1)
  return SRC.slice(i, SRC.indexOf('\n    }', i) + 6)
}

describe('renderLoginActive', () => {
  test('URL ide u value i href kroz _esc (OAuth URL s " i & ne puca atribut)', () => {
    const f = fn('renderLoginActive')
    expect(f).toContain(`value="'+_esc(urlv)+'"`)
    expect(f).toContain(`href="'+_esc(urlv)+'"`)
    expect(f).not.toContain(`"'+urlv+'"`)
  })
})

describe('copyLoginLink', () => {
  const f = fn('copyLoginLink')
  test('fallback bez clipboard API-ja: cijelo polje označeno pa execCommand(copy)', () => {
    expect(f).toContain('setSelectionRange(0, url.length)')
    expect(f).toContain(`document.execCommand('copy')===true`)
  })
  test('clipboard API samo u secure contextu, s fallbackom kad odbije', () => {
    expect(f).toContain('window.isSecureContext')
    expect(f).toMatch(/writeText\(url\)\.then\(uspjeh, function\(\)\{ if\(kopirajPolje\(\)\) uspjeh\(\); else rucno\(\); \}\)/)
  })
  test('„kopiran" se javlja samo iz uspjeha; neuspjeh daje textarea s cijelim linkom', () => {
    expect(f.match(/cfg_login_link_kopiran/g)!.length).toBe(1)
    expect(f).toMatch(/function uspjeh\(\)\{[^}]*cfg_login_link_kopiran/)
    expect(f).toContain(`<textarea readonly`)
    expect(f).toContain(`_esc(url)+'</textarea>`)
  })
  test('poruka za ručno kopiranje postoji u oba rječnika', () => {
    for (const j of ['hr', 'en']) {
      const r = JSON.parse(readFileSync(join(import.meta.dir, '..', 'locales', `${j}.json`), 'utf8'))
      expect(typeof r.cfg_login_link_rucno).toBe('string')
    }
  })
})
