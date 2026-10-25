# Instalacija

## 1. Preduvjeti

**Obavezno:** [Bun](https://bun.sh) 1.1 ili noviji. SQLite je u njemu ugrađen, pa se ne
instalira zasebno.

```bash
curl -fsSL https://bun.sh/install | bash
bun --version
```

**Neobavezno**, samo ako želiš semantičko pretraživanje znanja (RAG): ChromaDB i Ollama. Bez
njih sve ostalo radi normalno, a ploča na tim mjestima pokazuje da je značajka isključena.

## 2. Dohvat i priprema

```bash
git clone https://github.com/goran-mahovlic/TaskManagerAI.git
cd TaskManagerAI
bash scripts/install.sh
```

Skripta provjeri (i po potrebi instalira) Bun, postavi ovisnosti, stvori bazu ako je nema i
na kraju **stvarno podigne poslužitelj** da potvrdi da instalacija radi. Ako više voliš ručno,
`bun install` i dalje radi.

**Bez pristupa internetu.** `zod` je obavezan (sheme se provjeravaju pri svakom zahtjevu), a
strojevi u zatvorenoj mreži ne dosežu npm — zato paket nosi vlastiti primjerak u
`vendor/zod.tgz`. Instalacija pokušava redom: npm → `vendor/zod.tgz` → već postojeća
instalacija na stroju, i staje s greškom ako ni jedno ne uspije.

**Naredba `pdf`.** Instalacija postavi i `pdf` (markdown → PDF s hrvatskim slovima, bez
preglednika): venv s reportlab + pypdf (`--system-site-packages`), font DejaVu Sans, veza
`~/.local/bin/pdf`. Naredba ugrađuje font i nakon izrade izvadi tekst (pdftotext, inače pypdf);
ako ijedno č ć ž š đ iz izvora fali, PDF briše i vraća izlaz 5 (TASK-5369). Zasebno:
`bash scripts/instaliraj-pdf.sh` (`--suho` samo kaže što fali). Neuspjeh ne ruši instalaciju ploče.

**Naredba `sh3d` (neobavezno).** SweetHome3D 7.6.1 bez zaslona: `sh3d kuca.sh3d` ispiše model učitan pravim
SH3D kodom (sobe, teksture, svjetla, vrata), a `sh3d kuca.sh3d render 1280 800 LOW out.png,x,y,z,tx,ty,pitch,fov`
renderira SH3D-ovim SunFlowom bez GPU-a. Za Linux 7.6.1 postoji samo izvorni kod, pa
`bash scripts/instaliraj-sh3d.sh` preuzme Temurin JDK 17.0.21+9 i `SweetHome3D-7.6.1-src.zip` (oba uz sha256),
izgradi jar (javac + resursi, kao `ant build`) i alat `tools/sh3d/Sh3dTool3.java` u `~/.local/share/regoc-sh3d`
(~380 MB; za gradnju ~700 MB slobodno) te vezu `~/.local/bin/sh3d`. Ponovni prolaz ne mijenja ništa, `--suho`
kaže što fali; `TM_SH3D_JDK=<JDK 17>` koristi postojeći JDK. `install.sh` je ne poziva (TASK-6015).
Render je zadano **pregled** (`sh3d kuca.sh3d pregled kadar` = 800×450 LOW); HIGH ili veće odbija bez `SH3D_PUNI=1`.
Instalacija dodaje i 8 službenih biblioteka 3D modela (~190 MB; `TM_SH3D_BIBLIOTEKE=""` bez njih), a
`sh3d katalog trazi <riječi>` ih pretražuje bez zaslona. Upute: `tools/sh3d/README.md`.

**Malo diska.** Na stroju gdje ovisnosti već postoje uz drugu instalaciju:

```bash
bash scripts/install.sh --posudi     # node_modules = veze na postojeće; zod se ipak instalira
bash scripts/install.sh --bez-baze   # ne diraj postojeću bazu
```

## 2.1. Čvor na Linuxu ili macOS-u — jedna naredba (TASK-5655)

`scripts/install.sh` je jedini ulaz i na Debianu/Ubuntuu i na macOS-u ≥ 14 (bash 3.2 je dovoljan).
Sam prepozna OS, provjeri preduvjete, a što treba s interneta (bun, Claude CLI, uv) dohvati
službenim instalacijskim skriptama u korisničku mapu — bez root-a i bez Homebrewa.

```bash
git clone https://github.com/goran-mahovlic/TaskManagerAI.git ~/TaskManagerAI
cd ~/TaskManagerAI
bash scripts/install.sh --suho --cvor <ime-cvora>             # samo pokaže što bi napravila — ne piše ništa
bash scripts/install.sh --cvor <ime-cvora> --profil upravitelj-cvora --baze
```

| Opcija | Što radi |
|---|---|
| `--cvor IME` | instanca čvora: `$TM_HOME/config/postavke.env` (0600, lokalno — nikad u repozitorij), usluga ploče; `TM_BIND` = `127.0.0.1` + adresa tailneta, nikad `0.0.0.0` na tuđoj mreži |
| `--bind POPIS` | izričit `TM_BIND` (zarezom) |
| `--profil IME` | kopira `profili/IME/instanca.primjer.env` u `$TM_HOME/config/profil.instanca.env` |
| `--baze` | lokalni pgvector (RAG, `127.0.0.1:15433`) i Hindsight (`127.0.0.1:17796`): uv + Python 3.13, venv s `pg0-embedded` i `hindsight-api`, inicijalizirana baza s ekstenzijom `vector`, modeli bge-m3 i reranker. Usluge su **učitane, ali zaustavljene** dok ih prekidač u `$TM_HOME/config/memorija.json` ne uključi |
| `--komplet` | komplet izvornog sustava (RegocDaemon…) iz mape `regoc-system/` paketa (TASK-5705, D3 = B): provjera prema `regoc-system/MANIFEST.sha256` (i nijedna datoteka izvan njega), kopija u mapu iz `regoc-system/KOMPLET.json` (`odrediste`, relativno na HOME; `TM_KOMPLET_DIR` ima prednost), `bun install --frozen-lockfile`, kompletov `instalacija.sh`, `bun build RegocDaemon.ts`, usluge `daemon` i `znanje`. Paket bez mape ili mapa koja ne odgovara manifestu: izlaz 5. Opis: [regoc-system/README.hr.md](../regoc-system/README.hr.md) |
| `--suho` | ništa ne piše ni ne instalira; ispisuje svaki korak (redak `KORAK {…}`) i na macOS-u tablicu 35 Linux → macOS zamjena (plan P10) |
| `--bez-servisa` | bez systemd/launchd usluga; provjera ploče ide privremenim procesom |
| `--preskoci K[,K]` | preskoči korak po imenu (npr. `pdf`, `baze-modeli`); i to se bilježi u logu |
| `--claude` | Claude CLI i bez `--komplet` |

**Usluge** nastaju iz jednog opisa, `templates/servis/usluge.json`: na Linuxu systemd korisnička
jedinica (`~/.config/systemd/user/regoc-<ime>.service`, uz `loginctl enable-linger`), na macOS-u
LaunchDaemon `/Library/LaunchDaemons/hr.regoc.<ime>.plist` s `UserName` instalatora,
`ProcessType=Background` i `Nice=10` (prednost drugim programima na stroju). Plist ide kroz
`plutil -lint` prije upisa. Tajne nisu u jedinici ni u plistu: usluga kreće kroz
`scripts/s-okolinom.sh`, koji učita `instalacija.env` (piše je instalacija), pa `postavke.env`
čvora (ima prednost), a uz `--tajne` i spremište tajni. Za LaunchDaemon treba administratorsko
pravo (`sudo -v` prije pokretanja); bez njega `--bez-servisa`.

**Ne kao root.** `install.sh` i `deinstaliraj.sh` pokrenuti kao root (`sudo bash scripts/install.sh …`)
odmah izlaze s 2: usluga dobiva korisnika iz `$USER`, pa bi plist imao `UserName=root`, a ploča bez
autentikacije radila bi kao root. Pokreni ih kao korisnik usluge; sudo traže same kad treba.
`servis.ts` isto odbija korisnika `root` i prazan korisnik. Ako korisnik usluge ima neograničen sudo
(`sudo -n -l` pokazuje `(ALL) NOPASSWD: ALL`), korak preduvjeta i sažetak na kraju ispisuju
UPOZORENJE — nakon instalacije ga zamijeni suženim (§2.4).

**Idempotentnost.** Svaki korak prvo mjeri pa tek onda piše; postojeća datoteka koja se
mijenja ide u `$TM_HOME/backup/`. Lokalne postavke (`postavke.env`, `profil.instanca.env`,
`memorija.json`) instalacija zapiše samo prvi put. Drugo pokretanje završava s
`GOTOVO: 0 promjena`.

**Log** (`$TM_HOME/log/install/<YYYYMMDD-HHMMSS>/`, `zadnji` pokazuje na zadnji krug):

| Datoteka | Sadržaj |
|---|---|
| `koraci.jsonl` | jedan redak po koraku, i preskočenom: `korak`, `opis`, `naredba`, `izlaz`, `trajanje_s`, `promijenjeno`, `razlog`, `stderr_rep` |
| `install.log` | puni izlaz svake naredbe s vremenom |
| `okolina.txt` | OS, verzije alata, disk, RAM, zauzeta vrata — nikad varijable okoline |
| `install-rezultat.json` | `ishod` (`uspjeh` / `pad` / `prekinuto`), prvi korak koji je pao, izlazni kod, broj promjena, commit paketa — piše se i u padu i na Ctrl-C |

Vrijednosti tajni ne ulaze u log (`zatamni()`: `*_TOKEN`, `*_KEY`, `*PASSWORD*`, lozinka u
`postgres://k:l@`, `Bearer`, `sk-…`). Za čitanje s drugog stroja:
`cat ~/.taskmanager/log/install/zadnji/install-rezultat.json` i
`grep -v '"izlaz":0' ~/.taskmanager/log/install/zadnji/koraci.jsonl`.

**Izlazni kodovi:** 0 uspjeh · 2 pogrešna uporaba · 3 preduvjet · 4 mreža · 5 ovisnosti ·
6 baza · 7 usluga · 8 provjera nakon podizanja · 130 prekinuto.

**Manifest** `$TM_HOME/instalirano.json` popisuje sve što je instalacija stvorila izvan git
stabla (bun, venvovi, baze, usluge…), da deinstalacija briše po popisu, a ne po pogađanju.

**Ugovor kompleta** (`--komplet`): u korijenu kompleta (`regoc-system/`) smiju biti `MANIFEST.sha256`
(sha256 svake datoteke; ništa izvan njega osim `node_modules/`), `TAJNE.json` (imena tajni), `package.json` + `bun.lock` i
`instalacija.sh --paket P --tm-home H [--suho]`, koja priprema vlastite postavke i ispiše
`PROMIJENJENO` ili `ISTO`.

**AI servis po izboru.** Instalacija ne bira servis i ne upisuje ključ; na kraju ispiše stanje
svih 14 davatelja. Prijava: `bun scripts/prijava-ai.ts` (izbornik u terminalu; `popis`,
`upute <id>`, `prijavi <id>`) ili ploča → Config → Prijava / Tajne. Vrijednost se upisuje na
upit (`tajna.ts postavi IME`), nikad kao argument. Claude pretplata na macOS-u: usluga ne vidi
Keychain, pa ide `claude setup-token` i token u spremište kao `CLAUDE_CODE_OAUTH_TOKEN` — to je
jedino ime s prefiksom `CLAUDE_` koje spremište prima.

## 2.2. Deinstalacija i provjera čistoće (TASK-5656)

```bash
bash scripts/deinstaliraj.sh                # usluge (systemd/launchd) i naredbe pdf/glas; podaci ostaju
bash scripts/deinstaliraj.sh --sve          # + $TM_HOME, nakon kopije ~/taskmanager-backup-<vrijeme>.tgz (0600)
bash scripts/deinstaliraj.sh --do-nule      # + sve što je instalacija donijela, PO MANIFESTU
bash scripts/deinstaliraj.sh --suho --do-nule   # samo ispis: svaki put koji bi uklonila
bash scripts/provjeri-cisto.sh              # 0 redaka = stroj je čist (izlaz 0)
```

- `--do-nule` briše **samo** putove iz `$TM_HOME/instalirano.json` (bun, Claude CLI, uv i Python,
  venvovi, pg0, modeli, predmemorije koje je instalacija stvorila), retke između oznaka
  `# >>> TaskManagerAI >>>`/`# <<< TaskManagerAI <<<` u `~/.zshrc`, `~/.bashrc`… i redak `tm-tunel`
  u `~/.ssh/authorized_keys`. Ništa izvan `$HOME` osim `/Library/LaunchDaemons/hr.regoc.*.plist`:
  tuđi Homebrew, tailscale i datoteke vlasnika stroja ostaju. Put iz manifesta koji ne prođe branu
  (izvan `$HOME`, `~/.ssh`, `~/Library`, `~/Documents`, sam paket…) se ispiše kao `ODBIJENO` i
  izlaz je `9`.
- Zajedničke mape koje je instalacija stvorila (`~/.local`, `~/.cache`, `~/.config/systemd`…) briše
  samo ako su prazne.
- Logovi krugova instalacije i kopija manifesta sele u `~/.taskmanager-log-arhiva/`; zapis
  deinstalacije je u `…/deinstalacija/<vrijeme>/` (isti format kao log instalacije).
- Repozitorij ostaje (skripta radi iz njega): `rm -rf ~/TaskManagerAI` je zadnji korak.
- `--bez-kopije` preskače tgz (krug petlje popravka); `--da` preskače potvrdu u terminalu.
- Izlaz: 0 uspjeh · 3 nema sudo-a za LaunchDaemon (`sudo -v` pa ponovi) · 7 usluga · 8 ostaci
  nakon `--do-nule` · 9 put odbijen na brani.

`scripts/provjeri-cisto.sh` radi i bez repozitorija (pošalji je kroz stdin: `ssh čvor 'bash -s' <
provjeri-cisto.sh`). Ispisuje redak po ostatku: plistovi `hr.regoc.*` i jedinice `regoc-*`, učitane
usluge, procesi `bun|hindsight|postgres|ollama` iz `$HOME`, vrata 17781/17792/17796/17797/15432/
15433/11434 koja drži proces iz `$HOME` (tuđi proces na tim vratima je samo napomena na stderr),
`$TM_HOME` i putovi iz manifesta (i arhiviranog), označeni retci u datotekama ljuske, ključ tunela.
Arhivu logova i backup tgz ne broji.

## 2.3. Provjera čvora u radu — `scripts/bootcheck.sh` (TASK-5657)

```bash
bash scripts/bootcheck.sh                # mjeri i zapisuje; izlaz 0 PASS, 1 FAIL
bash scripts/bootcheck.sh --json         # isto kao JSON
bash scripts/bootcheck.sh --strogo       # i UPOZORENJE obara verdikt
```

Ništa ne pokreće i ništa ne popravlja. Učita postavke čvora istim redom kao usluga
(`profil.instanca.env`, `config/postavke.env` uz paket, `$TM_HOME/config/{instalacija,postavke}.env`), a
varijable koje vidi živi proces usluge (`TM_PORT`, `TM_FEATURES_FILE`, …) imaju prednost. Ako je stroj
podignut prije manje od 10 min, zapis je `POST-BOOT`, inače `RUCNO`; prije mjerenja čeka do 60 s
(`--cekaj SEK`) da ploča odgovori, ali je ne pokreće.

| | Što mjeri | Linux | macOS | Pad |
|---|---|---|---|---|
| M1 | usluga radi pod upraviteljem, radna mapa = paket | `systemctl --user show regoc-taskmanager` | `launchctl print system/hr.regoc.taskmanager` | FAIL |
| M2 | radna mapa glavnog PID-a = paket, proces je `src/TaskWebUI.ts` | procfs | `lsof -d cwd` | FAIL |
| M3 | 200 za vlastiti Host (prvi iz `TM_ALLOWED_HOSTS`), 403 za tuđi | curl | curl | FAIL |
| M4 | vrata drži usluga (PID ili potomak); nema druge ploče iz paketa | `ss`/procfs | `lsof`, `ps` (PPID=1 je launchd, nije siroče) | FAIL |
| M5 | barem jedan AI servis prijavljen — **bilo koji** iz kataloga ili model-configa; uz `autonomyGate` i mjerilo radi | | Claude pretplata samo kroz `CLAUDE_CODE_OAUTH_TOKEN` | bez prijave UPOZORENJE; uključen `autonomyGate` bez mjerila FAIL |
| M6 | sat | `timedatectl` NTPSynchronized | `sntp` | odstupanje > 60 s ili NTP isključen: UPOZORENJE |
| M7 | izvori iz `$TM_HOME/config/memorija.json` odgovaraju | | | vidi niže |
| M8 | korisnik usluge nema neograničen sudo (`sudo -n -l` bez `NOPASSWD: ALL`) | `sudo -n -l` | `sudo -n -l` | `NOPASSWD: ALL`: UPOZORENJE (§2.4) |
| M9 | uz `--komplet`: tajne iz `regoc-system/TAJNE.json` koje još nisu upisane (samo imena i što bez njih ne radi) | spremište tajni | spremište tajni | nedostaje tajna: UPOZORENJE; bez kompleta PASS |

M7: `nasa` → posrednik memorije `/health` i tunel RAG-a (i ugrađivanje); nedostupan je UPOZORENJE jer čvor
radi i bez dijeljenog sustava. `lokalna` → usluga `regoc-hindsight` radi i banka čvora ima memorija > 0, odnosno
`regoc-pgvector` odgovara i `SELECT extversion FROM pg_extension WHERE extname='vector'` vrati verziju (lozinka iz
spremišta, nikad u ispisu); inače FAIL. Lokalna usluga koja radi dok njen izvor nije `lokalna` je FAIL (troši
RAM/CPU u mirovanju). Bez `memorija.json` (instalacija prije TASK-5655) izvor se izvodi iz `MEMORIJA_BANKA` /
`TM_HINDSIGHT_URL` i `memory-config.json` (`rag.enabled`).

Zapis: `$TM_HOME/log/bootcheck/<POST-BOOT|RUCNO>_<vrijeme>.{txt,json}` i `zadnji.txt` / `zadnji.json`
(`--bez-zapisa` ga preskače). Za nadogradnju: `bash scripts/nadogradi.sh … --bootcheck 'bash scripts/bootcheck.sh --cekaj 30'`.

## 2.4. Suženi sudoers za korisnika usluge (macOS, K5 V1)

Ploča nema autentikacije, a agenti rade bez pitanja za dopuštenje. Ako korisnik usluge ima
`NOPASSWD: ALL`, svatko tko dođe do ploče (tailnet ili bilo koji lokalni proces na `127.0.0.1`)
dolazi do root-a. **Nakon instalacije zamijeni puni sudoers suženim**: usluga smije samo
`launchctl kickstart [-k]`, `bootout` i `bootstrap` vlastitih LaunchDaemona, svaki nabrojan točno.

```bash
bun scripts/instalacija/servis.ts sudoers --korisnik regoc > regoc.sudoers   # iz templates/servis/usluge.json
sudo visudo -c -f regoc.sudoers
sudo install -m 440 -o root -g wheel regoc.sudoers /etc/sudoers.d/regoc      # zamjenjuje "regoc ALL=(ALL) NOPASSWD: ALL"
sudo -l -U regoc                                                              # samo naredbe usluga, bez NOPASSWD: ALL
```

Primjer je u `templates/servis/sudoers.primjer` (test drži da je jednak izlazu generatora i da
pokriva sve usluge). U njemu nema zamjenskih znakova: `hr.regoc.*.plist` u sudoersu propušta i
`hr.regoc.x/../../tmp/zlo.plist`. Ponovna instalacija (upis plista u `/Library/LaunchDaemons`) i
dalje traži administratora: `sudo -v` pa `install.sh`. Bootcheck to prati kao M8 (upozorenje, ne pad).

## 3. Agenti i vještine (neobavezno, ali to je ono što ploču čini sustavom)

Paket ne nosi vještine ni alate — nosi popis agenata i zna odakle se vještine dohvaćaju:

```bash
bash scripts/install-agents.sh              # upiše zadani tim, ispiše koje vještine nedostaju
bash scripts/install-agents.sh --vjestine   # + dohvati PAI i instalira nedostajuće
```

Zadani tim su REGOČ, Kosjenka, Jelena, Malik, Manda, Dora, Gita, Grga i Potjeh. Vještine
(CORE, System, Development, TDD, DiagnosingBugs, OSINT, Recon, RedTeam, Council,
FirstPrinciples, Art, Excalidraw, AlgorithmicArt, FrontendDesign, Browser, GrillWithDocs,
CreateCLI, Agents) dolaze iz **[PAI](https://github.com/danielmiessler/PAI)**; dodatne se
mogu uzeti iz repozitorija zajednice (npr. [mattpocock/skills](https://github.com/mattpocock/skills))
ili napisati same.

Postojeći registar agenata se ne pregazi — dodaju se samo oni kojih nema, uz pričuvu.
Detalji: `docs/AGENTI.md`.

## 4. Baza

```bash
bun run init
```

Skripta pročita `db/schema.sql` i stvori bazu na `$HOME/.taskmanager/data/tasks.db`. Ispiše
koliko je tablica, kazala i okidača nastalo — očekuj **15 tablica i 5 okidača**.

Baza namjerno **nije** u repozitoriju: shema jest, podatci nisu. Skriptu smiješ pokrenuti i nad
postojećom bazom: tablice i kazala su „stvori ako ne postoji“, a okidači i pogledi se stvaraju
iznova (tako nadogradnja dobije njihovu novu inačicu); postojeći podatci ostaju.

Ploča, projekti i red poruka čitaju **istu** putanju (`src/core/paths.ts`), pa `bun run start`
bez ikakve varijable okoline otvara upravo bazu koju je `init` stvorio. Ako bazu držiš drugdje,
postavi `TM_HOME` ili `TM_DB` i za `init` i za `start`.

Drugo mjesto za bazu:

```bash
TM_HOME=/var/lib/taskmanager bun run init
```

## 5. Pokretanje

```bash
bun run start
```

Ploča i API su na `http://localhost:17781`. Provjera da je živ:

```bash
curl http://localhost:17781/health
# {"status":"healthy","watcher":false,"clients":0,"timestamp":"..."}
```

## 5.1. Postavke

```bash
cp env.example .env
```

Popis varijabli je u `env.example` i u [README](../README.md#postavke). Ako radiš s vlastitim
timom, jedina postavka koja ti gotovo sigurno treba jest `TM_AGENTS`:

```bash
TM_AGENTS=ana,ivan,marko
```

**Tko smije biti nositelj zadatka.** Popis je podatak, ne kod, i slaže se iz dva izvora koja
se ZBRAJAJU (uz `user` i `scheduler`, koje uvijek dodaje sam sustav):

| Izvor | Kada ga koristiš |
|---|---|
| `config/agents.json` (§6, putanja preko `TM_AGENTS_CONFIG`) | glavni izvor — ondje ionako piše tko postoji i što radi |
| `TM_AGENTS=ana,ivan,marko` | prečac za ploču bez orkestratora |

Izvori se zbrajaju namjerno: da agent iz `agents.json` ne ispadne iz popisa zato što nije
prepisan i u `TM_AGENTS`. Dvije istine o tome tko postoji su najčešći kvar prve instalacije.

**Bez ijednog od ta dva izvora popis nije zatvoren** — svježa instalacija prihvaća bilo koje
ispravno ime (mala slova, znamenke, `-` i `_`, počinje slovom, do 32 znaka). Čim popis izraziš,
provjera se sama pooštri i tipfeler (`anna` umjesto `ana`) dobiva `400` s nabrojanim imenima.
Paket NEMA ugrađeni popis imena: tuđa imena u tvojoj instalaciji nemaju što raditi.

## 5.2. Vratari zatvaranja i prekidači

Zadatak na ploči zatvara se **na dokaz**, ne na riječ. Paket nosi vratare iz izvornog sustava,
ali **svi kreću u sjeni**: sud se donosi i zapisuje, a ništa se ne odbija dok ga ne uključiš.
Svaki se uključuje kopiranjem primjera i izmjenom jednog ključa; datoteke se čitaju uživo
(TTL do 30 s), pa restart nije potreban. Rollback je uvijek ista jedna riječ.

| Datoteka (kopiraj iz `*.example.json`) | Varijabla s putanjom | Što uključuje | Zadano |
|---|---|---|---|
| `config/completion-gate.json` | — | completion-guard: `completed` bez dokaza izvršenja; strogi sud za izvršitelja izvan `trustedProviders` | `live: false` (sjena) |
| `config/step-schema.json` | — | strukturirani izlaz koraka `REGOC-IZLAZ` (zatvoren rječnik dokaza) | `nacin: shadow`, `provodiNedostajuci: false` |
| `config/critic-gate.json` | `TM_CRITIC_CONFIG` | kritičar pokreće provjere nad onim što je agent ostavio na disku; `docMode` (L0/L1) za dokumente | `docMode: shadow`, `doc2Mode: off` |
| `config/features.json` | `TM_FEATURES_FILE` | `criticGate`, `spawnCloseGuard` (agent ne smije sam zatvoriti zadatak dok radi njegov spawn), strop stvaranja zadataka | sve `false` |
| `config/energija.json` | `TM_ENERGIJA_CONFIG` | koeficijenti procjene struje, CO₂ i vode (s izvorima u primjeru) | ugrađene vrijednosti |
| `config/workflow-gate.json` | `REGOC_WORKFLOW_GATE_CONFIG` | vrata tijeka rada: `nacin` (bira li se tijek iz `agents/workflows.json`) i zasebno `materijalizacija` (smiju li nastati zadatci koraka) | oboje `shadow` |
| `config/ingest-gate.json` | `TM_INGEST_GATE_CONFIG` | ulazna vrata za `POST /api/ingest`: položaj po izvoru i pragovi 16/36/81; mijenja se i s ploče (Config → Ulazna vrata) | bez datoteke `"*": "on"`; primjer stavlja `off` |

**Redoslijed koji se pokazao sigurnim:** sjena → mjerenje u dnevniku (`BIH blokirala`,
`$TM_HOME/data/critic_gate.jsonl`, `spawn_close_guard.jsonl`) → uživo tek kad je broj
lažnih odbijanja nula. Vratar koji odbije uredan rad biva isključen, a to je gore od kvara
koji liječi.

`spawnCloseGuard` ima smisla tek kad radi orkestrator (§6): on uzima **najam** na zadatku dok
agent radi i pušta ga prije vlastitog zapisa ishoda. Čovjek s ploče uvijek prolazi zaglavljem
`X-REGOC-Force: 1`.

`doc2Mode` (L2 — sadržaj dokumenta sudi drugi model) traži modul suca koji **nije dio paketa**
(vezan je uz registar imenovanih agenata). Bez njega L2 vraća „sudac nije instaliran" i
provjera ostaje neprovjerena, ništa ne pada.

Prekidači, njihove razine i redoslijed uključivanja tijekova opisani su u
[CONFIG.md](CONFIG.md) §3. Ondje je i popis prekidača koji postoje samo u izvornom sustavu
(obnova popisa, memorija, javljanje tijeka pri završetku), da ih ne tražiš u paketu.

## 5.3. RAG: ChromaDB, pgvector ili oba (neobavezno)

Ploča radi bez RAG-a. Ako ga želiš:

```bash
cp config/rag-backend.example.json config/rag-backend.json
$EDITOR config/rag-backend.json          # backend, chroma.host, pgvector.host/port/database/user
export TM_PGVECTOR_PASSWORD='…'          # ili u datoteku tajni — NIKAD u JSON
bun add pg                               # samo za pgvector; ChromaDB ga ne treba
```

Isto se radi i s ploče: **Config → RAG Backend** (status, izbor sustava, usporedba zbirki,
migracija ChromaDB → pgvector po zbirkama). Bez upisane adrese pgvector javlja
`configured: false` i ploča ne radi nijedan mrežni poziv. Gumb „Test konekcije" prolazi iste
provjere adrese kao integracije (`ProbeGuard`), a spremljenu lozinku šalje **samo** na
spremljenu adresu. Instalacija izložena internetu neka postavi `dopustiPrivatneMreze: false`.

## 5.4. Config stranica

Većina postavki mijenja se s ploče, na kartici **Config**, bez uređivanja datoteka i bez
restarta. Kartice su u pet skupina: strop i vrata autonomije, agenti i modeli, integracije
(uključujući ulazna vrata), RAG, te sustav (samo za čitanje). Raspored kartica uređuješ gumbom
**✎ Uredi raspored**, a spremaš istim gumbom (**💾 Spremi raspored**). Raspored je jedan za
cijeli sustav i čuva se u bazi (`settings`, ključ `config.raspored`), pa ga nadogradnja i
`bun run init` ne diraju. Opis svake kartice i uređivača: [CONFIG.md](CONFIG.md).

## 6. Sloj 1 — pokreni orkestrator (neobavezno)

Dosad si dobio **ploču**: zadatke, projekte, API i vratare. Orkestrator je sloj koji **sam
uzima zadatke s ploče i pokreće agenta na njima**. Svježa instalacija ga **ne pali sama** —
paket koji bez pitanja počne trošiti tvoj model nije usluga nego iznenađenje.

Tri koraka, i nijedan ne traži uređivanje koda (dizajn: `docs/adr/ADR-0001-orchestrator-core.md`):

```bash
# 1. Tko su tvoji agenti (bez ovoga orkestrator radi, ali ništa ne pokreće — i to kaže)
cp config/agents.example.json config/agents.json
$EDITOR config/agents.json        # id, uloga, model, keywords ('*' = catch-all)

# 2. Kako se model uopće pokreće i što smije
cp config/orchestrator.example.json config/orchestrator.json
$EDITOR config/orchestrator.json  # enabled: true, executors, spawn.maxConcurrent

# 3. Provjeri što je podešeno, pa pokreni
bun scripts/orchestrator.ts --stanje    # popis onoga što nedostaje, izlazni kod 1 ako fali
bun scripts/orchestrator.ts --jednom    # točno jedan prolaz — ispis što bi se dogodilo
bun scripts/orchestrator.ts             # petlja
```

**`id` iz `agents.json` ploča automatski prihvaća kao nositelja zadatka** — registar i popis
dopuštenih nositelja su isti podatak (§5.1), pa ih ne treba prepisivati na dva mjesta. Datoteka
se čita pri svakoj provjeri, pa agent dodan nakon pokretanja vrijedi bez restarta ploče.

**Izvođač (`executors`) je podatak, ne kod.** Paket isporučuje dvije izvedbe:

| `kind` | za koga | što treba upisati |
|---|---|---|
| `cli` | bilo koji CLI koji već imaš (`claude`, `gemini`, vlastita skripta) | `command`, `args`, `promptChannel` (`arg`/`stdin`/`file`) |
| `http` | Ollama ili bilo koji OpenAI-kompatibilan poslužitelj | `baseUrl`, `path`, `apiKeyEnv` (IME varijable, ne ključ) |

**Ništa o tvojoj infrastrukturi nije upisano u paket.** Rečenice koje agent treba vidjeti
(adresa Ollame, adresa RAG-a, gdje su podatci) upisuješ u `prompt.systemFacts` — na ploči,
kartica **Orkestrator**, ili izravno u `orchestrator.json`. Prazan popis je ispravno
zatečeno stanje.

**Bez terminala: gumb na ploči.** Config → Orkestrator → red „Petlja u procesu ploče" →
**Pokreni**. Ploča tada sama vrti istu petlju kao `scripts/orchestrator.ts`, pamti da je
uključena (`$TM_HOME/data/orchestrator-petlja.json`) i nakon restarta ploče diže je sama.
**Zaustavi** znači „ne pokreći nove agente"; agent koji već radi dovršava i sam se javlja.
Brava `$TM_HOME/data/orchestrator.lock` dopušta samo jednu petlju: dok ploča drži bravu,
`bun scripts/orchestrator.ts` (i `--jednom`) odbija s PID-om, i obrnuto — dvije petlje bi se
natjecale za iste zadatke.

**Gdje agent radi.** Svaki projekt na ploči može imati **radnu mapu** (Projekti → projekt →
„Radna mapa", ili `root_path` u API-ju): apsolutnu putanju repozitorija tog projekta. Zadatak
iz takvog projekta orkestrator pokreće **u toj mapi** (radni direktorij procesa) i agentu je
navodi u promptu. Projekt bez mape radi kao prije — u mapi iz koje je orkestrator pokrenut.
Radne mape su **isključene** dok `TM_PROJECTS_ROOTS` (popis dopuštenih korijena, odvojen s `:`)
nije postavljen. Mapa mora biti unutar korijena nakon razrješenja simboličkih veza; `/`,
`$HOME`, `~/.claude`, `~/.ssh`, `$TM_HOME` i sistemske mape odbijaju se uvijek. Ploča to
provjerava pri spremanju (samo s ovog stroja ili Tailscalea), a orkestrator ponovo prije svakog
spawna; odbijena mapa → zadatak `blocked` s razlogom, nikad tihi rad u tuđoj mapi. U radnoj
mapi `claude` dobiva `--setting-sources user` (hookovi repozitorija se ne učitavaju;
`"projectCwdArgs": []` u izvođaču to isključuje). Ručna kočnica i vrata kvote vrijede za
svaki spawn orkestratora, i iz terminala i iz petlje na ploči. Jedan orkestrator tako opslužuje projekte u više mapa; više orkestratora nad istom
pločom NE treba (natjecali bi se za iste zadatke).

**Čistači kreću u sjeni.** `watchdog.*.mode` je zadano `shadow`: sud o zaglavljenom zadatku
se zapisuje, ali se ništa ne dira. Prebaci na `live` tek kad u dnevniku (`$TM_HOME/data/orchestrator.log`)
vidiš da su nalazi točni — čistač koji pogriješi ubija tuđi rad, a to se vidi tek poslije.

Za trajni rad vrijedi ista `systemd` datoteka kao za ploču, samo s
`ExecStart=/usr/local/bin/bun scripts/orchestrator.ts`.

## 7. Integracije: Nextcloud, e-pošta, GitLab, GitHub, Telegram (neobavezno)

Sve četiri se podešavaju **s ploče** (Config → Integracije) ili u `config/<ime>.json`.
Zajedničko pravilo: **tajne ne idu u JSON** — ondje stoji samo IME varijable okoline.
Detaljne upute, uključujući kako prijaviti **vlastiti** `gh` / `glab` nalog, su u
[docs/INTEGRACIJE.md](INTEGRACIJE.md).

Telegram ima i **ulazni** smjer (poruka → zadatak). Pali se odvojeno od obavijesti:

```bash
# u procesu ploče (zadano): uključi Config → Telegram → Ulaz
# ili kao zaseban proces:
bun scripts/telegram-poller.ts --proba    # koliko poruka čeka i iz kojih chatova
bun scripts/telegram-poller.ts            # petlja
```

Oba načina drži ista datoteka-brava, pa se ne mogu pokrenuti zajedno — dva pollera s istim
bot tokenom međusobno si kradu poruke i gubitak je nevidljiv.

## 8. Trajni rad (systemd)

`bash scripts/install.sh --cvor <ime>` jedinicu (Linux) ili LaunchDaemon (macOS) piše sam, iz
`templates/servis/usluge.json` (§2.1). Ručni oblik ispod je za instalaciju na razini sustava.

Za stroj koji treba držati ploču stalno uključenom:

```ini
# /etc/systemd/system/taskmanager.service
[Unit]
Description=TaskManagerAI
After=network.target

[Service]
Type=simple
User=taskmanager
WorkingDirectory=/opt/TaskManagerAI
Environment=TM_HOME=/var/lib/taskmanager
# ~/.local/bin: ondje žive `claude` i `glas`; bez njega ploča javlja „no Claude CLI" (TASK-5364)
Environment=PATH=/home/taskmanager/.bun/bin:/home/taskmanager/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/local/bin/bun src/TaskWebUI.ts
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now taskmanager
sudo systemctl status taskmanager
```

Ako nemaš systemd, jednako dobro posluži `nohup bun src/TaskWebUI.ts &` ili pokretanje u
`tmux`/`screen` sjednici.

## 9. Pričuve

Baza je jedna datoteka, ali je u WAL načinu, pa je **ne kopiraj običnim `cp`** dok poslužitelj
radi — dobiješ nedovršeno stanje. Ispravno:

```bash
bun scripts/backup.ts                     # zapiše u $TM_HOME/backups/
TM_HOME=/var/lib/taskmanager bun scripts/backup.ts
```

Skripta koristi SQLite naredbu za sigurnosnu presliku, koja radi i dok se piše.

## 10. Nadogradnja

**Čvor (Linux ili macOS, uz uslugu):** `scripts/nadogradi.sh` radi cijeli put i piše log u
`$TM_HOME/log/nadogradnja/<vrijeme>/`:

```bash
bash scripts/nadogradi.sh --git origin --grana main           # čvor koji vidi GitHub
bash scripts/nadogradi.sh --bundle paket.bundle --grana main --sha <sha> [--u-granu main]
bash scripts/nadogradi.sh --git origin --suho                 # samo STARO → NOVO i razlika
```

Koraci: kopija baze (`sqlite3 .backup`) i lokalnog stanja u `$TM_HOME/backup/nadogradnja/` (zadnjih
5) → `checkout -f` (git-ignorirane postavke ostaju; datoteke s popisa `--lokalno` se vrate i označe
`skip-worktree`) → `bun install` samo kad se `bun.lock` promijenio i registar odgovara → brana
radnog stabla → restart kroz systemd/launchd → provjere: novi MainPID, HTTP 200, proces drži **istu**
bazu kao prije (inače `CVOR PAD`), proces mlađi od restarta, broj zadataka prije = poslije, git čist.
Dodatne provjere čvora (npr. svježina koda, bootcheck) idu kao `--svjezina 'naredba {PID}'` i
`--bootcheck 'naredba'`. Skripta je samostalna, pa radi i kad se pošalje kroz stdin na čvor sa
starim stablom. Izlaz `0` = `CVOR OK`, `1` = `CVOR PAD`, 10–17 = korak koji je pao.

**Samo vraćanje pri padu (`--vrati-na-pad`).** Bez zastavice čvor nakon pada ostaje na novom
commitu, a log ispiše naredbu za vraćanje. Sa zastavicom skripta tu naredbu izvede sama. Kad padne
brana stabla (`16`), restart (`17`) ili provjere/bootcheck (`1`), radi `checkout -f` na prethodni
commit (lokalno stanje čuva se kao u koraku checkouta), restart i iste provjere protiv starog
commita. Koraci se u `koraci.jsonl` bilježe kao `V1-vracanje` i `V2-provjere`.

```bash
bash scripts/nadogradi.sh --git origin --grana main --bootcheck 'bash scripts/bootcheck.sh --cekaj 30' --vrati-na-pad
```

Izlaz `20` = `CVOR VRACENO` (čvor radi na starom commitu), `21` = `CVOR VRACANJE PALO` (ni stari
commit ne prolazi provjere, pa je potreban čovjek). **Baza se ne vraća automatski**, jer bi se
izgubili upisi nastali nakon kopije. Kad pad kaže da proces drži drugu bazu ili da se broj zadataka
promijenio, log ispiše gotovu naredbu (zaustavi uslugu → `cp` iz `$TM_HOME/backup/nadogradnja/<vrijeme>/`
→ pokreni). Ako se promijenio `bun.lock`, `node_modules` ostaje s nove inačice, a log savjetuje
`bun install --frozen-lockfile`.

**Ručno (bez usluge):**

```bash
git pull
bun install
bun run init      # primijeni eventualne nove tablice ili okidače
sudo systemctl restart taskmanager
```

Korak s `init` je bezopasan i na nepromijenjenoj shemi — ako nema ničega novog, ništa se ne
dogodi.

**Instalacija čija baza nije na zadanoj putanji.** Ploča ne pogađa staru putanju (od TASK-5011):
bez `TM_HOME`/`TM_DB` otvara `$HOME/.taskmanager/data/tasks.db`, a nad praznom bazom pada uz
`SQLiteError: no such table: tasks`. Prije restarta zato upiši putanju u `config/postavke.env`
(datoteka je izvan gita, pa je `git pull` ne dira):

```bash
TM_DB=/putanja/do/postojece/baze.db
```

Red poruka (`messages.db`) ide u **istu mapu** kao `TM_DB`. Leži li kod tebe drugdje, stavi
poveznicu (`ln -s /stara/mapa/messages.db "$(dirname "$TM_DB")/messages.db"`) — SQLite prati
poveznicu, pa `-wal` ostaje uz pravu datoteku. Registar agenata, postavke modela i modula te
datoteka s tajnama imaju svoje varijable (`TM_AGENTS_REGISTRY`, `TM_MODEL_CONFIG`,
`TM_MODULE_CONFIG`, `TM_CREDENTIALS`). `TM_HOME` postavi samo ako želiš da se **i** vratari i
ulazna vrata čitaju iz `$TM_HOME/config/` — to mijenja ponašanje, ne samo putanju baze.

Je li ploča otvorila pravu bazu, provjeri nakon restarta:

```bash
ls -l /proc/$(systemctl show taskmanager -p MainPID --value)/fd | grep '\.db$'
```

## 10.1. Novi čvor iz profila

Čvor koji radi kao razgovorni upravitelj (Telegram grupa, razgovor, memorija, capguard) ne slaže
se rukom nego iz **profila** — [ADR-0004](adr/ADR-0004-profil-cvora.md). Tri sloja: *profil*
(`profili/<ime>/profil.json`, u paketu), *instanca* (vrijednosti po čvoru, izvan gita) i *tajne*
(samo čovjek, na čvoru). Alat je `scripts/profil-cvora.ts`; postavke ploče upisuje **kroz API**
(`changedBy=profil-cvora`), a prije svake izmjene datoteke spremi kopiju u
`$TM_HOME/backup/profil-<vrijeme>/`.

Redoslijed (ADR-0004 §13.5) — **5 koraka + tajne**:

```
0. TAJNE     (čovjek, PROFIL_CVORA_TAJNE.md): bot token, tajna kanala, `claude auth login`, capguard odobrenja
1. KOD       scripts/nadogradi.sh na čvoru (omotač: tm-cvor-azuriraj.sh <čvor>); komplet: install.sh --komplet
2. INSTANCA  cp profili/<profil>/instanca.primjer.env $TM_HOME/config/profil.instanca.env  &&  uredi
3. PRIMIJENI bun scripts/profil-cvora.ts primijeni --suho  →  pregled  →  primijeni --pisi
3a. ZNANJE   bun scripts/profil-cvora.ts primijeni --pisi --modul mogucnosti,znanje   # banka čvora (ADR-0006 §9)
4. RESTART   samo ako je alat javio „potreban restart: da" — kad je 0 zadataka in_progress
5. PROVJERI  bun scripts/profil-cvora.ts provjeri  → izlaz 0 (ili 2 = samo ljudske stavke)
```

0. **Tajne i ljudske stavke** redom iz [PROFIL_CVORA_TAJNE.md](PROFIL_CVORA_TAJNE.md): bot token,
   bot u grupi, Claude prijava, `TM_RAZGOVOR_PUNO=1` (samo vlasnik, ručno), tajna kanala
   bot↔bot, odobrenje Tier-2 sposobnosti, tunel memorije. Za tajnu alat javlja samo `postoji`/`nema`.
1. **Kod.** Ažuriraj paket na čvoru na commit koji sadrži sve značajke iz `paket.paketSadrzi`
   (`scripts/nadogradi.sh`, §10; sa stroja koji postavlja čvorove omotač `tm-cvor-azuriraj.sh <čvor>`). Kod bez značajke alat javlja izlazom `3` (preduvjet) i ništa
   ne piše. Kod izvornog sustava (`paket.izvorniSustavSadrzi`) dolazi kroz `install.sh --komplet`
   iz mape `regoc-system/` paketa; zastavica `--s-kompletom` koju je ovaj odlomak ranije navodio nije
   postojala (TASK-5309 B2). Prekidač bez koda ne radi ništa (§13.1).
2. **Instanca.** Kopiraj primjer i upiši vrijednosti čvora (ID grupe, dopušteni korisnici, banka
   memorije, …):
   ```bash
   cp profili/upravitelj-cvora/instanca.primjer.env ~/.taskmanager/config/profil.instanca.env
   ```
   (uz `TM_HOME` u `config/postavke.env` putanja je `$TM_HOME/config/profil.instanca.env`.)
3. **Primjena.** Prvo pregled (`bun scripts/profil-cvora.ts provjeri` ili `--suho`), pa upis uz
   odobrenje vlasnika čvora:
   ```bash
   bun scripts/profil-cvora.ts primijeni --suho              # zadano: samo pokaže što bi napravio
   bun scripts/profil-cvora.ts primijeni --pisi              # upiše razlike
   bun scripts/profil-cvora.ts primijeni --pisi --modul znacajke,kuke   # samo dio
   ```
   **3a. Znanje čvora** ([ADR-0006](adr/ADR-0006-znanje-cvora-opce-i-privatno.md)): modul
   `mogucnosti` izmjeri što čvor ima (RAG, memorija, glas, Ollama, …) u
   `$TM_HOME/config/mogucnosti.json`; modul `znanje` upiše u banku `MEMORIJA_BANKA` opći korpus iz
   paketa (`znanje/sustav/`, prilagođen mogućnostima) i znanje čvora (`cvor/*`: projekti i zatvoreni
   zadaci s NJEGOVE ploče, agenti, stanje, dnevni razgovori njegova Telegrama uz
   `ZNANJE_RAZGOVOR=on`) te uključi timer `regoc-znanje.timer` (svakih 30 min upisuje samo
   promijenjeno). Prvi upis troši LLM onoga tko drži Hindsight; vrata kvote ga mogu prekinuti — timer
   nastavlja. Memorija čvora mora vidjeti SAMO svoju banku (modul `memorija`, stavka `izolacija`).
   `razgovor.ovlasti=puno` alat upisuje samo ako je `TM_RAZGOVOR_PUNO=1` već upisao čovjek (inače
   `citanje` + upozorenje); capguard sposobnost samo **zatraži** (`pending`), nikad ne odobrava.
4. **Restart** ako je alat javio `potreban restart regoc-taskmanager: da` (promijenjen
   `config/postavke.env`) ili `drop-in konzole: systemctl --user daemon-reload …` — kad je 0
   zadataka `in_progress`. Alat ga sam ne radi. Značajke i kuke restart **ne** traže.
5. **Ponovna provjera** → izlazni kod `0` (ili `2` dok ljudske stavke čekaju); drugi
   `primijeni --pisi` mora javiti `0 promjena`.

**Paritet s glavnim sustavom** (ADR-0004 §13). Isti `primijeni`/`provjeri` nosi i četiri osi koje
su na prvom čvoru bile ugašene:

| Modul | Što | Restart |
|---|---|---|
| `znacajke` | `enabled` prekidača u `${SUSTAV_DIR}/features.json` po odluci „u paket / uvjetno / van"; ostalo u datoteci ostaje | ne (čita se uživo, 30 s) |
| `kuke` | kuke u `~/.claude/settings.json`: paket `jezgra` (SecurityValidator, upute agentu `TaskInstructionsInject`, konzola `RegocConsoleLog`, mjerilo potrošnje) + paketi iz instance; kuka bez datoteke se ne spaja | ne (vrijedi za svaku novu sesiju agenta) |
| `konzola` | drop-in `~/.config/systemd/user/<unit>.service.d/konzola.conf` (izlaz servisa u datoteku koju čita konzola ploče) + svježina izvora | da (daemon-reload + servis) |
| `oporavak` | samo provjera: oporavak siročadi i reaperi uključeni, kod ih zna, `staleReaper` isključen | — |

Instanca smije čvor učiniti **opreznijim**, nikad agresivnijim od glavnog:
`ZNACAJKE_ISKLJUCI=["staleWatchdogLive",…]` (npr. dok se ne očisti red), `ZNACAJKE_UKLJUCI=[…]`
samo za prekidače s odlukom „uvjetno", `KUKE_PAKETI=jezgra,pai-ucenje`. Prekidač uključen u
profilu, a nepoznat kodu čvora, alat javlja izlazom `3` s imenom (P5 ili odgoda u instanci).
Usporedba s glavnim strojem: `python3 docs/qa/TASK-5307/paritet.py <korisnik@čvor>`.

**Čvor instaliran po README-u i macOS** (TASK-5755). Profil je snimljen na Linux čvoru sa
starim rasporedom; alat sam prepoznaje drugačiji čvor i ne primjenjuje ono što tamo ne vrijedi:

- README instalacija (`$TM_HOME/config/instalacija.env`): putanje kompleta (`${SUSTAV_DIR}/…`) koje
  čvor nema su `PRESKOČENO` i nikad se ne upisuju. Baza ploče ostaje `$TM_HOME/data/tasks.db`, a
  ostale datoteke ploča traži sama (`$TM_HOME/config` → paket).
- macOS: capguard je `PRESKOČENO` (Linux, root). Umjesto drop-ina konzole alat stavlja poveznicu
  s mjesta koje ploča čita na `StandardOutPath` plista. PATH se čita iz plista (piše ga install.sh).
  `TZ=UTC` ide jednim retkom u `postavke.env`, a `s-okolinom.sh` ga daje i ploči i daemonu, pa alat
  javlja `potreban restart regoc-taskmanager i regoc-daemon`.
- `PROFIL_ISKLJUCI=["glas","memorija.globalno",…]` u instanci: moduli ili ključevi koje čvor svjesno
  ne vodi. Takve stavke su `PRESKOČENO` i alat ih ne primjenjuje. Uz modul se preskače i izvor
  konzole njegova servisa. `paket` se ne isključuje.

Izlazni kodovi: `0` sve OK · `1` razlike koje alat zna primijeniti · `2` nedostaju tajne ili
ljudske stavke · `3` preduvjet (kod bez značajke, nema baze, profil/instanca neispravni) ·
`4` alat odbio (npr. `--suho` i `--pisi` zajedno, `--pisi` preko `--ssh`).

**Postojeći čvor kao uzor.** `izvezi` čita čvor po bijeloj listi profila i piše instancu; uz
`--ssh korisnik@stroj` sakupljač ide SSH standardnim ulazom (na čvoru ne nastaje ni jedna
datoteka), a pisanje preko `--ssh` alat odbija:

```bash
bun scripts/profil-cvora.ts izvezi --ssh korisnik@cvor --instanca-van cvor.instanca.env
bun scripts/profil-cvora.ts provjeri --ssh korisnik@cvor --instanca cvor.instanca.env --bez-sustava
```

## 11. Kad nešto ne radi

| Znak | Uzrok i rješenje |
|---|---|
| `Cannot find package 'zod'` | nisi pokrenuo `bun install` |
| `Validation failed … nositelj „x" nije na popisu agenata` | ime nije ni u `config/agents.json` ni u `TM_AGENTS`; poruka nabraja dopuštena imena (§5.1) |
| `Validation failed … nije ispravno ime agenta` | ime ima razmak, kosu crtu ili veliko slovo; dopušteno je `[a-z][a-z0-9_-]{0,31}` |
| `EADDRINUSE` | vrata su zauzeta; `TM_PORT=17800 bun run start` |
| ploča prazna, `/health` odgovara | baza je prazna — otvori prvi zadatak preko API-ja |
| `unable to open database file` | mapa iz `TM_HOME` ne postoji ili nema prava pisanja |
| `database is locked` | netko je bazu otvorio bez WAL-a; pokreni `bun run init` da ga vrati |

## Pristup izvana (i zašto zna vratiti „Forbidden")

Ploča odbija zahtjeve čije `Host` zaglavlje ne prepoznaje — odgovori s
**`403 Forbidden - Host not allowed`**. Sama zna svoje ime i adrese svojih sučelja, ali to
nije dovoljno kad se do nje dolazi preko adrese koju stroj **ne vidi**:

- virtualni stroj iza NAT-a: iznutra se javlja kao `10.0.2.15`, a dostupan je na
  adresi domaćina preko preusmjerenja vrata;
- obrnuti posrednik ili tunel (Tailscale, nginx) koji prosljeđuje drugo ime;
- pristup preko DNS imena koje stroj ne poznaje.

Rješenje je nabrojati imena:

```bash
cp config/postavke.env.primjer config/postavke.env
$EDITOR config/postavke.env      # TM_ALLOWED_HOSTS=10.0.0.5,taskmanager.lokalno
bash scripts/start.sh            # ispisuje koja su imena dopuštena
```

Za zatvoren LAN postoji i `TM_ALLOW_PRIVATE_HOSTS=1` (propušta svaku privatnu IPv4 adresu);
ne koristiti na stroju izloženom internetu.
