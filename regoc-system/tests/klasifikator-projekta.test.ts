/**
 * Brana: tri mape klasifikatora projekta moraju se slagati.
 *
 * POVOD (TASK-6045, nalaz TASK-6044, mjereno 08.11.2026.). Isti tekst razvrstavaju TRI
 * neovisne mape pravila:
 *   A) `detectProjectId()` u RegocDaemon.ts — grana delegacije
 *   B) `PRAVILA_PROJEKTA` u ProjectGuess.ts — ulazna vrata (IngestGate)
 *   C) `pravila` u `uvoz-telegrama.json` (odnosno doslovni `TEKST_PRAVILA` u sustavnoj
 *      inačici `uvoz_telegram_zadataka.py`) — uvoz i pripis vrijednosti upita
 * Razilaženje se NE vidi na ploči: vidi se samo kao „projekt nekako ne raste" i kao trošak
 * knjižen u pogrešan projekt. Izmjereno stanje prije ovog testa:
 *   · projekt GateMate-Ethernet poznavala je SAMO mapa A; mape B i C su mu 8 od 9 zadataka
 *     slale u projekt pločice — projekt je postojao na ploči, a nijedan ulaz ga nije dosegao;
 *   · mapa A je obrnuto imala preširok uzorak (`gatemate`) i uzela 20 od 40 najnovijih
 *     zadataka pločice, koja GateMate FPGA samo NOSI.
 *
 * ZAŠTO SE ČITA IZ IZVORA, a ne prepisuju pravila: prepisana pravila ostaju točna do prve
 * izmjene izvora, a onda tiho lažu. Test parsira iste blokove kao alat
 * `tools/zadaci/provjeri_klasifikator_projekta.py`, pa pada kad se mape raziđu.
 *
 * Autorica: Jelena (Engineer), TASK-6045.
 */

import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

const KOMPLET = join(import.meta.dir, '..')
const PAKET = join(KOMPLET, '..')

/** Jedno pravilo: uzorak (kako stoji u izvoru) i projekt u koji vodi. */
interface Pravilo { uzorak: string; projekt: string }

/** Mapa A — `detectProjectId()`: `[/uzorak/i, 'PROJEKT']`. */
function mapaDaemona(): Pravilo[] {
  const src = readFileSync(join(KOMPLET, 'RegocDaemon.ts'), 'utf8')
  const blok = src.split('function detectProjectId')[1]?.split('return undefined')[0] ?? ''
  return [...blok.matchAll(/\[\/(.+?)\/i,\s*'([A-Z0-9_-]+)'\]/g)]
    .map(m => ({ uzorak: m[1], projekt: m[2] }))
}

