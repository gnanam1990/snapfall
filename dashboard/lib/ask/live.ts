/*
 * One streaming OpenAI-compatible chat completion against Thesys (or MODEL_BASE_URL): no tools, no
 * retries, bounded in time and size. It yields text pieces as they arrive. The caller validates the
 * whole program at the end, so nothing here is trusted.
 *
 * This lives in lib/, not in the route, so the route file never builds an Authorization header
 * (lib/ownerAccess.test.ts forbids that in every API route).
 */

export interface LiveOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  maxChars: number;
  fetch: typeof fetch;
  /** Aborts the upstream request when the visitor's connection goes away. */
  signal?: AbortSignal;
}

export class ProviderError extends Error {}

function deltaOf(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const payload = line.slice(5).trim();
  if (!payload || payload === '[DONE]') return null;
  try {
    const json = JSON.parse(payload) as { choices?: { delta?: { content?: unknown } }[] };
    const content = json.choices?.[0]?.delta?.content;
    return typeof content === 'string' ? content : null;
  } catch {
    throw new ProviderError('provider sent a malformed stream event');
  }
}

/** Longest stream line kept while waiting for its newline. A normal delta event is far shorter. */
const MAX_PENDING_LINE_CHARS = 16_384;

export async function* streamCompletion(o: LiveOptions, system: string, user: string): AsyncGenerator<string> {
  const timeout = AbortSignal.timeout(o.timeoutMs);
  const res = await o.fetch(`${o.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({
      model: o.model,
      stream: true,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: o.signal ? AbortSignal.any([timeout, o.signal]) : timeout,
  });
  if (!res.ok || !res.body) throw new ProviderError(`provider status ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      // A line that never ends would be split again on every chunk; cap what may wait for a newline.
      if (buffer.length > MAX_PENDING_LINE_CHARS) throw new ProviderError('provider sent an unterminated line');
      for (const line of lines) {
        const piece = deltaOf(line.trim());
        if (!piece) continue;
        total += piece.length;
        if (total > o.maxChars) throw new ProviderError('provider response too large');
        yield piece;
      }
      if (done) {
        finished = true;
        return;
      }
    }
  } finally {
    // Stopping early (error, oversize, disconnect) closes the upstream stream so it stops spending tokens.
    if (!finished) await reader.cancel().catch(() => undefined);
  }
}
