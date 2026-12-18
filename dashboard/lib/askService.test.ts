import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { getPool, type AskFacts, type AskLoaders, type JobFacts } from './ask/facts';
import { classifyIntent, fallbackProgram } from './ask/program';
import { askConfig, parseAskBody, runAsk, type AskEvent, type LiveConfig } from './ask/service';
import { handleAsk, type AskHandlerDeps } from './ask/handler';

/*
 * The ask flow end to end, without a network: replay mode needs no key, live mode streams from a
 * fake provider, and anything the provider gets wrong falls back to the code-built screen.
 */

const JOB_ID = '0x23b5bb2bfd63c7b4299b68e4af82139de720294f3d74810d0e43af1fdb96abed';
const VALID = readFileSync(path.join(__dirname, 'ask', 'fixtures', 'who-gets-paid-first.oui'), 'utf8');

const job: JobFacts = {
  ref: 'J1',
  jobId: JOB_ID,
  read: 'ok',
  exists: true,
  status: 'Accepted',
  deliverySubmitted: true,
  budget: { maxUsdc: '400000', expensesUsdc: '100000', remainingUsdc: '300000', usedBps: 2500 },
  advance: { state: 'drawn', open: false, principalUsdc: '600000', feeUsdc: '12000', repaymentUsdc: '612000', rateBps: 6500 },
  waterfall: { escrowUsdc: '1000000', repaymentUsdc: '612000', operatorNetUsdc: '388000', settled: true, unavailable: false, terminal: null },
  expenses: { rows: 'unavailable', reason: 'daemon', onchainTotalUsdc: '100000' },
};

const facts: AskFacts = { network: 'arc-testnet', jobs: [job], pool: getPool(null, null), observedAt: '2026-12-17T00:00:00.000Z' };

const LIVE: LiveConfig = { baseUrl: 'https://provider.test/v1', model: 'test-model', apiKey: 'test-key-not-real', timeoutMs: 2_000 };

const noFetch = (async () => {
  throw new Error('replay mode must not call the provider');
}) as typeof fetch;

