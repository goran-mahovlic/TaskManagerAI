# TASK-5339 — stablo ploče ne smije ostati na grani zadatka (07.10.2026.)

## Uzrok (NALAZ TASK-5337)

Na čvoru agent je u glavnom stablu paketa (stablo iz kojeg `regoc-taskmanager` vozi ploču)
napravio checkout i ostavio ga:

```
9a2ea9e0 HEAD@{2026-10-07 10:45:38 -0400}: checkout: moving from main to zadatak/TASK-194
```

Agenti na čvoru rade s `cwd = HOME` (izolacija worktreejem na čvoru nema `projectRepos` za
taj repo), a korak 5 tijeka propisivao je `git checkout -b zadatak/TASK-####` bez mjesta.
Jedini repo u blizini bio je onaj ploče. Restart ploče je zato učitao stari `src/`.

## Popravak

| Sloj | Što | Gdje |
|---|---|---|
| prevencija | hook `post-checkout`: u GLAVNOM stablu checkout/switch na granu ≠ `tm.granaPloce` (zadano main) odmah se vraća na main (lokalne izmjene idu s njim) i checkout izlazi s 1 uz upute za `git worktree add`. Zasebni worktreeji i odvojeni HEAD se ne diraju. Nužda: `TM_DOPUSTI_GRANU=1` | `hooks/git/post-checkout` |
| uzrok | korak 5 tijeka: `git worktree add -b zadatak/TASK-#### "<stablo>-TASK-####" && cd …` umjesto `checkout -b`; korak 8: merge u glavnom stablu bez promjene grane | `src/core/WorkflowTemplate.ts` |
| brana | `provjeriRadnoStablo()`: grana-zadatka / kriva-grana / odvojeni-head / src-razlika-prema-main / regresija-src (src/ iza `refs/remotes/paket/main`) | `src/core/BranaRadnogStabla.ts` |
| prije restarta | `scripts/start.sh` ne gasi staru ploču kad brana padne (izlaz 3; `TM_BEZ_BRANE_STABLA=1` nužda; preskače se bez gita i u zasebnom worktreeju); CLI `scripts/brana-radnog-stabla.ts [mapa] [--json] [--ugradi]` | `scripts/` |
| pri pokretanju | ploča u log piše `[STABLO] …`, `/health` nosi `radnoStablo {ok, grana, head, nalazi}` | `src/TaskWebUI.ts` |
| ažuriranje čvora | korak 5b: `--ugradi` + brana prije restarta (izlaz 16) | omotač ažuriranja čvora (`tm-cvor-azuriraj.sh`) |

Odbačeno: hook `reference-transaction`. Može odbiti promjenu HEAD-a, ali se okida tek NAKON
što checkout prepiše radno stablo. Na čvoru to je ostavilo HEAD na `main`, a
stablo s 252 datoteke grane (15 A, 206 D, 31 M). Ploča nije restartana (PID 917022), a
stablo je odmah vraćeno na HEAD (status 0, md5 `src/TaskWebUI.ts` = HEAD). Test sada
provjerava i `git status` i sadržaj datoteka nakon odbijenog checkouta.

## Testovi

`tests/brana-radnog-stabla.test.ts` (pravi git repozitoriji u os.tmpdir()): 19 pass.
KRITERIJ: `stablo ploče na grani zadatak/* → brana PADA` (grana-zadatka + src-razlika-prema-main).
Cijeli paket: 1813 pass, 0 fail.

## Dokaz na čvoru

1. Klon stabla ploče, `checkout zadatak/TASK-194` (stanje iz incidenta), brana: **exit 1** —
   `[grana-zadatka]`, `[src-razlika-prema-main]`, `[regresija-src] src/ je IZA paketa za 26 commit(a)`
   (među njima 03038be TASK-5337). Natrag na main: `radno stablo OK: main@9f1b5c7`, exit 0.
2. Stvarno glavno stablo paketa: `--ugradi` → `.git/hooks/post-checkout` (stari
   `reference-transaction` uklonjen), brana exit 0. `git checkout zadatak/TASK-194` →
   `✋ ODBIJENO … vraćeno na 'main'`, exit 1; poslije: `main@9f1b5c75`, status 0, PID ploče
   917022 nepromijenjen, HTTP 200. Reflog:
   ```
   9f1b5c75 HEAD@{2026-10-07 18:51:26 -0400}: checkout: moving from zadatak/TASK-194 to main
   e78192b4 HEAD@{2026-10-07 18:51:26 -0400}: checkout: moving from main to zadatak/TASK-194
   ```

## Otvoreno

Kod paketa (brana u `/health`, start.sh, novi korak 5) stiže na čvor tek s
`tm-cvor-azuriraj.sh` nakon spajanja u main paketa. Hook je na prvom čvoru već ugrađen i radi.
Na drugom čvoru nije ugrađen; ugradit će ga korak 5b pri sljedećem ažuriranju.
