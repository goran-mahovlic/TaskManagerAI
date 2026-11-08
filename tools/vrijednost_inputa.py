#!/usr/bin/env python3
"""vrijednost_inputa.py — vrijednost rada po korisničkom upitu (cjenik S1–S6).

Vlasnik, 04.09.2026.: „napravi izračun koliko se novaca potrošilo na user input … to mora
biti podijeljeno po korisnicima."

ŠTO OVO JEST: procjena VRIJEDNOSTI isporučenog rada po vlasnikovu cjeniku, ne trošak tokena.
Trošak modela je zasebna brojka (`cost_log`, ~4 400 USD) i njih dvoje se ne miješaju:
jedno je što nas rad košta, drugo koliko vrijedi.

CJENIK (vlasnik, 04.09.2026.)
    S1 Simple      0,05 €   jednostavno pitanje / naredba
    S2 Standard    0,20 €   normalan poslovni ili informativni upit
    S3 Complex     1,00 €   tehnički problem koji traži razmišljanje
    S4 Expert      5,00 €   ozbiljna analiza / debugging / projektantska odluka
    S5 Research   15,00 €   istraživanje, usporedba izvora, zaključak
    S6 Project    50,00 €   konkretan dio projekta, višekoračni rad i iteracije

KAKO SE RAZVRSTAVA — MJERENO, NE NAGAĐANO
    Razred se određuje iz onoga što je zabilježeno u transkriptu za taj upit: koliko je
    koraka model napravio, je li i koliko puta posegnuo za alatima, kojim alatima
    (pretraga weba/RAG-a = istraživanje; pisanje datoteka/git = projektni rad) i koliko
    je taj odsječak stajao. Namjerno se NE pita model za ocjenu: 1 341 upit × jedan poziv
    klasifikatora bio bi skuplji od svega što mjeri, a ranije mjerenje (TASK-2559) pokazalo
    je da LLM-vrata na vrućem putu krivo skreću 92 % prometa.

    Prag se čita odozgo prema dolje; prvi koji se poklopi određuje razred.

UPORABA
    python3 tools/vrijednost_inputa.py                 # tablica po korisniku i razredu
    python3 tools/vrijednost_inputa.py --po-projektu
    python3 tools/vrijednost_inputa.py --json
    python3 tools/vrijednost_inputa.py --primjeri      # po tri primjera za svaki razred
    python3 tools/vrijednost_inputa.py --izvori        # po kojem je pravilu pripisana vrijednost
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
import bisect
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ALATI = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("uvoz", ALATI / "uvoz_telegram_zadataka.py")
uvoz = importlib.util.module_from_spec(spec)
spec.loader.exec_module(uvoz)

CIJENE = {"S1": 0.05, "S2": 0.20, "S3": 1.00, "S4": 5.00, "S5": 15.00, "S6": 50.00}
NAZIVI = {
    "S1": "Simple — jednostavno pitanje / naredba",
    "S2": "Standard — poslovni ili informativni upit",
    "S3": "Complex — tehnički problem koji traži razmišljanje",
    "S4": "Expert — analiza / debugging / projektantska odluka",
    "S5": "Research — istraživanje i usporedba izvora",
    "S6": "Project work — višekoračni rad na projektu",
}
ALATI_ISTRAZIVANJA = {"WebSearch", "WebFetch", "mcp__pcbparts", "Agent", "Task"}
ALATI_PISANJA = {"Write", "Edit", "NotebookEdit", "MultiEdit"}

# Nadimci pošiljatelja → ime na računu: `korisnici` u uvoz-telegrama.json (TASK-5108 — imena
# ljudi su podatak instalacije, ne kod). Bez konfiguracije ime ide kako je napisano.
KORISNICI = uvoz.KORISNICI


def korisnik(posiljatelj: str) -> str:
    """Ime pošiljatelja → korisnik s računa. Sve što nije prepoznato ide u „(nepoznat)".

    Bez ovoga u popis upadne i pokoji artefakt raščlambe (biljeg `[OD:` zna se pojaviti
    unutar citiranog teksta), pa se na računu stvori „korisnik" od 200 znakova.
    """
    ime = (posiljatelj or "").split("(")[0].strip().lower()
    if ime in KORISNICI:
        return KORISNICI[ime]
    if not ime or len(ime) > 20 or not re.fullmatch(r"[a-zšđčćž .-]+", ime):
        return "(nepoznat)"
    return ime.title()


def segmenti_s_alatima(path: Path) -> list[dict]:
    """Kao `uvoz.segmenti_sjednice`, ali uz popis alata i broj njihovih poziva."""
    segs: list[dict] = []
    tek: dict | None = None
    vidjeni: set[str] = set()
    posiljatelj = None
    redni = 0

    def zatvori():
        nonlocal tek
        if tek and (tek["out"] or tek["cr"] or tek["cw"]):
            tek["usd"] = round(uvoz.cijena(tek["in"], tek["out"], tek["cr"], tek["cw"],
                                           tek["model"], tek["cw1h"]), 4)
            segs.append(tek)
        tek = None

    try:
        fh = uvoz.otvori(path)
    except OSError:
        return []
    with fh:
        for line in fh:
            try:
                rec = json.loads(line)
            except (ValueError, TypeError):
                continue
            ts = rec.get("timestamp")
            if rec.get("type") == "user":
                c = (rec.get("message") or {}).get("content")
                blob = c if isinstance(c, str) else json.dumps(c, ensure_ascii=False)
                if "[OD: " in (blob or ""):
                    zatvori()
                    m = uvoz.BILJEG.search(blob)
                    posiljatelj = (m.group(1).strip() if m else posiljatelj or "?")
                    zadnji = re.sub(r"^[^\]]*\]\s*", "", blob.split("[OD: ")[-1])
                    redni += 1
                    tek = {
                        "session_id": uvoz.sesija_id(path), "redni": redni,
                        "posiljatelj": posiljatelj, "zahtjev": uvoz.ocisti(zadnji)[:2000],
                        "start": ts, "kraj": ts, "in": 0, "out": 0, "cr": 0, "cw": 0,
                        "cw1h": 0, "model": "claude-opus-5", "koraka": 0,
                        "alati": set(), "poziva_alata": 0,
                    }
            elif rec.get("type") == "assistant" and tek is not None:
                msg = rec.get("message") or {}
                mid = msg.get("id")
                if mid:
                    if mid in vidjeni:
                        continue
                    vidjeni.add(mid)
                u = msg.get("usage") or {}
                tek["in"] += u.get("input_tokens", 0) or 0
                tek["out"] += u.get("output_tokens", 0) or 0
                tek["cr"] += u.get("cache_read_input_tokens", 0) or 0
                tek["cw"] += u.get("cache_creation_input_tokens", 0) or 0
                tek["cw1h"] += ((u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens", 0) or 0)
                mdl = msg.get("model")
                if mdl and not mdl.startswith("<"):
                    tek["model"] = mdl
                tek["koraka"] += 1
                if ts:
                    tek["kraj"] = ts
                cont = msg.get("content")
                if isinstance(cont, list):
                    for b in cont:
                        if isinstance(b, dict) and b.get("type") == "tool_use":
                            tek["alati"].add(str(b.get("name") or "?"))
                            tek["poziva_alata"] += 1
    zatvori()
    return [s for s in segs if s["zahtjev"]]


def razred(s: dict) -> str:
    alati = s["alati"]
    istrazivanje = any(a.split("__")[0] in {x.split("__")[0] for x in ALATI_ISTRAZIVANJA} for a in alati)
    pisanje = bool(alati & ALATI_PISANJA)
    koraka, poziva, usd = s["koraka"], s["poziva_alata"], s["usd"]
    duljina = len(s["zahtjev"])

    # Trošak NIJE mjerilo složenosti: u dugoj sjednici i kratak odgovor plaća veliku
    # predmemoriju (mjereno: 6 koraka bez ijednog alata = 2,35 USD). Odlučuju koraci,
    # broj poziva alata i vrsta alata; USD ostaje samo u ispisu radi provjere.
    if koraka >= 60 or poziva >= 40 or (pisanje and koraka >= 30):
        return "S6"
    if istrazivanje and koraka >= 12:
        return "S5"
    if koraka >= 25 or poziva >= 15 or (pisanje and koraka >= 8):
        return "S4"
    if poziva >= 3 or koraka >= 6:
        return "S3"
    if koraka >= 2 or duljina >= 120:
        return "S2"
    return "S1"


def prikupi() -> list[dict]:
    out = []
    for f in uvoz.svi_transkripti():
        for s in segmenti_s_alatima(f):
            s["razred"] = razred(s)
            s["eur"] = CIJENE[s["razred"]]
            s["korisnik"] = korisnik(s["posiljatelj"])
            out.append(s)
    out.sort(key=lambda x: x["start"] or "")
    return out


PRETINAC = uvoz.ZADANI_PROJEKT


def _vrijeme(x: str | None) -> datetime | None:
    """ISO nadnevak iz transkripta ili baze → `datetime` u UTC-u; `None` ako ga nema."""
    if not x:
        return None
    t = str(x).strip().replace("Z", "+00:00").replace(" ", "T")
    try:
        d = datetime.fromisoformat(t)
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _upit(sql: str) -> list[tuple]:
    """Čitanje iz žive baze ne smije oboriti izračun vrijednosti."""
    import sqlite3
    try:
        con = sqlite3.connect(f"file:{uvoz.DB}?mode=ro", uri=True)
        try:
            return list(con.execute(sql))
        finally:
            con.close()
    except Exception:
        return []


def projekti_segmenata() -> dict[str, str]:
    """`<session>#<n>` → projekt, iz biljega `[uvoz:telegram segment=…]` u opisu zadatka.

    Jedina veza koja je po konstrukciji TOČNA: taj segment JE postao taj zadatak. Projekt se
    čita IZ BAZE pri svakom izračunu, pa premještanje zadatka premješta i vrijednost.
    Pokriva samo retroaktivni uvoz (`uvoz_telegram_zadataka.py`) — zadatci koje je kasnije
    otvorio daemon biljeg ne nose, pa postoje pravila niže.
    """
    po_segmentu: dict[str, str] = {}
    for pid, opis in _upit("SELECT project_id, description FROM tasks "
                           "WHERE description LIKE '%[uvoz:telegram segment=%'"):
        m = re.search(r"\[uvoz:telegram segment=([^\]]+)\]", opis or "")
        if m and pid:
            po_segmentu[m.group(1)] = pid
    return po_segmentu


def veze_iz_cost_loga(prag: float = 0.67) -> dict[str, str]:
    """`session_id` → projekt, preko `cost_log.task_id` → `tasks.project_id`.

    Druga TVRDA veza: `cost_log` za svaki spawn pamti i sjednicu i zadatak, a projekt se
    čita sa zadatka — pa i ona slijedi premještanje zadatka. Mjereno na našoj instalaciji
    08.11.2026.: pokriva 1 156 od 8 260 sjednica (2 118 segmenata, 16,7 %).

    Sjednica koja je radila na više projekata pripisuje se samo ako jedan drži `prag`
    zapisa; inače se preskače — nagađanje po manjini bi bilo lošije od sljedećeg pravila.
    """
    glasovi: dict[str, Counter] = defaultdict(Counter)
    for sid, pid in _upit(
            "SELECT c.session_id, t.project_id FROM cost_log c JOIN tasks t ON t.id = c.task_id "
            "WHERE c.session_id IS NOT NULL AND t.project_id IS NOT NULL"):
        glasovi[sid][pid] += 1
    izlaz: dict[str, str] = {}
    for sid, c in glasovi.items():
        pid, n = c.most_common(1)[0]
        if n / sum(c.values()) >= prag:
            izlaz[sid] = pid
    return izlaz


# Česte prazne riječi koje ne nose temu. Jezično je ovo hrvatski popis, kao i ostatak
# ispisa ovog alata; `stopRijeci` u `uvoz-telegrama.json` ga zamjenjuje za drugi jezik.
STOP_RIJECI = {
    "ovo", "to", "kako", "koji", "koja", "koje", "sto", "što", "ako", "ili", "ali", "nam",
    "vam", "bez", "vec", "već", "jos", "još", "sad", "samo", "kad", "gdje", "jer", "kao",
    "treba", "mora", "moze", "može", "radi", "nije", "jesi", "molim", "onda", "sada", "task",
    "zadatak", "zadatka", "uid", "https", "http", "www", "com",
} | {str(x).lower() for x in uvoz.STOP_RIJECI}


def _tokeni(tekst: str) -> set[str]:
    """Riječi ≥ 4 znaka bez čestih praznih riječi — jedino što se usporeduje."""
    return {w for w in re.findall(r"[a-zšđčćž0-9_\-]{4,}", (tekst or "").lower())
            if w not in STOP_RIJECI}


class KorpusZadataka:
    """Zadatci s vremenom i tekstom — traži zadatak koji je NASTAO iz upita.

    Most koji je nedostajao: zadatke koje je daemon otvorio iz Telegrama ne povezuje s
    porukom nikakav biljeg, ali ih povezuje POJAVA — opis zadatka citira poruku, a zadatak
    nastaje minutama nakon nje. Zato: zadatak u vremenskom prozoru oko upita i s dovoljnim
    preklapanjem riječi = projekt tog upita.

    Mjereno na našoj instalaciji 08.11.2026. na 12 657 segmenata: 2 773 poklapanja (21,9 %).
    """

    PROZOR_PRIJE = timedelta(minutes=5)      # zadatak otvoren tik prije poruke (ručni unos)
    PROZOR_POSLIJE = timedelta(minutes=45)   # daemon otvara zadatak nakon poruke
    PRAG = 0.30                              # udio riječi upita koje zadatak mora sadržavati
    NAJMANJE_RIJECI = 3                      # „ok nastavi" ne smije poklopiti ništa

    def __init__(self, redci: list[dict] | None = None) -> None:
        if redci is None:
            redci = [{"id": i, "project_id": pid, "created_at": ca,
                      "tekst": f"{t or ''} {(d or '')[:800]}"}
                     for i, pid, ca, t, d in _upit(
                         "SELECT id, project_id, created_at, title, description FROM tasks "
                         "WHERE project_id IS NOT NULL")]
        red = []
        for r in redci:
            kada = _vrijeme(r.get("created_at"))
            if kada and r.get("project_id"):
                red.append((kada, r["project_id"], _tokeni(r.get("tekst", ""))))
        red.sort(key=lambda x: x[0])
        self.redci = red
        self.vremena = [r[0] for r in red]

    def nadji(self, start: str | None, tekst: str) -> str | None:
        kada = _vrijeme(start)
        if kada is None:
            return None
        rijeci = _tokeni(tekst)
        if len(rijeci) < self.NAJMANJE_RIJECI:
            return None
        lo = bisect.bisect_left(self.vremena, kada - self.PROZOR_PRIJE)
        hi = bisect.bisect_right(self.vremena, kada + self.PROZOR_POSLIJE)
        najbolji, ocjena, blizina = None, 0.0, None
        for i in range(lo, hi):
            kada_z, pid, tok = self.redci[i]
            o = len(rijeci & tok) / max(self.NAJMANJE_RIJECI, len(rijeci))
            if o < self.PRAG:
                continue
            d = abs((kada_z - kada).total_seconds())
            # Bolje preklapanje pobjeđuje; na izjednačenju bliži zadatak (isti razgovor).
            if o > ocjena or (o == ocjena and (blizina is None or d < blizina)):
                najbolji, ocjena, blizina = pid, o, d
        return najbolji


class Pripis:
    """Pripisivanje upita projektu — od DOKAZA prema NAGAĐANJU.

    1. `zadatak-biljeg`        segment JE postao zadatak (biljeg `[uvoz:telegram segment=]`)
    2. `zadatak-sjednica`      sjednica upita je u `cost_log` vezana za zadatak
    3. `zadatak-vrijeme-tekst` zadatak nastao oko upita i citira ga
    4. `kljucne-rijeci`        pravila iz `uvoz-telegrama.json`, uz grupu pošiljatelja
    5. `nastavak-sjednice`     „ok nastavi" nasljeđuje projekt susjednog upita ISTE sjednice
    6. `pretinac`              zadani projekt grupe, inače pretinac paketa

    Pravila 1–3 vode do ZADATKA, pa pripisivanje slijedi stvarni `project_id`: premještanje
    zadatka premješta i vrijednost. Prije ovog lanca postojalo je samo pravilo 1 i 4, pa je
    projekt koji ključne riječi nisu poznavale imao nula upita i nula eura iako je nosio
    stotine zadataka (mjereno 08.11.2026.: 79 % vrijednosti odredila su pravila teksta).

    NEMA GLASANJA PO CIJELOJ SJEDNICI: telegramska sjednica pokriva CIJELI radni dan i
    10–40 zasebnih tema, pa bi većina razmazala sav dan na jedan projekt. Pravilo 5 je zato
    VREMENSKI SUSJED (≤ 30 min prije, ≤ 10 min poslije) i ne lanča se — gleda samo ishode
    pravila 1–4, inače bi jedan pogodak obojao sjednicu do kraja.
    """

    NASTAVAK_PRIJE = timedelta(minutes=30)
    NASTAVAK_POSLIJE = timedelta(minutes=10)

    def __init__(self, po_segmentu: dict[str, str] | None = None,
                 po_sjednici_cost: dict[str, str] | None = None,
                 korpus: KorpusZadataka | None = None) -> None:
        self.po_segmentu = projekti_segmenata() if po_segmentu is None else po_segmentu
        self.po_sjednici_cost = veze_iz_cost_loga() if po_sjednici_cost is None else po_sjednici_cost
        self.korpus = KorpusZadataka() if korpus is None else korpus

    def _tvrda_veza(self, s: dict) -> tuple[str, str] | None:
        pid = self.po_segmentu.get(f"{s['session_id']}#{s['redni']}")
        if pid:
            return pid, "zadatak-biljeg"
        pid = self.po_sjednici_cost.get(s["session_id"])
        if pid:
            return pid, "zadatak-sjednica"
        pid = self.korpus.nadji(s.get("start"), s.get("zahtjev", ""))
        if pid:
            return pid, "zadatak-vrijeme-tekst"
        return None

    def pripisi_sve(self, segs: list[dict]) -> list[tuple[str, str]]:
        segs = list(segs)
        ishod: list[tuple[str, str] | None] = [None] * len(segs)
        grupe = [uvoz.grupa_iz_posiljatelja(s.get("posiljatelj", "")) for s in segs]

        for i, s in enumerate(segs):
            ishod[i] = self._tvrda_veza(s)

        for i, s in enumerate(segs):
            if ishod[i] is None:
                pid = uvoz.projekt_iz_teksta(s.get("zahtjev", ""), grupe[i])
                if pid:
                    ishod[i] = (pid, "kljucne-rijeci")

        # Snimka pravila 1–4 po sjednici: {sjednica: [(vrijeme, projekt)]}
        poznato: dict[str, list[tuple[datetime, str]]] = defaultdict(list)
        for i, s in enumerate(segs):
            kada = _vrijeme(s.get("start"))
            if ishod[i] and kada:
                poznato[s["session_id"]].append((kada, ishod[i][0]))
        for red in poznato.values():
            red.sort(key=lambda x: x[0])

        for i, s in enumerate(segs):
            if ishod[i] is not None:
                continue
            kada = _vrijeme(s.get("start"))
            red = poznato.get(s["session_id"]) if kada else None
            if red:
                najblizi, blizina = None, None
                for kada_p, pid in red:
                    d = (kada - kada_p).total_seconds()
                    if not (-self.NASTAVAK_POSLIJE.total_seconds() <= d
                            <= self.NASTAVAK_PRIJE.total_seconds()):
                        continue
                    # Prethodni upit ima prednost pred budućim na istoj udaljenosti.
                    kljuc = (abs(d), 0 if d >= 0 else 1)
                    if blizina is None or kljuc < blizina:
                        najblizi, blizina = pid, kljuc
                if najblizi:
                    ishod[i] = (najblizi, "nastavak-sjednice")
            if ishod[i] is None:
                ishod[i] = (uvoz.ZADANO_PO_GRUPI.get(grupe[i], PRETINAC), "pretinac")
        return [x for x in ishod if x is not None]


def nazivi_projekata() -> dict[str, str]:
    """`PRJ-041` → naziv projekta. Ključ sam po sebi ne kaže ništa (vlasnik, 04.09.2026.)."""
    return {i: n for i, n in _upit("SELECT id, name FROM projects")}


def sastavi(segs, pripis: "Pripis | None" = None) -> dict:
    """Jedan prolaz → cijeli izvještaj (po korisniku, po projektu, po izvoru pripisa).

    Sastavlja ga JEDNA funkcija da se zbrojevi ne mogu razići: ista zamka koju je TASK-4263
    otkrio kod troška po projektu (dvije ruke, dva zbroja). Testovi drže da je zbroj upita po
    projektima i po korisnicima jednak ukupnom broju upita.
    """
    segs = list(segs)
    pripisi = (pripis or Pripis()).pripisi_sve(segs)

    po_korisniku: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    po_pr: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    po_pr_kor: dict[str, dict[str, dict]] = defaultdict(
        lambda: defaultdict(lambda: {"upita": 0, "eur": 0.0}))
    po_pr_izvor: dict[str, Counter] = defaultdict(Counter)
    izvori = Counter()
    izvori_eur: dict[str, float] = defaultdict(float)

    for s, (pid, izvor) in zip(segs, pripisi):
        po_korisniku[s["korisnik"]][s["razred"]] += 1
        po_pr[pid][s["razred"]] += 1
        k = po_pr_kor[pid][s["korisnik"]]
        k["upita"] += 1
        k["eur"] = round(k["eur"] + s["eur"], 2)
        po_pr_izvor[pid][izvor] += 1
        izvori[izvor] += 1
        izvori_eur[izvor] += s["eur"]

    nazivi = nazivi_projekata()
    projekti = {}
    for pid, v in po_pr.items():
        projekti[pid] = {
            "razredi": dict(v), "upita": sum(v.values()),
            "eur": round(sum(CIJENE[r] * n for r, n in v.items()), 2),
            "naziv": nazivi.get(pid, pid),
            "poKorisniku": {k: dict(x) for k, x in po_pr_kor[pid].items()},
            "izvori": dict(po_pr_izvor[pid]),
        }
    korisnici = {k: {"razredi": dict(v), "upita": sum(v.values()),
                     "eur": round(sum(CIJENE[r] * n for r, n in v.items()), 2)}
                 for k, v in po_korisniku.items()}
    starts = [s["start"] for s in segs if s.get("start")]
    return {
        "cjenik": CIJENE, "poKorisniku": korisnici, "poProjektu": projekti,
        "ukupnoEur": round(sum(x["eur"] for x in korisnici.values()), 2),
        "upita": len(segs),
        "razdoblje": [min(starts)[:10], max(starts)[:10]] if starts else None,
        # Revizijski trag: po kojem je pravilu pripisan koji dio novca. Bez ovoga se ne vidi
        # koliko izvještaja stoji na dokazu (zadatak) a koliko na nagađanju (ključne riječi).
        "izvoriPripisa": {k: {"upita": n, "eur": round(izvori_eur[k], 2)}
                          for k, n in izvori.most_common()},
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--po-projektu", action="store_true")
    ap.add_argument("--primjeri", action="store_true")
    ap.add_argument("--izvori", action="store_true",
                    help="po kojem je pravilu pripisan koji dio vrijednosti")
    a = ap.parse_args()

    segs = prikupi()
    izv = sastavi(segs)

    if a.json:
        print(json.dumps(izv, ensure_ascii=False, indent=1))
        return 0

    if a.po_projektu:
        print(f"{'PROJEKT':14}{'UPITA':>7}{'EUR':>11}   razredi · izvor pripisa")
        for pid, v in sorted(izv["poProjektu"].items(), key=lambda kv: -kv[1]["eur"]):
            razredi = " ".join(f"{r}:{n}" for r, n in sorted(v["razredi"].items()))
            izvori = " ".join(f"{k}:{n}" for k, n in sorted(v["izvori"].items()))
            print(f"{pid:14}{v['upita']:>7}{v['eur']:>11.2f}   {razredi}  |  {izvori}")
        print(f"\n{'UKUPNO':14}{izv['upita']:>7}{izv['ukupnoEur']:>11.2f}"
              f"   projekata s vrijednošću: {len(izv['poProjektu'])}")
        return 0

    if a.izvori:
        print(f"{'IZVOR PRIPISA':24}{'UPITA':>7}{'EUR':>11}{'UDIO EUR':>10}")
        for k, v in izv["izvoriPripisa"].items():
            udio = 100 * v["eur"] / izv["ukupnoEur"] if izv["ukupnoEur"] else 0
            print(f"{k:24}{v['upita']:>7}{v['eur']:>11.2f}{udio:>9.1f}%")
        print(f"{'UKUPNO':24}{izv['upita']:>7}{izv['ukupnoEur']:>11.2f}")
        return 0

    razdoblje = izv["razdoblje"] or ["—", "—"]
    print(f"Upita ukupno: {izv['upita']} · razdoblje {razdoblje[0]} … {razdoblje[1]}\n")
    zaglavlje = f"{'KORISNIK':16}" + "".join(f"{r:>7}" for r in CIJENE) + f"{'UPITA':>8}{'EUR':>11}"
    print(zaglavlje)
    print("-" * len(zaglavlje))
    for k, v in sorted(izv["poKorisniku"].items(), key=lambda kv: -kv[1]["eur"]):
        print(f"{k:16}" + "".join(f"{v['razredi'].get(r, 0):>7}" for r in CIJENE)
              + f"{v['upita']:>8}{v['eur']:>11.2f}")
    print("-" * len(zaglavlje))
    svi: dict[str, int] = defaultdict(int)
    for v in izv["poKorisniku"].values():
        for r, n in v["razredi"].items():
            svi[r] += n
    print(f"{'UKUPNO':16}" + "".join(f"{svi.get(r, 0):>7}" for r in CIJENE)
          + f"{izv['upita']:>8}{izv['ukupnoEur']:>11.2f}")

    print("\nRazredi (cijena × broj = iznos):")
    for r in CIJENE:
        n = svi.get(r, 0)
        print(f"  {r} {NAZIVI[r]:52} {CIJENE[r]:>6.2f} € × {n:>4} = {CIJENE[r]*n:>9.2f} €")

    if a.primjeri:
        print("\nPrimjeri po razredu:")
        for r in CIJENE:
            uzorak = [s for s in segs if s["razred"] == r][:3]
            print(f"\n  ── {r} ──")
            for s in uzorak:
                print(f"    [{s['koraka']:>3} koraka, {s['poziva_alata']:>3} alata, {s['usd']:.2f} USD] "
                      f"{s['korisnik']}: {s['zahtjev'][:80]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
