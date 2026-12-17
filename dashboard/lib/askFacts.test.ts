import assert from 'node:assert/strict';
import test from 'node:test';
import { loadJobSnapshot, type JobSnapshot } from './jobChain';
import type { FloatViews, RPCTransport } from './floatChain';
import type { GovernanceControls } from './governanceChain';
import { formatUsdcExact } from './format';
import {
  buildAskFacts,
  getExpenses,
  getJob,
  getPool,
  getSettlementSplit,
  modelView,
  POOL_REF,
  UTILIZATION_CAP_BPS,
} from './ask/facts';

/*
 * The Query tools behind "Ask Snapfall". Each is a thin call into the dashboard's own chain readers,
 * so these tests pin that an answer shows the same figures the job page and the Float page show.
 */

const JOB_VAULT = '0x449A7308A10312b9bb0E21B62064a8080eb10bD1';
const FLOAT_POOL = '0x4780C2E47a7eE3f9F88Bd83aace58fb32c4586bE';
// A testnet job from docs/spine-runs/2026-11-16-first-pass.md.
const JOB_ID = '0x23b5bb2bfd63c7b4299b68e4af82139de720294f3d74810d0e43af1fdb96abed';
const CUSTOMER = '0x1111111111111111111111111111111111111111';
const OPERATOR = '0x2222222222222222222222222222222222222222';

const config = {
  chainId: 5042002,
  rpcUrl: 'http://127.0.0.1:0',
  jobVaultAddress: JOB_VAULT,
  floatPoolAddress: FLOAT_POOL,
  explorerUrl: 'https://testnet.arcscan.app',
};

const word = (v: bigint | number) => BigInt(v).toString(16).padStart(64, '0');
const addr = (a: string) => a.replace(/^0x/, '').toLowerCase().padStart(64, '0');

/** A fake Arc RPC for one job: 1.00 USDC escrow, a 0.60 advance with a 0.012 fee, Accepted. */
function fakeRpc(opts: { advanceFails?: boolean; status?: number; customer?: string } = {}): RPCTransport {
  return (async (method: string, params: unknown[]) => {
    if (method === 'eth_chainId') return '0x' + (5042002).toString(16);
    const call = params[0] as { data: string };
    if (call.data.startsWith('0x38ed7cfc')) {
      return (
        '0x' +
        addr(opts.customer ?? CUSTOMER) +
        addr(OPERATOR) +
        word(1_000_000n) +
        word(400_000n) +
        word(100_000n) +
        'cd'.repeat(32) +
        'ee'.repeat(32) +
        word(1_800_000_000n) +
        word(opts.status ?? 4)
      );
    }
    if (call.data.startsWith('0x37367c9f')) {
      if (opts.advanceFails) throw new Error('timeout');
      return '0x' + word(600_000n) + word(12_000n) + word(0);
    }
    if (call.data.startsWith('0x95790ee5')) return '0x' + word(6500);
    throw new Error(`unexpected call ${call.data.slice(0, 10)}`);
  }) as RPCTransport;
}

const views = (over: Partial<FloatViews> = {}): FloatViews => ({
  chainId: 5042002,
  headBlock: 100n,
  blockNumber: 100,
  poolAddress: FLOAT_POOL,
  explorerUrl: 'https://testnet.arcscan.app',
  totalAssetsUsdc: '10000000',
  totalOutstandingUsdc: '650000',
  availableLiquidityUsdc: '9350000',
  utilizationBps: 650,
  reserveUsdc: '0',
  treasuryUsdc: null,
  orgAddress: null,
  orgRateBps: null,
  acceptedJobs: null,
  writtenOffJobs: null,
  ...over,
});

const governance = (over: Partial<GovernanceControls['pool']> = {}): GovernanceControls => ({
  status: 'ok',
  chainId: 5042002,
  blockNumber: 100,
  observedAt: '2026-12-17T00:00:00.000Z',
  pool: {
    paused: false,
    admin: OPERATOR,
    maxTotalExposure: '50000000',
    maxAdvance: '10000000',
    totalOutstanding: '650000',
    totalWrittenOff: '0',
    pendingAdmin: null,
    ...over,
  },
  vault: { paused: false, admin: OPERATOR, maxJobPayment: '100000000', pendingAdmin: null },
  lossBudget: { ceiling: '50000000', outstanding: '650000', writtenOff: '0', remaining: '49350000' },
  pendingCapRaise: null,
  operatorAllowlist: { status: 'unavailable', reason: 'not read' },
});

async function snapshot(opts: Parameters<typeof fakeRpc>[0] = {}): Promise<JobSnapshot> {
  return loadJobSnapshot(config, JOB_ID, fakeRpc(opts));
}

test('getSettlementSplit hands the waterfall the same props the job page does', async () => {
  const snap = await snapshot();
  const split = getSettlementSplit(snap);
  // app/jobs/[jobId]/page.tsx passes these exact values to <SettlementWaterfall>.
  assert.deepEqual(split, {
    escrowUsdc: snap.customerPaymentUsdc,
    repaymentUsdc: snap.advance!.repaymentUsdc,
    operatorNetUsdc: snap.operatorNetUsdc,
    settled: true,
    unavailable: false,
    terminal: null,
  });
  assert.equal(formatUsdcExact(split.repaymentUsdc), '0.612');
  assert.equal(formatUsdcExact(split.operatorNetUsdc), '0.388');
});

