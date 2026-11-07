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
