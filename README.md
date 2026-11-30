# BolKhata

A voice-first udhaar khata (credit ledger) for kirana shopkeepers. Hold the mic, say the sale in Hinglish, hear it read back, say "haan". Nothing is saved without that yes.

Built for the Wispr Flow hackathon. The spec that was submitted to the judges is in `activity2-prompt.md`.

## Run it with Docker

```bash
docker compose up --build
```

Open http://localhost:3000. No keys and no `.env` file are needed: the app starts in demo mode (see below). The live version with voice is at https://bolkhata.fly.dev.

## Run it for development

```bash
npm install
```

```bash
cp .env.example .env
```

Put your keys in `.env`, then:

```bash
npm run dev
```

Open http://localhost:8787. One process serves the app (with hot reload) and the API.

With no keys the app still runs: typed sentences and the demo chips go through a small rule parser, and replies are spoken by the browser's own Hindi voice. The header shows a DEMO tag in that mode.

| Command | What it does |
|---|---|
| `npm run dev` | App + API on one port, hot reload |
| `npm test` | Ledger, engine and rule-parser tests (no keys needed) |
| `npm run typecheck` | Type-check everything |
| `npm run parse:eval` | Runs 48 test sentences (the PM's 30 plus real-speech and follow-up ones) through the real model and prints pass/fail. Needs `OPENAI_API_KEY`. `npm run parse:eval -- 9 38` runs only those two |
| `npm run convo:eval` | Plays 45 whole conversations (several turns each, written the way speech-to-text returns Hindi) through the real model and the real engine, and checks every reply and the final balances. No sound. About 15 cents. `-- 2 9` runs only those; `-v` prints every turn |
| `npm run build` then `npm start` | Production: Express serves `dist/` |

## How one sentence flows

1. **Browser** records while the mic is held, converts the clip to 16 kHz mono WAV, and posts it to `/api/understand` with the customer names, item names and whatever question is open.
2. **Server** runs Sarvam speech-to-text (Hindi pinned), then one OpenAI call that fills in an `Action` (see `shared/action.ts`). A bare "haan" or "nahi" to an open draft skips the model.
3. **Browser** engine (`src/voice/engine.ts`) decides what the Action means: which customer, what the amounts are, whether to ask a question. It returns a draft and a read-back.
4. On "haan" the draft becomes a ledger entry, the original recording is filed with it, and the new balance is spoken through `/api/speak` (Sarvam text-to-speech).

The rule that shapes the code: **the model only extracts what was said**. Matching a customer, adding money and writing to the ledger are plain code, so they are testable and exact.

## What it can answer

Questions are not free search. Each one is a named report with its own code in `src/voice/engine.ts`:

- One customer's balance, or everyone's
- Who owes the most or the least, and how many owe more than an amount
- Sales, udhaar given, udhaar paid back, and cash versus udhaar in a period, for the shop or for one customer
- Best or worst selling item
- This period against the one before
- A customer's bills in a period, their last bill and their last payment

A clear question outside this list (profit, stock, GST) gets "Yeh abhi mujhse nahi hoga", not the nearest report.

**Conversation memory.** The last six turns (what the shopkeeper said and what the app answered) go to the model with every sentence, so "inme se sabse zyada kiska?", "aur October mein?" and "unka kitna baaki hai?" are understood. Amounts and phone numbers in those turns are hidden before they leave the browser. For a question, the customer may come from the conversation. For anything that writes (a sale, a payment, a return) the customer must be in the sentence itself, or pointed at ("unke khate mein"), and the read-back always names them before "haan". Code still decides the simple cases itself: who "unka" is, and which period "usi mahine" means.

## Where things are

| Path | What |
|---|---|
| `shared/action.ts` | The contract between browser and server |
| `server/` | Express API: `stt.ts` (Sarvam), `llm.ts` + `prompt.ts` (OpenAI), `tts.ts` (Sarvam), `rules.ts` (yes/no shortcut and no-key fallback) |
| `src/ledger/` | Pure ledger code: types, balances and reports, customer matching, Hindi number words, the demo shop |
| `src/voice/` | `engine.ts` (conversation logic), `session.ts` (joins mic, server, engine, store), `audio.ts` (record and play) |
| `src/screens/`, `src/ui/` | Home, Customers, Khata, Bahi khata, month-end bills, the voice sheet, the by-hand form |
| `src/store.ts` | The ledger in IndexedDB. Each visitor gets their own demo shop |
| `tests/` | `engine.test.ts` (flows A to C to 740, the PM's sentences), `rules.test.ts`, `fixtures/pm-sentences.ts` |

## Speech-to-text and Wispr Flow

Speech-to-text sits behind a small interface in `server/stt.ts`. It uses Sarvam because the Wispr Flow API needs approved access that we do not have. Two ways Wispr Flow still fits:

- The text box in the voice sheet accepts dictation from the Wispr Flow keyboard, and that text goes through the same understand, read back and confirm path.
- If API access arrives, a Wispr Flow implementation of the `SpeechToText` interface is the only change needed.

## Deploy

Live at https://bolkhata.fly.dev (Fly app `bolkhata`, first deployed 2026-11-30). To ship a change: `fly deploy --ha=false` from this folder.

`Dockerfile` and `fly.toml` are set up for Fly.io (region `sin`, one small machine that stops when idle). Keys go in with `fly secrets set`, never in the repo. The public link sits in front of paid keys, so the server rate-limits per IP and caps clip length.

## Not built yet

- Offline queue for recordings (the app says there is no net and asks to repeat).
- Real WhatsApp sending. Bills and reminders open WhatsApp with the message typed; the shopkeeper taps Send.
- Punjabi. Hindi and Hinglish only for now.
- Backup. The ledger lives only in the visitor's browser (IndexedDB), with no account, PIN or copy on a server.
