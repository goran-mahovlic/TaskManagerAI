#!/usr/bin/env bash
# instaliraj-sh3d.sh — postavi naredbu `sh3d` (SweetHome3D 7.6.1 bez zaslona: ispis + SunFlow render) na stroju.
#
# Povod (TASK-6015): dorada SweetHome3D modela seli se na čvor, a SH3D 7.6.1 (20.10.2026.) za Linux
# izlazi SAMO kao izvorni kod (gotovi su samo -windows.exe i -macosx.dmg). Zato se jar gradi iz
# SweetHome3D-7.6.1-src.zip istim koracima kao `ant build` (javac ISO-8859-1 + resursi), bez anta.
# Izgrađeni 7.6.1 daje isti ispis modela kao službeni 7.5 (TASK-6015, 54/54 redaka, cmp identično).
#
#   bash scripts/instaliraj-sh3d.sh           # JDK + SH3D + alat + veza + proba (ponovni prolaz ne mijenja ništa)
#   bash scripts/instaliraj-sh3d.sh --suho    # samo izvijesti što fali, ništa ne mijenja
#
# Koraci: (1) JDK 17 (TM_SH3D_JDK = postojeći JDK, inače Temurin 17.0.21+9 uz sha256), (2) SweetHome3D
# 7.6.1 iz izvora (sha256 zipa; TM_SH3D_SRC_ZIP = lokalna kopija), (2b) službene besplatne biblioteke 3D modela
# 1.9.3 (8 × .sh3f, ~190 MB, sha256; sweethome3d.com/free-3d-models) u <dom>/furniture — pretraga `sh3d katalog`,
# (3) alat Sh3dTool3 (tools/sh3d), (4) okolina.env, (5) veza ~/.local/bin/sh3d → scripts/sh3d, (6) proba: ispis i
# render 80×50 LOW probne kuće iz SH3D-ovih testova (home1.sh3d) + katalog. Gradnja treba ~700 MB, ostaje ~600 MB.
# Okolina: TM_SH3D_DOM (zadano ~/.local/share/regoc-sh3d), TM_SH3D_JDK, TM_SH3D_SRC_ZIP, TM_SH3D_BIBLIOTEKE
# (imena odvojena razmakom; prazno = bez biblioteka), TM_SH3D_BIBLIOTEKE_IZVOR (mapa s već preuzetim zipovima),
# TM_SH3D_SRC_URL + TM_SH3D_SRC_SHA256, TM_SH3D_JDK_URL + TM_SH3D_JDK_SHA256 (zrcala), TM_OS, TM_ARCH.
set -uo pipefail

PAKET="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SH3D_VERZIJA="7.6.1"
DOM="${TM_SH3D_DOM:-$HOME/.local/share/regoc-sh3d}"
SH3D_DIR="$DOM/SweetHome3D-$SH3D_VERZIJA"
VEZA="$HOME/.local/bin/sh3d"
OS="${TM_OS:-$(uname -s)}"; ARCH="${TM_ARCH:-$(uname -m)}"
SRC_URL="${TM_SH3D_SRC_URL:-https://sourceforge.net/projects/sweethome3d/files/SweetHome3D-source/SweetHome3D-$SH3D_VERZIJA-src/SweetHome3D-$SH3D_VERZIJA-src.zip/download}"
SRC_SHA256="${TM_SH3D_SRC_SHA256:-b82de76095b2b07fcab59637dc16bd8cd1c92e6208ed18b5e37a5d2a304beee6}"
JDK_IME="jdk-17.0.21+9"
case "$OS/$ARCH" in
  Linux/x86_64) JDK_TAR="OpenJDK17U-jdk_x64_linux_hotspot_17.0.21_9.tar.gz"
                JDK_SHA_ZAD="8b9b611d917e3dfd8419d3566b5949226f69b052fed7e109c1368add1dfe8711" ;;
  Darwin/arm64) JDK_TAR="OpenJDK17U-jdk_aarch64_mac_hotspot_17.0.21_9.tar.gz"
                JDK_SHA_ZAD="78b08c7f5a0598242d5719c022e19479cb4a3aa45c37c19726a757a469ed1c15" ;;
  *)            JDK_TAR=""; JDK_SHA_ZAD="" ;;
