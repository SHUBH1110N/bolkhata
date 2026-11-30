// Text-to-speech for the read-back: Sarvam Bulbul, Hindi, one male voice.

import { fetchUpstream, UpstreamError } from './upstream.ts';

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
const TTS_MIME = 'audio/mpeg';
const TTS_TIMEOUT_MS = 15_000;

export function hasTextToSpeech(): boolean {
  return Boolean(process.env.SARVAM_API_KEY?.trim());
}

/** `text` is Devanagari with numbers already written as Hindi words. Returns base64 audio and its mime type. */
export async function speak(text: string): Promise<{ audio: string; mime: string }> {
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key) throw new UpstreamError('text-to-speech', 502, 'no SARVAM_API_KEY');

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
      }),
    },
    TTS_TIMEOUT_MS,
  );
  const data = (await res.json().catch(() => null)) as { audios?: unknown } | null;
  const audio = Array.isArray(data?.audios) ? data.audios[0] : null;
  if (typeof audio !== 'string' || !audio) throw new UpstreamError('text-to-speech', 502, 'reply had no audio');
  return { audio, mime: TTS_MIME };
}
