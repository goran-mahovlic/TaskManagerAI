"""Testovi naredbe `sh3d` i scripts/instaliraj-sh3d.sh (TASK-6015).

SweetHome3D 7.6.1 za Linux postoji samo kao izvorni kod, pa ga instalacija gradi sama. Ovdje se
provjerava: omotač bez instalacije kaže što pokrenuti (izlaz 3), suhi prolaz ne stvara ništa, a uz
TM_SH3D_TEST_DOM (mapa stvarne instalacije) i ispis, render i idempotentnost drugog prolaza.
Pokretanje: python3 -m pytest tools/sh3d/tests -q
  stvarna instalacija: TM_SH3D_TEST_DOM=~/.local/share/regoc-sh3d python3 -m pytest tools/sh3d/tests -q
"""
import os
import subprocess

import pytest

PAKET = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
OMOTAC = os.path.join(PAKET, "scripts", "sh3d")
INSTALACIJA = os.path.join(PAKET, "scripts", "instaliraj-sh3d.sh")
STVARNI = os.environ.get("TM_SH3D_TEST_DOM")


def pokreni(args, env=None, timeout=600):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, env={**os.environ, **(env or {})})


def test_omotac_bez_instalacije_kaze_sto_pokrenuti(tmp_path):
    r = pokreni([OMOTAC, "x.sh3d"], env={"TM_SH3D_DOM": str(tmp_path / "nema")})
    assert r.returncode == 3
    assert "instaliraj-sh3d.sh" in r.stderr


def test_suhi_prolaz_ne_stvara_nista(tmp_path):
    dom, home = tmp_path / "dom", tmp_path / "home"
    home.mkdir()
    r = pokreni(["bash", INSTALACIJA, "--suho"], env={"TM_SH3D_DOM": str(dom), "HOME": str(home)})
    assert r.returncode == 0, r.stdout + r.stderr
    assert "(suho)" in r.stdout and "ništa nije mijenjano" in r.stdout
    assert not dom.exists()
    assert not (home / ".local" / "bin" / "sh3d").exists()


def test_pogresan_jdk_je_greska_a_ne_tiho_preuzimanje(tmp_path):
    r = pokreni(["bash", INSTALACIJA], env={"TM_SH3D_DOM": str(tmp_path / "dom"), "HOME": str(tmp_path),
                                            "TM_SH3D_JDK": str(tmp_path / "nije-jdk")})
    assert r.returncode == 1
    assert "nema java/javac" in r.stdout and "NIJE spreman" in r.stdout


@pytest.mark.skipif(not STVARNI, reason="TM_SH3D_TEST_DOM nije zadan (stvarna instalacija)")
def test_ispis_i_render_probne_kuce(tmp_path):
    env = {"TM_SH3D_DOM": STVARNI}
    proba = os.path.join(STVARNI, "SweetHome3D-7.6.1", "proba", "home1.sh3d")
    png = tmp_path / "p.png"
    r = pokreni([OMOTAC, proba, "render", "64", "40", "LOW", f"{png},500,500,170,600,600,0,1.1"], env=env)
    assert r.returncode == 0, r.stderr
    assert r.stdout.startswith("UCITANO:")
    assert "RENDER " in r.stdout and png.stat().st_size > 0


@pytest.mark.skipif(not STVARNI, reason="TM_SH3D_TEST_DOM nije zadan (stvarna instalacija)")
def test_drugi_prolaz_ne_mijenja_nista():
    jar = os.path.join(STVARNI, "SweetHome3D-7.6.1", "lib", "SweetHome3D.jar")
    prije = os.stat(jar).st_mtime_ns
    r = pokreni(["bash", INSTALACIJA], env={"TM_SH3D_DOM": STVARNI})
    assert r.returncode == 0, r.stdout
    assert "▶" not in r.stdout          # ni jedan korak nije ništa radio
    assert os.stat(jar).st_mtime_ns == prije


# ── pregled je zadano, puni render traži izričit prekidač (uputa #649) ─────────────────────────────

def lazni_dom(tmp_path):
    """DOM s okolina.env čija „java" samo ispiše argumente — omotač se testira bez JDK-a i SH3D-a."""
    dom = tmp_path / "dom"
    dom.mkdir()
    java = dom / "java"
    java.write_text("#!/bin/sh\nprintf '%s\\n' \"$@\"\n")
    java.chmod(0o755)
    (dom / "okolina.env").write_text(f"SH3D_JAVA='{java}'\nSH3D_CP='cp'\nSH3D_CLS='cls'\nSH3D_VERZIJA='7.6.1'\n")
    return {"TM_SH3D_DOM": str(dom), "SH3D_PUNI": "", "SH3D_GI": "", "SH3D_PREGLED": ""}


KADAR = "o.png,1,2,3,4,5,0,1"


def test_pregled_je_800x450_low(tmp_path):
    r = pokreni([OMOTAC, "k.sh3d", "pregled", KADAR], env=lazni_dom(tmp_path))
    assert r.returncode == 0, r.stderr
    assert r.stdout.split("\n")[-7:-1] == ["k.sh3d", "render", "800", "450", "LOW", KADAR]


