'use client';

import './privateRenderer';
import { createContext, useContext, type ReactNode } from 'react';
import { createLibrary, defineComponent, useTriggerAction } from '@openuidev/react-lang';
import SettlementWaterfallView from '@/components/SettlementWaterfall';
import { formatBps, formatUsdc, formatUsdcExact } from '@/lib/format';
import type { AskFacts, Check, JobFacts } from './facts';
import {
  ASK_ACTIONS,
  DESCRIPTIONS,
  advanceCardProps,
  answerProps,
  budgetBarProps,
  expenseTableProps,
  jobStatusProps,
  noteProps,
  poolTilesProps,
  settlementWaterfallProps,
  type NoteTone,
} from './spec';

/*
 * React renderers for the "Ask Snapfall" spec (lib/ask/spec.ts). Generated programs carry refs
 * only; every component looks its figures up in AskFactsContext, which the server computed with the
 * dashboard's own chain readers. SettlementWaterfall is the job page's own component, reused as is.
 *
 * Nothing here moves money, signs or writes. The only actions open existing read-only pages.
 */

export const AskFactsContext = createContext<AskFacts | null>(null);
const useFacts = () => useContext(AskFactsContext);
const useJob = (ref: string): JobFacts | undefined => useFacts()?.jobs.find((job) => job.ref === ref);

/** Where an action may go: an existing read-only page for a ref in the facts, or nowhere. */
export function actionTarget(event: { type?: string; params?: Record<string, unknown> }, facts: AskFacts | null): string | null {
  if (!facts) return null;
  if (event.type === 'OpenFloat' && event.params?.poolRef === facts.pool.ref) return '/float';
  if (event.type === 'OpenJob') {
    const job = facts.jobs.find((j) => j.ref === event.params?.jobRef);
    return job && /^0x[0-9a-fA-F]{64}$/.test(job.jobId) ? `/jobs/${job.jobId}` : null;
  }
  return null;
}

const short = (id: string) => `${id.slice(0, 10)}…${id.slice(-6)}`;

function Card({ title, jobId, children }: { title: string; jobId?: string; children: ReactNode }) {
  return (
    <div className="card ask-card">
      <p className="card-title">
        {title}
        {jobId ? <span className="ask-ref mono">{short(jobId)}</span> : null}
      </p>
      {children}
    </div>
  );
}

/** A job that could not be read, or is not on the vault, says so instead of showing figures. */
function jobGap(job: JobFacts): ReactNode | null {
  if (job.read === 'unavailable') {
    return <p className="stat-sub">The chain did not answer for this job, so its figures are unknown.</p>;
  }
  if (job.exists === false) return <p className="stat-sub">This id is not on the Arc testnet JobVault.</p>;
  return null;
}

const NOTE_MARK: Record<NoteTone, string> = { info: 'i', warn: '!', ok: '✓' };

const Answer = defineComponent({
  name: 'Answer',
  description: DESCRIPTIONS.Answer,
  props: answerProps,
  component: function AnswerView({ props, renderNode }) {
    return (
      <section className="ask-answer" aria-label={props.title}>
        <h2 className="ask-title">{props.title}</h2>
        <div className="ask-blocks">{renderNode(props.blocks)}</div>
      </section>
    );
  },
});

const Note = defineComponent({
  name: 'Note',
  description: DESCRIPTIONS.Note,
  props: noteProps,
  component: function NoteView({ props }) {
    const tone = props.tone ?? 'info';
    return (
      <p className={`ask-note is-${tone}`}>
        <span aria-hidden="true" className="ask-note-mark">
          {NOTE_MARK[tone]}
        </span>
        <span>{props.text}</span>
      </p>
    );
  },
});

const HAPPY_PATH = ['Created', 'Funded', 'InProgress', 'Delivered', 'Accepted'] as const;
const STAGE_NAME: Record<string, string> = { InProgress: 'In progress' };