esac
# Službene besplatne biblioteke 3D modela (sourceforge SweetHome3D-models/3DModels-1.9.3): ime sha256-zipa
BIB_VERZIJA="1.9.3"
BIB_SHA=(
  "BlendSwap-CC-0 f87b1689df18a1b4302446dcb51922eca4d93ae9f388cf86624eb633f3068c39"
  "BlendSwap-CC-BY 80479f2633016c210de1acb7ad9aa57398eca553b591f4f798e1756cc4db6ec9"
  "Contributions ded86e784ef4b732a4bcb7a9a213039b5ece57abdd8a89a22a377a7053ebbc9c"
  "KatorLegaz 9aa9c6befc3da59c20e4bb1e0d7caadef8d99773a8aedba173cb284c9db838c5"
  "LucaPresidente 1372bfbbd8c0ee8c0866676141ed75290456481e09a68eaa32bbbe197f4e43bc"
  "Reallusion abc480902249ac02c8c52c90b30293becf10d9947d8ee17ec1b96cb9b18aca24"
  "Scopia 29e88abface52aa47fda3e37012f22f13dc6c403eef3ed0f622b3d4d49d3fdaf"
  "Trees a67330679a4b37f72ed546f11eb4357d3388627bb8d1a5897768ed05c0c162f2"
)
BIBLIOTEKE="${TM_SH3D_BIBLIOTEKE-BlendSwap-CC-0 BlendSwap-CC-BY Contributions KatorLegaz LucaPresidente Reallusion Scopia Trees}"
JDK_URL="${TM_SH3D_JDK_URL:-https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21%2B9/$JDK_TAR}"
JDK_SHA256="${TM_SH3D_JDK_SHA256:-$JDK_SHA_ZAD}"

SUHO=0
while [ $# -gt 0 ]; do
  case "$1" in
    --suho)    SUHO=1 ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "nepoznat argument: $1" >&2; exit 2 ;;
  esac
  shift
done

