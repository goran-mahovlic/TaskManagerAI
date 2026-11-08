#!/usr/bin/env python3
"""test_vrijednost_inputa.py — pripisivanje upita projektu (lanac `Pripis`).

ZAŠTO POSTOJI: izmjereno 08.11.2026. na našoj instalaciji (12 657 segmenata): 79 %
vrijednosti ljudskog rada (28 001 €) odredila su pravila teksta iz `uvoz-telegrama.json`, a
projekt koji ta pravila nisu poznavala imao je 344 zadatka i NULA upita / nula €. Veza
upit → zadatak → projekt postojala je samo za 476 segmenata s biljegom
`[uvoz:telegram segment=]`. Testovi drže lanac pripisivanja i njegov REDOSLIJED:
DOKAZ (zadatak) prije NAGAĐANJA (pravila teksta).

Projekti, grupe i pravila u ovim testovima su IZMIŠLJENI (PRJ-7xx/8xx/9xx) i dolaze iz
privremene `uvoz-telegrama.json` — pravila su konfiguracija instalacije, ne kod paketa
(TASK-5108), pa ispit ne smije ovisiti o ničijem stvarnom popisu projekata.

Pokretanje:  python3 tools/test_vrijednost_inputa.py
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ALATI = Path(__file__).resolve().parent
TMP = Path(tempfile.mkdtemp(prefix="test-vrijednost-"))

# Uža tema („sabirnica") MORA stajati PRIJE šire („mrežna pločica"): poruka koja nosi oba
# pojma pripada užoj. U izvornoj instalaciji je to isti kvar — tema SerDes/PCIe modula
# stajala je ISPOD teme razvojne pločice, pa je cijeli razgovor o modulu knjižen pločici.
PRAVILA_UZA_PRVA = [
    {"uzorak": r"sabirnic|\bprbs\b|vezni modul", "projekt": "PRJ-700"},
    {"uzorak": r"plocic|pločic|mrezn|mrežn", "projekt": "PRJ-701"},
    {"uzorak": r"modul|testiranje", "projekt": "PRJ-702", "osimGrupa": ["klub"]},
]
KONFIG = {
    "zadanaGrupa": "glavna",
    "grupe": {
        "glavna": {"ljudi": ["korisnik a"], "zadaniProjekt": "PRJ-033"},
        "klub": {"ljudi": ["korisnik b"], "zadaniProjekt": "PRJ-800"},
    },
    "pravila": PRAVILA_UZA_PRVA,
    "korisnici": {"korisnik a": "Korisnik A", "korisnik b": "Korisnik B"},
}


def ucitaj(pravila: list[dict], ime: str = "a"):
    """Svježa inačica modula nad danim pravilima — `TEKST_PRAVILA` se čita pri uvozu."""
    put = TMP / f"uvoz-telegrama-{ime}.json"
    put.write_text(json.dumps({**KONFIG, "pravila": pravila}, ensure_ascii=False),
                   encoding="utf-8")
    os.environ["TM_UVOZ_TELEGRAMA_CONFIG"] = str(put)
    spec = importlib.util.spec_from_file_location(f"vi_{ime}", ALATI / "vrijednost_inputa.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


vi = ucitaj(PRAVILA_UZA_PRVA)

PALO: list[str] = []
PROSLO = 0


def provjeri(uvjet: bool, opis: str) -> None:
    global PROSLO
    if uvjet:
        PROSLO += 1
    else:
        PALO.append(opis)


def t(minuta: int) -> str:
    return (datetime(2026, 11, 8, 12, 0, tzinfo=timezone.utc)
            + timedelta(minutes=minuta)).isoformat().replace("+00:00", "Z")


def seg(sid: str, redni: int, zahtjev: str, minuta: int,
        posiljatelj: str = "Korisnik A (uid:100000001)") -> dict:
    return {"session_id": sid, "redni": redni, "zahtjev": zahtjev, "start": t(minuta),
            "kraj": t(minuta), "posiljatelj": posiljatelj, "razred": "S2", "eur": 0.20}


# ── 1. KorpusZadataka: vrijeme + tekst → zadatak → projekt ───────────────────
korpus = vi.KorpusZadataka([
    {"id": "TASK-9001", "project_id": "PRJ-700", "created_at": t(3),
     "tekst": "sabirnica 3G: recept C na vezni modul, prbs mjerenje"},
    {"id": "TASK-9002", "project_id": "PRJ-902", "created_at": t(300),
     "tekst": "turnir: planinarska sekcija, admin konzola"},
])

provjeri(korpus.nadji(t(0), "napravi mjerenje prbs na sabirnici vezni modul recept") == "PRJ-700",
         "korpus: upit s poklapanjem u prozoru → projekt zadatka")
provjeri(korpus.nadji(t(0), "turnir planinarska sekcija admin konzola") is None,
         "korpus: poklapanje IZVAN vremenskog prozora se ne uzima")
provjeri(korpus.nadji(t(0), "ok nastavi") is None,
         "korpus: prekratak/neodređen upit ne poklapa ništa")

# ── 2. Redoslijed pravila: dokaz prije nagađanja ─────────────────────────────
p = vi.Pripis(po_segmentu={"S-A#1": "PRJ-900"},
              po_sjednici_cost={"S-B": "PRJ-901"},
              korpus=korpus)
redci = [
    seg("S-A", 1, "sabirnica prbs mjerenje", 0),   # biljeg zadatka pobjeđuje sve
    seg("S-B", 1, "sabirnica prbs mjerenje", 0),   # cost_log sjednica pobjeđuje tekst
    seg("S-C", 1, "napravi mjerenje prbs na sabirnici vezni modul recept", 0),  # vrijeme+tekst
    seg("S-D", 1, "mrezna plocica i konfiguracija", 0),                         # pravila teksta
    seg("S-D", 2, "ok nastavi", 5),                                             # nastavak sjednice
    seg("S-E", 1, "ok", 0),                                                     # pretinac
    seg("S-F", 1, "pošalji mi izvod", 0, "Korisnik B (uid:100000002)"),         # zadano za grupu
]
ishod = p.pripisi_sve(redci)
provjeri(ishod[0] == ("PRJ-900", "zadatak-biljeg"), f"1. biljeg zadatka: {ishod[0]}")
provjeri(ishod[1] == ("PRJ-901", "zadatak-sjednica"), f"2. cost_log sjednica: {ishod[1]}")
provjeri(ishod[2] == ("PRJ-700", "zadatak-vrijeme-tekst"), f"3. vrijeme+tekst: {ishod[2]}")
provjeri(ishod[3] == ("PRJ-701", "kljucne-rijeci"), f"4. pravila teksta: {ishod[3]}")
provjeri(ishod[4] == ("PRJ-701", "nastavak-sjednice"), f"5. nastavak sjednice: {ishod[4]}")
provjeri(ishod[5] == ("PRJ-033", "pretinac"), f"6. pretinac: {ishod[5]}")
provjeri(ishod[6] == ("PRJ-800", "pretinac"), f"6b. zadano za drugu grupu: {ishod[6]}")

# ── 3. Red pravila u konfiguraciji odlučuje (uža tema prije šire) ────────────
OBA = "sabirnica na mreznoj plocici, prbs"
provjeri(vi.uvoz.projekt_iz_teksta(OBA) == "PRJ-700",
         "pravila: poruka s oba pojma pada u UŽU temu jer ona stoji prije")
provjeri(vi.uvoz.projekt_iz_teksta("mrezna plocica i njezina konfiguracija") == "PRJ-701",
         "pravila: šira tema ostaje svoja kad užih pojmova nema")
obrnuto = ucitaj(list(reversed(PRAVILA_UZA_PRVA)), "b")
provjeri(obrnuto.uvoz.projekt_iz_teksta(OBA) == "PRJ-701",
         "pravila: obrnut red popisa daje DRUGI projekt — redoslijed je taj koji odlučuje")

# ── 4. Grupa pošiljatelja ulazi u odluku (`osimGrupa`) ───────────────────────
provjeri(vi.uvoz.projekt_iz_teksta("testiraj modul i stranicu", "klub") is None,
         "grupa: pravilo s `osimGrupa` se u toj grupi ne primjenjuje")

# ── 5. Bez gubitka: svaki segment dobiva točno jedan projekt ─────────────────
provjeri(len(ishod) == len(redci) and all(x and x[0] for x in ishod),
         "bez gubitka: svaki segment ima projekt")

# ── 6. Zbroj po korisnicima = zbroj projekta (sastavljanje izvještaja) ───────
izv = vi.sastavi([{**s, "korisnik": vi.korisnik(s["posiljatelj"])} for s in redci], pripis=p)
for pid, v in izv["poProjektu"].items():
    provjeri(sum(x["upita"] for x in v["poKorisniku"].values()) == v["upita"],
             f"zbroj poKorisniku == upita za {pid}")
provjeri(sum(v["upita"] for v in izv["poProjektu"].values()) == len(redci),
         "zbroj upita po projektima == ukupno upita")
provjeri(sum(v["upita"] for v in izv["poKorisniku"].values()) == len(redci),
         "zbroj upita po korisnicima == ukupno upita")
provjeri(izv["poProjektu"]["PRJ-700"]["upita"] == 1 and izv["poProjektu"]["PRJ-700"]["eur"] > 0,
         "projekt poznat samo preko zadatka nije null — ima upite i vrijednost")

print(f"\n{PROSLO} pass, {len(PALO)} fail")
for x in PALO:
    print("  FAIL:", x)
sys.exit(1 if PALO else 0)
