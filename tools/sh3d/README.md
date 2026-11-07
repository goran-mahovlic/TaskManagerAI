# sh3d — SweetHome3D 7.6.1 bez zaslona (TASK-6015)

Naredba `sh3d` (scripts/sh3d) učita `.sh3d` pravim SH3D kodom, ispiše sadržaj, renderira **pregledne** kadrove
SH3D-ovim SunFlowom i pretražuje katalog 3D modela. Postavlja je `bash scripts/instaliraj-sh3d.sh` (`--suho` = samo
izvještaj); sve je u `~/.local/share/regoc-sh3d` (JDK 17, SH3D 7.6.1 izgrađen iz izvora, 8 biblioteka modela).

```bash
sh3d kuca.sh3d                                         # ispis: sobe, teksture, sokl, svjetla, pločice, vrata
sh3d kuca.sh3d pregled out.png,x,y,z,tx,ty,pitch,fov   # 800×450 LOW (SH3D_PREGLED=ŠxV)
sh3d katalog trazi towel radiator | kategorije | izvadi <id> <mapa>
```

- **Pregled je zadano.** HIGH ili kadar veći od 360 000 piksela je puni render: `sh3d` ga odbija (izlaz 4) osim uz
  `SH3D_PUNI=1` (s upozorenjem). Puni render se radi na izričit nalog vlasnika i ne na čvoru za doradu.
- `SH3D_GI=1` = odbijeno svjetlo (path GI), da bijeli strop ne bude taman; vrlo sporo (pregled 800×450 na 4 jezgre
  963 s umjesto 28 s).
- Svojstva rendera kroz `SH3D_JOPTS`: `-Ddopuna=0` (bez stropne „lampe”), `-Dsnaga=0.25` (snaga svjetala),
  `-Dvrijeme=<ms>`, `-Dprazno=1`, `-Dsakrij=Ime1|Ime2`, `-Dstrop=RRGGBB`.
- Katalog (`katalog.py`): zadani katalog iz SweetHome3D.jar + `furniture/*.sh3f`; riječi traže u imenu, oznakama,
  kategoriji i id-u (sve moraju biti prisutne); `izvadi` kopira OBJ + MTL + teksture koje MTL navodi. Izlaz 1 = ništa.
- Zamke: Java3D bez zaslona traži `-Dj3d.rend=noop` (u omotaču); `/tmp` kao mali tmpfs ruši javac/jar/SunFlow
  („No space left”) → `java.io.tmpdir` je `<dom>/tmp`; na VM-u čiji sat kasni trajanje mjeri satom drugog stroja.
- Testovi: `python3 -m pytest tools/sh3d/tests -q` (16; dva traže `TM_SH3D_TEST_DOM` = stvarnu instalaciju).
