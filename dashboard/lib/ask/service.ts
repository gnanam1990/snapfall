import { createHash } from 'node:crypto';
import { z } from 'zod/v4';
import type { AskFacts } from './facts';
import { MAX_JOBS } from './facts';
import { streamCompletion } from './live';
import {
  classifyIntent,
  extractProgram,
  fallbackProgram,
  MAX_PROGRAM_CHARS,
  modelInput,
  systemPrompt,
  validateProgram,
  type Intent,
} from './program';

/*
 * The "Ask Snapfall" flow, as a stream of events:
 *   facts  { facts, digest, mode }   every figure the answer may show, computed by existing code
 *   delta  { text }                  the validated program, one statement at a time
 *   done   { mode, intent, program, fallback?, errors? }
 *
 * Live mode asks the model to pick and order components, then validates the whole program before
 * any of it reaches the screen. Replay mode (no key) streams the code-built program. A provider
 * failure or an invalid program falls back to the code-built program and says so.
 */

export type AskMode = 'live' | 'replay';
export type AskFallback = 'provider_unavailable' | 'invalid_output';

export interface AskDone {
  mode: AskMode;
  intent: Intent;
  program: string;
  fallback?: AskFallback;
  errors?: string[];
}

export type AskEvent =
  | { event: 'facts'; data: { facts: AskFacts; digest: string; mode: AskMode } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: AskDone };

export interface LiveConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
}

export interface AskBody {
  question: string;
  jobIds: string[];
}

const JOB_ID = /^0x[0-9a-fA-F]{64}$/;
const DEFAULT_BASE_URL = 'https://api.thesys.dev/v1';
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_DELAY_MS = 90;

const AskBodySchema = z.object({
  question: z.string().trim().min(1).max(500),
  context: z
    .object({ jobIds: z.array(z.string().regex(JOB_ID)).max(MAX_JOBS).default([]) })
    .default({ jobIds: [] }),
});

export function parseAskBody(raw: unknown): AskBody {
  const body = AskBodySchema.parse(raw);
  return { question: body.question, jobIds: body.context.jobIds };
}

type Env = Record<string, string | undefined>;
const nonBlank = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The key travels only over HTTPS, or plain HTTP to this machine (a local test provider). */
function safeBaseUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
  } catch {
    return false;
  }
}

/** Live only with both a key and a model, and never when SNAPFALL_ASK_MODE=replay. */
export function askConfig(env: Env): { live: LiveConfig | null; delayMs: number } {
  const apiKey = nonBlank(env.THESYS_API_KEY);
  const model = nonBlank(env.MODEL_NAME);
  const delay = Number(env.SNAPFALL_ASK_DELAY_MS);
  const delayMs = env.SNAPFALL_ASK_DELAY_MS && Number.isFinite(delay) && delay >= 0 ? Math.min(delay, 1_000) : DEFAULT_DELAY_MS;
  const baseUrl = nonBlank(env.MODEL_BASE_URL) ?? DEFAULT_BASE_URL;
  if (!apiKey || !model || env.SNAPFALL_ASK_MODE === 'replay' || !safeBaseUrl(baseUrl)) return { live: null, delayMs };
  const timeout = Number(env.SNAPFALL_ASK_TIMEOUT_MS);
  return {
    live: {
      baseUrl,
      model,
      apiKey,
      timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
    },
    delayMs,
  };
}

export const digestOf = (facts: AskFacts) => createHash('sha256').update(JSON.stringify(facts)).digest('hex');

/** Splits a program into statements (newlines kept) so the screen streams in block by block. */
const pieces = (program: string) => program.split(/(?<=\n)/);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function liveProgram(
  live: LiveConfig,
  question: string,
  intent: Intent,
  facts: AskFacts,
  fetchImpl: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<AskDone> {
  const fallback = fallbackProgram(intent, facts);
  let text = '';
  try {
    const stream = streamCompletion(
      { ...live, maxChars: MAX_PROGRAM_CHARS * 2, fetch: fetchImpl, signal },
      systemPrompt(),
      modelInput(question, intent, facts),
    );
    for await (const piece of stream) text += piece;
  } catch {
    return { mode: 'replay', intent, program: fallback, fallback: 'provider_unavailable' };
  }
  const program = extractProgram(text);
  const check = validateProgram(program, facts);
  return check.ok
    ? { mode: 'live', intent, program }
    : { mode: 'replay', intent, program: fallback, fallback: 'invalid_output', errors: [...check.errors] };
}

export interface RunOptions {
  live: LiveConfig | null;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  delayMs?: number;
}

export async function* runAsk(body: AskBody, facts: AskFacts, opts: RunOptions): AsyncGenerator<AskEvent> {
  const intent = classifyIntent(body.question);
  yield { event: 'facts', data: { facts, digest: digestOf(facts), mode: opts.live ? 'live' : 'replay' } };
  const done: AskDone = opts.live
    ? await liveProgram(opts.live, body.question, intent, facts, opts.fetch ?? fetch, opts.signal)
    : { mode: 'replay', intent, program: fallbackProgram(intent, facts) };
  // Only a validated program is ever streamed to the screen.
  for (const text of pieces(done.program)) {
    if (opts.signal?.aborted) return;
    yield { event: 'delta', data: { text } };
    if (opts.delayMs) await sleep(opts.delayMs);
  }
  yield { event: 'done', data: done };
}
