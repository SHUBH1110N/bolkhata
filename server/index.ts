// The BolKhata server: one Express process that serves the web app and three small API routes.
// It is stateless. The ledger lives in the browser; this process only holds the API keys.

import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  emptyAction,
  type HealthResponse,
  type SpeakResponse,
  type UnderstandContext,
  type UnderstandResponse,
} from '../shared/action.ts';
import { hasLlm, parseWithLlm } from './llm.ts';
import { todayInIst } from './prompt.ts';
import { fastYesNo, parseWithRules } from './rules.ts';
import { getSpeechToText } from './stt.ts';
import { hasTextToSpeech, speak } from './tts.ts';
import { safeDetail, UpstreamError } from './upstream.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 8787;

// A 25 s clip of 16 kHz mono 16-bit WAV is about 800 KB, about 1.07 MB as base64.
const MAX_AUDIO_BASE64_CHARS = 1_500_000;
// Under about 0.3 s of sound is a slipped finger, not a sentence. Do not pay to transcribe it.
const MIN_WAV_BYTES = 44 + 0.3 * 16_000 * 2;
const MAX_TEXT_CHARS = 600;
const MAX_SPEAK_CHARS = 600;

// ---- Request shapes ---------------------------------------------------------------------------------------------

const pendingSchema = z.object({
  kind: z.enum(['confirm', 'choose_customer', 'new_customer', 'ask_phone', 'ask_amount', 'ask_customer']),
  summary: z.string().max(600),
  options: z.array(z.string().max(200)).max(12).optional(),
});

const contextSchema = z.object({
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  weekday: z.string().max(20).optional(),
  shopName: z.string().max(120).default(''),
  customers: z.array(z.object({ name: z.string().max(120), aliases: z.array(z.string().max(120)).max(20).default([]) })).max(3000).default([]),
  items: z.array(z.string().max(80)).max(3000).default([]),
  pending: pendingSchema.nullish(),
  history: z.array(z.object({ said: z.string().max(600), reply: z.string().max(800) })).max(8).default([]),
});

const understandSchema = z
  .object({ audio: z.string().optional(), text: z.string().max(MAX_TEXT_CHARS).optional(), context: contextSchema })
  .refine((b) => (b.audio === undefined) !== (b.text === undefined), { message: 'send either "audio" or "text"' });

const speakSchema = z.object({ text: z.string().trim().min(1) });

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new HttpError(400, `bad request: ${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}`);
}

// ---- Rate limit -------------------------------------------------------------------------------------------------
// The link is public and every call spends paid API credit. Counts are kept in memory per IP, which is enough for
// one small machine.

const WINDOW_MS = 5 * 60_000;
const hits = new Map<string, { count: number; resetAt: number }>();

function clientIp(req: Request): string {
  // Fly.io puts the real client address here; behind its proxy req.ip is the proxy.
  const fly = req.headers['fly-client-ip'];
  return (Array.isArray(fly) ? fly[0] : fly) || req.ip || 'unknown';
}

