// Speech-to-text. A tiny interface so another provider can be swapped in without touching the routes.

import { fetchUpstream, UpstreamError } from './upstream.ts';

export interface SpeechToText {
  /** `wav` is a whole 16 kHz mono 16-bit WAV file. Returns the transcript, '' when nothing was heard. */
  transcribe(wav: Buffer): Promise<string>;
}

// Checked against https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe on 2026-11-29.
const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
// The current default model; saaras:v3 is marked legacy.
const SARVAM_STT_MODEL = 'saaras:v4';
// "codemix" writes Hindi words in Devanagari and English words (Surf, Maggi, UPI) in Latin letters, which is the
// easiest form for the parser and for item matching. The plain mode is "transcribe" (everything in Devanagari).
const SARVAM_STT_MODE = 'codemix';
// Pinned to Hindi on purpose. Auto-detect ("unknown") has returned English or the wrong script for us before.
const SARVAM_STT_LANGUAGE = 'hi-IN';
const STT_TIMEOUT_MS = 15_000;

class SarvamSpeechToText implements SpeechToText {
  constructor(private readonly apiKey: string) {}

  async transcribe(wav: Buffer): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'clip.wav');
    form.append('model', SARVAM_STT_MODEL);
    form.append('mode', SARVAM_STT_MODE);
    form.append('language_code', SARVAM_STT_LANGUAGE);
    // No `keyterms` on purpose: a boosted word has replaced short answers like "हाँ" for us before.

    const res = await fetchUpstream(
      'speech-to-text',
      SARVAM_STT_URL,
      { method: 'POST', headers: { 'api-subscription-key': this.apiKey }, body: form },
      STT_TIMEOUT_MS,
    );
    const data = (await res.json().catch(() => null)) as { transcript?: unknown } | null;
    if (!data || typeof data.transcript !== 'string') {
      throw new UpstreamError('speech-to-text', 502, 'reply had no transcript');
    }
    return data.transcript.trim();
  }
}

/** The configured provider, or null when there is no key. Read on every call so a key added later is picked up. */
export function getSpeechToText(): SpeechToText | null {
  const key = process.env.SARVAM_API_KEY?.trim();
  return key ? new SarvamSpeechToText(key) : null;
}
