"""E2E „Config → Prijave → Copy link" na ploči preko HTTP-a (TASK-6002).

Kvar (vlasnik, 07.11.2026., čvor): prijava za Claude uspjela je samo gumbom „Otvori"; „Copy link"
je kopirao samo dio poveznice. Ploča je na http://<IP>:17781 — to NIJE secure context, pa
`navigator.clipboard` ne postoji: `writeText` se nije ni pozvao, `el.select()` je označio tekst u
uskom inputu, a status je svejedno javljao „Link kopiran.".

Ploča se diže u PRIVREMENOJ instalaciji (nikad 17781), vezana na ne-petljinu adresu stroja, pa ju
preglednik otvara kao http://<IP>:<port> (nije secure context, kao na čvoru). Rute prijave
(/api/providers/login/*) podmeće Playwright — pravi CLI se ne pokreće. Za Chromium i Firefox:
  1. secure context je NE, `navigator.clipboard` ne postoji (isti uvjet kao na node-A);
  2. povjerljiv klik na „Copy link", pa povjerljiv Ctrl+V u polje: zalijepljeno == cijeli URL
     (duljina i sadržaj), status kaže „kopiran";
  3. `value`/`href` nose URL netaknut (escape atributa: URL s " i & ne puca);
  4. kad kopiranje ne uspije (execCommand vrati false): status NE kaže „kopiran", cijeli URL
     stoji u textarea za ručno kopiranje.
Svi klikovi i tipke su povjerljivi (CDP Input.* / Juggler), bez dispatchEvent-a.

  TMPDIR=~/.tmp python3 tests/e2e/login_copy_link_e2e.py [--korijen DIR] [--ip ADRESA]
  python3 tests/e2e/login_copy_link_e2e.py --url http://<adresa-čvora>:17781   # živa ploča čvora
"""
import asyncio, json, os, random, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.async_api import async_playwright

def arg(ime, zadano=None):
    return sys.argv[sys.argv.index(ime) + 1] if ime in sys.argv else zadano

