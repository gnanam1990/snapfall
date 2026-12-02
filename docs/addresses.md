# Deployment & settlement proof — Arc testnet

Every number on this page was read back from chain, not copied from a deploy log or a
submission doc. Where this page and `CP2-SUBMISSION.md` could disagree, they were checked
against the chain and agree; the chain is the authority regardless.

**Network:** Arc Public Testnet, chain ID **5042002**
**Deployed:** 23 Jul 2026 — blocks 53,268,443–53,268,445
**Deployer / operator:** `0x99B723eD097721036C08dd9DEe307286Df3A792D`
**Explorer:** [testnet.arcscan.app](https://testnet.arcscan.app)
**Status:** unaudited hackathon code. One operator. Nothing here should hold value.

> **Verify by block, not by transaction hash.** As of 3 Sep 2026 the public RPC no longer
> serves transactions or receipts by hash — `eth_getTransactionByHash` and
> `eth_getTransactionReceipt` return `null` for every hash on this page. The tx-hash index is
> pruned; the chain is not. Blocks and logs are still served in full. ArcScan separately has a
> documented, unresolved outage on transaction-hash lookups (*"Something went wrong…"*), so the
> tx links here may not render either.
>
> **The hashes below remain the record of what happened. They are no longer the way to check
> it.** Every claim carries a by-block command that works against the public RPC today, and the
> block numbers are the primary key. If you hold an archive endpoint, the hashes still resolve
> there — export it as `$ARCHIVE` and the by-hash commands work unchanged.

## Setup

Set these once; every command on the page uses them.

```bash
export ARC=https://rpc.testnet.arc.network
export JOBVAULT=0xF3830D7C3B8ca873bB0b277c0e179999e3d52681
export FLOATPOOL=0xde9F58A997Cf7A3258D09A797Eb5546877dc86E5
export AUDITANCHOR=0x7CDBF8a6D33d4c4C55fb94447E7E90905b3672c6
export USDC=0x3600000000000000000000000000000000000000
export OPERATOR=0x99B723eD097721036C08dd9DEe307286Df3A792D
export JOB=0x736e617066616c6c2d6a6f622d30303400000000000000000000000000000000  # job-004 vault id

# Block numbers are the primary key now — see the note above. Hex, because eth_getLogs takes hex.
export B_DEPLOY=0x32ccfdb        # 53,268,443 — AuditAnchor + JobVault creation
export B_DEPLOY2=0x32ccfdd       # 53,268,445 — FloatPool creation
export B_RATE55=0x32d257c        # 53,290,364 — job-003 settlement, rate -> 5500
export B_START=0x3320ab9         # 53,611,193 — job-004 start-work
export B_EXPENSE=0x3320b54       # 53,611,348 — job-004 record-expense
export B_DELIVER=0x3320c01       # 53,611,521 — job-004 submit-delivery
export B_SETTLE=0x33212d8        # 53,613,272 — job-004 accept + settle (the waterfall, §4)
export B_AUTO=0x3528202          # 55,738,882 — first automated settlement (§7)

# Optional: an archive endpoint, if you have one. Only needed for by-hash lookups.
export ARCHIVE=...
```

Read logs at a block like this — the form used throughout this page:

```bash
cast rpc eth_getLogs "{\"fromBlock\":\"$B_SETTLE\",\"toBlock\":\"$B_SETTLE\"}" --rpc-url $ARC
```

**Pace these calls.** Arc's public RPC rate-limits and will interrupt a tight loop with
`-32011 request limit reached`. A second or two between calls is enough.

## 1. Arc testnet resources

| Resource | Value |
|---|---|
| RPC | `https://rpc.testnet.arc.network` |
| Explorer | `https://testnet.arcscan.app` (secondary — see the note above) |
| USDC | `0x3600000000000000000000000000000000000000` |

USDC is the **gas token** on Arc, and it carries **two decimal surfaces on one balance**:
the native/gas balance is **18-decimal**, while the ERC-20 `decimals()` view is **6**.

```bash
cast call $USDC "symbol()(string)"  --rpc-url $ARC   # "USDC"
cast call $USDC "decimals()(uint8)" --rpc-url $ARC   # 6  (the ERC-20 surface; native gas is 18dp)
```

The practical consequence, and the reason this page decodes only the 6-decimal logs:
**every USDC transfer emits its `Transfer` event twice** — once on the 18-decimal native
surface and once on the 6-decimal ERC-20 surface. A reader scanning a receipt will see each
movement duplicated. That is expected, not a double-spend. In the settlement transaction
(§4) the pool repayment appears at log index 11 (18dp) *and* 12 (6dp), and the operator
payout at 14 (18dp) *and* 15 (6dp).

## 2. Deployment

> **Predates the operator allowlist (Nov 2026), and has no pause.** Any address can borrow from
> this FloatPool and leave the LPs the write-off, bounded only by its percentage caps. Withdraw
> LP capital and put no more in. See
> [MAINNET.md, "Live pools deployed before the operator allowlist"](MAINNET.md#live-pools-deployed-before-the-operator-allowlist).

All three contracts were deployed by the operator key at 25 gwei. Addresses, creation
transactions, blocks, and gas are read from the receipts — not from the deploy script's
stdout.

| Contract | Address | Deploy tx | Block | Gas | Cost (USDC, 18dp) |
|---|---|---|---:|---:|---:|
| AuditAnchor | [`0x7CDBF8a6…3672c6`](https://testnet.arcscan.app/address/0x7CDBF8a6D33d4c4C55fb94447E7E90905b3672c6) | `0x7476b097…8ce480d` | 53,268,443 | 238,998 | 0.005974950000000000 |
| JobVault | [`0xF3830D7C…3d52681`](https://testnet.arcscan.app/address/0xF3830D7C3B8ca873bB0b277c0e179999e3d52681) | `0x22af2e11…9a5062c9` | 53,268,443 | 1,361,611 | 0.034040275000000002 |
| FloatPool | [`0xde9F58A9…7dc86E5`](https://testnet.arcscan.app/address/0xde9F58A997Cf7A3258D09A797Eb5546877dc86E5) | `0x26bbe400…a0e03c10e` | 53,268,445 | 1,468,710 | 0.036717750000000000 |

Total deployment cost: **0.077732975 USDC**.

**Confirm code is live at each address** — read it back, don't trust the table:

```bash
cast code $AUDITANCHOR --rpc-url $ARC | wc -c     # non-trivial runtime present
cast code $JOBVAULT    --rpc-url $ARC | wc -c
cast code $FLOATPOOL   --rpc-url $ARC | wc -c
```

**Confirm the deployment blocks are real and carry the creations:**

```bash
cast block $B_DEPLOY  --rpc-url $ARC   # 53,268,443 — AuditAnchor + JobVault
cast block $B_DEPLOY2 --rpc-url $ARC   # 53,268,445 — FloatPool
```

Contract creations emit no logs, so `cast code` above — which returns live runtime bytecode at
each address — is the by-block proof that these deployments happened and stuck. The gas and
cost columns come from the creation receipts, which need an archive endpoint:

```bash
cast receipt 0x7476b09723b8b1e823dbb882b51dd60226643703cc2a96e4ec0a0cd638ce480d --rpc-url $ARCHIVE  # AuditAnchor
cast receipt 0x22af2e113de047d19afd4620d8dc54e5b5a2386d94ae079a04efc3569a5062c9 --rpc-url $ARCHIVE  # JobVault
cast receipt 0x26bbe400e9de3d41b4c7cd18651a71a2c035754906d3e9809dfa4eda0e03c10e --rpc-url $ARCHIVE  # FloatPool
```

Each receipt's `contractAddress` matches the row, `gasUsed` matches the Gas column, and
`effectiveGasPrice` is `25000000000`. Against the public RPC these return `null` — that is the
pruned index, not a missing deployment.

## 3. job-004 lifecycle

One real job carried the full spine on chain: funded, worked, delivered, accepted, settled.
The four state-advancing transactions, with real hashes and measured gas:

| # | Step | Transaction | Block | Gas |
|---|---|---|---:|---:|
| 1 | start-work | `0x751091ef…6b59401` | 53,611,193 | 32,341 |
| 2 | record-expense (0.10) | `0x9b899aaa…ed96bcc21` | 53,611,348 | 54,961 |
| 3 | submit-delivery | `0xc4706096…6eeb5700b` | 53,611,521 | 55,366 |
| 4 | accept + settle | `0x108a8f90…c806ef9de4b` | 53,613,272 | 138,456 |

Each step emitted its JobVault event in the block above. Read them back:

```bash
for B in $B_START $B_EXPENSE $B_DELIVER $B_SETTLE; do
  cast rpc eth_getLogs "{\"fromBlock\":\"$B\",\"toBlock\":\"$B\",\"address\":\"$JOBVAULT\"}" --rpc-url $ARC
  sleep 1   # the public RPC rate-limits a tight loop
done
```

With an archive endpoint the transactions themselves resolve by hash:

```bash
cast receipt 0x751091efb958cfcef8a9f4d4f5ad83909a3b399279bed3f9757c9aeba6b59401 --rpc-url $ARCHIVE  # start-work
cast receipt 0x9b899aaaeaa11677886fe153aefe2624ad005565cb5fa690d0d30bded96bcc21 --rpc-url $ARCHIVE  # record-expense
cast receipt 0xc470609675639c77d1a0803687a538a6cd1ca5e04e4692e2b43a5fa6eeb5700b --rpc-url $ARCHIVE  # submit-delivery
cast receipt 0x108a8f908b368aca286b8011d3dab34fc26c635d32df2689555ffc806ef9de4b --rpc-url $ARCHIVE  # accept + settle
```

The job's terminal on-chain status is `4` (Accepted), and its advance is closed:

```bash
cast call $JOBVAULT "jobStatus(bytes32)(uint8)" $JOB --rpc-url $ARC                 # 4 = Accepted
cast call $FLOATPOOL "openAdvanceOf(bytes32)(uint256,uint256,bool)" $JOB --rpc-url $ARC
#   550000 (0.55 principal)  11000 (0.011 fee)  false (repaid, no longer open)
```

## 4. The waterfall

The only transaction that matters for the credit claim is the settlement,
`0x108a8f908b368aca286b8011d3dab34fc26c635d32df2689555ffc806ef9de4b`. Read its logs:

```bash
cast rpc eth_getLogs "{\"fromBlock\":\"$B_SETTLE\",\"toBlock\":\"$B_SETTLE\"}" --rpc-url $ARC
```

Sixteen logs come back for the block; the settlement's are the ones below. Filter to the
6-decimal surface to see the waterfall on its own:

```bash
cast rpc eth_getLogs "{\"fromBlock\":\"$B_SETTLE\",\"toBlock\":\"$B_SETTLE\",\"address\":\"$USDC\"}" --rpc-url $ARC
```

`./scripts/hardfork-check` asserts this automatically: it reads these logs, checks index 12
pays the pool 561000 and index 15 pays the operator 439000, and fails loudly if the ordering
or the amounts ever move.

Decoding the 6-decimal ERC-20 `Transfer` logs and the `RateChanged` log by index:

| logIndex | Event | Value |
|---:|---|---|
| 10 | `RateChanged` | newRateBps **6000** |
| 12 | `Transfer` → FloatPool | **0.561 USDC** (0.55 principal + 0.011 fee) |
| 15 | `Transfer` → operator | **0.439 USDC** |

**The capital pool is repaid at log index 12. The operator is paid at log index 15. Pool is
lower.** This ordering is **contract control flow, not a convention**: `JobVault.acceptDelivery`
calls `floatPool.repayAdvance(...)` **before** it executes `usdc.safeTransfer(operator, …)`.
The two events cannot be reordered without changing and redeploying the contract, and the
contract is frozen.

A lender reads this transaction and confirms it was made whole *before* the operator took a
cent — **without trusting the operator, and without the explorer.** That is the entire point
of putting the waterfall on chain.

## 5. The rate progression

An org's advance rate is set by its on-chain repayment record, read live from
`FloatPool.advanceRate(org)`:

```bash
cast call $FLOATPOOL "advanceRate(address)(uint16)" $OPERATOR --rpc-url $ARC   # 6500
cast call $FLOATPOOL "acceptedJobs(address)(uint32)" $OPERATOR --rpc-url $ARC  # 3
```

| Rate (bps) | Block | Emitted? |
|---:|---:|---|
| 5000 | — | **No.** The base rate is the pre-tick value (`BASE_BPS`, `acceptedJobs = 0`); `RateChanged` fires only *on* a tick, so 50% is never emitted. |
| 5500 | 53,290,364 | `RateChanged` (job-003 settlement) |
| 6000 | 53,613,272 | `RateChanged` (job-004 settlement, §4) |
| 6500 | 55,738,882 | `RateChanged` (first automated run, §7) |

`RateChanged` topic0 — scan for it directly:

```
0xec739c9af710a6df2b3e3656f38b5d59af57d3022cd5a88ca4516db96a4ca5c7
```

```bash
# each tick is a FloatPool log in its settlement block, carrying the topic0 above
for B in $B_RATE55 $B_SETTLE $B_AUTO; do
  cast rpc eth_getLogs "{\"fromBlock\":\"$B\",\"toBlock\":\"$B\",\"address\":\"$FLOATPOOL\"}" --rpc-url $ARC
  sleep 1
done
#   $B_RATE55 -> 5500   $B_SETTLE -> 6000   $B_AUTO -> 6500
```

The live rate read from `advanceRate` above is **7000**, one tick beyond the table: a fourth
job settled after this page was last written. The progression is the record of what was
proven, not a claim about the pool's current state.

The engine is **deliberately asymmetric** — read the constants from chain, not the source:

```bash
cast call $FLOATPOOL "GROWTH_BPS()(uint16)"  --rpc-url $ARC   # 500   (+5% per accepted job)
cast call $FLOATPOOL "PENALTY_BPS()(uint16)" --rpc-url $ARC   # 1500  (-15% per write-off)
cast call $FLOATPOOL "FLOOR_BPS()(uint16)"   --rpc-url $ARC   # 3000  (floor 30%)
cast call $FLOATPOOL "CAP_BPS()(uint16)"     --rpc-url $ARC   # 8500  (cap 85%)
```

The penalty is three times the reward. A rate that could only rise would not be credit.

## 6. Reconciliation

The settlement balances exactly, to the cent, on chain:

- **Payment 1.000 = pool 0.561 + operator 0.439.** The full escrow leaves JobVault in the
  one transaction; nothing is retained.
- **Fee 0.011 = first-loss reserve 0.0022 + LP yield 0.0088** — the 20 / 80 split.

```bash
cast call $FLOATPOOL "FEE_BPS()(uint16)"         --rpc-url $ARC   # 200   (2% of the 0.55 principal = 0.011)
cast call $FLOATPOOL "RESERVE_CUT_BPS()(uint16)" --rpc-url $ARC   # 2000  (20% of the fee -> reserve)
cast call $FLOATPOOL "reserve()(uint256)"        --rpc-url $ARC   # 5640  (0.00564 cumulative: job-003 0.002 + job-004 0.0022 + first automated run 0.00144)
```

The on-chain `reserve` is cumulative across all three settled jobs (0.00564); job-004's own
contribution is the 0.0022 above, and the first automated run's (§7) is 0.00144.

## 7. A second settlement — automated, on independent LP capital

job-004 (§3–§6) was walked by hand, one `chainops` command at a time, on a pool the operator had
seeded. On 7 Aug 2026 `scripts/spine_run` drove the whole spine end to end and settled a second
job — this time on a pool funded entirely by an independent LP, with the operator holding **zero**
pool shares. Full run: [`docs/spine-runs/2026-08-07-first-automated-settlement.md`](spine-runs/2026-08-07-first-automated-settlement.md).

| | |
|---|---|
| Job id | `0xb02580600dbcb1025b892f6251d3c91f36ff54fb4319df4b046b167c10c20bc8` |
| Settlement tx | `0xc0fb6a8699147cc6381d6d8863c7dadd96d4b43e0299773ff5442574d26c52fc` (block 55,738,882) |
| LP that seeded the pool | `0x27Ff…Eb03` — deposited 3.60, tx `0xe8e1c0…907e7e` |
| Scale | reduced (`price=0.60`) — this does **not** close a PRD-figure done-when clause |

The waterfall, 6-decimal `Transfer` logs by index (each also emitted at the 18dp native index one
lower, 69 and 72):

| logIndex | Event | Value |
|---:|---|---|
| **70** | `Transfer` → FloatPool | **0.3672 USDC** (0.36 principal + 0.0072 fee) |
| **73** | `Transfer` → operator | **0.2328 USDC** |

**The pool is repaid at log index 70; the operator at 73. Pool is lower** — the same control-flow
ordering as §4, on a different job, from an automated run. Reconciliation: escrow 0.60 = pool
0.3672 + operator 0.2328; fee 0.0072 = first-loss reserve 0.00144 + LP yield 0.00576.

What distinguishes this proof from job-004: the advance borrowed **independent LP capital**. The
treasury held no pool shares, so "the business opens on someone else's capital" is literally true
here in a way it was not for the operator-seeded job-004. Two settlements — one hand-driven on
operator liquidity, one automated on independent LP liquidity — is a stronger record than one.

## 8. A second deployment with the mainnet capital controls (12 Nov 2026)

> **Predates the operator allowlist (Nov 2026).** Any address can borrow from this FloatPool and
> leave the LPs the write-off, up to its caps. Put no capital in. To retire it, see
> [MAINNET.md, "Live pools deployed before the operator allowlist"](MAINNET.md#live-pools-deployed-before-the-operator-allowlist).

The contracts above predate the capital controls in `docs/MAINNET.md`. The current source
(`main` at `7fad758`) was deployed separately on Arc Testnet with `script/Deploy.s.sol`,
from the same deployer `0x99B7…792D`. It was deployed with `forge script` directly, not through `daemon/cmd/redeploy-testnet`, so no redeploy-cadence marker was recorded. **No service points at it yet.** The dashboard, daemon
and sidecar still use the deployment above, so every proof on this page is unaffected.

| Contract | Address | Created in block |
| --- | --- | --- |
| AuditAnchor | `0x29861d3969B27ad56d80bBf40EEE1ccce98c9288` | 71,996,904 |
| JobVault | `0xE4Ebf1bfFC11B72BE489209BC17AcFA8EEBaaB1F` | 71,996,909 |
| FloatPool | `0x1022265Ca692fc2D9a80cF823E5AE7371BA13D95` | 71,996,915 |

The deploy broadcast was 7 transactions, all with status 1: the three creations, then
`wireFloatPool` and `wireJobVault` (blocks 71,996,918 and 71,996,922), `setCaps` (71,996,926)
and `setMaxJobPayment` (71,996,930).

Read back from chain afterwards:

- **Wiring, both directions:** `JobVault.floatPool()` returns the FloatPool and `FloatPool.jobVault()` returns the JobVault.
- **Caps:** `maxTotalExposure` 50.00 USDC, `maxAdvance` 10.00 USDC, `maxJobPayment` 25.00 USDC.
- **State:** `totalWrittenOff` 0, neither contract paused, `depositAllowlistEnabled` true.
- **Admin:** both contracts have the deployer as `admin`, and `ADMIN_TRANSFER_DELAY` is 172,800 s (48 h).
- **Fail closed (`eth_call`, nothing sent):** `createJob` for 30 USDC reverts `JobTooLarge`, and a `deposit` from an address not on the allowlist reverts `DepositorNotAllowed`.

```bash
export FP2=0x1022265Ca692fc2D9a80cF823E5AE7371BA13D95 JV2=0xE4Ebf1bfFC11B72BE489209BC17AcFA8EEBaaB1F
cast call $FP2 "jobVault()(address)" --rpc-url $ARC
cast call $JV2 "floatPool()(address)" --rpc-url $ARC
cast call $FP2 "maxTotalExposure()(uint256)" --rpc-url $ARC
cast call $FP2 "maxAdvance()(uint256)" --rpc-url $ARC
cast call $JV2 "maxJobPayment()(uint256)" --rpc-url $ARC
cast call $FP2 "depositAllowlistEnabled()(bool)" --rpc-url $ARC
```

**Not done yet:** this pool holds no LP capital, has no allowlisted depositor other than the
deployer and no org rate, and has made no advance. Moving the services over means doing all of
the following together:

- seed the pool and set a rate;
- point `deployments/arc-testnet.json` at these addresses with `startBlock` 71,996,904, and clear any address or start-block overrides in the environment;
- reset the H1 indexer's cursor (`chain_cursors`, keyed by chain id and stream, not by contract), because otherwise a stored cursor above the new `startBlock` skips the new contracts' early events;
- restart the indexer and the daemon in the order `docs/RUNBOOK.md` gives;
- redeploy the dashboard.

The sidecar does not read these addresses.

That would also leave the live proofs above on a pool that is no longer the active one.

## 9. Arc mainnet (12 Nov 2026)

> **Superseded on 20 Nov 2026 by [§10](#10-arc-mainnet-v2-the-audited-source-20-nov-2026)** and paused.
> It is kept here as history; nothing reads it.

> **Predates the operator allowlist (Nov 2026).** Any address can borrow from this FloatPool and
> leave the LPs the write-off, up to its caps. Put no capital in. To retire it, see
> [MAINNET.md, "Live pools deployed before the operator allowlist"](MAINNET.md#live-pools-deployed-before-the-operator-allowlist).

The same source as §8 (`main` at `dc07e9d`) was deployed on **Arc mainnet, chain 5042**, with
`script/Deploy.s.sol` from a fresh deployer `0xb6e55668efB27a1571DBe14A9e388eed8A654fAC`. The deployer
was at nonce 0 on both networks and was used for nothing else. The deploy was signed from an
encrypted Foundry keystore (`--account snapfall-mainnet`).

| Contract | Address | Created in block |
| --- | --- | --- |
| AuditAnchor | `0xe8886A39158C7CC504F31789513b926704CCaB4D` | 30,820,652 |
| JobVault | `0x67FeD7B5eaA966c4cc2738d1530f230B31B6f372` | 30,820,657 |
| FloatPool | `0xD2FaB9CD08a73B476e8DC81Afb7b57564dEef08f` | 30,820,660 |

The 9 transactions all have status 1. In order:

| Step | Block | Tx |
| --- | --- | --- |
| AuditAnchor created | 30,820,652 | `0x2626cf7a…a810` |
| JobVault created | 30,820,657 | `0x692649a6…3b6c` |
| FloatPool created | 30,820,660 | `0x6a88ab78…2d03` |
| `wireFloatPool` | 30,820,662 | `0x1e7e8a7c…07d1` |
| `wireJobVault` | 30,820,667 | `0x58de5082…f926` |
| `setCaps` | 30,820,671 | `0xd77583d8…1271` |
| `setMaxJobPayment` | 30,820,676 | `0xbcef320c…c50f` |
| `transferAdmin` on FloatPool | 30,820,681 | `0x32bf1dd3…3bff` |
| `transferAdmin` on JobVault | 30,820,687 | `0x7bc89678…7f95` |

Total gas paid was 0.0856 USDC.

**Deliberately tiny.** All three caps are 1.00 USDC: `maxTotalExposure`, `maxAdvance` and
`maxJobPayment`. The most this deployment can ever lose is 1 USDC.

Read back from chain afterwards:

- **Wiring:** both directions are wired.
- **Caps and state:** the caps read as above, `totalWrittenOff` is 0, neither contract is paused, and `depositAllowlistEnabled` is true.
- **Fail closed (`eth_call`, nothing sent):**
  - `createJob` for 2 USDC reverts `JobTooLarge`.
  - A deposit from any address but the deployer reverts `DepositorNotAllowed`.

**Admin handover in progress.** Both contracts still have the deployer as `admin`, with
`pendingAdmin` set to `0x0f094eec6B569c3f33033102ad3ce33EAbFeb2fB`. That signer can call
`acceptAdmin()` on each contract after `adminTransferAcceptableAt`:

- FloatPool: 1794639448 (14 Nov 2026, 06:57 UTC);
- JobVault: 1794639451.

Until then the deployer can cancel with `transferAdmin(<deployer>)`. Watch for any
`AdminTransferStarted` or `CapsRaiseQueued` you did not start.

```bash
export ARCM=https://rpc.mainnet.arc.io
export FPM=0xD2FaB9CD08a73B476e8DC81Afb7b57564dEef08f JVM=0x67FeD7B5eaA966c4cc2738d1530f230B31B6f372
cast call $FPM "maxTotalExposure()(uint256)" --rpc-url $ARCM
cast call $JVM "maxJobPayment()(uint256)" --rpc-url $ARCM
cast call $FPM "admin()(address)" --rpc-url $ARCM
cast call $FPM "pendingAdmin()(address)" --rpc-url $ARCM
cast call $JVM "pendingAdmin()(address)" --rpc-url $ARCM
```

**Not done:**

- No LP capital, no org rate, no job, no advance.
- `deployments/arc-mainnet.json` committed these addresses until 20 Nov 2026; it now commits §10.
- Unaudited.

## 10. Arc mainnet v2, the audited source (20 Nov 2026)

The fixed source (`main` at `a42bfb6`, which includes the operator allowlist and the
[internal review](INTERNAL-REVIEW-2026-11.md) fixes F1, F2 and F4) was deployed on **Arc mainnet,
chain 5042**, from the same deployer `0xb6e55668efB27a1571DBe14A9e388eed8A654fAC`
(`--account snapfall-mainnet`). It replaces §9 in `deployments/arc-mainnet.json`.

| Contract | Address | Created in block |
| --- | --- | --- |
| AuditAnchor | `0x27B6acDDb78572844916B93aF8d9679833AE62FC` | 32,232,357 |
| JobVault | `0xEb13B7Ff86Dd793Ea5382C5C609cC1f6f388Ddd3` | 32,232,357 |
| FloatPool | `0xea85eEA37f9206A64Fe5C5FbAfd1c173B2DEF1Ad` | 32,232,357 |

The 10 transactions all have status 1. In order:

| Step | Block | Tx |
| --- | --- | --- |
| AuditAnchor created | 32,232,357 | `0x7fc6958c…1191` |
| JobVault created | 32,232,357 | `0x3fdfe471…4514` |
| FloatPool created | 32,232,357 | `0xa03e7477…0e27` |
| `wireFloatPool` | 32,232,357 | `0x7c2ee2c1…b4e4` |
| `wireJobVault` | 32,232,358 | `0xe2f0e16d…49aa` |
| `setOperatorAllowed` (the Circle treasury) | 32,232,358 | `0xdf35d119…2659` |
| `setCaps` | 32,232,358 | `0xaf62f742…651a` |
| `setMaxJobPayment` | 32,232,358 | `0xc877d7ba…b726` |
| `transferAdmin` on FloatPool | 32,232,358 | `0x10da382f…8748` |
| `transferAdmin` on JobVault | 32,232,358 | `0x0fd727aa…1eaa` |

**Deliberately tiny.** All three caps are 1.00 USDC: `maxTotalExposure`, `maxAdvance` and
`maxJobPayment`.

**One allowed operator.** The only address on the operator allowlist is the Circle treasury
wallet `0x664122487Fd6e3222219F5F368FB7631e5c4701b`, a Circle developer-controlled wallet on the owner's LIVE account. The deployer is
not an operator.

Read back from chain afterwards (`verify`):

- **Wiring:** both directions are wired.
- **Caps and state:** the caps read as above, the treasury grant is applied (not queued), the
  deposit allowlist is on, and neither contract is paused.
- **The fixed source is what is deployed:** `JobVault.REVIEW_PERIOD()` returns `259200` (3 days),
  which exists only in the source with the F1/F2 fix.

**An outsider cannot borrow.** A fresh address `0x0d16D9C080083b518EE8cFcc7439aA1Ec2980fB1`
created and funded a 0.01 USDC job naming itself operator and customer
(`createJob` `0xa85462e6…0051`, `fund` `0x3746a5c3…1ab6`). `requestAdvance` from it, as an
`eth_call`, reverts `OperatorNotAllowed()`. It then refunded the escrow (`0x88295d3d…6729`, block
32,233,935). The job reads `Refunded`, and the vault and the pool's outstanding are both 0.

**Seeded.** While the deployer was still admin it allowed the owner `0x0f094eec6B569c3f33033102ad3ce33EAbFeb2fB` as a depositor
(`0x1d6e176f…1a87`), and the owner deposited 6.00 USDC (`approve` `0x0ce91b86…b77a`, `deposit`
`0xd2cbd32a…de48`, block 32,235,124). The pool's `totalAssets` reads 6.00 USDC.

**Admin is the owner's wallet.** On 2 Dec 2026 `0x0f094eec6B569c3f33033102ad3ce33EAbFeb2fB` accepted admin on FloatPool
(`0xf1c0e183…9e46`, block 34,278,820) and JobVault (`0xea1cb6ab…bd95`, block 34,278,832).
`pendingAdmin` is now zero on both, and no `CapsRaiseQueued` or `OperatorGrantQueued` event has
been emitted since the deploy.

```bash
export ARCM=https://rpc.mainnet.arc.io
export FPM=0xea85eEA37f9206A64Fe5C5FbAfd1c173B2DEF1Ad JVM=0xEb13B7Ff86Dd793Ea5382C5C609cC1f6f388Ddd3
cast call $FPM "totalAssets()(uint256)" --rpc-url $ARCM
cast call $FPM "allowedOperator(address)(bool)" 0x664122487Fd6e3222219F5F368FB7631e5c4701b --rpc-url $ARCM
cast call $JVM "REVIEW_PERIOD()(uint256)" --rpc-url $ARCM
cast call $FPM "admin()(address)" --rpc-url $ARCM
cast call $FPM "pendingAdmin()(address)" --rpc-url $ARCM
```

**Not done:** a job with an advance, and a hosted daemon and sidecar on this
set. Unaudited by any outside party.

## Security review

The settlement waterfall (§4) was reviewed against **every reachable path** through
`JobVault.acceptDelivery`, not only the path job-004 happened to take:

- **No advance drawn** — `open == false`; the operator receives the full escrow, the pool is
  owed nothing.
- **Advance open** — `repayAdvance(principal + fee)` executes before `safeTransfer(operator)`;
  pool first, by control flow.
- **Advance already repaid / written off** — unreachable: those states put the job at
  `Accepted` / `Refunded`, and `acceptDelivery` accepts only `Delivered`.
- **Partial repayment** — rejected: `repayAdvance` requires `amount == principal + fee`.
- **Write-off interleaved with settlement** — impossible: `acceptDelivery` flips the job to
  `Accepted` before any external call and is `nonReentrant`; `writeOff` requires an `Issued`
  advance.

The property that makes the ordering safe — `operatorNet = payment − (principal + fee)` cannot
underflow, because an advance is at most `CAP_BPS × 1.02 = 86.7%` of the immutable escrowed
`customerPayment` — is asserted over the full rate range and random org histories by two
256-run fuzz tests: **`testFuzz_settlement_escrowAlwaysCoversPool`** and
**`testFuzz_advance_neverExceedsEscrow`**. Both pass, alongside the full contract suite.

**What this review is not.** It was one pass by the author of the code — unaudited, and
reviewed by no one else. Knowing what the code was *meant* to do is precisely the wrong prior
for finding what it *actually* does, so the clean result above should be read as the author's
claim about the author's own work, pending an independent audit — not as assurance.

## What this proof does NOT show

This page proves the **money spine** — the part verifiable without trusting the operator.
It deliberately does not claim more.

- **The local agent activity feed is not part of this evidence.** The daemon-side records
  for both settled jobs were lost to a scratchpad wipe, and nothing here reconstructs them.
  What is proven is what is on chain.
- **Expense receipt hashes are placeholders** (`0x1111…1111`, `0x2222…2222`), not joined to
  daemon purchase provenance. The settlement *ordering* is enforced by the contract; expense
  *origination* is not attested — the `recordExpense` receipt hash could be anything.
- **Two jobs is not a track record.** The rate has only ever risen because nothing has been
  written off. `PENALTY_BPS` and the write-off waterfall are covered by the contract test
  suite, but the penalty path has **not** been demonstrated on chain.
- **USYC is a mock strategy** (`MockUSYCStrategy`). The yield seam is structurally real; the
  strategy behind it is not the permissioned Circle/Hashnote product.
- **A latent escrow-stranding gap, recorded not fixed (LOW).** `JobVault.fund` does not require
  the FloatPool to be wired, while `acceptDelivery` and `refund` both do. A customer who funds a
  job before wiring, in a deployment where wiring never happens, would hold escrow that can be
  neither accepted nor refunded. `refund` calls `floatPool.openAdvanceOf` unconditionally even
  though no advance can exist while unwired, so the dependency is stricter than the logic
  requires. **This is unreachable in this deployment:** FloatPool was wired at deploy, before any
  job existed. Per ADR-014 the contracts are frozen and this is not a fund-loss bug, so it is
  recorded here rather than remediated.
- **Nothing here has been audited.** Unaudited hackathon code, one operator, testnet only.