def test_high_bez_prekidaca_je_odbijen(tmp_path):
    r = pokreni([OMOTAC, "k.sh3d", "render", "1280", "800", "HIGH", KADAR], env=lazni_dom(tmp_path))
    assert r.returncode == 4
    assert "ODBIJENO" in r.stderr and "SH3D_PUNI=1" in r.stderr
    assert "Sh3dTool3" not in r.stdout          # java nije ni pozvana


def test_veliki_low_je_takoder_puni_render(tmp_path):
    r = pokreni([OMOTAC, "k.sh3d", "render", "1280", "800", "LOW", KADAR], env=lazni_dom(tmp_path))
    assert r.returncode == 4


def test_mali_low_prolazi(tmp_path):
    r = pokreni([OMOTAC, "k.sh3d", "render", "640", "360", "LOW", KADAR], env=lazni_dom(tmp_path))
    assert r.returncode == 0 and "640" in r.stdout


def test_puni_render_uz_prekidac_upozori(tmp_path):
    env = {**lazni_dom(tmp_path), "SH3D_PUNI": "1"}
    r = pokreni([OMOTAC, "k.sh3d", "render", "1280", "800", "HIGH", KADAR], env=env)
    assert r.returncode == 0
    assert "PUNI render" in r.stderr and "HIGH" in r.stdout


def test_gi_prekidac_dodaje_path_za_kvalitetu(tmp_path):
    env = {**lazni_dom(tmp_path), "SH3D_GI": "1"}
    r = pokreni([OMOTAC, "k.sh3d", "pregled", KADAR], env=env)
    assert "-Dcom.eteks.sweethome3d.j3d.PhotoRenderer.lowQuality.globalIllumination=path" in r.stdout


def test_nepoznata_naredba(tmp_path):
    r = pokreni([OMOTAC, "k.sh3d", "slikaj"], env=lazni_dom(tmp_path))
    assert r.returncode == 2


# ── katalog 3D modela (uputa #650) ────────────────────────────────────────────────────────────────

import json  # noqa: E402
import sys  # noqa: E402
import zipfile  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import katalog  # noqa: E402

PROPS = (
    "id=X#Test\nname=Test catalog\n\n"
    "id#1=X#towelRad\nname#1=Towel radiator\ntags#1=bath, heat\ncategory#1=Bathroom\n"
    "model#1=/x/rad/rad.obj\nwidth#1=50\ndepth#1=10\nheight#1=80\ncreator#1=A\nlicense#1=CC-0\n\n"
    "id#2=X#chair\nname#2=Stolica \\u010dvrsta\ncategory#2=Kitchen\nmodel#2=/x/chair.obj\nwidth#2=40\n"
)


def lazni_katalog(tmp_path):
    dom = tmp_path / "kdom"
    (dom / "furniture").mkdir(parents=True)
    with zipfile.ZipFile(dom / "furniture" / "Test.sh3f", "w") as z:
        z.writestr("PluginFurnitureCatalog.properties", PROPS.encode("iso-8859-1"))
        z.writestr("x/rad/rad.obj", "mtllib rad mat.mtl\nv 0 0 0\n")
        z.writestr("x/rad/rad mat.mtl", "newmtl m\nmap_Kd tex/metal.jpg\n")
        z.writestr("x/rad/tex/metal.jpg", "JPG")
        z.writestr("x/rad/drugo.obj", "nije dio modela")
    return dom


def test_properties_unicode_i_nastavak():
    p = katalog.citaj_properties("a=\\u010d\\u0107\nb=prvi \\\n   drugi\n# komentar\nc : d\n")
    assert p == {"a": "čć", "b": "prvi drugi", "c": "d"}


def test_trazi_po_rijecima_i_kategoriji(tmp_path):
    env = {"TM_SH3D_DOM": str(lazni_katalog(tmp_path))}
    r = pokreni([OMOTAC, "katalog", "trazi", "towel", "heat", "--json"], env=env)
    assert r.returncode == 0, r.stderr
    j = json.loads(r.stdout)
    assert [m["id"] for m in j] == ["X#towelRad"] and j[0]["izvor"] == "Test"
    r = pokreni([OMOTAC, "katalog", "trazi", "--kategorija", "kitchen", "--json"], env=env)
    assert json.loads(r.stdout)[0]["name"] == "Stolica čvrsta"
    assert pokreni([OMOTAC, "katalog", "trazi", "drain"], env=env).returncode == 1


def test_izvadi_model_mtl_i_teksturu(tmp_path):
    env = {"TM_SH3D_DOM": str(lazni_katalog(tmp_path))}
    cilj = tmp_path / "van"
    r = pokreni([OMOTAC, "katalog", "izvadi", "X#towelRad", str(cilj)], env=env)
    assert r.returncode == 0, r.stderr
    assert sorted(os.listdir(cilj)) == ["metal.jpg", "rad mat.mtl", "rad.obj"]
    assert "50×10×80" in r.stdout and "CC-0" in r.stdout


def test_katalog_bez_instalacije(tmp_path):
    r = pokreni([OMOTAC, "katalog", "kategorije"], env={"TM_SH3D_DOM": str(tmp_path / "nema")})
    assert r.returncode == 2 and "instaliraj-sh3d.sh" in r.stderr
