// Shared plumbing for the three upstream calls (Sarvam speech-to-text, OpenAI, Sarvam text-to-speech).

/** An upstream call failed. `message` is safe to show the browser; the detail only goes to the server log. */
export class UpstreamError extends Error {
  constructor(
    public readonly service: string,
    public readonly status: number, // the HTTP status WE should answer with (502 or 504)
    public readonly detail: string,
  ) {
    super(status === 504 ? `${service} took too long` : `${service} failed`);
  }
}

/** fetch with a hard timeout. Throws UpstreamError for a timeout, a network error or a non-2xx reply. */
export async function fetchUpstream(service: string, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) throw new UpstreamError(service, 504, `timed out after ${timeoutMs} ms`);
    throw new UpstreamError(service, 502, `network error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new UpstreamError(service, 502, `HTTP ${res.status}: ${body}`);
  }
  return res;
}

/** For log lines: one line, capped, with any configured key blanked out in case an upstream echoes it back. */
export function safeDetail(detail: string): string {
  let out = detail.replace(/\s+/g, ' ');
  for (const key of [process.env.OPENAI_API_KEY, process.env.SARVAM_API_KEY, process.env.ELEVENLABS_API_KEY]) {
    if (key) out = out.split(key).join('[key]');
  }
  return out.slice(0, 300);
}
