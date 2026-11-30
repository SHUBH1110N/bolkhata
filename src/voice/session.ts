// The voice conversation as the screens see it: hold the mic, hear the read-back, say haan.
// It joins the three parts: the server (speech → Action), the engine (Action → reply + ledger changes) and the store.

import { useSyncExternalStore } from 'react';
import type { Action, HealthResponse, SpeakResponse, UnderstandContext, UnderstandRequest, UnderstandResponse, PastTurn } from '../../shared/action.ts';
import { todayIST, weekdayName } from '../ledger/dates.ts';
import { applyOps } from '../ledger/ledger.ts';
import type { Ledger } from '../ledger/types.ts';
import { apply, getLedger, saveClip } from '../store.ts';
import { type Recording, blobToBase64, playAudio, speakWithBrowser, startRecording, stopSpeaking, unlockAudio } from './audio.ts';
import { type Card, type Pending, type Reply, type StepResult, type View, choose, chooseNew, confirmAction, denyAction, pendingSummary, step, carriesPeriod } from './engine.ts';
import { freshMunshi, inMunshiVoice } from './munshi.ts';

export type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface VoiceState {
  open: boolean;
  phase: Phase;
  heard: string | null; // what the app heard, shown so a mishearing is obvious
  reply: Reply | null;
  card: Card | null;
  pending: Pending | null;
  error: string | null;
  ttsFromServer: boolean | null; // null until the server has been asked once
}

let state: VoiceState = { open: false, phase: 'idle', heard: null, reply: null, card: null, pending: null, error: null, ttsFromServer: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<VoiceState>) => {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
};

let navigate: (view: View) => void = () => {};
export const setNavigator = (fn: (view: View) => void): void => {
  navigate = fn;
};

let recording: Recording | null = null;
let turn = 0; // goes up with every new sentence, so a slow reply to an old one is dropped
// The sentence that created the draft on screen. "Haan" saves the entry, but the proof is this recording.
let draftClip: Blob | null = null;
let draftTranscript: string | null = null;
// Short memory, so a follow-up can say "usne" or "unka". Code keeps who was discussed (focusCustomerId); the model is
// also gets the last few turns (history). Code's answer wins for a plain "unka"; the model's helps with the rest.
let focusCustomerId: string | null = null; // the customer the last turn was about
let focusFresh = false; // true when the turn just before was about that customer, not an older one
// The last few turns, sent to the model with every sentence so it can follow a conversation.
let history: PastTurn[] = [];
const MAX_HISTORY = 6;
/** Amounts and phone numbers stay in the browser: the model only needs the words. */
const hideNumbers = (text: string): string => text.replace(/−?₹\s?[\d,]+(\.\d+)?/g, '₹…').replace(/\d{6,}/g, '…');
let lastPeriod: { from: string | null; to: string | null } | null = null; // the period of the last question that had one

/** Who a turn was about, or undefined when it was not about one customer (the focus then stays as it was). */
function focusOf(r: StepResult): string | null | undefined {
  if (r.about) return r.about;
  if (r.view?.screen === 'khata') return r.view.customerId;
  const c = r.card;
  if (c?.type === 'saved' || c?.type === 'statement') return c.customerId;
  if (c?.type === 'draft' && 'customerId' in c.draft) return c.draft.customerId;
  if (r.pending && 'work' in r.pending && r.pending.work.customerId) return r.pending.work.customerId;
  return undefined;
}

function buildContext(l: Ledger, pending: Pending | null): UnderstandContext {
  const today = todayIST();
  const items = new Set<string>();
  for (const r of l.rates) items.add(r.name);
  for (const e of l.entries) for (const it of e.items) items.add(it.name);
  return {
    today,
    weekday: weekdayName(today),
    shopName: l.shop.name,
    customers: l.customers.map((c) => ({ name: c.name, aliases: c.aliases })),
    items: [...items],
    pending: pendingSummary(l, pending),
    history,
  };
}

// Open the app once with ?debug=1 and this browser's sentences are written to the server log (with ?debug=0 it stops).
// Off for everyone else: the words hold customer names.
function debugOn(): boolean {
  try {
    const asked = new URLSearchParams(window.location.search).get('debug');
    if (asked === '1') window.localStorage.setItem('bolkhata-debug', '1');
    if (asked === '0') window.localStorage.removeItem('bolkhata-debug');
    return window.localStorage.getItem('bolkhata-debug') === '1';
  } catch {
    return false;
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(debugOn() ? { 'X-Debug': '1' } : {}) }, body: JSON.stringify(body) });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(res.status === 429 ? 'rate-limit' : (detail?.error ?? `http-${res.status}`));
  }
  return (await res.json()) as T;
}

