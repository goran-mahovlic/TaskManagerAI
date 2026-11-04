/**
 * ingest-dokument.test.ts — korak 4 (OCJENA) za zadatak kojem je izlaz dokument/analiza (TASK-070).
 *
 * Kvar: TASK-061 i TASK-063 (razrada tijeka, odluke vlasnika) bili su zadaci lanca s obvezom
 * commita, ali opis nije imenovao repozitorij — rad je napravljen, commit nije, vratar je blokirao.
 * Ugovor: takav zadatak dobiva oznaku `vrsta:dokument` i u git bloku repozitorij dokumenata;
 * i svaki drugi zadatak lanca u git bloku vidi kamo ide dokument bez svog repozitorija.
 */
import { describe, test, expect } from 'bun:test'
import { DOKUMENT_TAG, izgledaDokument, izgledaNekodno } from '../src/core/Ingest'
import { renderirajOpis } from '../src/core/IngestTemplate'

const NALOG_061 = 'ono što treba sada razraditi je workflow po kojem se rade aplikacije! Uvijek rade agenti ne radiš ti. ' +
  'Radi se plan pa implementacija sa agentima.'

describe('izgledaDokument', () => {
  test('razrada tijeka rada je dokument', () => {
    expect(izgledaDokument(NALOG_061)).toBe(true)
    expect(izgledaDokument('Napravi analizu troškova spawna po agentu za listopad.')).toBe(true)
  })

  test('izmjena koda nije dokument', () => {
    expect(izgledaDokument('Ispravi grešku u src/core/Ingest.ts i dodaj test.')).toBe(false)
    expect(izgledaDokument('Napravi plan i implementiraj novi endpoint za projekte.')).toBe(false)
    expect(izgledaDokument('Napiši skriptu za pregled dnevnika.')).toBe(false)
  })

  test('oznaka koraka 4 je stabilna', () => {
    expect(DOKUMENT_TAG).toBe('vrsta:dokument')
  })
})

describe('git blok opisa', () => {
  const baza = { message: NALOG_061, weight: 71, source: 'telegram', taskId: 'TASK-9001', ragUkljucen: false }

  test('zadatak-dokument dobiva repozitorij dokumenata', () => {
    const opis = renderirajOpis({ ...baza, dokument: true, repoDokumenata: '~/app/tijekovi' })
    expect(opis).toContain('repozitorij: ~/app/tijekovi — izlaz je dokument/analiza (korak 4)')
    expect(opis).toContain('GIT JE OBVEZAN')
  })

  test('ostali zadaci lanca vide kamo ide dokument bez svog repozitorija', () => {
    const opis = renderirajOpis({ ...baza, message: 'Ispravi grešku u prikazu.', repoDokumenata: '~/app/tijekovi' })
    expect(opis).toContain('dokument ili analiza bez svog repozitorija → ~/app/tijekovi')
  })

  test('samo-tekst i dalje ne traži commit', () => {
    expect(izgledaNekodno('Pošalji mi PDF sažetak sastanka.')).toBe(true)
    const opis = renderirajOpis({ ...baza, textOnly: true })
    expect(opis).toContain('commit se ne traži')
    expect(opis).not.toContain('repozitorij:')
  })
})
