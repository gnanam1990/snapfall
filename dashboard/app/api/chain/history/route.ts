/**
 * GET /api/chain/history — jobs, activity and totals decoded from the deployment's own event logs
 * (lib/chainHistory, kept current by lib/historyStore). Public: everything in it is already public
 * on chain, and every entry carries the transaction hash that proves it.
 *
 * Refreshes at most once per FRESH_MS however many dashboards are open, and a failed refresh
 * serves the last good history marked stale rather than nothing. After a failed refresh no new one
 * starts for FAIL_BACKOFF_MS: a cold mainnet scan is a few hundred RPC calls on the operator's
 * private endpoint, and an anonymous caller must not be able to restart it on every request.
 */

import { explorerApiFor } from '@/lib/chainHistory';
import { createRPCTransport } from '@/lib/floatChain';
import { HistoryStore } from '@/lib/historyStore';
import { chainNetwork, clientSafeError, requireAddress } from '@/lib/network';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// The first read on a cold function scans the deployment's logs over the RPC in 10k-block chunks,
// eight at a time (about 9s for the two million blocks since the v2 mainnet deploy, through a
// private RPC); later reads are incremental from the cache.
export const maxDuration = 60;

const FRESH_MS = 15_000;
const FAIL_BACKOFF_MS = 60_000;
let store: HistoryStore | null = null;
let refreshedAt = 0;
let failedAt = 0;
let lastError: unknown = null;
let inflight: Promise<void> | null = null;

function getStore(): HistoryStore {
  if (store) return store;
  const net = chainNetwork();
  store = new HistoryStore({
    network: net.network,
    explorerUrl: net.explorerUrl,
    explorerApi: explorerApiFor(net.network),
    addresses: [requireAddress('jobVault'), requireAddress('floatPool')],
    startBlock: net.startBlock,
    rpc: createRPCTransport(net.rpcUrl),
  });
  return store;
}

export async function GET(): Promise<Response> {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  let s: HistoryStore;
  try {
    s = getStore();
  } catch (error) {
    const message = clientSafeError(error, 'chain history is not configured');
    return new Response(JSON.stringify({ error: { code: 'HISTORY_UNAVAILABLE', message } }), { status: 500, headers });
  }
  const now = Date.now();
  const due = now - refreshedAt > FRESH_MS && now - failedAt > FAIL_BACKOFF_MS;
  if (inflight || due) {
    inflight ??= s
      .refresh(AbortSignal.timeout(30_000))
      .then(
        () => {
          refreshedAt = Date.now();
          lastError = null;
        },
        (error: unknown) => {
          failedAt = Date.now();
          lastError = error;
        },
      )
      .finally(() => {
        inflight = null;
      });
    await inflight;
  }
  if (!lastError && s.loaded) return new Response(JSON.stringify({ ...s.snapshot(), stale: false }), { headers });
  const message = clientSafeError(lastError, 'could not read the chain history');
  if (s.loaded) {
    return new Response(JSON.stringify({ ...s.snapshot(), stale: true, error: message }), { headers });
  }
  return new Response(JSON.stringify({ error: { code: 'HISTORY_UNAVAILABLE', message } }), { status: 502, headers });
}
