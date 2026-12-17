/** POST /api/ask — "Ask Snapfall", the OpenUI business view. Public and read-only.
 *
 *  The question picks the screen; the dashboard's own chain readers compute every figure on it.
 *  Without THESYS_API_KEY and MODEL_NAME it runs in replay mode (code-built screens, no model).
 *  It never uses the owner API: lib/ask/handler.ts has the whole contract. */

import { createRPCTransport, loadFloatViews } from '@/lib/floatChain';
import { loadGovernance } from '@/lib/governanceChain';
import { loadJobSnapshot } from '@/lib/jobChain';
import { chainNetwork, networkName, requireAddress } from '@/lib/network';
import type { AskLoaders } from '@/lib/ask/facts';
import { handleAsk, rateLimiter } from '@/lib/ask/handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const QUESTIONS_PER_MINUTE = 12;
const GOVERNANCE_READ_BUDGET_MS = 3_000;

const allow = rateLimiter(QUESTIONS_PER_MINUTE);

/** Each loader resolves the network and addresses when it runs, so a failure stays in its block. */
function loaders(): AskLoaders {
  const rpcFor = () => {
    const net = chainNetwork();
    return { net, rpc: createRPCTransport(net.rpcUrl) };
  };
  return {
    job: async (jobId) => {
      const { net, rpc } = rpcFor();
      return loadJobSnapshot(
        {
          chainId: net.chainId,
          rpcUrl: net.rpcUrl,
          jobVaultAddress: requireAddress('jobVault'),
          floatPoolAddress: requireAddress('floatPool'),
          explorerUrl: net.explorerUrl,
        },
        jobId,
        rpc,
      );
    },
    // The same immediate views /api/float serves, without the history scan.
    poolViews: async () => {
      const { net, rpc } = rpcFor();
      return loadFloatViews(
        {
          chainId: net.chainId,
          rpcUrl: net.rpcUrl,
          poolAddress: requireAddress('floatPool'),
          explorerUrl: net.explorerUrl,
          startBlock: net.startBlock,
          usdcAddress: requireAddress('usdc'),
        },
        rpc,
      );
    },
    // The capital controls only; no operator log scan.
    governance: async () => {
      const { net, rpc } = rpcFor();
      return loadGovernance(
        {
          chainId: net.chainId,
          floatPoolAddress: requireAddress('floatPool'),
          jobVaultAddress: requireAddress('jobVault'),
          capReadBudgetMs: GOVERNANCE_READ_BUDGET_MS,
        },
        rpc,
      );
    },
  };
}

export async function POST(req: Request): Promise<Response> {
  return handleAsk(req, { network: networkName(), loaders: loaders(), env: process.env, allow });
}
