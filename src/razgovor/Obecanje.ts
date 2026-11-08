// ─── Obećanje bez isporuke (TASK-6023) ───────────────────────────────────────
// Razgovorni način nema „javi kasnije": kad model odgovori, sesija završi i nitko ne nastavlja.
// node-A 07.11.2026.: „Čekam da svih 5 kadrova završi… pa šaljem v6" (TASK-435/436) → zadatak ✅,
// datoteka nikad nije stigla. Odgovor koji najavljuje budući posao/slanje, a ne šalje ništa,
// jezgra prepoznaje i ISTA sesija dobiva jedan nastavak (Razgovor.ts).
//
// Autorica: Jelena (Engineer), TASK-6023.

// `\b` bez zastavice `u` ne zna za č/š/ž — granice riječi su zato izričite.
const P = '(?<![\\p{L}\\p{N}])'
const K = '(?![\\p{L}\\p{N}])'
const SALJEM = '(?:šaljem|saljem|pošaljem|posaljem|poslat ću|poslati ću|poslat cu|poslacu|pošaljem ti|javim|javljam|javit ću|javit cu|javiti ću|dostavim|dostavit ću)'

const NAJAVE: readonly RegExp[] = [
  // „čekam da završe pa šaljem v6", „pričekat ću render pa javim"
  new RegExp(`${P}(?:čekam|cekam|pričekam|pricekam|pričekat ću|pricekat cu)${K}[^.!?\\n]{0,160}?${P}(?:pa|onda|zatim|i)\\s+${SALJEM}${K}`, 'iu'),
  // „šaljem kad završi", „javit ću čim bude gotovo", „poslat ću ti datoteku čim render završi"
  new RegExp(`${P}${SALJEM}${K}[^.!?\\n]{0,80}?${P}(?:kad|kada|čim|cim|nakon što|nakon sto|poslije|kasnije|uskoro|za koju minutu|za par minuta)${K}`, 'iu'),
  // „renderi još traju", „render još radi"
  new RegExp(`${P}(?:još|jos)\\s+(?:uvijek\\s+)?(?:traj[eu]|rad[ei]|renderira(?:ju)?|se renderira(?:ju)?)${K}`, 'iu'),
  // engleski
  /\b(?:i'?ll|i will|will)\s+(?:send|share|post|upload|report back)\b[^.!?\n]{0,80}?\b(?:when|once|after|as soon as|later|shortly)\b/i,
  /\bwaiting for\b[^.!?\n]{0,120}?\bthen\b[^.!?\n]{0,20}?\b(?:send|share|post)\b/i,
]

/** Najavljuje li tekst posao/slanje koji će se dogoditi POSLIJE odgovora. */
export function najavaBezIsporuke(tekst: string): boolean {
  // Citat („…", "…", `…`) nije vlastita najava — živa proba node-A 07.11.: model je odbio napisati
  // zadanu rečenicu i citirao ju, pa je nastavak bio suvišan.
  const t = tekst.replace(/\s+/g, ' ').replace(/„[^“”"]{0,300}[“”"]|"[^"]{0,300}"|“[^”]{0,300}”|`[^`]{0,300}`/g, ' ')
  return NAJAVE.some(r => r.test(t))
}

/** Vidljiva napomena kad najava ostane i nakon nastavka (ili nastavka nije bilo) — nikad tiho. */
export const NAPOMENA_NAJAVE =
  '⚠ Ovaj odgovor najavljuje posao ili slanje koje NIJE isporučeno — razgovor se sam ne javlja kad nešto završi. ' +
  'Za dulji posao pošalji „zadatak: <opis>": zadatak na ploči sam pošalje datoteke kad završi.'

/** Nastavak sesije kad je odgovor završio najavom bez dokumenta. */
export function uputaNastavkaNajave(): string {
  return '[NASTAVAK SUSTAVA — tvoj prethodni odgovor NIJE poslan korisniku]\n' +
    'Odgovor je završio najavom budućeg posla ili slanja, a nijedan dokument nije poslan. Razgovor nema „javit ću kasnije": ' +
    'kad odgovoriš, sesija završi i nitko je ne nastavlja. Ne završavaj obećanjem: dovrši i pošalji sada ([[SEND_DOC: …]] s datotekom koja već postoji), ' +
    'ili pošteno reci što nije gotovo i zašto. Ako posao stvarno traje dulje od poteza, predloži „zadatak: <opis>" — ' +
    'zadatak na ploči sam pošalje datoteke kad završi. Napiši CIJELI konačni odgovor za korisnika (prethodni nije stigao).\n[/NASTAVAK SUSTAVA]'
}

/** Nastavak sesije kad je SEND_DOC odbijen — model dobiva razlog i dopuštene mape. */
export function uputaNastavkaOdbijenih(odbijeni: { ime: string; putanja: string; razlog: string }[], mape: string[], radniDir: string, poslani: string[]): string {
  return '[NASTAVAK SUSTAVA — tvoj prethodni odgovor NIJE poslan korisniku]\n' +
    `Oznaka SEND_DOC je odbijena:\n${odbijeni.map(o => `• ${o.ime} (${o.putanja}): ${o.razlog}`).join('\n')}\n` +
    `Dopuštene mape: ${mape.join(', ')}. Kopiraj datoteku u ${radniDir} (ili u jednu od dopuštenih mapa) i ponovi oznaku s novom putanjom; ` +
    'ako datoteka ne postoji, pošteno reci što nedostaje. ' +
    (poslani.length ? `Ove datoteke se već šalju — ne ponavljaj ih: ${poslani.join(', ')}. ` : '') +
    'Napiši CIJELI konačni odgovor za korisnika (prethodni nije stigao).\n[/NASTAVAK SUSTAVA]'
}

// ─── Tvrdnja o otvorenom zadatku (TASK-6029) ─────────────────────────────────
// node-A 08.11.2026. (potez TASK-453): Šaban je pozvao ugrađeni alat TaskCreate (interni popis
// sesije, ne ploča) i javio „✅ Otvorio sam zadatak (ploča PRJ-034)" — POST /api/tasks nikad nije
// poslan. Tvrdnja se provjerava prema ploči: bez ID-a koji na ploči postoji ista sesija dobiva nastavak.

const TVRDNJE_ZADATKA: readonly RegExp[] = [
  // „otvorio sam zadatak", „napravila sam novi zadatak", „otvorili smo zadatke"
  new RegExp(`${P}(?:otvori|kreira|napravi|stvori|doda)(?:o|la|li)\\s+(?:sam|smo)\\s+(?:(?:novi|jedan|tvoj|taj)\\s+)?zadat(?:ak|ke|ka)${K}`, 'iu'),
  // „zadatak je otvoren", „zadatak otvoren:"
  new RegExp(`${P}zadatak\\s+(?:je\\s+)?(?:otvoren|kreiran|stvoren|napravljen)${K}`, 'iu'),
  // „otvoren je zadatak"
  new RegExp(`${P}(?:otvoren|kreiran|stvoren|napravljen)\\s+je\\s+(?:novi\\s+)?zadatak${K}`, 'iu'),
  // engleski
  /\b(?:task|ticket)\b[^.!?\n]{0,30}\b(?:created|opened)\b/i,
  /\b(?:i(?:'ve| have)?\s+)?(?:created|opened)\s+(?:a\s+|the\s+)?(?:new\s+)?(?:task|ticket)\b/i,
]

/** Tvrdi li tekst da je zadatak otvoren; `ids` = navedeni TASK-ID-evi (prazno = bez ID-a). `null` = nema tvrdnje. */
export function tvrdnjaZadatka(tekst: string): { ids: string[] } | null {
  const t = tekst.replace(/\s+/g, ' ').replace(/„[^“”"]{0,300}[“”"]|"[^"]{0,300}"|“[^”]{0,300}”|`[^`]{0,300}`/g, ' ')
  if (!TVRDNJE_ZADATKA.some(r => r.test(t))) return null
  return { ids: [...new Set(t.match(/\bTASK-\d+\b/g) || [])] }
}

/** Vidljiva napomena kad tvrdnja ostane neprovjerena i nakon nastavka (ili nastavka nije bilo). */
export const NAPOMENA_ZADATKA =
  '⚠ Ovaj odgovor tvrdi da je zadatak otvoren, ali ga nije na ploči — provjeri ploču prije nego se na to osloniš.'

/** Nastavak sesije kad odgovor tvrdi otvoren zadatak kojeg na ploči nema. */
export function uputaNastavkaZadatka(api: string): string {
  const a = api.replace(/\/+$/, '')
  return '[NASTAVAK SUSTAVA — tvoj prethodni odgovor NIJE poslan korisniku]\n' +
    'Odgovor tvrdi da je zadatak otvoren, ali zadatak nije na ploči (nijedan navedeni TASK-ID ne postoji, ili ID nije naveden). ' +
    'Ugrađeni popisi zadataka (TaskCreate, TodoWrite) NISU ploča. ' +
    `Otvori ga sada: curl -s -X POST ${a}/api/tasks -H 'Content-Type: application/json' -d '{…}', provjeri curl -s ${a}/api/tasks/<ID> i navedi ID u odgovoru — ` +
    'ili pošteno reci da zadatak nije otvoren. Napiši CIJELI konačni odgovor za korisnika (prethodni nije stigao).\n[/NASTAVAK SUSTAVA]'
}