async function speak(reply: Reply, myTurn: number): Promise<void> {
  if (!reply.speak) return;
  set({ phase: 'speaking' });
  try {
    let audio: string | null = null;
    if (state.ttsFromServer !== false) {
      const res = await post<SpeakResponse>('/api/speak', { text: reply.speak }).catch(() => null);
      audio = res?.audio ?? null;
      if (res) set({ ttsFromServer: audio != null });
    }
    if (myTurn !== turn) return;
    if (audio) await playAudio(audio);
    else await speakWithBrowser(reply.speak);
  } catch (err) {
    console.warn('BolKhata could not speak the reply', err);
  } finally {
    if (myTurn === turn) set({ phase: 'idle' });
  }
}

function show(r: StepResult, myTurn: number): void {
  apply(r.ops);
  const about = focusOf(r);
  if (about !== undefined) focusCustomerId = about;
  focusFresh = about != null;
  if (r.savedEntryId && draftClip) void saveClip(r.savedEntryId, draftClip);
  if (!r.pending) {
    draftClip = null;
    draftTranscript = null;
  }
  set({ reply: r.reply, card: r.card, pending: r.pending, error: null });
  if (r.view) navigate(r.view);
  void speak(r.reply, myTurn);
}

function context() {
  // The entry's transcript is the sentence that started it, not the "haan" that saved it.
  return { today: todayIST(), now: Date.now(), transcript: draftTranscript, focusCustomerId, lastPeriod, focusFresh };
}

// Munshi ji's memory of his own last few lines (see munshi.ts).
let munshi = freshMunshi();

/** Says the engine's result in Munshi ji's voice, then shows and speaks it. */
function present(r: StepResult, action: Action | null, before: Pending | null, ledgerBefore: Ledger, myTurn: number): void {
  const voiced = inMunshiVoice({ result: r, action, before, ledgerBefore, ledgerAfter: applyOps(ledgerBefore, r.ops), today: todayIST() }, munshi);
  munshi = voiced.memory;
  show({ ...r, reply: voiced.reply }, myTurn);
}

function act(action: Action, heard: string | null, clip: Blob | null, myTurn: number): void {
  const before = state.pending;
  const ledgerBefore = getLedger();
  if (action.intent === 'sale' || action.intent === 'payment') draftTranscript = heard;
  const r = step(ledgerBefore, before, action, { ...context(), transcript: draftTranscript ?? heard, heard });
  // Remember the sentence that started a bill or payment. Follow-ups ("block 2 waale", "nahi, 150 tha", "haan")
  // keep it, because the first sentence is the one that says what was sold.
  if (action.intent === 'sale' || action.intent === 'payment') {
    draftClip = clip;
    draftTranscript = heard;
  }
  // "Inme se sabse zyada kiska?" next means the same period as this question.
  if (action.intent === 'report' && (action.periodFrom || action.periodTo) && !carriesPeriod(heard)) lastPeriod = { from: action.periodFrom, to: action.periodTo };
  // The model is shown the plain sentence, not Munshi ji's wording: it is steadier for working out "unka" and "inme se".
  if (heard) history = [...history, { said: heard, reply: hideNumbers(r.reply.text) }].slice(-MAX_HISTORY);
  present(r, action, before, ledgerBefore, myTurn);
}

const ERRORS: Record<string, Reply> = {
  'rate-limit': { text: 'Bahut zyada requests. Ek minute ruk ke phir boliye.', speak: '' },
  offline: { text: 'Net nahi hai. Net aane par phir boliye.', speak: 'नेट नहीं है। नेट आने पर फिर बोलिए।' },
  other: { text: 'Kuch gadbad ho gayi. Phir se boliye.', speak: '' },
};