function rateLimit(name: string, max: number) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = `${name}:${clientIp(req)}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) return next(new HttpError(429, 'too many requests, please wait a few minutes'));
    next();
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
}, WINDOW_MS).unref();

// ---- Routes -----------------------------------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');

const api = express.Router();
api.use(express.json({ limit: '3mb' }));

// One line per API call. Never the audio, the sentence or a key.
api.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    const extra = typeof res.locals.log === 'string' ? ` ${res.locals.log}` : '';
    console.log(`${req.method} /api${req.path} ${res.statusCode} ${Date.now() - started}ms${extra}`);
  });
  next();
});

api.get('/health', (_req, res) => {
  const body: HealthResponse = { ok: true, stt: getSpeechToText() !== null, llm: hasLlm(), tts: hasTextToSpeech() };
  res.json(body);
});

/** Base64 (with or without a data: prefix) -> the WAV bytes. */
function decodeWav(audio: string): Buffer {
  const base64 = audio.replace(/^data:[^,]*,/, '');
  if (base64.length > MAX_AUDIO_BASE64_CHARS) throw new HttpError(413, 'audio clip is too long (25 seconds at most)');
  const wav = Buffer.from(base64, 'base64');
  const isWav = wav.length >= 12 && wav.toString('latin1', 0, 4) === 'RIFF' && wav.toString('latin1', 8, 12) === 'WAVE';
  if (!isWav) throw new HttpError(400, 'audio must be a base64 WAV file');
  return wav;
}

api.post('/understand', rateLimit('understand', 60), async (req, res) => {
  const body = parseBody(understandSchema, req.body);
  const context: UnderstandContext = {
    today: body.context.today ?? todayInIst(),
    weekday: body.context.weekday ?? '', // the prompt works the weekday out from the date itself
    shopName: body.context.shopName,
    customers: body.context.customers,
    items: body.context.items,
    pending: body.context.pending ?? null,
    history: body.context.history,
  };

  // 1. The sentence: typed, or from speech-to-text.
  let transcript = (body.text ?? '').trim();
  let sttMs: number | null = null;
  if (body.audio !== undefined) {
    const wav = decodeWav(body.audio);
    if (wav.length >= MIN_WAV_BYTES) {
      const stt = getSpeechToText();
      if (!stt) throw new HttpError(503, 'speech-to-text is not set up on the server (no SARVAM_API_KEY)');
      const started = Date.now();
      transcript = await stt.transcribe(wav);
      sttMs = Date.now() - started;
    }
  }

  // 2. The action: the yes/no shortcut, else the model, else the rule parser.
  let reply: UnderstandResponse;
  const fast = transcript ? fastYesNo(transcript, context.pending) : emptyAction();
  if (fast) {
    reply = { transcript, action: fast, source: 'fast', timings: { sttMs, parseMs: null } };
  } else {
    const started = Date.now();
    const llm = hasLlm() ? await parseWithLlm(transcript, context) : null;
    if (llm && !llm.ok) console.warn(`understand: model call failed, using the rule parser: ${llm.error ?? 'unknown'}`);
    reply = llm?.ok
      ? { transcript, action: llm.action, source: 'llm', timings: { sttMs, parseMs: Date.now() - started } }
      : { transcript, action: parseWithRules(transcript, context.pending, context.today), source: 'rules', timings: { sttMs, parseMs: Date.now() - started } };
  }

  res.locals.log = `source=${reply.source} intent=${reply.action.intent}${reply.action.report ? `:${reply.action.report}` : ''} turns=${context.history.length} stt=${sttMs ?? '-'}ms parse=${reply.timings.parseMs ?? '-'}ms`;
  // Off unless asked for: transcripts hold customer names and phone numbers.
  // The words are logged only when the server is told to, or when this one browser asked for it (the page was
  // opened with ?debug=1). That is how a conversation that went wrong can be read afterwards.
  if (process.env.DEBUG_TRANSCRIPTS === '1' || req.get('x-debug') === '1') {
    const filled = Object.fromEntries(Object.entries(reply.action).filter(([k, v]) => k !== 'intent' && !k.endsWith('Hi') && v !== null && v !== false && !(Array.isArray(v) && v.length === 0)));
    console.log(`debug: heard "${transcript}" -> ${reply.action.intent} ${JSON.stringify(filled)} | waiting=${context.pending?.kind ?? 'nothing'} | last="${context.history.at(-1)?.reply ?? ''}"`);
  }
  res.json(reply);
});

api.post('/speak', rateLimit('speak', 120), async (req, res) => {
  const { text } = parseBody(speakSchema, req.body);
  if (text.length > MAX_SPEAK_CHARS) throw new HttpError(413, `text is too long (${MAX_SPEAK_CHARS} characters at most)`);
  // No key is not an error: the browser speaks with its own Hindi voice.
  const spoken = hasTextToSpeech() ? await speak(text) : null;
  const reply: SpeakResponse = spoken ? { audio: spoken.audio, mime: spoken.mime } : { audio: null, mime: null };
  res.locals.log = `source=${spoken?.provider ?? 'none'} chars=${text.length}`;
  res.json(reply);
});

api.use((_req, _res, next) => next(new HttpError(404, 'not found')));

// Every API error leaves as JSON {error}. Upstream bodies only go to the log, with keys blanked.
api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  let status = 500;
  let message = 'something went wrong on the server';
  if (err instanceof HttpError) {
    status = err.status;
    message = err.message;
  } else if (err instanceof UpstreamError) {
    status = err.status;
    message = err.message;
    console.warn(`upstream: ${err.service}: ${safeDetail(err.detail)}`);
  } else if (typeof err === 'object' && err !== null && 'type' in err) {
    // Errors from express.json().
    const type = (err as { type?: unknown }).type;
    status = type === 'entity.too.large' ? 413 : 400;
    message = type === 'entity.too.large' ? 'request is too large' : 'request body is not valid JSON';
  } else {
    console.error('server error:', err instanceof Error ? safeDetail(err.stack ?? err.message) : err);
  }
  res.locals.log = `error="${message}"`;
  res.status(status).json({ error: message });
});

// The API goes first, so the web app's catch-all can never swallow an /api call.
app.use('/api', api);

const server = http.createServer(app);

if (IS_PROD) {
  const indexHtml = path.join(DIST, 'index.html');
  if (!existsSync(indexHtml)) console.warn('dist/index.html is missing: run "npm run build". The API still works.');
  app.use(express.static(DIST));
  // Any other GET is a page inside the single-page app. (A regex, because Express 5 has no bare "*" path.)
  app.get(/.*/, (_req, res) => {
    if (existsSync(indexHtml)) res.sendFile(indexHtml);
    else res.status(404).type('text/plain').send('The web app is not built yet. Run "npm run build".');
  });
} else {
  // Development: Vite runs inside this process, so one port serves the app (with hot reload) and the API.
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: ROOT,
    appType: 'spa',
    server: { middlewareMode: true, hmr: { server } }, // hot reload shares this port's websocket
  });
  app.use(vite.middlewares);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`BolKhata on http://localhost:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  console.log(`keys: speech-to-text ${getSpeechToText() ? 'yes' : 'NO'}, model ${hasLlm() ? 'yes' : 'NO (rule parser only)'}, text-to-speech ${hasTextToSpeech() ? 'yes' : 'NO (browser voice)'}`);
});

// Fly.io stops idle machines with SIGINT; close quickly instead of waiting to be killed.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