FALI=0
ok()   { echo "  ✅ $*"; }
fali() { echo "  ❌ $*"; FALI=1; }
radi() { if [ "$SUHO" = 1 ]; then echo "  ⏭  (suho) $*"; else echo "  ▶ $*"; fi; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
preuzmi() {  # URL CILJ SHA — preuzme i provjeri; pogrešan sažetak = datoteka se miče
  curl -fsSL --retry 3 --max-time 900 -o "$2" "$1" || { fali "preuzimanje $1"; rm -f "$2"; return 1; }
  local s; s="$(sha256 "$2")"
  [ "$s" = "$3" ] || { fali "sha256 $(basename "$2"): $s ≠ $3"; rm -f "$2"; return 1; }
}
java_17() { [ -x "$1/bin/java" ] && [ -x "$1/bin/javac" ] && "$1/bin/java" -version 2>&1 | grep -qE 'version "(1[7-9]|[2-9][0-9])'; }
slobodno_mb() { df -Pm "$1" 2>/dev/null | awk 'NR==2 {print $4}'; }

[ "$SUHO" = 1 ] || mkdir -p "$DOM"
# Privremeno samo unutar DOM-a: /tmp je na nekim strojevima mali tmpfs (javac/jar ga pune)
PRIVREMENO=""
pocisti() { [ -n "$PRIVREMENO" ] && rm -rf "$PRIVREMENO"; }
trap pocisti EXIT

echo "1) JDK 17"
JDK=""
if [ -n "${TM_SH3D_JDK:-}" ]; then
  if java_17 "$TM_SH3D_JDK"; then JDK="$TM_SH3D_JDK"; ok "TM_SH3D_JDK $JDK"
  else fali "TM_SH3D_JDK=$TM_SH3D_JDK nema java/javac ≥ 17"; fi
elif java_17 "$DOM/$JDK_IME"; then JDK="$DOM/$JDK_IME"; ok "$JDK"
elif java_17 "$DOM/$JDK_IME/Contents/Home"; then JDK="$DOM/$JDK_IME/Contents/Home"; ok "$JDK"
elif [ -z "$JDK_TAR" ]; then fali "nema Temurin paketa za $OS/$ARCH — zadaj TM_SH3D_JDK=<JDK 17>"
else
  radi "Temurin $JDK_IME ($JDK_TAR, ~190 MB)"
  if [ "$SUHO" = 0 ]; then
    PRIVREMENO="$(mktemp -d "$DOM/.instalacija.XXXXXX")"
    if preuzmi "$JDK_URL" "$PRIVREMENO/jdk.tar.gz" "$JDK_SHA256" && tar -xzf "$PRIVREMENO/jdk.tar.gz" -C "$DOM"; then
      for k in "$DOM/$JDK_IME" "$DOM/$JDK_IME/Contents/Home"; do java_17 "$k" && JDK="$k"; done
      [ -n "$JDK" ] && ok "$JDK" || fali "raspakirani JDK nema java/javac 17"
    fi
    pocisti; PRIVREMENO=""
  fi
fi

echo "2) SweetHome3D $SH3D_VERZIJA (iz izvora)"
if [ -f "$SH3D_DIR/lib/SweetHome3D.jar" ] && [ "$(cat "$SH3D_DIR/.izvor.sha256" 2>/dev/null)" = "$SRC_SHA256" ]; then
  ok "$SH3D_DIR (izvor sha256 ${SRC_SHA256:0:12}…)"
elif [ "$SUHO" = 1 ]; then radi "preuzmi SweetHome3D-$SH3D_VERZIJA-src.zip (~86 MB), javac + jar u $SH3D_DIR"
elif [ -z "$JDK" ]; then fali "bez JDK-a nema gradnje SweetHome3D-a"
else
  mb="$(slobodno_mb "$DOM")"
  if [ -n "$mb" ] && [ "$mb" -lt 700 ]; then fali "za gradnju treba ~700 MB, slobodno $mb MB na $DOM"
  else
    radi "gradnja SweetHome3D $SH3D_VERZIJA"
    PRIVREMENO="$(mktemp -d "$DOM/.instalacija.XXXXXX")"; Z="$PRIVREMENO/src.zip"
    if [ -n "${TM_SH3D_SRC_ZIP:-}" ]; then
      cp "$TM_SH3D_SRC_ZIP" "$Z"; s="$(sha256 "$Z")"; [ "$s" = "$SRC_SHA256" ] || { fali "sha256 TM_SH3D_SRC_ZIP: $s ≠ $SRC_SHA256"; rm -f "$Z"; }
    else preuzmi "$SRC_URL" "$Z" "$SRC_SHA256"; fi
    if [ -f "$Z" ]; then
      (cd "$PRIVREMENO" && unzip -q src.zip) ; S="$PRIVREMENO/SweetHome3D-$SH3D_VERZIJA-src"
      CPB="$(find "$S/lib" -maxdepth 1 -name '*.jar' | tr '\n' ':')$(find "$S/lib/java3d-1.6" -maxdepth 1 -name '*.jar' | tr '\n' ':')$S/libtest/AppleJavaExtensions.jar:$S/libtest/javaAwtDesktop.jar:$S/libtest/jnlp.jar"
      find "$S/src" -name '*.java' > "$PRIVREMENO/izvori.txt"; mkdir -p "$PRIVREMENO/cls" "$PRIVREMENO/jt"
      # isto kao `ant build` u build.xml izvora: ISO-8859-1, cilj 8, pa svi ne-java resursi u isti jar
      if "$JDK/bin/javac" -J-Djava.io.tmpdir="$PRIVREMENO/jt" -nowarn -encoding ISO-8859-1 -source 8 -target 8 \
           -cp "$CPB" -d "$PRIVREMENO/cls" @"$PRIVREMENO/izvori.txt" > "$PRIVREMENO/javac.log" 2>&1; then
        (cd "$S/src" && tar cf - --exclude='*.java' --exclude='*.cpp' --exclude='*.h' --exclude=package.html .) | (cd "$PRIVREMENO/cls" && tar xf -)
        rm -rf "$SH3D_DIR.novo"; mkdir -p "$SH3D_DIR.novo/lib/java3d-1.6" "$SH3D_DIR.novo/proba"
        "$JDK/bin/jar" -J-Djava.io.tmpdir="$PRIVREMENO/jt" cf "$SH3D_DIR.novo/lib/SweetHome3D.jar" -C "$PRIVREMENO/cls" .
        cp "$S"/lib/sunflow-*.jar "$S"/lib/batik-svgpathparser-*.jar "$S"/lib/jeksparser-calculator.jar "$S"/lib/iText-*.jar "$S"/lib/freehep-*.jar "$SH3D_DIR.novo/lib/"
        cp "$S"/lib/java3d-1.6/*.jar "$SH3D_DIR.novo/lib/java3d-1.6/"
        cp "$S"/test/com/eteks/sweethome3d/junit/resources/home1.sh3d "$SH3D_DIR.novo/proba/"
        cp "$S"/LICENSE.TXT "$S"/COPYING.TXT "$SH3D_DIR.novo/"
        echo "$SRC_SHA256" > "$SH3D_DIR.novo/.izvor.sha256"
        rm -rf "$SH3D_DIR"; mv "$SH3D_DIR.novo" "$SH3D_DIR"
        ok "$SH3D_DIR ($(find "$PRIVREMENO/cls" -name '*.class' | wc -l | tr -d ' ') klasa)"
      else fali "javac SweetHome3D: $(grep -m3 error "$PRIVREMENO/javac.log")"; fi
    fi
    pocisti; PRIVREMENO=""
  fi
fi

echo "2b) biblioteke 3D modela $BIB_VERZIJA (${BIBLIOTEKE:-nijedna})"
FUR="$DOM/furniture"
for ime in $BIBLIOTEKE; do
  sha=""; for r in "${BIB_SHA[@]}"; do [ "${r%% *}" = "$ime" ] && sha="${r#* }"; done
  if [ -z "$sha" ]; then fali "nepoznata biblioteka $ime"; continue; fi
  if [ -f "$FUR/$ime.sh3f" ] && [ "$(cat "$FUR/.$ime.sha256" 2>/dev/null)" = "$sha" ]; then ok "$ime.sh3f"; continue; fi
  if [ "$SUHO" = 1 ]; then radi "preuzmi 3DModels-$ime-$BIB_VERZIJA.zip → $FUR/$ime.sh3f"; continue; fi
  mb="$(slobodno_mb "$DOM")"
  if [ -n "$mb" ] && [ "$mb" -lt 300 ]; then fali "$ime: slobodno samo $mb MB na $DOM (treba ~300 MB rezerve)"; continue; fi
  mkdir -p "$FUR"; PRIVREMENO="$(mktemp -d "$DOM/.instalacija.XXXXXX")"; Z="$PRIVREMENO/b.zip"; zip="3DModels-$ime-$BIB_VERZIJA.zip"
  if [ -n "${TM_SH3D_BIBLIOTEKE_IZVOR:-}" ] && [ -f "$TM_SH3D_BIBLIOTEKE_IZVOR/$zip" ]; then
    cp "$TM_SH3D_BIBLIOTEKE_IZVOR/$zip" "$Z"; [ "$(sha256 "$Z")" = "$sha" ] || { fali "sha256 $zip iz TM_SH3D_BIBLIOTEKE_IZVOR"; rm -f "$Z"; }
  else preuzmi "https://sourceforge.net/projects/sweethome3d/files/SweetHome3D-models/3DModels-$BIB_VERZIJA/$zip/download" "$Z" "$sha"; fi
  if [ -f "$Z" ] && (cd "$PRIVREMENO" && unzip -q -o b.zip "$ime.sh3f" LICENSE.TXT) && [ -s "$PRIVREMENO/$ime.sh3f" ]; then
    mv "$PRIVREMENO/$ime.sh3f" "$FUR/$ime.sh3f"; mv "$PRIVREMENO/LICENSE.TXT" "$FUR/$ime.LICENSE.TXT" 2>/dev/null
    echo "$sha" > "$FUR/.$ime.sha256"; ok "$ime.sh3f ($(du -m "$FUR/$ime.sh3f" | cut -f1) MB)"
  elif [ -f "$Z" ]; then fali "$zip nema $ime.sh3f"; fi
  pocisti; PRIVREMENO=""
done

L="$SH3D_DIR/lib"
CP="$L/SweetHome3D.jar:$L/sunflow-0.07.3i.jar:$L/java3d-1.6/j3dcore.jar:$L/java3d-1.6/j3dutils.jar:$L/java3d-1.6/vecmath.jar:$L/java3d-1.6/gluegen-rt.jar:$L/java3d-1.6/jogl-all.jar:$L/batik-svgpathparser-1.7.jar"
CLS="$DOM/cls"

echo "3) alat Sh3dTool3 (tools/sh3d)"
IZVOR="$PAKET/tools/sh3d/Sh3dTool3.java"; ZELJENO="$(sha256 "$IZVOR") $SRC_SHA256"
if [ -f "$CLS/Sh3dTool3.class" ] && [ "$(cat "$CLS/.izvor" 2>/dev/null)" = "$ZELJENO" ]; then ok "$CLS"
elif [ "$SUHO" = 1 ]; then radi "javac Sh3dTool3.java → $CLS"
elif [ -z "$JDK" ] || [ ! -f "$L/SweetHome3D.jar" ]; then fali "bez JDK-a i SweetHome3D-a nema alata"
else
  mkdir -p "$CLS" "$DOM/tmp"
  if "$JDK/bin/javac" -J-Djava.io.tmpdir="$DOM/tmp" -nowarn -encoding UTF-8 -cp "$CP" -d "$CLS" "$IZVOR" > "$DOM/tmp/javac-alat.log" 2>&1
  then echo "$ZELJENO" > "$CLS/.izvor"; ok "$CLS"
  else fali "javac Sh3dTool3: $(grep -m3 error "$DOM/tmp/javac-alat.log")"; fi
fi

echo "4) okolina.env"
ENV_NOVI="SH3D_JAVA='$JDK/bin/java'
SH3D_CP='$CP'
SH3D_CLS='$CLS'
SH3D_VERZIJA='$SH3D_VERZIJA'"
if [ -n "$JDK" ] && [ "$(cat "$DOM/okolina.env" 2>/dev/null)" = "$ENV_NOVI" ]; then ok "$DOM/okolina.env"
elif [ "$SUHO" = 1 ]; then radi "zapiši $DOM/okolina.env"
elif [ -z "$JDK" ]; then fali "bez JDK-a nema okoline"
else printf '%s\n' "$ENV_NOVI" > "$DOM/okolina.env"; ok "$DOM/okolina.env"; fi

echo "5) veza $VEZA"
if [ "$(readlink "$VEZA" 2>/dev/null)" = "$PAKET/scripts/sh3d" ]; then ok "$VEZA → scripts/sh3d"
elif [ -e "$VEZA" ] && [ ! -L "$VEZA" ]; then fali "$VEZA postoji i nije veza — ne prepisujem"
elif [ "$SUHO" = 1 ]; then radi "ln -s $PAKET/scripts/sh3d $VEZA"
else mkdir -p "$(dirname "$VEZA")"; ln -sfn "$PAKET/scripts/sh3d" "$VEZA"; ok "$VEZA → scripts/sh3d"; fi

echo "6) proba"
if [ "$SUHO" = 1 ]; then radi "ispis i render 80×50 LOW za $SH3D_DIR/proba/home1.sh3d"
elif [ "$FALI" = 1 ]; then fali "preskočeno — nešto iznad fali"
else
  P="$DOM/tmp/proba.png"; rm -f "$P"
  IZ="$(TM_SH3D_DOM="$DOM" "$PAKET/scripts/sh3d" "$SH3D_DIR/proba/home1.sh3d" render 80 50 LOW "$P,500,500,170,600,600,0,1.1" 2>&1)"
  if printf '%s' "$IZ" | grep -q '^UCITANO:' && [ -s "$P" ]; then
    ok "$(printf '%s' "$IZ" | grep -m1 '^UCITANO:'); render $(printf '%s' "$IZ" | grep -m1 '^RENDER' | awk '{print $3, $4}')"
  else fali "proba: $(printf '%s' "$IZ" | grep -m3 -E 'Exception|Error|UCITANO' || printf '%s' "$IZ" | tail -2)"; fi
  if KAT="$(TM_SH3D_DOM="$DOM" "$PAKET/scripts/sh3d" katalog kategorije 2>&1)"; then
    ok "katalog: $(printf '%s\n' "$KAT" | awk '{s+=$1} END {print s}') modela u $(printf '%s\n' "$KAT" | wc -l | tr -d ' ') kategorija"
  else fali "katalog: $KAT"; fi
fi

if [ "$FALI" = 1 ]; then echo "sh3d: NIJE spreman"; exit 1; fi
[ "$SUHO" = 1 ] && echo "sh3d: (suho) ništa nije mijenjano" || echo "sh3d: spreman ($SH3D_VERZIJA, $DOM)"
