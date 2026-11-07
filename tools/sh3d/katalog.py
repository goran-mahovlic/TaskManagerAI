#!/usr/bin/env python3
"""katalog.py — katalog 3D modela SweetHome3D-a bez zaslona (TASK-6015).

Čita zadani katalog iz SweetHome3D.jar (DefaultFurnitureCatalog.properties) i sve instalirane
biblioteke namještaja (*.sh3f u <dom>/furniture, PluginFurnitureCatalog.properties), pretražuje ih
po imenu/oznakama/kategoriji i vadi model (OBJ + MTL + teksture) za uvoz u .sh3d.

  katalog.py trazi radiator towel                  # riječi moraju sve biti u imenu, oznakama ili kategoriji
  katalog.py trazi --kategorija Bathroom -n 100
  katalog.py trazi drain --json
  katalog.py kategorije                            # kategorije i broj modela
  katalog.py izvadi Snduc#meubleSalleDeBain mapa/  # model + mtl + teksture u mapu

Okolina: TM_SH3D_DOM (zadano ~/.local/share/regoc-sh3d). Izlaz 0 = nađeno, 1 = ništa, 2 = greška uporabe.
"""
import argparse
import json
import os
import posixpath
import re
import sys
import zipfile

DOM = os.environ.get("TM_SH3D_DOM") or os.path.expanduser("~/.local/share/regoc-sh3d")
ZADANI = "com/eteks/sweethome3d/io/DefaultFurnitureCatalog.properties"
POLJA = ("id", "name", "category", "tags", "width", "depth", "height", "creator", "license", "model", "doorOrWindow")


def citaj_properties(tekst):
    """Java .properties (ISO-8859-1, \\uXXXX, nastavak retka '\\'), dovoljno za kataloge SH3D-a."""
    van, kljuc_vr, nastavak = {}, "", False
    for red in tekst.splitlines():
        if not nastavak:
            red = red.lstrip()
            if not red or red[0] in "#!":
                continue
            kljuc_vr = ""
        kljuc_vr += red.lstrip() if nastavak else red
        nastavak = (len(red) - len(red.rstrip("\\"))) % 2 == 1   # neparan broj '\' na kraju = nastavak
        if nastavak:
            kljuc_vr = kljuc_vr[:-1]
            continue
        m = re.match(r"((?:\\.|[^=:\s\\])+)\s*[=:\s]\s*(.*)$", kljuc_vr)
        if m:
            k, v = m.group(1), m.group(2)
            dek = lambda s: re.sub(r"\\u([0-9a-fA-F]{4})", lambda x: chr(int(x.group(1), 16)), s).replace("\\:", ":").replace("\\=", "=").replace("\\ ", " ")
            van[dek(k)] = dek(v)
    return van


def modeli_iz(props, izvor, arhiva):
    n = {}
    for k, v in props.items():
        m = re.match(r"(\w+)#(\d+)$", k)
        if m and m.group(1) in POLJA:
            n.setdefault(int(m.group(2)), {})[m.group(1)] = v
    for i in sorted(n):
        z = n[i]
        if "name" in z and "model" in z:
            z.update(izvor=izvor, arhiva=arhiva)
            yield z


def izvori(dom=DOM):
    """(ime izvora, put do zip/jar arhive, ime .properties unutra)."""
    jar = os.path.join(dom, "SweetHome3D-7.6.1", "lib", "SweetHome3D.jar")
    if os.path.exists(jar):
        yield "zadani", jar, ZADANI
    mapa = os.path.join(dom, "furniture")
    if os.path.isdir(mapa):
        for f in sorted(os.listdir(mapa)):
            if f.endswith(".sh3f"):
                yield f[:-5], os.path.join(mapa, f), "PluginFurnitureCatalog.properties"


def svi_modeli(dom=DOM):
    for ime, arhiva, prop in izvori(dom):
        with zipfile.ZipFile(arhiva) as z:
            try:
                tekst = z.read(prop).decode("iso-8859-1")
            except KeyError:
                continue
        yield from modeli_iz(citaj_properties(tekst), ime, arhiva)


def odgovara(m, rijeci, kategorija, izvor):
    if kategorija and m.get("category", "").lower() != kategorija.lower():
        return False
    if izvor and m["izvor"].lower() != izvor.lower():
        return False
    stog = " ".join((m.get("name", ""), m.get("tags", ""), m.get("category", ""), m.get("id", ""))).lower()
    return all(r.lower() in stog for r in rijeci)


