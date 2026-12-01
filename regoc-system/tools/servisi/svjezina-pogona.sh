#!/bin/bash
# svjezina-pogona.sh — je li KOD U POGONU jednak kodu na disku, po procesu (TASK-550).
#
# ZAŠTO POSTOJI
#   restart_kad_mirno.sh je StaleCodeCheck pokretao samo nad RegocDaemon.ts. 23.11.2026. 06:00 oba
#   restarta su pala („restart regoc-taskmanager: NIJE uspio"), daemon je i bez restarta bio svjež,
#   pa je log zapisao „✅ kod na disku == kod u pogonu" — a ploča je sedam dana vrtjela kod od
#   19.11. i popravak TASK-528 nije bio u pogonu. Zelena provjera nad jednim procesom prikrila je
#   stari kod u drugom. Ovdje se sudi SVAKI proces koji je restart trebao obnoviti.
#
# PRESUDA (izlaz): 0 = svjež · 3 = STALE (popravak nije u pogonu) · 2 = nepoznato (nema PID-a/ulaza).
#   Nepoznato NIJE svjež: pozivatelj ga ne smije pročitati kao zelen (fail-closed za tvrdnju
#   „isporučeno"), ali ni kao pad servisa — zato vlastiti izlaz, ne 0 i ne 3.
#
# Uporaba (datoteka samo definira funkcije, ništa ne mijenja dok se ne pozove):
#   . svjezina-pogona.sh; svjezina_procesa <ime> <ulazna-datoteka> <pid>
#   . svjezina-pogona.sh; svjezina_ploce     # ploča po vratima 17781 (TaskWebUI.ts)
#   . svjezina-pogona.sh; svjezina_daemona   # daemon po ~/.claude/regoc/daemon.pid
# Ispit: ~/app/tmp/tools/svjezina-pogona/svjezina-pogona.test.ts

SVJEZINA_SCC="${SVJEZINA_SCC:-$HOME/.claude/regoc/StaleCodeCheck.ts}"
SVJEZINA_PLAT="${SVJEZINA_PLAT:-$HOME/.claude/regoc/lib/platforma.ts}"

# Rok oko provjere: StaleCodeCheck čita stotine datoteka, a pun disk ga može zaglaviti.
svjezina_s_rokom() {
  local s="$1"; shift
  if command -v timeout >/dev/null 2>&1; then timeout "$s" "$@"; else "$@"; fi
}

svjezina_procesa() {
  local ime="$1" ulaz="$2" pid="$3" izlaz
  case "$pid" in ''|*[!0-9]*) echo "$ime: nepoznato (nema PID-a)"; return 2 ;; esac
  [ -f "$ulaz" ] || { echo "$ime: nepoznato (nema ulazne datoteke $ulaz)"; return 2 ; }
  kill -0 "$pid" 2>/dev/null || { echo "$ime: nepoznato (proces $pid ne živi)"; return 2 ; }
  svjezina_s_rokom 60 bun "$SVJEZINA_SCC" --entry "$ulaz" --pid "$pid" >/dev/null 2>&1
  izlaz=$?
  case "$izlaz" in
    0) echo "$ime: svjež (PID $pid)"; return 0 ;;
    3) echo "$ime: STALE (PID $pid) — popravak NIJE u pogonu"; return 3 ;;
    *) echo "$ime: nepoznato (StaleCodeCheck izlaz $izlaz, PID $pid)"; return 2 ;;
  esac
}

svjezina_ploce() {
  local pid
  pid=$(bun "$SVJEZINA_PLAT" pid-na-vratima "${TM_PORT:-17781}" 2>/dev/null)
  svjezina_procesa ploča "$HOME/TaskManagerAI/src/TaskWebUI.ts" "$pid"
}

svjezina_daemona() {
  local pid
  pid=$(cat "$HOME/.claude/regoc/daemon.pid" 2>/dev/null)
  svjezina_procesa daemon "$HOME/.claude/regoc/RegocDaemon.ts" "$pid"
}