const JobStatus = defineComponent({
  name: 'JobStatus',
  description: DESCRIPTIONS.JobStatus,
  props: jobStatusProps,
  component: function JobStatusView({ props }) {
    const job = useJob(props.jobRef);
    const trigger = useTriggerAction();
    if (!job) return null;
    const gap = jobGap(job);
    const at = job.status ? HAPPY_PATH.indexOf(job.status as (typeof HAPPY_PATH)[number]) : -1;
    return (
      <Card title="Lifecycle" jobId={job.jobId}>
        {gap ?? (
          <>
            {at < 0 ? (
              <p className="job-alt-terminal">
                This job ended as <b>{job.status ?? 'an unknown state'}</b>.
              </p>
            ) : (
              <ol className="job-stages">
                {HAPPY_PATH.map((stage, i) => {
                  const state = i < at ? 'done' : i === at ? 'current' : 'ahead';
                  return (
                    <li key={stage} className={`job-stage is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                      <span className="job-stage-dot" aria-hidden="true" />
                      <span className="job-stage-name">{STAGE_NAME[stage] ?? stage}</span>
                      <span className="job-stage-state">
                        {state === 'done' ? ' (done)' : state === 'current' ? ' (current stage)' : ' (not reached)'}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="stat-sub">Delivery {job.deliverySubmitted ? 'submitted on chain' : 'not submitted yet'}.</p>
          </>
        )}
        {props.onOpen ? (
          <button type="button" className="btn ask-open" onClick={() => trigger('OpenJob', undefined, props.onOpen)}>
            Open the job page
          </button>
        ) : null}
      </Card>
    );
  },
});

const SettlementWaterfall = defineComponent({
  name: 'SettlementWaterfall',
  description: DESCRIPTIONS.SettlementWaterfall,
  props: settlementWaterfallProps,
  component: function SettlementWaterfallBlock({ props }) {
    const job = useJob(props.jobRef);
    if (!job) return null;
    return (
      <Card title="Settlement" jobId={job.jobId}>
        {job.exists === false ? jobGap(job) : <SettlementWaterfallView {...job.waterfall} />}
      </Card>
    );
  },
});

const BudgetBar = defineComponent({
  name: 'BudgetBar',
  description: DESCRIPTIONS.BudgetBar,
  props: budgetBarProps,
  component: function BudgetBarView({ props }) {
    const job = useJob(props.jobRef);
    if (!job) return null;
    const b = job.budget;
    return (
      <Card title="Operating budget" jobId={job.jobId}>
        {jobGap(job) ?? (
          <div className="job-budget">
            {b.usedBps === null ? (
              <div className="job-budget-bar is-unknown" role="img" aria-label="Budget use is unknown: the chain read did not return it" />
            ) : (
              <div
                className="job-budget-bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round(b.usedBps / 100))}
                aria-label="Share of the operating budget already recorded on chain"
              >
                <div className="job-budget-fill" style={{ width: `${Math.min(100, b.usedBps / 100)}%` }} />
              </div>
            )}
            <div className="job-budget-legend">
              <span>
                <b>{formatUsdcExact(b.expensesUsdc)}</b> recorded on chain
              </span>
              <span>{formatUsdcExact(b.remainingUsdc)} remaining</span>
              <span className="stat-sub">of {formatUsdcExact(b.maxUsdc)} USDC</span>
            </div>
          </div>
        )}
      </Card>
    );
  },
});

const AdvanceCard = defineComponent({
  name: 'AdvanceCard',
  description: DESCRIPTIONS.AdvanceCard,
  props: advanceCardProps,
  component: function AdvanceCardView({ props }) {
    const job = useJob(props.jobRef);
    if (!job) return null;
    const a = job.advance;
    return (
      <Card title="Advance" jobId={job.jobId}>
        {jobGap(job) ??
          (a.state === 'unknown' ? (
            <>
              <div className="job-figure job-figure-muted">unknown</div>
              <p className="stat-sub">The FloatPool read did not answer, so this advance is unknown. It is not shown as zero.</p>
            </>
          ) : a.state === 'none' ? (
            <div className="job-figure job-figure-muted">no advance drawn</div>
          ) : (
            <>
              <div className="job-figure">
                {formatUsdcExact(a.principalUsdc)} <span className="u">USDC</span>
                <span className={`job-chip ${a.open ? 'is-open' : 'is-closed'}`}>{a.open ? 'Open' : 'Closed'}</span>
              </div>
              <dl className="ask-rows">
                <div>
                  <dt>Fee</dt>
                  <dd>{formatUsdcExact(a.feeUsdc)} USDC</dd>
                </div>
                <div>
                  <dt>Owed to the pool</dt>
                  <dd>
                    <b>{formatUsdcExact(a.repaymentUsdc)} USDC</b>
                  </dd>
                </div>
                <div>
                  <dt>Org rate now</dt>
                  <dd>{formatBps(a.rateBps)}</dd>
                </div>
              </dl>
            </>
          ))}
      </Card>
    );
  },
});

const ExpenseTable = defineComponent({
  name: 'ExpenseTable',
  description: DESCRIPTIONS.ExpenseTable,
  props: expenseTableProps,
  component: function ExpenseTableView({ props }) {
    const job = useJob(props.jobRef);
    if (!job) return null;
    return (
      <Card title="Expenses" jobId={job.jobId}>
        {jobGap(job) ?? (
          <table className="ask-table">
            <tbody>
              <tr>
                <th scope="row">Recorded on chain</th>
                <td>{formatUsdcExact(job.expenses.onchainTotalUsdc)} USDC</td>
              </tr>
              <tr>
                <th scope="row">Per-expense rows</th>
                <td className="stat-sub">Unavailable. {job.expenses.reason}</td>
              </tr>
            </tbody>
          </table>
        )}
      </Card>
    );
  },
});

const CHECK_TEXT: Record<Check, string> = { pass: 'yes', fail: 'no', unknown: 'unknown' };

function CheckRow({ label, check }: { label: string; check: Check }) {
  return (
    <li className={`ask-check is-${check}`}>
      <span aria-hidden="true">{check === 'pass' ? '✓' : check === 'fail' ? '✕' : '?'}</span> {label}: <b>{CHECK_TEXT[check]}</b>
    </li>
  );
}

const PoolTiles = defineComponent({
  name: 'PoolTiles',
  description: DESCRIPTIONS.PoolTiles,
  props: poolTilesProps,
  component: function PoolTilesView({ props }) {
    const pool = useFacts()?.pool;
    const trigger = useTriggerAction();
    if (!pool || pool.ref !== props.poolRef) return null;
    const lent = pool.utilizationBps === null ? 'unknown' : formatBps(pool.utilizationBps);
    return (
      <Card title="Capital pool">
        {pool.read === 'unavailable' ? <p className="stat-sub">The pool could not be read just now, so its figures are unknown.</p> : null}
        <dl className="figs ask-figs">
          <div>
            <dt>In the pool</dt>
            <dd>
              {pool.totalAssetsUsdc === null ? 'unknown' : formatUsdc(pool.totalAssetsUsdc)}
              <small>USDC</small>
            </dd>
          </div>
          <div>
            <dt>Out with agents</dt>
            <dd>
              {pool.totalOutstandingUsdc === null ? 'unknown' : formatUsdc(pool.totalOutstandingUsdc)}
              <small>USDC</small>
            </dd>
          </div>
          <div>
            <dt>Lent out</dt>
            <dd>
              {lent}
              <small>cap {formatBps(pool.utilizationCapBps)}</small>
            </dd>
          </div>
          <div>
            <dt>Written off</dt>
            <dd>
              {pool.writtenOffUsdc === null ? 'unknown' : formatUsdc(pool.writtenOffUsdc)}
              <small>USDC</small>
            </dd>
          </div>
        </dl>
        <ul className="ask-checks">
          <CheckRow label="Open, not paused" check={pool.checks.notPaused} />
          <CheckRow label="Lending under the cap" check={pool.checks.underUtilizationCap} />
          <CheckRow label="Nothing written off" check={pool.checks.noLosses} />
        </ul>
        {pool.blockNumber !== null ? <p className="stat-sub">Read from FloatPool at block {pool.blockNumber.toLocaleString('en-US')}.</p> : null}
        {props.onOpen ? (
          <button type="button" className="btn ask-open" onClick={() => trigger('OpenFloat', undefined, props.onOpen)}>
            Open the capital pool page
          </button>
        ) : null}
      </Card>
    );
  },
});

export const askLibrary = createLibrary({
  root: 'Answer',
  components: [Answer, Note, JobStatus, SettlementWaterfall, BudgetBar, AdvanceCard, ExpenseTable, PoolTiles],
  actions: ASK_ACTIONS,
});
