/*
 * The Query tools behind "Ask Snapfall": thin, read-only calls into the dashboard's existing chain
 * readers (lib/jobChain, lib/floatChain, lib/governanceChain). They compute every figure an answer
 * can show. The model never sees these figures: it gets `modelView`, which holds refs and words only.
 *
 * Nulls mean "not knowable", never zero, exactly as in the readers they wrap. A read that fails
 * degrades that one block to "unknown"; it never fails the whole answer.
 *
 * This module never calls the owner API, the daemon or anything that writes.
 */

import type { ChainJobStatus, JobSnapshot } from '../jobChain';
import type { FloatViews } from '../floatChain';
import type { GovernanceSnapshot } from '../governanceChain';

export const POOL_REF = 'POOL';
export const JOB_REFS = ['J1', 'J2', 'J3'] as const;
export const MAX_JOBS = JOB_REFS.length;
/** FloatPool.sol: `UTILIZATION_CAP_BPS = 8000; // ≤80% global`. requestAdvance reverts above it. */
export const UTILIZATION_CAP_BPS = 8000;

const TERMINAL = new Set<ChainJobStatus>(['Refunded', 'Cancelled']);

export type Check = 'pass' | 'fail' | 'unknown';

/** The exact props app/jobs/[jobId]/page.tsx passes to <SettlementWaterfall>. */
export interface WaterfallFacts {
  escrowUsdc: string | null;
  repaymentUsdc: string | null;
  operatorNetUsdc: string | null;
  settled: boolean;
  unavailable: boolean;
  terminal: string | null;
}

export interface AdvanceFacts {
  /** `unknown` when the FloatPool read failed: shown as unknown, never as zero. */
  state: 'drawn' | 'none' | 'unknown';
  open: boolean | null;
  principalUsdc: string | null;
  feeUsdc: string | null;
  repaymentUsdc: string | null;
  rateBps: number | null;
}

export interface ExpenseFacts {
  /** Per-expense rows come from the operator daemon's event stream, which this view never calls. */
  rows: 'unavailable';
  reason: string;
  onchainTotalUsdc: string | null;
}

export interface JobFacts {
  ref: string;
  jobId: string;
  /** `unavailable` when the chain read failed outright. */
  read: 'ok' | 'unavailable';
  exists: boolean | null;
  status: ChainJobStatus | null;
  deliverySubmitted: boolean | null;
  budget: {
    maxUsdc: string | null;
    expensesUsdc: string | null;
    remainingUsdc: string | null;
    usedBps: number | null;
  };
  advance: AdvanceFacts;
  waterfall: WaterfallFacts;
  expenses: ExpenseFacts;
}

export interface PoolFacts {
  ref: typeof POOL_REF;
  read: 'ok' | 'unavailable';
  blockNumber: number | null;
  totalAssetsUsdc: string | null;
  totalOutstandingUsdc: string | null;
  availableLiquidityUsdc: string | null;
  reserveUsdc: string | null;
  utilizationBps: number | null;
  utilizationCapBps: number;
  governanceRead: 'ok' | 'unavailable';
  paused: boolean | null;
  maxAdvanceUsdc: string | null;
  writtenOffUsdc: string | null;
  checks: { notPaused: Check; underUtilizationCap: Check; noLosses: Check };
}

export interface AskFacts {
  network: 'arc-testnet';
  jobs: JobFacts[];
  pool: PoolFacts;
  observedAt: string;
}

export interface AskLoaders {
  job(jobId: string): Promise<JobSnapshot>;
  poolViews(): Promise<FloatViews>;
  governance(): Promise<GovernanceSnapshot>;
}

const EXPENSE_REASON =
  'Per-expense rows come from the operator daemon. This public view never calls the daemon or the owner API.';

const UNKNOWN_ADVANCE: AdvanceFacts = {
  state: 'unknown',
  open: null,
  principalUsdc: null,
  feeUsdc: null,
  repaymentUsdc: null,
  rateBps: null,
};

