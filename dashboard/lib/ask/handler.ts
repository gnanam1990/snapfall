import { buildAskFacts, type AskLoaders } from './facts';
import { askConfig, digestOf, parseAskBody, runAsk, type AskEvent } from './service';

/*
 * POST /api/ask: public and read-only. It reads the chain through the dashboard's own readers and
 * never touches the owner API, the daemon, or any route that approves, hires or pays.
 *
 * Testnet only: a mainnet build answers 404, so this view makes no claims about mainnet.
 */

export interface AskHandlerDeps {
  network: 'arc-testnet' | 'arc-mainnet';
  loaders: AskLoaders;
  env: Record<string, string | undefined>;
  fetch?: typeof fetch;
  /** Rate limit: true to allow this client one more question. */
  allow: (client: string) => boolean;
  /** How long the chain reads may take before they count as unavailable. */
  readDeadlineMs?: number;
}

const MAX_BODY_BYTES = 4_096;
const MINUTE_MS = 60_000;
const MAX_TRACKED_CLIENTS = 10_000;
const READ_DEADLINE_MS = 8_000;

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** A small per-client limiter for one process. Enough to stop a loop; not a distributed quota. */
export function rateLimiter(perMinute: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return (client: string) => {
    const t = now();
    const recent = (hits.get(client) ?? []).filter((at) => t - at < MINUTE_MS);
    if (recent.length >= perMinute) return false;
    hits.delete(client);
    hits.set(client, [...recent, t]);
    const oldest = hits.keys().next().value;
    if (hits.size > MAX_TRACKED_CLIENTS && oldest !== undefined) hits.delete(oldest);
    return true;
  };
}

/**
 * The rightmost X-Forwarded-For entry is the one the trusted proxy appended; earlier entries are
 * whatever the client sent, so keying on them would let a visitor pick their own bucket.
 */
const clientOf = (req: Request) => req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'local';

/**
 * The body as text, or null once it passes `limit` bytes. A declared length over the limit is
 * refused unread, and the stream is cancelled at the limit, so a public caller cannot make this
 * route buffer a body of any size.
 */
async function readCapped(req: Request, limit: number): Promise<string | null> {
  const declared = req.headers.get('content-length')?.trim();
  if (declared && /^\d+$/.test(declared) && Number(declared) > limit) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

const encodeEvent = (e: AskEvent) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;

export async function handleAsk(req: Request, deps: AskHandlerDeps): Promise<Response> {
  if (deps.network !== 'arc-testnet') return json(404, { error: 'ask_testnet_only' });
  const raw = await readCapped(req, MAX_BODY_BYTES);
  if (raw === null) return json(413, { error: 'too_large' });
  let body;
  try {
    body = parseAskBody(JSON.parse(raw));
  } catch {
    return json(400, { error: 'bad_request', hint: 'Send { question (1-500 chars), context: { jobIds: up to 3 bytes32 ids } }.' });
  }
  if (!deps.allow(clientOf(req))) return json(429, { error: 'rate_limited', hint: 'Too many questions. Wait a minute.' });

  const facts = await buildAskFacts(body.jobIds, deps.loaders, deps.readDeadlineMs ?? READ_DEADLINE_MS);
  const { live, delayMs } = askConfig(deps.env);
  const encoder = new TextEncoder();
  const events = runAsk(body, facts, { live, fetch: deps.fetch, signal: req.signal, delayMs });
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await events.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(encodeEvent(next.value)));
    },
    async cancel() {
      await events.return(undefined);
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-mode': live ? 'live' : 'replay',
      'x-facts-digest': digestOf(facts),
    },
  });
}