async function understand(req: Omit<UnderstandRequest, 'context'>, clip: Blob | null): Promise<void> {
  const myTurn = ++turn;
  stopSpeaking();
  set({ open: true, phase: 'thinking', error: null, heard: req.text ?? null });
  try {
    const res = await post<UnderstandResponse>('/api/understand', { ...req, context: buildContext(getLedger(), state.pending) });
    if (myTurn !== turn) return;
    set({ heard: res.transcript || null });
    act(res.action, res.transcript || null, clip, myTurn);
  } catch (err) {
    if (myTurn !== turn) return;
    const key = !navigator.onLine ? 'offline' : err instanceof Error && err.message === 'rate-limit' ? 'rate-limit' : 'other';
    console.warn('BolKhata understand failed', err);
    set({ phase: 'idle', error: ERRORS[key]!.text });
    if (ERRORS[key]!.speak) void speakWithBrowser(ERRORS[key]!.speak);
  }
}

// ---------- what the screens call ----------

export const voice = {
  open(): void {
    unlockAudio();
    set({ open: true });
  },
  close(): void {
    turn++;
    stopSpeaking();
    recording?.cancel();
    recording = null;
    // An unanswered draft stays pending (Home shows it); everything else is cleared.
    const keep = state.pending?.kind === 'confirm' ? state.pending : null;
    set({ open: false, phase: 'idle', error: null, pending: keep, card: keep ? state.card : null, reply: keep ? state.reply : null, heard: keep ? state.heard : null });
  },
  /** Finger down on the mic. */
  async pressStart(): Promise<void> {
    unlockAudio();
    stopSpeaking();
    turn++;
    if (recording) return;
    if (health && !health.stt) {
      // No key on the server: do not record something that cannot be understood.
      set({ open: true, phase: 'idle', error: 'Mic ke liye key set nahi hai (SARVAM_API_KEY). Neeche likh ke bhejiye, ya Home par demo button dabaiye.' });
      return;
    }
    set({ open: true, phase: 'listening', error: null });
    try {
      recording = await startRecording();
      // The finger may already be up by the time the phone grants the mic.
      if (state.phase !== 'listening') {
        recording.cancel();
        recording = null;
      }
    } catch (err) {
      recording = null;
      const denied = err instanceof Error && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      set({ phase: 'idle', error: denied ? 'Mic ki ijazat nahi mili. Browser mein mic allow kijiye, ya neeche likh ke bhejiye.' : 'Is phone par mic nahi chal raha. Neeche likh ke bhejiye.' });
    }
  },
  /** Finger up: send what was said. */
  async pressEnd(): Promise<void> {
    if (state.phase !== 'listening') return;
    const rec = recording;
    recording = null;
    if (!rec) {
      set({ phase: 'idle' });
      return;
    }
    set({ phase: 'thinking' });
    const wav = await rec.stop();
    if (!wav) {
      set({ phase: 'idle', error: 'Mic daba ke rakhiye, boliye, phir chhodiye.' });
      return;
    }
    await understand({ audio: await blobToBase64(wav) }, wav);
  },
  /** A typed sentence, a demo chip, or dictation from a voice keyboard. */
  sendText(text: string): void {
    const t = text.trim();
    if (!t) return;
    unlockAudio();
    void understand({ text: t }, null);
  },
  /** The HAAN and NAHI buttons: same as saying it, with no round trip. */
  confirm(): void {
    unlockAudio();
    act(confirmAction(), null, null, ++turn);
  },
  deny(): void {
    unlockAudio();
    act(denyAction(), null, null, ++turn);
  },
  choose(customerId: string): void {
    if (!state.pending) return;
    unlockAudio();
    const before = state.pending;
    const ledgerBefore = getLedger();
    present(choose(ledgerBefore, before, customerId, context()), null, before, ledgerBefore, ++turn);
  },
  chooseNew(): void {
    if (!state.pending) return;
    unlockAudio();
    const before = state.pending;
    const ledgerBefore = getLedger();
    present(chooseNew(ledgerBefore, before, context()), null, before, ledgerBefore, ++turn);
  },
  /** Reads any Hindi line aloud (a bill's "suniye" button). */
  say(speakText: string): void {
    unlockAudio();
    void speak({ text: '', speak: speakText }, ++turn);
  },
};

export const useVoice = (): VoiceState =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );

// Which keys the server has. Without the speech-to-text key the mic cannot work, and the app says so plainly.
let health: HealthResponse | null = null;

export async function fetchHealth(): Promise<HealthResponse | null> {
  try {
    const res = await fetch('/api/health');
    health = res.ok ? ((await res.json()) as HealthResponse) : null;
  } catch {
    health = null;
  }
  return health;
}