/** getSettlementSplit: the waterfall props, built the same way the job page builds them. */
export function getSettlementSplit(job: JobSnapshot): WaterfallFacts {
  const unavailable = !job.exists || job.advanceRead === 'unavailable';
  const drawn = job.advance?.drawn ?? false;
  return {
    escrowUsdc: job.exists ? job.customerPaymentUsdc : null,
    // Unknown is null, never '0': the waterfall then hatches the bar and says "unknown".
    repaymentUsdc: unavailable ? null : drawn && job.advance ? job.advance.repaymentUsdc : '0',
    operatorNetUsdc: unavailable ? null : job.operatorNetUsdc,
    settled: job.status === 'Accepted',
    unavailable,
    terminal: job.status && TERMINAL.has(job.status) ? job.status : null,
  };
}

/** getExpenses: the on-chain total only. Rows need the daemon, so they are reported unavailable. */
export function getExpenses(job: JobSnapshot | null): ExpenseFacts {
  return { rows: 'unavailable', reason: EXPENSE_REASON, onchainTotalUsdc: job?.exists ? job.onchainExpensesUsdc : null };
}

function advanceOf(job: JobSnapshot): AdvanceFacts {
  if (!job.exists || job.advanceRead === 'unavailable' || job.advance === null) return UNKNOWN_ADVANCE;
  if (!job.advance.drawn) return { ...UNKNOWN_ADVANCE, state: 'none', open: false, rateBps: job.orgRateBps };
  return {
    state: 'drawn',
    open: job.advance.open,
    principalUsdc: job.advance.principalUsdc,
    feeUsdc: job.advance.feeUsdc,
    repaymentUsdc: job.advance.repaymentUsdc,
    rateBps: job.orgRateBps,
  };
}

/** getJob: one job's facts from loadJobSnapshot, under the ref the program uses. */
export function getJob(ref: string, jobId: string, job: JobSnapshot): JobFacts {
  return {
    ref,
    jobId,
    read: 'ok',
    exists: job.exists,
    status: job.status,
    deliverySubmitted: job.exists ? job.deliveryHash !== null : null,
    budget: {
      maxUsdc: job.maxOperatingBudgetUsdc,
      expensesUsdc: job.onchainExpensesUsdc,
      remainingUsdc: job.budgetRemainingUsdc,
      usedBps: job.budgetUsedBps,
    },
    advance: advanceOf(job),
    waterfall: getSettlementSplit(job),
    expenses: getExpenses(job),
  };
}

function unreadJob(ref: string, jobId: string): JobFacts {
  return {
    ref,
    jobId,
    read: 'unavailable',
    exists: null,
    status: null,
    deliverySubmitted: null,
    budget: { maxUsdc: null, expensesUsdc: null, remainingUsdc: null, usedBps: null },
    advance: UNKNOWN_ADVANCE,
    waterfall: { escrowUsdc: null, repaymentUsdc: null, operatorNetUsdc: null, settled: false, unavailable: true, terminal: null },
    expenses: getExpenses(null),
  };
}

const atomic = (value: string | null | undefined): bigint | null =>
  typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : null;

