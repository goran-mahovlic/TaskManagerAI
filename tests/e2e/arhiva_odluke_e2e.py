"""TASK-6062 — kvačica „sakrij arhivirane” vrijedi i za traku odluka i za brojače (Chromium).

  1. ON  → /api/odluke ne vraća nijedan zadatak s oznakom arhiva; traka „Čeka odluku” broji
     isto što i API i navodi „skriveno N (…)”; brojač Blocked = counts − skriveni blocked;
  2. PUT sakrij=false → ISTA stranica (WS, bez osvježavanja): traka broji sve, brojač = counts;
  3. završno stanje = početno.

  TMPDIR=... python3 tests/e2e/arhiva_odluke_e2e.py --url http://127.0.0.1:17781
"""
import asyncio, json, re, sys, urllib.request
from playwright.async_api import async_playwright

def arg(ime, zadano=None):
    return sys.argv[sys.argv.index(ime) + 1] if ime in sys.argv else zadano

URL = arg('--url', 'http://127.0.0.1:17781')
rez = []

def provjeri(ime, uvjet, info=''):
    rez.append((ime, bool(uvjet)))
    print(f"  {'PASS' if uvjet else 'FAIL'} {ime} {info}", flush=True)

def api(put, tijelo=None):
    req = urllib.request.Request(URL + put, method='PUT' if tijelo is not None else 'GET',
                                 data=json.dumps(tijelo).encode() if tijelo is not None else None,
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())

def broj_u_naslovu(t):
    return sum(int(x) for x in re.findall(r'(\d+) (?:odlučuje model|čeka strojni okidač|čeka tebe|decided by the model|waiting for a machine trigger|waiting for you)', t))

async def main():
    pocetno = api('/api/config/arhiva')['sakrij']
    sve = api('/api/tasks')
    sve = sve if isinstance(sve, list) else sve['tasks']
    s_oznakom = {t['id'] for t in sve if any(str(g).strip().lower() == 'arhiva' for g in (t.get('tags') or []))}
    async with async_playwright() as p:
        b = await p.chromium.launch()
        s = await b.new_page()
        greske = []
        s.on('pageerror', lambda e: greske.append(str(e)))
        api('/api/config/arhiva', {'sakrij': True, 'by': 'e2e-task6062', 'source': 'e2e'})
        await s.goto(URL + '/', wait_until='domcontentloaded')
        await s.wait_for_function("() => typeof tasks !== 'undefined' && tasks.length > 0 && sakrijArhivirane !== null", timeout=60000)
        await s.wait_for_timeout(3000)
        on = api('/api/odluke')
        ids_on = [z['id'] for z in on['zadatci']]
        provjeri('ON: /api/odluke bez oznake arhiva', not (set(ids_on) & s_oznakom), f"ukupno={on['ukupno']} arhiva={on.get('arhiva')}")
        naslov = await s.inner_text('#odluke-naslov') if on['ukupno'] else ''
        provjeri('ON: traka broji isto što i API', not on['ukupno'] or broj_u_naslovu(naslov) == on['ukupno'], naslov)
        if on['arhiva']['skriveno']:
            provjeri('ON: traka navodi skrivene', str(on['arhiva']['skriveno']) in naslov and ('povezani' in naslov.lower() or 'linked' in naslov.lower()), naslov)
        cfg = api('/api/config/arhiva')
        cnt = await s.evaluate("() => tasksCounts")
        blok = int(await s.inner_text('#blocked-count'))
        skriveni_blok = sum(v.get('blocked', 0) for v in cfg['skriveniPoProjektu'].values())
        provjeri('ON: brojač Blocked = counts − skriveni', blok == cnt['blocked'] - skriveni_blok, f"{blok} = {cnt['blocked']} − {skriveni_blok}")

        api('/api/config/arhiva', {'sakrij': False, 'by': 'e2e-task6062', 'source': 'e2e'})
        await s.wait_for_function("() => sakrijArhivirane === false", timeout=20000)
        await s.wait_for_timeout(2500)
        off = api('/api/odluke')
        naslov2 = await s.inner_text('#odluke-naslov')
        provjeri('OFF: API vraća i arhivirane', off['ukupno'] == on['ukupno'] + on['arhiva']['skriveno'], f"{off['ukupno']} = {on['ukupno']} + {on['arhiva']['skriveno']}")
        provjeri('OFF uživo (WS): traka broji sve', broj_u_naslovu(naslov2) == off['ukupno'], naslov2)
        blok2 = int(await s.inner_text('#blocked-count'))
        provjeri('OFF: brojač Blocked = counts', blok2 == (await s.evaluate("() => tasksCounts"))['blocked'], str(blok2))
        api('/api/config/arhiva', {'sakrij': pocetno, 'by': 'e2e-task6062', 'source': 'e2e'})
        provjeri('bez JS grešaka na stranici', not greske, '; '.join(greske[:3]))
        await b.close()
    provjeri('završno stanje = početno', api('/api/config/arhiva')['sakrij'] == pocetno)
    print(f"\nODLUKE prije/poslije: OFF={off['ukupno']} → ON={on['ukupno']}")
    np = sum(1 for _, ok in rez if ok); nf = len(rez) - np
    print(f"{np} pass, {nf} fail")
    sys.exit(1 if nf else 0)

asyncio.run(main())