test('getJob keeps the figures the job page shows, and the ref the program uses', async () => {
  const snap = await snapshot();
  const job = getJob('J1', JOB_ID, snap);
  assert.equal(job.ref, 'J1');
  assert.equal(job.read, 'ok');
  assert.equal(job.exists, true);
  assert.equal(job.status, 'Accepted');
  assert.equal(job.budget.usedBps, snap.budgetUsedBps);
  assert.equal(job.budget.expensesUsdc, snap.onchainExpensesUsdc);
  assert.equal(job.budget.remainingUsdc, snap.budgetRemainingUsdc);
  assert.equal(job.budget.maxUsdc, snap.maxOperatingBudgetUsdc);
  assert.deepEqual(job.advance, {
    state: 'drawn',
    open: false,
    principalUsdc: '600000',
    feeUsdc: '12000',
    repaymentUsdc: '612000',
    rateBps: 6500,
  });
});

test('an advance that cannot be read is unknown, never zero', async () => {
  const job = getJob('J1', JOB_ID, await snapshot({ advanceFails: true }));
  assert.equal(job.advance.state, 'unknown');
  assert.equal(job.advance.principalUsdc, null);
  assert.equal(job.advance.repaymentUsdc, null);
  assert.equal(job.waterfall.unavailable, true);
  assert.equal(job.waterfall.operatorNetUsdc, null);
  assert.equal(job.waterfall.repaymentUsdc, null);
});

test('a Refunded job draws no split', async () => {
  const job = getJob('J1', JOB_ID, await snapshot({ status: 5 }));
  assert.equal(job.waterfall.terminal, 'Refunded');
});

test('a job the vault never saw is reported as not found, with no figures', async () => {
  const job = getJob('J1', JOB_ID, await snapshot({ customer: '0x0000000000000000000000000000000000000000' }));
  assert.equal(job.exists, false);
  assert.equal(job.waterfall.escrowUsdc, null);
  assert.equal(job.advance.state, 'unknown');
});

test('getExpenses reports per-row expenses as unavailable and keeps the on-chain total', async () => {
  const snap = await snapshot();
  const expenses = getExpenses(snap);
  assert.equal(expenses.rows, 'unavailable');
  assert.equal(expenses.onchainTotalUsdc, snap.onchainExpensesUsdc);
  assert.match(expenses.reason, /daemon/);
});

test('getPool keeps the Float page figures and checks them against the contract cap', () => {
  const pool = getPool(views(), governance());
  assert.equal(pool.ref, POOL_REF);
  assert.equal(pool.read, 'ok');
  assert.equal(pool.totalAssetsUsdc, '10000000');
  assert.equal(pool.totalOutstandingUsdc, '650000');
  assert.equal(pool.utilizationBps, 650);
  assert.equal(pool.utilizationCapBps, UTILIZATION_CAP_BPS);
  assert.equal(UTILIZATION_CAP_BPS, 8000, 'FloatPool.sol UTILIZATION_CAP_BPS');
  assert.deepEqual(pool.checks, { notPaused: 'pass', underUtilizationCap: 'pass', noLosses: 'pass' });
});

test('getPool fails each check on its own evidence', () => {
  const pool = getPool(views({ totalOutstandingUsdc: '8200000', utilizationBps: 8200 }), governance({ paused: true, totalWrittenOff: '5' }));
  assert.deepEqual(pool.checks, { notPaused: 'fail', underUtilizationCap: 'fail', noLosses: 'fail' });
});

test('getPool marks checks unknown when a read failed, never as passing', () => {
  const pool = getPool(null, null);
  assert.equal(pool.read, 'unavailable');
  assert.equal(pool.totalAssetsUsdc, null);
  assert.deepEqual(pool.checks, { notPaused: 'unknown', underUtilizationCap: 'unknown', noLosses: 'unknown' });
});

test('buildAskFacts gives each job a ref in order and degrades a failed read instead of throwing', async () => {
  const other = '0x' + 'ab'.repeat(32);
  const facts = await buildAskFacts([JOB_ID, other, JOB_ID], {
    job: async (id) => {
      if (id === other) throw new Error('rpc down');
      return snapshot();
    },
    poolViews: async () => views(),
    governance: async () => {
      throw new Error('rpc down');
    },
  });
  assert.deepEqual(
    facts.jobs.map((j) => [j.ref, j.jobId, j.read]),
    [
      ['J1', JOB_ID, 'ok'],
      ['J2', other, 'unavailable'],
    ],
  );
  assert.equal(facts.jobs[1]!.advance.state, 'unknown');
  assert.equal(facts.pool.read, 'ok');
  assert.equal(facts.pool.checks.notPaused, 'unknown');
});

test('modelView sends no figures, addresses or job ids to the model', async () => {
  const facts = await buildAskFacts([JOB_ID], {
    job: async () => snapshot(),
    poolViews: async () => views(),
    governance: async () => governance(),
  });
  const view = modelView(facts);
  const text = JSON.stringify(view);
  assert.doesNotMatch(text, /0x/i);
  assert.doesNotMatch(text.replace(/"J[1-3]"/g, '""'), /\d/, 'no digits beyond refs: figures stay with the host');
  assert.deepEqual(view.jobs[0], {
    ref: 'J1',
    found: 'yes',
    status: 'Accepted',
    advance: 'drawn',
    settlement: 'settled',
    budget: 'partly used',
  });
  assert.deepEqual(view.pool, { ref: 'POOL', read: 'ok', notPaused: 'pass', underUtilizationCap: 'pass', noLosses: 'pass' });
});

test('the utilisation check uses raw balances like the contract, not rounded basis points', () => {
  // 8000 / 9999 is just over 80%, but floors to 8000 bps.
  const pool = getPool(views({ totalAssetsUsdc: '9999', totalOutstandingUsdc: '8000', utilizationBps: 8000 }), governance());
  assert.equal(pool.checks.underUtilizationCap, 'fail');
  const exact = getPool(views({ totalAssetsUsdc: '10000', totalOutstandingUsdc: '8000', utilizationBps: 8000 }), governance());
  assert.equal(exact.checks.underUtilizationCap, 'pass');
});
