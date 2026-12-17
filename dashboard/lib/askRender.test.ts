import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Renderer } from '@openuidev/react-lang';
import { getPool, type AskFacts, type JobFacts } from './ask/facts';
import { fallbackProgram } from './ask/program';
import { AskFactsContext, actionTarget, askLibrary } from './ask/library';

/*
 * Replay end to end, in the renderer: a code-built program renders the real components with the
 * host's figures, an unreadable advance renders as unknown, and actions can only navigate.
 */

const JOB_ID = '0x23b5bb2bfd63c7b4299b68e4af82139de720294f3d74810d0e43af1fdb96abed';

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
  expenses: { rows: 'unavailable', reason: 'Per-expense rows come from the operator daemon.', onchainTotalUsdc: '100000' },
};

const facts = (j: JobFacts = job): AskFacts => ({
  network: 'arc-testnet',
  jobs: [j],
  pool: getPool(null, null),
  observedAt: '2026-12-17T00:00:00.000Z',
});

function render(program: string, f: AskFacts): string {
  return renderToStaticMarkup(
    createElement(AskFactsContext.Provider, { value: f }, createElement(Renderer, { response: program, library: askLibrary, isStreaming: false })),
  );
}

test('the replay waterfall renders the host figures through the existing SettlementWaterfall', () => {
  const html = render(fallbackProgram('waterfall', facts()), facts());
  assert.match(html, /Repayment waterfall/);
  assert.match(html, /repaid to the pool, first/);
  assert.match(html, /0\.612 USDC/);
  assert.match(html, /0\.388 USDC/);
  assert.match(html, /Owed to the pool/);
});

test('an advance that could not be read renders as unknown, not as zero', () => {
  const unread: JobFacts = {
    ...job,
    advance: { state: 'unknown', open: null, principalUsdc: null, feeUsdc: null, repaymentUsdc: null, rateBps: null },
    waterfall: { ...job.waterfall, repaymentUsdc: null, operatorNetUsdc: null, unavailable: true, settled: false },
  };
  const html = render(fallbackProgram('advance', facts(unread)), facts(unread));
  assert.match(html, /unknown/i);
  assert.doesNotMatch(html, /no advance drawn/i);
  assert.doesNotMatch(html, />0\.00 USDC/);
});

test('the pool screen says unknown when the pool could not be read', () => {
  const html = render(fallbackProgram('pool', facts()), facts());
  assert.match(html, /Is the pool healthy\?/);
  assert.match(html, /unknown/i);
});

test('the expense table never invents rows it cannot read', () => {
  const html = render(fallbackProgram('expenses', facts()), facts());
  assert.match(html, /0\.10 USDC/);
  assert.match(html, /operator daemon/);
});

test('actions only navigate to existing read-only pages', () => {
  const f = facts();
  assert.equal(actionTarget({ type: 'OpenJob', params: { jobRef: 'J1' } }, f), `/jobs/${JOB_ID}`);
  assert.equal(actionTarget({ type: 'OpenFloat', params: { poolRef: 'POOL' } }, f), '/float');
  assert.equal(actionTarget({ type: 'OpenJob', params: { jobRef: 'J9' } }, f), null);
  assert.equal(actionTarget({ type: 'ToAssistant', params: { message: 'pay' } }, f), null);
  assert.equal(actionTarget({ type: 'OpenUrl', params: { url: 'https://example.com' } }, f), null);
});
