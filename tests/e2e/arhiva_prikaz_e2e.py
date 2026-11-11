"""TASK-6060 — kvačica „sakrij arhivirane” u pravom pregledniku (Chromium).

Na zadanoj ploči:
  1. kvačica ON  → nijedna kartica arhiviranog zadatka (oznaka arhiva / prefiks [ARHIVA] /
     projekt sa status = archived; --ids zadani ID-jevi) nije
     na ploči, brojač „skriveno N” = broj arhiviranih koji bi inače bili u stupcu;
  2. PUT sakrij=false (kao klik u Configu, drugi kanal) → ISTA stranica bez osvježavanja (WS)
     pokazuje sve; broj kartica = ON + N;
  3. klik na kvačicu u Configu → natrag ON; zapis u settings_history (GET /api/config/arhiva);
  4. završno stanje = početno.

  TMPDIR=~/.tmp python3 tests/e2e/arhiva_prikaz_e2e.py --url http://127.0.0.1:17781 [--snimke DIR]
"""
import asyncio, json, sys, urllib.request
from playwright.async_api import async_playwright

def arg(ime, zadano=None):
    return sys.argv[sys.argv.index(ime) + 1] if ime in sys.argv else zadano

URL = arg('--url', 'http://127.0.0.1:17781')
SNIMKE = arg('--snimke')
BY = arg('--by', 'e2e-task6060')
IDS = [x for x in (arg('--ids', '') or '').split(',') if x]
rez = []

def provjeri(ime, uvjet, info=''):
    rez.append((ime, bool(uvjet)))
    print(f"  {'PASS' if uvjet else 'FAIL'} {ime} {info}", flush=True)

def api(put, tijelo=None):
    req = urllib.request.Request(URL + put, method='PUT' if tijelo is not None else 'GET',
                                 data=json.dumps(tijelo).encode() if tijelo is not None else None,
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())

KARTICE = "Array.from(document.querySelectorAll('.task-card .priority-badge[data-task-id]')).map(e => e.dataset.taskId)"
OCEKIVANO = """() => {
  const st = ['in_progress', 'pending', 'blocked', 'completed'];
  const na = tasks.filter(t => st.includes(t.status) && (currentFilter === 'all' || t.assignee === currentFilter));
  return { sve: na.map(t => t.id), arh: na.filter(t => jeArhiviran(t, arhiviraniProjektiPloce)).map(t => t.id) };
}"""

async def main():
    pocetno = api('/api/config/arhiva')
    print(f"početno: sakrij={pocetno['sakrij']} arhiviranih={pocetno['arhiviranih']} {pocetno.get('poStatusu')}")
    if not pocetno['sakrij']:
        api('/api/config/arhiva', {'sakrij': True, 'by': BY, 'source': 'e2e'})
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        s = await b.new_page(viewport={'width': 1440, 'height': 900})
        await s.goto(URL + '/', wait_until='domcontentloaded')
        await s.wait_for_function("typeof tasks !== 'undefined' && tasks.length > 0 && sakrijArhivirane !== null", timeout=30000)
        await s.wait_for_timeout(1500)
        o = await s.evaluate(OCEKIVANO)
        on = set(await s.evaluate(KARTICE))
        badge = (await s.text_content('#arhiva-skriveno') or '').strip()
        n = len(o['arh'])
        print(f"ON: kartica {len(on)}, arhiviranih u stupcima {n}, brojač „{badge}”")
        provjeri('ON: nijedan arhivirani na ploči', not (on & set(o['arh'])), f"presjek={sorted(on & set(o['arh']))[:5]}")
        if IDS:
            provjeri('ON: zadani ID-jevi nisu na ploči', not (on & set(IDS)), f"{len(IDS)} ID, na ploči: {sorted(on & set(IDS))}")
        provjeri('ON: brojač pokazuje N', (str(n) in badge) if n else badge == '', badge)
        if SNIMKE: await s.screenshot(path=f'{SNIMKE}/arhiva_on.png', full_page=False)

        api('/api/config/arhiva', {'sakrij': False, 'by': BY, 'source': 'e2e'})
        await s.wait_for_function("sakrijArhivirane === false", timeout=15000)
        await s.wait_for_timeout(500)
        off = set(await s.evaluate(KARTICE))
        print(f"OFF (bez osvježavanja): kartica {len(off)}")
        if IDS:
            provjeri('OFF: zadani ID-jevi na ploči', set(IDS) <= off, f"fali={sorted(set(IDS) - off)}")
        provjeri('OFF uživo (WS): svi arhivirani na ploči', set(o['arh']) <= off, f"fali={sorted(set(o['arh']) - off)[:5]}")
        provjeri('OFF: kartica = ON + N', len(off) == len(on) + n, f"{len(off)} = {len(on)} + {n}")
        provjeri('OFF: brojač skriven', not await s.is_visible('#arhiva-skriveno'))
        if SNIMKE: await s.screenshot(path=f'{SNIMKE}/arhiva_off.png', full_page=False)

        # klik u Configu (pravi korisnički put) → natrag ON
        c = await b.new_page(viewport={'width': 1440, 'height': 900})
        await c.goto(URL + '/', wait_until='domcontentloaded')
        await c.evaluate("() => { const t = document.querySelector('[data-tab=\"info\"], [data-tab=\"config\"]'); if (t) t.click(); }")
        await c.wait_for_selector('#arhiva-sakrij', state='attached', timeout=20000)
        await c.evaluate("() => document.getElementById('info-arhiva-card').scrollIntoView()")
        provjeri('Config: kvačica prikazuje OFF', not await c.is_checked('#arhiva-sakrij'))
        await c.check('#arhiva-sakrij')
        await s.wait_for_function("sakrijArhivirane === true", timeout=15000)
        await s.wait_for_timeout(500)
        opet = set(await s.evaluate(KARTICE))
        provjeri('klik u Configu → ploča opet bez arhiviranih', opet == on, f"{len(opet)} vs {len(on)}")
        if SNIMKE: await c.screenshot(path=f'{SNIMKE}/arhiva_config.png', full_page=False)
        await b.close()

    kraj = api('/api/config/arhiva')
    h = [r for r in kraj['povijest'] if r['changed_by'] in (BY, 'vlasnik')][:2]
    provjeri('settings_history: OFF pa ON zapisani', len(h) == 2 and h[0]['new_value'] == 'true' and h[1]['new_value'] == 'false',
             json.dumps([(r['old_value'], r['new_value'], r['changed_by'], r['source']) for r in h], ensure_ascii=False))
    if kraj['sakrij'] != pocetno['sakrij']:
        api('/api/config/arhiva', {'sakrij': pocetno['sakrij'], 'by': BY, 'source': 'e2e'})
    provjeri('završno stanje = početno', api('/api/config/arhiva')['sakrij'] == pocetno['sakrij'])
    print(f"\n{sum(1 for _, ok in rez if ok)} pass, {sum(1 for _, ok in rez if not ok)} fail")
    sys.exit(0 if all(ok for _, ok in rez) else 1)

asyncio.run(main())