/** getPool and getGovernance together: the Float page's figures plus the on-chain controls. */
export function getPool(views: FloatViews | null, governance: GovernanceSnapshot | null): PoolFacts {
  const gov = governance?.status === 'ok' ? governance : null;
  const paused = gov ? gov.pool.paused || gov.vault.paused : null;
  const writtenOff = atomic(gov?.pool.totalWrittenOff);
  const utilization = views ? views.utilizationBps : null;
  const assets = atomic(views?.totalAssetsUsdc);
  const outstanding = atomic(views?.totalOutstandingUsdc);
  // The contract's own test (FloatPool.sol): outstanding * 10_000 <= cap * assets, on raw balances.
  // Rounded basis points can read 8000 while the pool is just over the cap.
  const underCap = assets === null || outstanding === null ? null : outstanding * 10_000n <= BigInt(UTILIZATION_CAP_BPS) * assets;
  return {
    ref: POOL_REF,
    read: views ? 'ok' : 'unavailable',
    blockNumber: views?.blockNumber ?? null,
    totalAssetsUsdc: views?.totalAssetsUsdc ?? null,
    totalOutstandingUsdc: views?.totalOutstandingUsdc ?? null,
    availableLiquidityUsdc: views?.availableLiquidityUsdc ?? null,
    reserveUsdc: views?.reserveUsdc ?? null,
    utilizationBps: utilization,
    utilizationCapBps: UTILIZATION_CAP_BPS,
    governanceRead: gov ? 'ok' : 'unavailable',
    paused,
    maxAdvanceUsdc: gov?.pool.maxAdvance ?? null,
    writtenOffUsdc: gov?.pool.totalWrittenOff ?? null,
    checks: {
      notPaused: paused === null ? 'unknown' : paused ? 'fail' : 'pass',
      underUtilizationCap: underCap === null ? 'unknown' : underCap ? 'pass' : 'fail',
      noLosses: writtenOff === null ? 'unknown' : writtenOff === 0n ? 'pass' : 'fail',
    },
  };
}

/** A failed read, or one still running at the deadline, becomes null: shown as unknown, never zero. */
function settle<T>(promise: Promise<T>, deadlineMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), deadlineMs);
  });
  const read = promise.then((value) => value, () => null);
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** Runs every Query tool the request needs. Job ids are de-duplicated and capped, in order. */
export async function buildAskFacts(jobIds: readonly string[], loaders: AskLoaders, deadlineMs = 8_000): Promise<AskFacts> {
  const ids = [...new Set(jobIds)].slice(0, MAX_JOBS);
  const [snapshots, views, governance] = await Promise.all([
    Promise.all(ids.map((id) => settle(loaders.job(id), deadlineMs))),
    settle(loaders.poolViews(), deadlineMs),
    settle(loaders.governance(), deadlineMs),
  ]);
  return {
    network: 'arc-testnet',
    jobs: ids.map((id, index) => {
      const ref = JOB_REFS[index]!;
      const snapshot = snapshots[index];
      return snapshot ? getJob(ref, id, snapshot) : unreadJob(ref, id);
    }),
    pool: getPool(views, governance),
    observedAt: new Date().toISOString(),
  };
}

// ---------------- what the model may see ----------------

export interface ModelJob {
  ref: string;
  found: 'yes' | 'no' | 'unknown';
  status: string;
  advance: AdvanceFacts['state'];
  settlement: 'settled' | 'projection' | 'ended without payout' | 'unknown';
  budget: 'unused' | 'partly used' | 'fully used' | 'unknown';
}

export interface ModelFacts {
  network: 'testnet';
  jobs: ModelJob[];
  pool: { ref: string; read: PoolFacts['read'] } & PoolFacts['checks'];
}

function budgetWord(bps: number | null): ModelJob['budget'] {
  if (bps === null) return 'unknown';
  if (bps <= 0) return 'unused';
  return bps >= 10_000 ? 'fully used' : 'partly used';
}

function settlementWord(job: JobFacts): ModelJob['settlement'] {
  if (job.waterfall.terminal) return 'ended without payout';
  if (job.waterfall.unavailable) return 'unknown';
  return job.waterfall.settled ? 'settled' : 'projection';
}

/** Refs and words only: no figures, no addresses, no job ids, no hashes. */
export function modelView(facts: AskFacts): ModelFacts {
  return {
    network: 'testnet',
    jobs: facts.jobs.map((job) => ({
      ref: job.ref,
      found: job.exists === null ? 'unknown' : job.exists ? 'yes' : 'no',
      status: job.status ?? 'unknown',
      advance: job.advance.state,
      settlement: settlementWord(job),
      budget: budgetWord(job.budget.usedBps),
    })),
    pool: { ref: facts.pool.ref, read: facts.pool.read, ...facts.pool.checks },
  };
}
