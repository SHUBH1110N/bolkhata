// Microphone in, voice out.
//
// In: the mic records only while the button is held (the product rule: no open mic, so other voices in the shop can
// never create or confirm an entry). Whatever format the phone records (WebM on Android, MP4 on iPhone) is decoded
// and re-encoded here as 16 kHz mono WAV, the one format the speech-to-text service is sure to accept.
//
// Out: phones only allow sound that starts from a tap. One AudioContext is unlocked on the first mic press and reused,
// so the read-back that arrives a second later is still allowed to play.

const TARGET_RATE = 16_000;
const MAX_SECONDS = 25;

let audioCtx: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;

/** Call from a tap or press handler. Safe to call many times. */
export function unlockAudio(): void {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  audioCtx ??= new Ctor();
  if (audioCtx.state === 'suspended') void audioCtx.resume();
}

export interface Recording {
  stop(): Promise<Blob | null>; // the WAV, or null if nothing usable was captured
  cancel(): void;
}

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('mic-unsupported');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const startedAt = performance.now();
  recorder.start();
  const release = () => stream.getTracks().forEach((t) => t.stop());
  const limit = window.setTimeout(() => recorder.state === 'recording' && recorder.stop(), MAX_SECONDS * 1000);

  return {
    cancel() {
      window.clearTimeout(limit);
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
    stop() {
      window.clearTimeout(limit);
      return new Promise<Blob | null>((resolve) => {
        const finish = async () => {
          release();
          // A tap, not a hold: too short to contain a word.
          if (performance.now() - startedAt < 350 || chunks.length === 0) return resolve(null);
          try {
            resolve(await toWav(new Blob(chunks, { type: recorder.mimeType })));
          } catch (err) {
            console.warn('BolKhata could not convert the recording', err);
            resolve(null);
          }
        };
        if (recorder.state === 'inactive') void finish();
        else {
          recorder.onstop = () => void finish();
          recorder.stop();
        }
      });
    },
  };
}

async function toWav(recorded: Blob): Promise<Blob> {
  unlockAudio();
  const decoded = await audioCtx!.decodeAudioData(await recorded.arrayBuffer());
  const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const offline = new OfflineAudioContext(1, frames, TARGET_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const mono = (await offline.startRendering()).getChannelData(0);

  const buffer = new ArrayBuffer(44 + mono.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, s: string) => [...s].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + mono.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_RATE, true);
  view.setUint32(28, TARGET_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, mono.length * 2, true);
  for (let i = 0; i < mono.length; i++) {
    const s = Math.max(-1, Math.min(1, mono[i]!));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function stopSpeaking(): void {
  try {
    playing?.stop();
  } catch {
    /* already stopped */
  }
  playing = null;
  window.speechSynthesis?.cancel();
}

/** Plays audio from the server (base64) or a recording (Blob). Resolves when it ends. */
export async function playAudio(source: string | Blob): Promise<void> {
  unlockAudio();
  if (!audioCtx) return;
  stopSpeaking();
  const data = typeof source === 'string' ? Uint8Array.from(atob(source), (c) => c.charCodeAt(0)).buffer : await source.arrayBuffer();
  const buffer = await audioCtx.decodeAudioData(data);
  const node = audioCtx.createBufferSource();
  node.buffer = buffer;
  node.connect(audioCtx.destination);
  playing = node;
  await new Promise<void>((resolve) => {
    node.onended = () => resolve();
    node.start();
  });
}

/** The phone's own Hindi voice. Used when the server has no text-to-speech key or the call fails. */
export function speakWithBrowser(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    stopSpeaking();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'hi-IN';
    u.rate = 0.95;
    // Some browsers never report the end (no Hindi voice installed, or a background tab), so do not wait forever.
    const giveUp = window.setTimeout(resolve, Math.min(15_000, 2500 + text.length * 90));
    const done = () => {
      window.clearTimeout(giveUp);
      resolve();
    };
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.speak(u);
  });
}