def izvadi(m, cilj):
    """Model + datoteke koje navodi (mtllib → map_*/bump) iz iste arhive, u cilj/. Vraća popis datoteka."""
    os.makedirs(cilj, exist_ok=True)
    model = m["model"].lstrip("/")
    van = []
    with zipfile.ZipFile(m["arhiva"]) as z:
        imena = set(z.namelist())

        def uzmi(put):
            put = posixpath.normpath(put)
            if put not in imena:
                return None
            podaci = z.read(put)
            odr = os.path.join(cilj, posixpath.basename(put))
            with open(odr, "wb") as f:
                f.write(podaci)
            van.append(odr)
            return podaci

        if model.endswith(".zip") or model not in imena:
            # model kao zip-u-arhivi ili mapa: sve pod istim direktorijem
            pref = model if model.endswith("/") else posixpath.dirname(model) + "/"
            for ime in sorted(imena):
                if ime.startswith(pref) and not ime.endswith("/"):
                    uzmi(ime)
            return van
        obj = uzmi(model)
        baza = posixpath.dirname(model)
        for mtl in re.findall(rb"^mtllib\s+(.+?)\s*$", obj or b"", re.M):
            sadrzaj = uzmi(posixpath.join(baza, mtl.decode("utf-8", "replace")))
            for tex in re.findall(rb"^\s*(?:map_\w+|bump)\s+(?:-\S+\s+\S+\s+)*(\S+)\s*$", sadrzaj or b"", re.M):
                uzmi(posixpath.join(baza, tex.decode("utf-8", "replace")))
    return van


def main(argv=None):
    ap = argparse.ArgumentParser(prog="sh3d katalog", description=__doc__.split("\n")[0])
    pod = ap.add_subparsers(dest="naredba", required=True)
    t = pod.add_parser("trazi")
    t.add_argument("rijeci", nargs="*")
    t.add_argument("--kategorija")
    t.add_argument("--izvor", help="zadani ili ime biblioteke (npr. Contributions)")
    t.add_argument("-n", type=int, default=40)
    t.add_argument("--json", action="store_true")
    pod.add_parser("kategorije")
    i = pod.add_parser("izvadi")
    i.add_argument("id")
    i.add_argument("cilj")
    a = ap.parse_args(argv)

    if not any(True for _ in izvori()):
        print(f"katalog: nema SweetHome3D-a ni biblioteka u {DOM} — pokreni scripts/instaliraj-sh3d.sh", file=sys.stderr)
        return 2
    if a.naredba == "kategorije":
        broj = {}
        for m in svi_modeli():
            broj[m.get("category", "-")] = broj.get(m.get("category", "-"), 0) + 1
        for k in sorted(broj):
            print(f"{broj[k]:5d}  {k}")
        return 0
    if a.naredba == "izvadi":
        m = next((m for m in svi_modeli() if m.get("id") == a.id), None)
        if not m:
            print(f"katalog: nema modela s id {a.id}", file=sys.stderr)
            return 1
        for f in izvadi(m, a.cilj):
            print(f)
        print(f"# {m['name']} {m.get('width')}×{m.get('depth')}×{m.get('height')} cm, izvor {m['izvor']}, licenca {m.get('license', '-')}, autor {m.get('creator', '-')}")
        return 0
    nadeno = [m for m in svi_modeli() if odgovara(m, a.rijeci, a.kategorija, a.izvor)]
    if a.json:
        print(json.dumps([{k: v for k, v in m.items() if k != "arhiva"} for m in nadeno[: a.n]], ensure_ascii=False, indent=1))
    else:
        for m in nadeno[: a.n]:
            print(f"{m.get('id', '-'):45s} {m['name'][:38]:38s} {m.get('category', '-')[:16]:16s} "
                  f"{m.get('width', '?')}×{m.get('depth', '?')}×{m.get('height', '?')}  [{m['izvor']}]")
        if len(nadeno) > a.n:
            print(f"# … još {len(nadeno) - a.n} (povećaj -n)")
    return 0 if nadeno else 1


if __name__ == "__main__":
    sys.exit(main())
