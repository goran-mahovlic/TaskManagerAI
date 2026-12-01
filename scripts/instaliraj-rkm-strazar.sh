#!/usr/bin/env bash
# instaliraj-rkm-strazar.sh — timer stražara globalne pauze na čvoru (TASK-6308).
#
# ZAŠTO: restart_kad_mirno.sh uključi globalnu pauzu, restarta usluge i pauzu skine. Ako alat umre
# između (node-A 30.11.2026. 21:49 UTC: ubijen restartom regoc-daemon.service jer je bio u njezinom
# cgroupu), pauza ostaje ZAUVIJEK — nijedan spawn, nitko ne javlja. Alat se sad seli u vlastiti scope
# i ima trap, a ovaj timer je zadnja obrana: svakih 5 min `restart_kad_mirno.sh --strazar` skida
# pauzu OVOG alata koja je starija od 10 min, a alat ne živi (tuđu pauzu ne dira).
#
#   bash scripts/instaliraj-rkm-strazar.sh           # postavi/uskladi i uključi timer (idempotentno)
#   bash scripts/instaliraj-rkm-strazar.sh --suho    # samo reci što bi napravio
#   bash scripts/instaliraj-rkm-strazar.sh --makni   # isključi i makni jedinice
#
# Samo Linux + systemd --user (macOS: nije podržano, izlaz 0 uz poruku). Drugi prolaz = 0 radnji.
set -euo pipefail
SUHO=0; MAKNI=0
for a in "$@"; do
  case "$a" in --suho) SUHO=1 ;; --makni) MAKNI=1 ;; *) echo "nepoznat argument: $a" >&2; exit 64 ;; esac
done
[ "$(uname -s)" = Linux ] || { echo "▷ nije Linux — stražar kao systemd timer nije podržan (preskočeno)"; exit 0; }
command -v systemctl >/dev/null 2>&1 || { echo "▷ nema systemctl — preskočeno"; exit 0; }
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

KOMPLET="${TM_KOMPLET_DIR:-$HOME/.claude/regoc}"
ALAT="$KOMPLET/tools/servisi/restart_kad_mirno.sh"
MAPA="${RKM_SYSTEMD_DIR:-$HOME/.config/systemd/user}"
IME=regoc-rkm-strazar
RADNJI=0

if [ "$MAKNI" = 1 ]; then
  for f in "$MAPA/$IME.timer" "$MAPA/$IME.service"; do
    [ -f "$f" ] || continue
    RADNJI=$((RADNJI+1)); echo "▶ makni $f"
    [ "$SUHO" = 1 ] || { systemctl --user disable --now "$IME.timer" >/dev/null 2>&1 || true; rm -f "$f"; }
  done
  [ "$SUHO" = 1 ] || systemctl --user daemon-reload
  echo "radnji: $RADNJI"; exit 0
fi

[ -f "$ALAT" ] || { echo "✗ nema alata $ALAT (komplet nije instaliran?)" >&2; exit 2; }

SERVICE="[Unit]
Description=REGOČ stražar globalne pauze restart_kad_mirno (TASK-6308)

[Service]
Type=oneshot
Environment=HOME=%h
Environment=PATH=%h/.bun/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/bin/bash $ALAT --strazar
"
TIMER="[Unit]
Description=REGOČ stražar globalne pauze svakih 5 min (TASK-6308)

[Timer]
OnBootSec=3min
OnUnitActiveSec=5min
Unit=$IME.service

[Install]
WantedBy=timers.target
"

uskladi() {  # $1 = datoteka, $2 = sadržaj
  if [ -f "$1" ] && [ "$(cat "$1")" = "$(printf '%s' "$2")" ]; then return 0; fi
  RADNJI=$((RADNJI+1)); echo "▶ zapiši $1"
  [ "$SUHO" = 1 ] || { mkdir -p "$(dirname "$1")"; printf '%s' "$2" > "$1"; }
}
uskladi "$MAPA/$IME.service" "$SERVICE"
uskladi "$MAPA/$IME.timer" "$TIMER"
if [ "$RADNJI" -gt 0 ] && [ "$SUHO" = 0 ]; then systemctl --user daemon-reload; fi
if ! systemctl --user is-enabled "$IME.timer" >/dev/null 2>&1 || ! systemctl --user is-active "$IME.timer" >/dev/null 2>&1; then
  RADNJI=$((RADNJI+1)); echo "▶ systemctl --user enable --now $IME.timer"
  [ "$SUHO" = 1 ] || systemctl --user enable --now "$IME.timer" >/dev/null
fi
echo "radnji: $RADNJI"
