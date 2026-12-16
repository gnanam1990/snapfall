/**
 * The routes a customer's wallet and the bridge depend on must serve THIS build's network.
 *
 * /api/chain/config and the two CCTP proxies used to import deployments/arc-testnet.json directly,
 * so a mainnet build (www.snapfall.lol) served chain 5042002, the testnet JobVault and sandbox Iris
 * to its pay and acceptance pages. These tests call the real route handlers under each value of
 * SNAPFALL_NETWORK, with fetch stubbed so nothing leaves the machine.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { deploymentFor, type NetworkName } from './network';
import { CCTP, cctpEnvFor } from './cctp';
import { GET as configGET } from '../app/api/chain/config/route';
import { GET as feeGET } from '../app/api/cctp/fee/route';
import { GET as messageGET } from '../app/api/cctp/message/route';

const NETWORKS: NetworkName[] = ['arc-testnet', 'arc-mainnet'];
const ADDRESS_ENVS = ['SNAPFALL_NETWORK', 'SNAPFALL_JOB_VAULT_ADDRESS', 'ARC_USDC_ADDRESS'] as const;
const TX = `0x${'ab'.repeat(32)}`;

/** Runs fn with these env values (undefined unsets), restoring the previous ones afterwards. */
async function withEnv(values: Partial<Record<(typeof ADDRESS_ENVS)[number], string | undefined>>, fn: () => Promise<void>) {
  const saved = Object.fromEntries(ADDRESS_ENVS.map((k) => [k, process.env[k]]));
  try {
    for (const k of ADDRESS_ENVS) {
      const v = k in values ? values[k] : undefined;
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fn();
  } finally {
    for (const k of ADDRESS_ENVS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

/** Replaces fetch for one call, recording the URLs a route asked for. */
async function withFetch(answer: (url: string) => Response, fn: (urls: string[]) => Promise<void>) {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    urls.push(url);
    return answer(url);
  }) as typeof fetch;
  try {
    await fn(urls);
  } finally {
    globalThis.fetch = original;
  }
}

for (const name of NETWORKS) {
  const d = deploymentFor(name);

  test(`/api/chain/config serves the ${name} chain, vault, USDC and explorer`, async () => {
    await withEnv({ SNAPFALL_NETWORK: name }, async () => {
      const body = (await (await configGET()).json()) as Record<string, unknown>;
      assert.deepEqual(body, {
        chainId: d.network.chainId,
        jobVault: d.contracts.jobVault.address,
        usdc: d.contracts.usdc.address,
        explorerUrl: d.network.explorerUrl,
      });
    });
  });

  test(`/api/chain/config on ${name} still honours the vault and USDC overrides, and ignores blank ones`, async () => {
    const vault = '0x1234567890123456789012345678901234567890';
    const usdc = '0x0987654321098765432109876543210987654321';
    await withEnv({ SNAPFALL_NETWORK: name, SNAPFALL_JOB_VAULT_ADDRESS: vault, ARC_USDC_ADDRESS: usdc }, async () => {
      const body = (await (await configGET()).json()) as { jobVault: string; usdc: string; chainId: number };
      assert.equal(body.jobVault, vault);
      assert.equal(body.usdc, usdc);
      assert.equal(body.chainId, d.network.chainId);
    });
    await withEnv({ SNAPFALL_NETWORK: name, SNAPFALL_JOB_VAULT_ADDRESS: '  ' }, async () => {
      const body = (await (await configGET()).json()) as { jobVault: string };
      assert.equal(body.jobVault, d.contracts.jobVault.address);
    });
  });

  test(`the CCTP routes on ${name} call that network's Iris host with its own source and Arc domain`, async () => {
    const env = cctpEnvFor(name)!;
    assert.ok(env, `${name} has CCTP settings`);
    assert.equal(env, CCTP[d.network.chainId]);
    const source = env.sources[0]!.domain;
    await withEnv({ SNAPFALL_NETWORK: name }, async () => {
      await withFetch(() => new Response('{"ok":true}', { status: 200 }), async (urls) => {
        const fee = await feeGET(new Request(`http://localhost/api/cctp/fee?source=${source}`));
        assert.equal(fee.status, 200);
        const message = await messageGET(new Request(`http://localhost/api/cctp/message?source=${source}&tx=${TX}`));
        assert.equal(message.status, 200);
        assert.deepEqual(urls, [
          `${env.irisBase}/v2/burn/USDC/fees/${source}/${env.arcDomain}`,
          `${env.irisBase}/v2/messages/${source}?transactionHash=${TX}`,
        ]);
      });
    });
  });
}

test('mainnet and testnet resolve to different chains, vaults and Iris hosts', () => {
  const t = deploymentFor('arc-testnet');
  const m = deploymentFor('arc-mainnet');
  assert.equal(t.network.chainId, 5042002);
  assert.equal(m.network.chainId, 5042);
  assert.notEqual(t.contracts.jobVault.address?.toLowerCase(), m.contracts.jobVault.address?.toLowerCase());
  assert.equal(cctpEnvFor('arc-testnet')!.irisBase, 'https://iris-api-sandbox.circle.com');
  assert.equal(cctpEnvFor('arc-mainnet')!.irisBase, 'https://iris-api.circle.com');
});

test('a CCTP route refuses a source domain that is not listed for this network, without calling out', async () => {
  // Base Sepolia (testnet) and Base (mainnet) share domain 6, so use one listed on neither.
  await withEnv({ SNAPFALL_NETWORK: 'arc-mainnet' }, async () => {
    await withFetch(() => new Response('{}'), async (urls) => {
      assert.equal((await feeGET(new Request('http://localhost/api/cctp/fee?source=3'))).status, 400);
      assert.equal((await messageGET(new Request(`http://localhost/api/cctp/message?source=3&tx=${TX}`))).status, 400);
      assert.equal(urls.length, 0);
    });
  });
});

test('no app route imports a fixed deployment record; they go through lib/network', () => {
  const appDir = path.join(__dirname, '..', 'app');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry) && /from\s+['"][^'"]*deployments\/arc-(testnet|mainnet)\.json['"]/.test(readFileSync(full, 'utf8'))) {
        offenders.push(path.relative(appDir, full));
      }
    }
  };
  walk(appDir);
  assert.deepEqual(offenders, []);
});
