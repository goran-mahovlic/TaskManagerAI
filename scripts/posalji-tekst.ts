#!/usr/bin/env bun
/**
 * Pošalji kratku tekstualnu poruku u Telegram chat tokenom bota OVE instalacije (TASK-6308).
 *
 *   bun scripts/posalji-tekst.ts --tekst "…" [--chat <id>]     # zadano: chatId iz postavki čvora
 *   bun scripts/posalji-tekst.ts --tekst "…" --suho             # samo provjere, bez slanja
 *
 * Za dojave alata čvora (npr. regoc-system/tools/servisi/restart_kad_mirno.sh): glavni stroj šalje
 * kroz ~/.claude/regoc/tools/telegram/tg_send.py, a toga na čvoru nema i ne smije biti
 * (node-A 23.11.2026.: svaka dojava pala na „can't open file … tg_send.py”).
 *
 * Token i dopušteni chatovi kao u posalji-dokument.ts: konfiguracija čvora (`TM_TELEGRAM_CONFIG`
 * → `$TM_HOME/config/telegram.json`, tajna iz `botTokenEnv` / datoteke vjerodajnica). Šalje se
 * samo u chat koji je u postavkama. Izlaz 0 = Bot API vratio `ok`; inače izlaz 1 s razlogom.
 */

import { loadTelegramConfig, telegramBotToken } from '../src/TelegramConfig'
import { telegramKanal } from '../src/TelegramPoller'

const args = process.argv.slice(2)
const vrijednost = (i: string) => {
  const k = args.indexOf(i)
  return k >= 0 && args[k + 1] ? args[k + 1]! : null
}
const greska = (t: string): never => { console.error(`✗ ${t}`); process.exit(1) }

const tekst = vrijednost('--tekst') || ''
if (!tekst.trim()) greska('uporaba: --tekst "…" [--chat <id>] [--suho]')

const cfg = loadTelegramConfig()
const chat = (vrijednost('--chat') || String(cfg.chatId || '')).trim()
if (!chat) greska('nema chata: postavke čvora nemaju chatId, a --chat nije zadan')
const dopusteni = new Set([cfg.chatId, ...(cfg.ulaz?.dopusteniChatovi || [])].map(x => String(x || '').trim()).filter(Boolean))
if (!dopusteni.has(chat)) greska(`chat ${chat} nije u postavkama ove instalacije (chatId / ulaz.dopusteniChatovi)`)
const token = telegramBotToken(cfg)
if (!token) greska('nema bot tokena u konfiguraciji ovog čvora (telegram.botTokenEnv / vjerodajnice)')

const kanal = telegramKanal(token)
const komad = tekst.slice(0, kanal.maxDuljinaPoruke || 4096)
if (args.includes('--suho')) {
  console.log(`✓ suho: token čvora postoji, chat ${chat} dopušten, ${komad.length} znakova`)
  process.exit(0)
}

const id = await kanal.posaljiTekstId!(chat, komad)
if (id === null) greska(`slanje u ${chat} nije uspjelo (Bot API nije vratio ok)`)
console.log(`✓ poslano u ${chat}${id ? ` (poruka ${id})` : ''}`)
