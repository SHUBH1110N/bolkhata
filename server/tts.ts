// Text-to-speech for the read-back. ElevenLabs when its key is set (a more natural voice), otherwise Sarvam Bulbul.
// If ElevenLabs fails, Sarvam is tried, so a reply is never silent because one service is down.

import { fetchUpstream, safeDetail, UpstreamError } from './upstream.ts';

// Checked against https://docs.sarvam.ai/api-reference-docs/text-to-speech/convert on 2026-11-29.
const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';
// bulbul:v3 uses short speaker names. bulbul:v4-flash is newer but takes different speaker ids (name_language_style)
// and rejects these, so change the model and the speaker together.
const SARVAM_TTS_MODEL = 'bulbul:v3';
// A male bulbul:v3 voice, chosen by Shubh on 2026-11-30 (it was 'priya' before).
const SARVAM_TTS_SPEAKER = 'rahul';
const SARVAM_TTS_LANGUAGE = 'hi-IN';
// MP3 keeps the reply small on a slow shop connection (the API default is WAV).
const SARVAM_TTS_CODEC = 'mp3';
// Bulbul's own rate. Left out, the API resamples down to 22050 Hz, which is what the app played until 2026-11-30.
const SARVAM_TTS_SAMPLE_RATE = 24000;
const TTS_MIME = 'audio/mpeg';
const TTS_TIMEOUT_MS = 15_000;

// Checked against https://elevenlabs.io/docs/api-reference/text-to-speech/convert on 2026-11-30.
const ELEVEN_TTS_URL = 'https://api.elevenlabs.io/v1/text-to-speech';
// The voice Shubh picked on 2026-11-30. A voice id is not a secret; the API key is, and lives in the environment.
const ELEVEN_VOICE_ID = 'RUIQwuiWpFNN3R7AFrBH';
// ElevenLabs' model for live conversation: low delay, Hindi supported. Run against the real key on 2026-11-30:
// eleven_v4_turbo, eleven_flash_v2_5 and eleven_multilingual_v2 all answer on a free account with a standard voice.
// The voice above is a "library" voice, which ElevenLabs only allows through the API on a paid plan (HTTP 402 on
// free). Shubh moved to a paid plan the same day and it answers: v4 turbo in about 0.6-1.1 s, flash v2.5 in ~0.5 s.
const ELEVEN_MODEL = 'eleven_v4_turbo';
// When ElevenLabs says no for a reason that will not fix itself in a minute (plan, quota, bad key), stop asking for
// a while and go straight to Sarvam, so every reply does not pay for a refused call first.
const ELEVEN_PAUSE_MS = 10 * 60_000;
let elevenPausedUntil = 0;
const ELEVEN_FORMAT = 'mp3_44100_128';

const elevenKey = (): string | undefined => process.env.ELEVENLABS_API_KEY?.trim() || undefined;
const sarvamKey = (): string | undefined => process.env.SARVAM_API_KEY?.trim() || undefined;

export function hasTextToSpeech(): boolean {
  return Boolean(elevenKey() || sarvamKey());
}

export interface Spoken {
  audio: string; // base64
  mime: string;
  provider: 'elevenlabs' | 'sarvam';
}

async function speakWithEleven(text: string, key: string): Promise<Spoken> {
  const res = await fetchUpstream(
    'text-to-speech',
    `${ELEVEN_TTS_URL}/${ELEVEN_VOICE_ID}?output_format=${ELEVEN_FORMAT}`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      // language_code pins Hindi, so "do" is दो and never the English word.
      body: JSON.stringify({ text, model_id: ELEVEN_MODEL, language_code: 'hi' }),
    },
    TTS_TIMEOUT_MS,
  );
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 200) throw new UpstreamError('text-to-speech', 502, 'ElevenLabs reply had no audio');
  return { audio: bytes.toString('base64'), mime: TTS_MIME, provider: 'elevenlabs' };
}

async function speakWithSarvam(text: string, key: string): Promise<Spoken> {
  const res = await fetchUpstream(
    'text-to-speech',
    SARVAM_TTS_URL,
    {
      method: 'POST',
      headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        language_code: SARVAM_TTS_LANGUAGE,
        model: SARVAM_TTS_MODEL,
        speaker: SARVAM_TTS_SPEAKER,
        output_audio_codec: SARVAM_TTS_CODEC,
        speech_sample_rate: SARVAM_TTS_SAMPLE_RATE,
      }),
    },
    TTS_TIMEOUT_MS,
  );
  const data = (await res.json().catch(() => null)) as { audios?: unknown } | null;
  const audio = Array.isArray(data?.audios) ? data.audios[0] : null;
  if (typeof audio !== 'string' || !audio) throw new UpstreamError('text-to-speech', 502, 'reply had no audio');
  return { audio, mime: TTS_MIME, provider: 'sarvam' };
}

/** `text` is Devanagari with numbers already written as Hindi words. Returns base64 audio and its mime type. */
export async function speak(text: string): Promise<Spoken> {
  const eleven = elevenKey();
  const sarvam = sarvamKey();
  if (eleven && Date.now() >= elevenPausedUntil) {
    try {
      return await speakWithEleven(text, eleven);
    } catch (err) {
      const detail = err instanceof UpstreamError ? err.detail : String(err);
      if (/HTTP (401|402|403|429)\b/.test(detail)) elevenPausedUntil = Date.now() + ELEVEN_PAUSE_MS;
      if (!sarvam) throw err;
      console.warn(`text-to-speech: ElevenLabs failed, using Sarvam: ${safeDetail(detail)}`);
    }
  }
  if (!sarvam) throw new UpstreamError('text-to-speech', 502, 'no text-to-speech key');
  return speakWithSarvam(text, sarvam);
}
