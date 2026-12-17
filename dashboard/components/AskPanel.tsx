'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
// Must load before the renderer package, which reads the devtools flag when it is first evaluated.
import '@/lib/ask/privateRenderer';
import { Renderer } from '@openuidev/react-lang';
import { AskFactsContext, actionTarget, askLibrary } from '@/lib/ask/library';
import type { AskFacts } from '@/lib/ask/facts';
import type { AskDone, AskEvent, AskMode } from '@/lib/ask/service';

/*
 * The "Ask Snapfall" bar. It posts a question and up to three testnet job ids to /api/ask, reads
 * the server-sent events, and renders the validated OpenUI program with the host's facts. The
 * labels above the answer always say whether a model chose the layout or code did.
 */

/** Testnet jobs from docs/spine-runs/2026-11-16-first-pass.md, on the JobVault redeployed 16 Nov. */
export const SAMPLE_JOBS = [
  { id: '0x23b5bb2bfd63c7b4299b68e4af82139de720294f3d74810d0e43af1fdb96abed', label: 'Spine run A · 16 Nov, 03:35 UTC' },
  { id: '0x4b31149604127db4d7d40ccc74d6221973e3048a2d3235b97765c169ea09e6ec', label: 'Spine run B · 16 Nov, 03:59 UTC' },
] as const;

const EXAMPLES = ['Show the repayment waterfall for this job', 'Is the pool healthy?', 'Who gets paid first?', 'How much budget is left?'];
const JOB_ID = /^0x[0-9a-fA-F]{64}$/;
const MAX_JOBS = 3;

function parseBlock(block: string): AskEvent | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!data.length || !['facts', 'delta', 'done'].includes(event)) return null;
  return { event, data: JSON.parse(data.join('\n')) } as AskEvent;
}

async function askStream(question: string, jobIds: string[], onEvent: (e: AskEvent) => void, signal: AbortSignal) {
  const res = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question, context: { jobIds } }),
    cache: 'no-store',
    signal,
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { hint?: string; error?: string };
    throw new Error(body.hint ?? body.error ?? `The ask service answered ${res.status}.`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n');
    const blocks = buffer.split('\n\n');
    buffer = done ? '' : (blocks.pop() ?? '');
    for (const block of blocks) {
      const event = parseBlock(block);
      if (event) onEvent(event);
    }
    if (done) return;
  }
}

const FALLBACK_TEXT = {
  invalid_output: 'The model’s layout failed validation, so this is the code-built screen.',
  provider_unavailable: 'The model was unavailable, so this is the code-built screen.',
} as const;

function ModeBadges({ mode, done }: { mode: AskMode | null; done: AskDone | null }) {
  const live = (done?.mode ?? mode) === 'live';
  return (
    <p className="ask-badges" role="status">
      <span className="ask-badge">Arc testnet · figures read from chain</span>
      {mode ? (
        <span className={`ask-badge ${live ? 'is-live' : 'is-replay'}`}>
          {live ? 'Live: a model chose this layout' : 'Replay: code chose this layout, no model'}
        </span>
      ) : null}
      {done?.fallback ? <span className="ask-badge is-warn">{FALLBACK_TEXT[done.fallback]}</span> : null}
    </p>
  );
}

export default function AskPanel() {
  const router = useRouter();
  const [question, setQuestion] = useState<string>(EXAMPLES[0]!);
  const [jobIds, setJobIds] = useState<string[]>([SAMPLE_JOBS[0].id]);
  const [custom, setCustom] = useState('');
  const [facts, setFacts] = useState<AskFacts | null>(null);
  const [mode, setMode] = useState<AskMode | null>(null);
  const [program, setProgram] = useState('');
  const [done, setDone] = useState<AskDone | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const toggle = (id: string) =>
    setJobIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(-MAX_JOBS)));

  const addCustom = () => {
    const id = custom.trim();
    if (!JOB_ID.test(id)) {
      setError('A job id is 0x followed by 64 hex characters.');
      return;
    }
    setError(null);
    setCustom('');
    setJobIds((ids) => (ids.includes(id) ? ids : [...ids, id].slice(-MAX_JOBS)));
  };

  async function ask(text: string) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setFacts(null);
    setMode(null);
    setProgram('');
    setDone(null);
    setStreaming(true);
    try {
      await askStream(
        text,
        jobIds,
        (event) => {
          if (event.event === 'facts') {
            setFacts(event.data.facts);
            setMode(event.data.mode);
          } else if (event.event === 'delta') {
            setProgram((p) => p + event.data.text);
          } else {
            setDone(event.data);
            setProgram(event.data.program);
          }
        },
        controller.signal,
      );
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'The question could not be answered.');
    } finally {
      if (abort.current === controller) setStreaming(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim()) void ask(question.trim());
  };

  return (
    <div className="ask">
      <form className="panel panel-pad ask-form" onSubmit={submit}>
        <label className="ask-label" htmlFor="ask-q">
          Ask about a job or the capital pool
        </label>
        <div className="ask-row">
          <input
            id="ask-q"
            className="ask-input"
            value={question}
            maxLength={500}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Who gets paid first?"
          />
          <button type="submit" className="btn btn-accent" disabled={streaming}>
            {streaming ? 'Answering…' : 'Ask'}
          </button>
        </div>
        <div className="ask-examples" aria-label="Example questions">
          {EXAMPLES.map((q) => (
            <button
              key={q}
              type="button"
              className="btn"
              onClick={() => {
                setQuestion(q);
                void ask(q);
              }}
            >
              {q}
            </button>
          ))}
        </div>
        <fieldset className="ask-jobs">
          <legend>Testnet jobs (up to three)</legend>
          {[...SAMPLE_JOBS, ...jobIds.filter((id) => !SAMPLE_JOBS.some((s) => s.id === id)).map((id) => ({ id, label: 'Your job id' }))].map((job) => (
            <label key={job.id} className="ask-job">
              <input type="checkbox" checked={jobIds.includes(job.id)} onChange={() => toggle(job.id)} />
              <span>{job.label}</span>
              <span className="mono cell-sub">{`${job.id.slice(0, 10)}…${job.id.slice(-6)}`}</span>
            </label>
          ))}
          <div className="ask-row">
            <input
              className="ask-input mono"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="Another testnet job id (0x…)"
              aria-label="Another testnet job id"
            />
            <button type="button" className="btn" onClick={addCustom}>
              Add
            </button>
          </div>
        </fieldset>
      </form>

      {error ? (
        <p className="ask-error" role="alert">
          {error}
        </p>
      ) : null}

      {mode || streaming ? <ModeBadges mode={mode} done={done} /> : null}

      <div className="legacy ask-out" aria-live="polite" aria-busy={streaming}>
        {program ? (
          <AskFactsContext.Provider value={facts}>
            <Renderer
              response={program}
              library={askLibrary}
              isStreaming={streaming && !done}
              onAction={(event) => {
                const to = actionTarget({ type: event.type, params: event.params as Record<string, unknown> }, facts);
                if (to) router.push(to);
              }}
            />
          </AskFactsContext.Provider>
        ) : streaming ? (
          <p className="stat-sub">Reading the chain…</p>
        ) : null}
      </div>

      {done ? (
        <details className="ask-source">
          <summary>View the OpenUI Lang program</summary>
          <pre>
            <code>{done.program}</code>
          </pre>
        </details>
      ) : null}
    </div>
  );
}