/** Mapa B — `PRAVILA_PROJEKTA`: `{ uzorak: re('…' + '…'), projekt: '…' }`. */
function mapaVrata(): Pravilo[] {
  const src = readFileSync(join(KOMPLET, 'ProjectGuess.ts'), 'utf8')
  const blok = src.split('PRAVILA_PROJEKTA: PraviloProjekta[] = [')[1]?.split('\n]')[0] ?? ''
  // TS dopušta spajanje nizova — `re('a' + 'b')` je JEDNO pravilo; bez spajanja bi ga
  // parser preskočio i test bi tvrdio da vrata ne znaju projekt (ista slijepa pjega
  // srušila je provjeru u TASK-6044).
  return [...blok.matchAll(/re\(((?:'(?:[^'\\]|\\.)*'\s*\+?\s*)+)\)\s*,\s*projekt:\s*'([A-Z0-9_-]+)'/g)]
    .map(m => ({
      // U izvoru je `\\b` (TS niz), u uzorku treba `\b` — isto odescapiranje radi i alat.
      uzorak: [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(x => x[1]).join('')
        .replace(/\\\\/g, '\\'),
      projekt: m[2],
    }))
}

/** Mapa C — `pravila` iz konfiguracije uvoza; napomene o redoslijedu su obični nizovi. */
function mapaUvoza(): Pravilo[] | null {
  const put = join(PAKET, 'config', 'uvoz-telegrama.json')
  if (!existsSync(put)) return null
  const konf = JSON.parse(readFileSync(put, 'utf8'))
  return (konf.pravila ?? [])
    .filter((p: unknown): p is Pravilo => typeof p === 'object' && p !== null
      && typeof (p as Pravilo).uzorak === 'string' && typeof (p as Pravilo).projekt === 'string')
}

/** Prvo pravilo koje se javi pobjeđuje — redoslijed je dio pravila. */
function prviPogodak(mapa: Pravilo[], tekst: string): string | null {
  for (const { uzorak, projekt } of mapa) {
    // `\w` u Pythonu hvata i hrvatske znakove, u JS-u samo ASCII (v. ProjectGuess.ts).
    if (new RegExp(uzorak.replace(/\\w/g, '[\\p{L}\\p{N}_]'), 'iu').test(tekst)) return projekt
  }
  return null
}

/**
 * Projekti se imenuju kroz konfiguraciju uvoza, ne doslovno u testu: ID-ovi su podatak
 * instalacije (TASK-5108). Test traži projekt po uzorku koji ga nedvosmisleno opisuje.
 */
function idPoUzorku(mapa: Pravilo[], trag: RegExp): string {
  const p = mapa.find(x => trag.test(x.uzorak))
  if (!p) throw new Error(`nijedno pravilo ne odgovara tragu ${trag}`)
  return p.projekt
}

const DAEMON = mapaDaemona()
const VRATA = mapaVrata()
const UVOZ = mapaUvoza()

/** Imena projekata čitamo iz mape vrata (najpotpunija), a onda ih tražimo u svima. */
const ETH = idPoUzorku(VRATA, /ksz9031-gatemate/)
const PLOCICA = idPoUzorku(VRATA, /^ulx5m\|/)
const SERDES = idPoUzorku(VRATA, /^serdes\|/)

/** Stvarni naslovi zadataka (skraćeni) — po jedan za svaki od tri projekta. */
const PRIMJERI: [string, () => string][] = [
  ['GitLab regoc_ai/ksz9031-gatemate: master divergira od GitHuba', () => ETH],
  ['GitLab regoc_ai/gatemate-iobuf-bug NE POSTOJI — reproducer nikad guran', () => ETH],
  ['GateMateETH v1.2: doradi rad', () => ETH],
  ['ULX5M-GS Linux 6.12: tipkovnica ne upisuje (GateMate CCGM1A1)', () => PLOCICA],
  ['ULX5M-GS: USB DFU bootloader — build pu-cc/tinydfu', () => PLOCICA],
  ['A2 (CCGM1A2): Linux + Ethernet s lokalnim toolchainom, KSZ9031 RGMII', () => PLOCICA],
  ['SerDes backplane 1,25G — PRBS na GateMate pločicama', () => SERDES],
]

const SVE: [string, Pravilo[] | null][] = [
  ['daemon detectProjectId', DAEMON],
  ['vrata PRAVILA_PROJEKTA', VRATA],
  ['uvoz pravila (konfiguracija)', UVOZ],
]

describe('klasifikator projekta — tri mape, jedna istina', () => {
  test('svaka mapa je pročitana iz izvora', () => {
    expect(DAEMON.length).toBeGreaterThan(5)
    expect(VRATA.length).toBeGreaterThan(5)
    // Konfiguracija uvoza nije dio paketa; kad je nema, mapa C se ne provjerava.
    if (UVOZ) expect(UVOZ.length).toBeGreaterThan(5)
  })

  for (const [ime, mapa] of SVE) {
    test(`${ime}: poznaje sva tri susjedna projekta`, () => {
      if (!mapa) return
      for (const pid of [ETH, PLOCICA, SERDES]) {
        expect(mapa.some(p => p.projekt === pid)).toBe(true)
      }
    })

    test(`${ime}: redoslijed je SerDes → Ethernet-IP → pločica`, () => {
      if (!mapa) return
      const i = (pid: string) => mapa.findIndex(p => p.projekt === pid)
      // Uži projekt mora stajati PRIJE šireg, inače ga širi pojede: tekst „SerDes na
      // ULX5M-GS" nosi oba pojma, a „ksz9031-gatemate" nosi i „gatemate" i „ulx5m".
      expect(i(SERDES)).toBeLessThan(i(ETH))
      expect(i(ETH)).toBeLessThan(i(PLOCICA))
    })

    test(`${ime}: uzorak Ethernet-IP projekta NE smije nositi goli „gatemate"`, () => {
      if (!mapa) return
      const uzorak = mapa.find(p => p.projekt === ETH)!.uzorak
      // Goli `gatemate` je uzorak koji je ukrao 20 od 40 zadataka pločice: ona NOSI
      // GateMate FPGA, pa je svaki njezin zadatak spominje. Dopuštena su samo imena
      // repoa (`ksz9031-gatemate`, `gatemate-iobuf`) i oznaka samog projekta.
      expect(uzorak.split('|')).not.toContain('gatemate')
      expect(uzorak.split('|')).not.toContain('ksz9031')
    })

    test(`${ime}: stvarni naslovi padaju u svoj projekt`, () => {
      if (!mapa) return
      for (const [tekst, ocekivan] of PRIMJERI) {
        expect({ tekst, projekt: prviPogodak(mapa, tekst) })
          .toEqual({ tekst, projekt: ocekivan() })
      }
    })
  }
})