KORIJEN = os.path.abspath(arg('--korijen', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')))
ZIVA = arg('--url')
rez = []

# Oblik stvarne Claude OAuth poveznice (~400 znakova); vrijednosti su izmišljene. Zadnji parametar
# nosi " ' < & da escape atributa bude provjeren — bez njega bi value="…" pukao na prvom navodniku.
URL = ('https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e'
       '&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback'
       '&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference+user%3Asessions%3Aclaude_code'
       '&code_challenge=' + 'Zx9_Yw8-Vu7' * 4 + '&code_challenge_method=S256'
       '&state=' + 'Ab12Cd34Ef56' * 4 + '&t5' + '=q"u\'o<t&amp;e')

def provjeri(preg, ime, uvjet, info=''):
    rez.append((preg, ime, bool(uvjet), info)); print(f"  {'PASS' if uvjet else 'FAIL'} [{preg}] {ime} {info}", flush=True)

def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try: s.connect(('192.0.2.1', 9)); return s.getsockname()[0]
    finally: s.close()

def podigni():
    dom = tempfile.mkdtemp(prefix='t6002-', dir=os.environ.get('TMPDIR') or os.path.expanduser('~/.tmp'))
    os.makedirs(os.path.join(dom, 'config')); open(os.path.join(dom, 'config', 'features.json'), 'w').write('{}')
    ip = arg('--ip') or lan_ip()
    port = 21000 + random.randint(0, 15000)
    env = dict(os.environ)
    env.update(TM_HOME=dom, REGOC_SPAWN_LEASE_DIR=os.path.join(dom, 'najmovi'), NODE_ENV='production', BUN_TEST='',
               TM_PORT=str(port), REGOC_TASKWEBUI_PORT=str(port), TM_BIND=ip)
    subprocess.run(['bun', 'scripts/init-db.ts'], cwd=KORIJEN, env=env, check=True, capture_output=True)
    log = open(os.path.join(dom, f'ploca-{port}.log'), 'w')
    proc = subprocess.Popen(['bun', 'src/TaskWebUI.ts'], cwd=KORIJEN, env=env, stdout=log, stderr=subprocess.STDOUT)
    url = f'http://{ip}:{port}'
    for _ in range(300):
        try:
            if urllib.request.urlopen(url + '/api/projects', timeout=2).status == 200: return proc, url
        except Exception: time.sleep(0.1)
    proc.kill(); raise SystemExit('ploča se nije podigla: ' + open(log.name).read()[-2000:])

async def podmetni_prijavu(pg):
    async def status(r): await r.fulfill(json={'providers': [{'id': 'claude', 'name': 'Claude', 'kind': 'oauth-cli', 'installed': True, 'loggedIn': False}]})
    async def start(r): await r.fulfill(json={'ok': True, 'url': URL})
    async def poll(r): await r.fulfill(json={'url': URL, 'loggedIn': False})
    await pg.route('**/api/providers/login/status', status)
    await pg.route('**/api/providers/login/start', start)
    await pg.route('**/api/providers/login/poll*', poll)

async def otvori_prijavu(pg, url):
    await pg.goto(url + '/'); await pg.wait_for_timeout(600)
    await pg.locator('.tab-btn[data-tab="info"]').click()
    btn = pg.locator('#info-login-content button', has_text='Login')
    await btn.wait_for(timeout=15000); await btn.click()
    await pg.locator('#login-body-claude button', has_text='Copy link').wait_for(timeout=5000)

async def zalijepi(pg):
    """Povjerljiv Ctrl+V u novo polje — čita stvarni međuspremnik preglednika."""
    await pg.evaluate("""() => { var t=document.createElement('textarea'); t.id='t6002-cilj';
      t.style.cssText='position:fixed;top:0;left:0;width:300px;height:60px;z-index:99999'; document.body.appendChild(t); }""")
    await pg.locator('#t6002-cilj').click()
    await pg.keyboard.press('Control+V'); await pg.wait_for_timeout(200)
    return await pg.evaluate("document.getElementById('t6002-cilj').value")

STATUS = "(document.getElementById('login-status-claude')||{}).innerText||''"

async def jedan(p, ime, url):
    b = await getattr(p, ime).launch(**({'args': ['--no-sandbox', '--disable-dev-shm-usage']} if ime == 'chromium' else {}))
    try:
        # A — kopiranje uspije
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page(); greske = []; pg.on('pageerror', lambda e: greske.append(str(e)))
        await podmetni_prijavu(pg); await otvori_prijavu(pg, url)
        sc = await pg.evaluate("[window.isSecureContext, !!(navigator.clipboard && navigator.clipboard.writeText)]")
        provjeri(ime, 'http ploča nije secure context, navigator.clipboard ne postoji (kao node-A)', sc == [False, False], str(sc))
        polja = await pg.evaluate("""() => { var i=document.getElementById('login-url-claude'), a=document.querySelector('#login-body-claude a[target=_blank]');
          return [i && i.value, a && a.getAttribute('href')]; }""")
        provjeri(ime, 'value polja == cijeli URL (escape atributa)', polja[0] == URL, f'{len(polja[0] or "")}/{len(URL)}')
        provjeri(ime, 'href „Otvori" == cijeli URL (escape atributa)', polja[1] == URL, f'{len(polja[1] or "")}/{len(URL)}')
        await pg.locator('#login-body-claude button', has_text='Copy link').click(); await pg.wait_for_timeout(300)
        st = await pg.evaluate(STATUS)
        zal = await zalijepi(pg)
        provjeri(ime, 'Copy link → Ctrl+V: duljina kopiranog == duljina URL-a', len(zal) == len(URL), f'{len(zal)}/{len(URL)}')
        provjeri(ime, 'Copy link → Ctrl+V: kopirano == URL', zal == URL)
        provjeri(ime, 'status kaže „kopiran" nakon uspjeha', 'kopiran' in st.lower() or 'copied' in st.lower(), repr(st))
        provjeri(ime, 'bez JS grešaka', not greske, '; '.join(greske)[:200])
        await ctx.close()

        # B — kopiranje ne uspije (preglednik odbije execCommand): nikakvo „kopiran", ručna textarea
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900})
        await ctx.add_init_script("document.execCommand = function(){ return false; };")
        pg = await ctx.new_page()
        await podmetni_prijavu(pg); await otvori_prijavu(pg, url)
        await pg.locator('#login-body-claude button', has_text='Copy link').click(); await pg.wait_for_timeout(300)
        st = await pg.evaluate(STATUS)
        rucno = await pg.evaluate("(document.querySelector('#login-status-claude textarea')||{}).value")
        provjeri(ime, 'neuspjeh: status NE kaže „kopiran"', 'kopiran' not in st.lower() and 'copied' not in st.lower(), repr(st[:80]))
        provjeri(ime, 'neuspjeh: cijeli URL u textarea za ručno kopiranje', rucno == URL, f'{len(rucno or "")}/{len(URL)}')
        await ctx.close()
    finally:
        await b.close()

async def glavno():
    proc = None
    if ZIVA: url = ZIVA.rstrip('/')
    else: proc, url = podigni()
    print('ploča:', url, flush=True)
    try:
        async with async_playwright() as p:
            for ime in ('chromium', 'firefox'):
                await jedan(p, ime, url)
    finally:
        if proc: proc.kill()
    pad = [r for r in rez if not r[2]]
    print(f'\n{len(rez) - len(pad)} pass, {len(pad)} fail')
    sys.exit(1 if pad else 0)

asyncio.run(glavno())