/** A fake OpenAI-compatible streaming response that sends `text` in small pieces. */
function streamingFetch(text: string, seen: { body?: string; auth?: string } = {}): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    seen.body = String(init?.body);
    seen.auth = new Headers(init?.headers).get('authorization') ?? undefined;
    const pieces = text.match(/[\s\S]{1,17}/g) ?? [];
    const sse = pieces.map((p) => `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
}

async function collect(gen: AsyncGenerator<AskEvent>): Promise<AskEvent[]> {
  const out: AskEvent[] = [];
  for await (const event of gen) out.push(event);
  return out;
}

const deltasOf = (events: AskEvent[]) =>
  events.filter((e): e is Extract<AskEvent, { event: 'delta' }> => e.event === 'delta').map((e) => e.data.text).join('');
const doneOf = (events: AskEvent[]) => events.find((e): e is Extract<AskEvent, { event: 'done' }> => e.event === 'done')!.data;

// ---------------- request and config ----------------

test('parseAskBody accepts a short question with testnet job ids and rejects the rest', () => {
  assert.deepEqual(parseAskBody({ question: '  Who gets paid first? ', context: { jobIds: [JOB_ID] } }), {
    question: 'Who gets paid first?',
    jobIds: [JOB_ID],
  });
  assert.deepEqual(parseAskBody({ question: 'Is the pool healthy?' }), { question: 'Is the pool healthy?', jobIds: [] });
  assert.throws(() => parseAskBody({ question: '' }));
  assert.throws(() => parseAskBody({ question: 'x'.repeat(501) }));
  assert.throws(() => parseAskBody({ question: 'ok', context: { jobIds: ['job-004'] } }));
  assert.throws(() => parseAskBody({ question: 'ok', context: { jobIds: [JOB_ID, JOB_ID, JOB_ID, JOB_ID] } }));
});

test('askConfig is replay without a key, live only with a key and a model', () => {
  assert.equal(askConfig({}).live, null);
  assert.equal(askConfig({ THESYS_API_KEY: 'k' }).live, null);
  assert.deepEqual(askConfig({ THESYS_API_KEY: 'k', MODEL_NAME: 'm' }).live, {
    baseUrl: 'https://api.thesys.dev/v1',
    model: 'm',
    apiKey: 'k',
    timeoutMs: 20_000,
  });
  assert.equal(askConfig({ THESYS_API_KEY: 'k', MODEL_NAME: 'm', SNAPFALL_ASK_MODE: 'replay' }).live, null);
  assert.equal(askConfig({ THESYS_API_KEY: 'k', MODEL_NAME: 'm', MODEL_BASE_URL: 'https://x.test/v1/' }).live?.baseUrl, 'https://x.test/v1/');
});

// ---------------- the flow ----------------

test('replay mode streams the code-built program and never calls a provider', async () => {
  const question = 'Show the repayment waterfall for job X';
  const events = await collect(runAsk({ question, jobIds: [JOB_ID] }, facts, { live: null, fetch: noFetch, delayMs: 0 }));
  assert.equal(events[0]!.event, 'facts');
  const done = doneOf(events);
  assert.equal(done.mode, 'replay');
  assert.equal(done.fallback, undefined);
  assert.equal(done.program, fallbackProgram(classifyIntent(question), facts));
  assert.equal(deltasOf(events), done.program);
});

test('live mode keeps a valid program, and the provider sees refs, never figures or ids', async () => {
  const seen: { body?: string; auth?: string } = {};
  const events = await collect(
    runAsk({ question: 'Who gets paid first?', jobIds: [JOB_ID] }, facts, { live: LIVE, fetch: streamingFetch(VALID, seen), delayMs: 0 }),
  );
  const done = doneOf(events);
  assert.equal(done.mode, 'live');
  assert.equal(done.program, VALID.trim());
  assert.equal(deltasOf(events), done.program, 'only the validated program reaches the screen');
  assert.equal(seen.auth, 'Bearer test-key-not-real');
  const body = JSON.parse(seen.body!) as { stream: boolean; messages: { content: string }[] };
  assert.equal(body.stream, true);
  const user = body.messages[1]!.content;
  assert.doesNotMatch(user, /0x/);
  assert.doesNotMatch(user, /612000|388000|1000000/);
});

test('an invalid live program falls back to the code-built screen, labelled', async () => {
  const bad = 'root = Answer("Pay now", [b])\nb = JobStatus("J1", @OpenUrl("https://pay.example"))';
  const events = await collect(
    runAsk({ question: 'Who gets paid first?', jobIds: [JOB_ID] }, facts, { live: LIVE, fetch: streamingFetch(bad), delayMs: 0 }),
  );
  const done = doneOf(events);
  assert.equal(done.mode, 'replay');
  assert.equal(done.fallback, 'invalid_output');
  assert.ok((done.errors ?? []).length > 0);
  assert.equal(done.program, fallbackProgram('order', facts));
  assert.doesNotMatch(deltasOf(events), /OpenUrl/, 'the invalid program is never streamed to the screen');
});

test('a provider that fails or floods falls back as provider_unavailable', async () => {
  const failing = (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch;
  const flood = streamingFetch('x'.repeat(40_000));
  for (const fetchImpl of [failing, flood]) {
    const done = doneOf(await collect(runAsk({ question: 'Is the pool healthy?', jobIds: [] }, facts, { live: LIVE, fetch: fetchImpl, delayMs: 0 })));
    assert.equal(done.mode, 'replay');
    assert.equal(done.fallback, 'provider_unavailable');
    assert.equal(done.program, fallbackProgram('pool', facts));
  }
});

// ---------------- the HTTP handler ----------------

const loaders: AskLoaders = {
  job: async () => {
    throw new Error('offline in tests');
  },
  poolViews: async () => {
    throw new Error('offline in tests');
  },
  governance: async () => {
    throw new Error('offline in tests');
  },
};

function deps(over: Partial<AskHandlerDeps> = {}): AskHandlerDeps {
  return { network: 'arc-testnet', loaders, env: {}, fetch: noFetch, allow: () => true, ...over };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://127.0.0.1:3000/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

test('the handler streams a replay answer with the mode and facts digest headers', async () => {
  const res = await handleAsk(post({ question: 'Is the pool healthy?', context: { jobIds: [JOB_ID] } }), deps());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-mode'), 'replay');
  assert.match(res.headers.get('x-facts-digest') ?? '', /^[0-9a-f]{64}$/);
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
  const text = await res.text();
  assert.match(text, /event: facts/);
  assert.match(text, /event: done/);
  assert.match(text, /PoolTiles/);
  // Every read failed in this test, so the facts say unknown rather than inventing zeroes.
  assert.match(text, /"read":"unavailable"/);
});

test('the handler refuses mainnet builds, bad bodies, large bodies and floods', async () => {
  assert.equal((await handleAsk(post({ question: 'Is the pool healthy?' }), deps({ network: 'arc-mainnet' }))).status, 404);
  assert.equal((await handleAsk(post('not json'), deps())).status, 400);
  assert.equal((await handleAsk(post({ question: '' }), deps())).status, 400);
  assert.equal((await handleAsk(post({ question: 'x'.repeat(9_000) }), deps())).status, 413);
  assert.equal((await handleAsk(post({ question: 'Is the pool healthy?' }), deps({ allow: () => false }))).status, 429);
});

test('the ask route is public and read-only: no owner helpers, no owner env, no bearer', () => {
  const route = readFileSync(path.join(__dirname, '..', 'app', 'api', 'ask', 'route.ts'), 'utf8');
  const handler = readFileSync(path.join(__dirname, 'ask', 'handler.ts'), 'utf8');
  for (const src of [route, handler]) {
    assert.doesNotMatch(src, /ownerApi|ownerSession|ownerAuthHeaders|requireOwnerRequest|SNAPFALL_OWNER_/);
    // No call into the owner-only routes that approve, hire or create acceptance links.
    assert.doesNotMatch(src, /\/api\/(approvals|workforce|owner)|\/hire\b|accept-link/);
  }
  assert.doesNotMatch(route, /Bearer\s/);
  assert.match(route, /export async function POST/);
  assert.doesNotMatch(route, /export async function (GET|PUT|PATCH|DELETE)/);
});

// ---------------- review fixes ----------------

test('the handler stops reading a body at the byte cap, and refuses a large declared length unread', async () => {
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(1_024).fill(0x61));
    },
  });
  const streamed = new Request('http://127.0.0.1:3000/api/ask', { method: 'POST', body: endless, duplex: 'half' } as RequestInit);
  assert.equal((await handleAsk(streamed, deps())).status, 413);
  assert.ok(pulled < 16, `read ${pulled} chunks past a 4 KB cap`);
  const declared = post({ question: 'Is the pool healthy?' }, { 'content-length': '999999' });
  assert.equal((await handleAsk(declared, deps())).status, 413);
});

test('the rate limit keys on the proxy-appended address, not one the client wrote first', async () => {
  const seen: string[] = [];
  const allow = (client: string) => (seen.push(client), true);
  await handleAsk(post({ question: 'Is the pool healthy?' }, { 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }), deps({ allow }));
  await handleAsk(post({ question: 'Is the pool healthy?' }), deps({ allow }));
  assert.deepEqual(seen, ['203.0.113.9', 'local']);
});

test('a chain read that never answers is reported unavailable instead of holding the answer', async () => {
  const hang = () => new Promise<never>(() => undefined);
  const slow: AskLoaders = { job: hang, poolViews: hang, governance: hang };
  const started = Date.now();
  const res = await handleAsk(post({ question: 'Is the pool healthy?', context: { jobIds: [JOB_ID] } }), deps({ loaders: slow, readDeadlineMs: 50 }));
  assert.equal(res.status, 200);
  assert.match(await res.text(), /"read":"unavailable"/);
  assert.ok(Date.now() - started < 2_000);
});

test('live mode sends the key only over HTTPS, or plain HTTP to this machine', () => {
  const base = { THESYS_API_KEY: 'k', MODEL_NAME: 'm' };
  assert.equal(askConfig({ ...base, MODEL_BASE_URL: 'http://provider.example/v1' }).live, null);
  assert.equal(askConfig({ ...base, MODEL_BASE_URL: 'ftp://provider.example/v1' }).live, null);
  assert.equal(askConfig({ ...base, MODEL_BASE_URL: 'not a url' }).live, null);
  assert.equal(askConfig({ ...base, MODEL_BASE_URL: 'http://localhost:8080/v1' }).live?.baseUrl, 'http://localhost:8080/v1');
  assert.equal(askConfig({ ...base, MODEL_BASE_URL: 'http://127.0.0.1:8080/v1' }).live?.baseUrl, 'http://127.0.0.1:8080/v1');
});

test('a provider line that never ends falls back instead of being scanned again and again', async () => {
  const endless = (async () => {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('data: ' + 'x'.repeat(4_096)));
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const events = await collect(runAsk({ question: 'Who gets paid first?', jobIds: [JOB_ID] }, facts, { live: LIVE, fetch: endless, delayMs: 0 }));
  assert.equal(doneOf(events).fallback, 'provider_unavailable');
});

test('a program that crashes the parser falls back to the code-built screen', async () => {
  const deep = 'root = Answer("Pool", [' + '['.repeat(5_900) + 'PoolTiles("POOL")' + ']'.repeat(5_900) + '])';
  const events = await collect(runAsk({ question: 'Is the pool healthy?', jobIds: [] }, facts, { live: LIVE, fetch: streamingFetch(deep), delayMs: 0 }));
  assert.equal(doneOf(events).fallback, 'invalid_output');
});
