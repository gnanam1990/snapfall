# Arc mainnet — capital controls, deployment, emergency stop

Arc public mainnet went live **16 Sep 2026** on chain **5042**. This page is what has to be
true before Snapfall is allowed to exist there, and what to do when something goes wrong.

Read it before running `script/Deploy.s.sol` against mainnet.

## Live pools deployed before the operator allowlist

**The three sets in the table below predate the operator allowlist and cannot be patched.** The
two sets the services read today have it: the 15 Nov 2026 testnet set in
`deployments/arc-testnet.json`, and the 20 Nov 2026 mainnet v2 set
([addresses §10](addresses.md#10-arc-mainnet-v2-the-audited-source-20-nov-2026)) in
`deployments/arc-mainnet.json`.
The contracts are not upgradeable, so the fix (FloatPool `allowedOperator`, Nov 2026) protects
only a set deployed from this source. Each of the three older FloatPools in the table is open
to the outsider drain: any address can `createJob` naming itself operator and customer, `fund` it,
`requestAdvance`, then `refund` the escrow to itself, and the pool writes the advance off
against its LPs. A fresh address per cycle gets past the per-org cap and the write-off penalty.

| Set | Addresses (FloatPool / JobVault / AuditAnchor) | What bounds the drain | Stop available |
|---|---|---|---|
| Arc mainnet, 12 Nov 2026 ([addresses §9](addresses.md#9-arc-mainnet-12-nov-2026)), superseded 20 Nov 2026 and paused | `0xD2FaB9CD08a73B476e8DC81Afb7b57564dEef08f` / `0x67FeD7B5eaA966c4cc2738d1530f230B31B6f372` / `0xe8886A39158C7CC504F31789513b926704CCaB4D` | `maxTotalExposure` (1.00 USDC), and only once LP capital is in the pool | `setPaused` on both |
| Arc testnet with capital controls, 12 Nov 2026 ([addresses §8](addresses.md#8-a-second-deployment-with-the-mainnet-capital-controls-12-nov-2026)) | `0x1022265Ca692fc2D9a80cF823E5AE7371BA13D95` / `0xE4Ebf1bfFC11B72BE489209BC17AcFA8EEBaaB1F` / `0x29861d3969B27ad56d80bBf40EEE1ccce98c9288` | `maxTotalExposure` (50.00 USDC), and only once LP capital is in the pool | `setPaused` on both |
| Arc testnet original, 23 Jul 2026 (tag `testnet-deployment-frozen`), superseded on 15 Nov 2026 by the capital-controls set in `deployments/arc-testnet.json` | `0xde9F58A997Cf7A3258D09A797Eb5546877dc86E5` / `0xF3830D7C3B8ca873bB0b277c0e179999e3d52681` / `0x7CDBF8a6D33d4c4C55fb94447E7E90905b3672c6` | only the percentage caps: 80% of TVL in total, and 10% per org, which a fresh address per cycle gets around | **none.** The frozen source has no `setPaused`, caps, deposit allowlist or admin transfer |

Put no new LP capital into any of these pools, and take out what is already there. The only
fix is the checklist below.

**What pause does on the two sets that have it** (read from the deployed source, `dc07e9d` /
`7fad758`): FloatPool `setPaused(true)` blocks `deposit` and `requestAdvance`, which is
enough to stop the drain. JobVault `setPaused(true)` blocks `createJob` and `fund`. Every exit
stays open: `withdraw`, `startWork`, `submitDelivery`, `acceptDelivery` (with its
`repayAdvance`), `refund` (with its `writeOff`) and `cancel`. Both are `onlyAdmin`. On
mainnet that is the deployer `0xb6e5…4fAC` until the pending admin `0x0f09…b2fB` calls
`acceptAdmin`. Use whichever key is admin at that moment; do not wait for the handover first.

### Owner checklist

For each live set (old-set addresses as `$OLD_POOL` / `$OLD_VAULT`, its RPC as `$ARC_RPC`).
The commands use the mainnet deployer keystore `snapfall-mainnet`. For a testnet set, use that
set's admin key instead.

- [ ] **Pause the old FloatPool, then the old JobVault.** On the frozen testnet set there is
      nothing to pause, so skip to the withdrawal.
      ```bash
      cast send "$OLD_POOL"  "setPaused(bool)" true --rpc-url "$ARC_RPC" --account snapfall-mainnet
      cast send "$OLD_VAULT" "setPaused(bool)" true --rpc-url "$ARC_RPC" --account snapfall-mainnet
      cast call "$OLD_POOL" "paused()(bool)" --rpc-url "$ARC_RPC"
      cast call "$OLD_VAULT" "paused()(bool)" --rpc-url "$ARC_RPC"
      ```
      Both reads must print `true`. Stop the daemon too (`pkill -f snapfalld`) if it points at this set.
- [ ] **Size what is already out.** Read `totalOutstanding()`, `totalWrittenOff()` and
      `totalAssets()` on the old pool. Then look for `AdvanceIssued` logs whose `org`
      (`topics[2]`) is not your operator treasury. Each one is a draw by someone else.
- [ ] **Withdraw the LP capital.** Each LP calls `withdraw(assets, receiver, owner)` from its
      own key. It works while paused and is bounded by idle capital
      (`totalAssets - totalOutstanding`). Capital lent to the real operator comes back as its
      jobs settle, which also works while paused. Read `sharesOf(lp)` until it is 0, or as
      close as rounding allows.
- [ ] **Retire the old set.** Leave it paused for good and never deposit into it again. Its
      pending admin handover (mainnet: `0x0f09…b2fB`, acceptable from 1794639448 on FloatPool
      and 1794639451 on JobVault) no longer matters. Accepting it changes nothing once the set
      is paused and drained, and the deployer can also cancel it with `transferAdmin(<deployer>)`.
      Do not raise caps or unpause on the old set, whoever holds admin.
- [ ] **Redeploy from this source** with `SNAPFALL_OPERATOR` set to the daemon's
      `SNAPFALL_TREASURY_ADDRESS`, following [Deploying](#deploying): dry run first, check the
      logged `operator` and caps, then `--broadcast`. Set `SNAPFALL_ADMIN` to start the handoff
      in the same run. `test/DeployScript.t.sol` pins that the grant lands before the first
      `setCaps`, so the operator can borrow straight after the deploy.
- [ ] **Verify the operator grant on the new pool** (`$POOL`):
      ```bash
      cast call "$POOL" "allowedOperator(address)(bool)" "$SNAPFALL_OPERATOR" --rpc-url "$ARC_RPC"
      cast call "$POOL" "operatorGrantExecutableAt(address)(uint64)" "$SNAPFALL_OPERATOR" --rpc-url "$ARC_RPC"
      ```
      These must print `true` and `0`: the grant was applied, not queued. Also read back the
      wiring, caps and `depositAllowlistEnabled`, as for the first deployment.
- [ ] **Prove an outsider cannot borrow, with `eth_call` only for the draw.** `requestAdvance`
      checks that the job is `Funded` and that the caller is the job's operator before it checks
      the allowlist. Without a funded job a call reverts `JobNotFunded`, which proves nothing.
      So, from a throwaway address `$OUTSIDER` that holds a few cents of USDC and is not
      `SNAPFALL_OPERATOR` (imported as keystore `outsider-check`), create and fund a tiny
      self-dealt job of 0.01 USDC on the new vault (`$VAULT`). These are real transactions,
      and the escrow comes back in the last step.
      ```bash
      export JOBID=$(cast keccak "operator-allowlist-check")
      export DEADLINE=$(( $(date +%s) + 86400 ))
      cast send "$VAULT" "createJob(bytes32,address,address,uint256,uint256,bytes32,uint64)" "$JOBID" "$OUTSIDER" "$OUTSIDER" 10000 0 "$JOBID" "$DEADLINE" --rpc-url "$ARC_RPC" --account outsider-check
      cast send 0x3600000000000000000000000000000000000000 "approve(address,uint256)" "$VAULT" 10000 --rpc-url "$ARC_RPC" --account outsider-check
      cast send "$VAULT" "fund(bytes32)" "$JOBID" --rpc-url "$ARC_RPC" --account outsider-check
      cast call "$POOL" "requestAdvance(bytes32)" "$JOBID" --from "$OUTSIDER" --rpc-url "$ARC_RPC"
      ```
      The `cast call` must revert with `OperatorNotAllowed()`, revert data `0x8a109193`.
      Then get the escrow back. As the job's operator, `$OUTSIDER` may refund at once:
      ```bash
      cast send "$VAULT" "refund(bytes32)" "$JOBID" --rpc-url "$ARC_RPC" --account outsider-check
      ```
- [ ] **Accept admin on the new set** from the `SNAPFALL_ADMIN` signer, on **both** FloatPool
      and JobVault, once `adminTransferAcceptableAt` has passed (`ADMIN_TRANSFER_DELAY`,
      2 days). Then check that nothing is queued that you did not start: there should be no
      `CapsRaiseQueued` or `OperatorGrantQueued` log you do not recognise (see
      [Queued changes survive an admin handover](#queued-changes-survive-an-admin-handover)).
- [ ] **Repoint everything at the new set.**
  - `deployments/arc-mainnet.json` (or `arc-testnet.json`): the three `address` fields, and
    `startBlock` = the AuditAnchor creation block.
  - `docs/addresses.md`: a new section for the new set. Mark the old section retired and
    paused.
  - Environment: `SNAPFALL_JOB_VAULT_ADDRESS`, `SNAPFALL_FLOAT_POOL_ADDRESS`,
    `SNAPFALL_AUDIT_ANCHOR_ADDRESS` and `SNAPFALL_DEPLOYMENT_BLOCK`. Set them to the new values,
    or clear them so the committed record applies. Check that `SNAPFALL_TREASURY_ADDRESS` still
    equals `SNAPFALL_OPERATOR`.
  - Reset the indexer cursor (`chain_cursors`), restart the indexer and the daemon in the order
    `docs/RUNBOOK.md` gives, and rebuild the dashboard, as listed in
    [addresses §8](addresses.md#8-a-second-deployment-with-the-mainnet-capital-controls-12-nov-2026).
- [ ] **Seed the new pool last,** after all of the above checks out.

## Why the contracts were unfrozen

ADR-014 froze the contracts for the hackathon. That freeze was scoped to a testnet deployment
where the worst case costs nothing. Mainnet is a different risk surface, and the frozen
contracts could not meet three of the five preconditions a mainnet deployment was supposed to
have:

| Precondition | Frozen contracts | Now |
|---|---|---|
| explicit maximum total exposure | absent — `ORG_EXPOSURE_CAP_BPS` and `UTILIZATION_CAP_BPS` are *percentages of TVL*, so more capital means proportionally more at risk, without limit | `FloatPool.maxTotalExposure`, absolute |
| per-job and per-advance caps | absent | `FloatPool.maxAdvance`, `JobVault.maxJobPayment` |
| no public pooled liquidity | unenforceable — `deposit()` had no access check | `depositAllowlistEnabled` + `allowedDepositor` |
| owner-controlled capital only | by convention | enforced by the allowlist |
| documented emergency stop | none anywhere; `admin` could only wire, seed and refund | `setPaused` on both contracts, plus this page |

The percentage caps remain and still bound the *shape* of the book. The new controls bound its
*size*. Both are checked; the absolute ceiling is checked first and is authoritative.

The testnet deployment recorded in `docs/addresses.md` predates all of this. Its source is
tagged `testnet-deployment-frozen`.
The current source, with these controls, was deployed once on Arc Testnet on 12 Nov 2026 as a
separate set, and its caps, allowlist and fail-closed reverts were read back from chain
([addresses §8](addresses.md#8-a-second-deployment-with-the-mainnet-capital-controls-12-nov-2026)).
No service points at it yet.

**Deployed on Arc mainnet on 12 Nov 2026**, with every cap at 1.00 USDC and the admin handover to
the owner's wallet in progress. See
[addresses §9](addresses.md#9-arc-mainnet-12-nov-2026) and `deployments/arc-mainnet.json`.

All three of those sets predate the operator allowlist, so they still have to be retired and
redeployed. See
[Live pools deployed before the operator allowlist](#live-pools-deployed-before-the-operator-allowlist).

## The controls

All of them are admin-only and **fail closed**: a freshly deployed pool lends nothing and
accepts deposits from nobody but its deployer. Forgetting to configure a limit cannot silently
mean "unlimited" — `requestAdvance` reverts `CapNotSet()` and `createJob` reverts `CapNotSet()`
until the numbers are set.

| Control | Contract | Effect |
|---|---|---|
| `maxTotalExposure` | FloatPool | absolute ceiling on `totalOutstanding + totalWrittenOff`: open principal **plus every loss already taken**; an advance that would breach it reverts `ExposureCapExceeded()` |
| `maxAdvance` | FloatPool | absolute ceiling on one advance; reverts `AdvanceTooLarge()` |
| `maxJobPayment` | JobVault | absolute ceiling on one job's escrow; reverts `JobTooLarge()` |
| `depositAllowlistEnabled` + `allowedDepositor` | FloatPool | who may supply capital; reverts `DepositorNotAllowed()` |
| `allowedOperator`, `setOperatorAllowed`, `OPERATOR_GRANT_DELAY` (2 days) | FloatPool | who may **borrow**; `requestAdvance` from any other job operator reverts `OperatorNotAllowed()`. Starts empty. A grant before the first `setCaps` is immediate (that is how `Deploy.s.sol` allows `SNAPFALL_OPERATOR`); after it a grant is queued (`OperatorGrantQueued`) and applied by `executeOperatorGrant` after the delay, or dropped by `cancelOperatorGrant`. Revoking (`setOperatorAllowed(op, false)`) is immediate and also drops a queued grant. Added Nov 2026 after a security audit: without it any address could name itself operator in `createJob`, borrow, refund the escrow to itself and leave the LPs the write-off |
| `paused` | both | emergency stop; reverts `EnforcedPause()` |
| `CAP_RAISE_DELAY` (2 days) | FloatPool | raising either cap is queued (`CapsRaiseQueued`) and applied by `executeCapsRaise` only after the delay; the first configuration and any lowering are immediate, lowering cancels a queued raise (`CapsRaiseCancelled`), and a call that raises one cap while lowering the other reverts `MixedCapChange()` |
| `transferAdmin` / `acceptAdmin`, `ADMIN_TRANSFER_DELAY` (2 days) | both | the admin role moves in two steps, and the new admin can accept only after the delay; until then the current admin cancels with `transferAdmin(currentAdmin)` |

They live in the contract, not the daemon, because the requirement is that the ceiling holds
*even if the API, the agent, the dashboard or the operator behaves incorrectly*. A limit that
lives in `daemon/internal/freeze` is a limit that a compromised or buggy daemon does not have.
`Caps.t.sol` includes a test that drives the operator path like a runaway daemon — ten funded
jobs, drawing as fast as it can — and asserts the contract stops it at the ceiling.

## What pause does and, more importantly, does not do

**Pause stops money going in and risk going on. Every path that takes money out stays open.**

| Blocked while paused | Still works while paused |
|---|---|
| `FloatPool.deposit` | `FloatPool.withdraw` |
| `FloatPool.requestAdvance` | `FloatPool.repayAdvance`, `FloatPool.writeOff` |
| `JobVault.createJob` | `JobVault.startWork`, `submitDelivery` |
| `JobVault.fund` | `JobVault.acceptDelivery` — a settlement in flight completes |
| | `JobVault.refund` — the customer can always be made whole |
| | `JobVault.cancel` |

This asymmetry is the whole design. A stop that blocked withdrawal or settlement would convert
an incident into a fund freeze, which is strictly worse than having no stop at all: the
operator would have taken custody of money nobody could retrieve. Four tests in `Caps.t.sol`
assert each exit stays open under pause, including a settlement with an advance outstanding
while *both* contracts are paused.

## Choosing the numbers

They are USDC base units on the 6-decimal ERC-20 surface: `25_000_000` is 25.00 USDC. Do not
mix in the 18-decimal native gas surface.

Three constraints worth knowing before picking:

1. `maxAdvance` must be ≤ `maxTotalExposure` — the deploy script refuses otherwise.
2. An advance is at most `CAP_BPS × 1.02 = 86.7%` of a job's escrow, so `maxJobPayment`
   implies a per-job borrow of roughly `0.867 × maxJobPayment`. Set `maxAdvance` at or below
   that unless you want the job ceiling to be the binding one.
3. The percentage caps still apply underneath. A 10%-per-org cap means an advance needs
   `TVL ≥ 10 × advance`, so a thin pool will refuse a draw that the absolute caps would allow.
   That is not a bug; it is the old cap doing its job.

A deliberately small first deployment — the only kind that should happen — looks like:

```bash
export SNAPFALL_MAX_TOTAL_EXPOSURE=50000000   # 50.00 USDC total at risk, ever
export SNAPFALL_MAX_ADVANCE=10000000          # 10.00 USDC per advance
export SNAPFALL_MAX_JOB_PAYMENT=25000000      # 25.00 USDC per job
export SNAPFALL_OPERATOR=0x...               # required: the daemon's operator treasury (SNAPFALL_TREASURY_ADDRESS)
export SNAPFALL_ADMIN=0x...                  # optional: start admin handoff; that signer accepts after 2 days
```

`SNAPFALL_OPERATOR` is the only address the pool will lend to. It is a public address, never a
key, and it must be the address the daemon signs `requestAdvance` from. Allowing another
operator later (for example the Circle treasury wallet lane) takes `OPERATOR_GRANT_DELAY`.

The ceiling is the most you can lose to a total failure of everything off-chain. Pick a number
you would be willing to lose outright, not a number you expect to need.

It holds across losses, not only at one instant. `totalWrittenOff` records every principal
written off and keeps counting it against the ceiling, so a compromised operator key cannot
loop draw → `refund` → `writeOff` to lose the ceiling again and again: once losses plus open
principal reach `maxTotalExposure`, `requestAdvance` reverts until an admin deliberately raises
the cap with `setCaps`. `Caps.t.sol` runs that loop (`test_ceilingBoundsCumulativeLossAcrossDrawRefundLoops`).

The admin key is the one thing the ceiling cannot bound outright, because admin sets it. What
limits a compromised admin key:

- **Raises are delayed.** A raise sits queued for `CAP_RAISE_DELAY` (2 days) before
  `executeCapsRaise` can apply it, and `CapsRaiseQueued` is emitted the moment it is queued.
  Watch for that event. In the window the real key holder can lower the caps (which cancels the
  raise) or pause, and the LP can withdraw idle capital, because `withdraw` is never paused.
  Until the raise applies, the most a compromised admin can lose is what is left of the current
  lifetime budget.
- **New borrowers are delayed.** On a configured pool `setOperatorAllowed(op, true)` only
  queues the grant (`OperatorGrantQueued`); `executeOperatorGrant` applies it after
  `OPERATOR_GRANT_DELAY` (2 days). So a leaked key cannot add an address of its own as an
  operator and borrow in the same block. Revoke it with `setOperatorAllowed(op, false)`, which
  is immediate and drops the queued grant. The key can still borrow through an operator that is
  already allowed only if it also holds that operator's key, which is one more reason to keep
  admin and the daemon's keys apart.
- **Rotation is delayed too.** `transferAdmin` + `acceptAdmin` move admin to a new key, but
  the new key can accept only after `ADMIN_TRANSFER_DELAY` (2 days). An attacker holding the
  leaked key therefore cannot rotate you out before you react: `AdminTransferStarted` is
  emitted at once, and `transferAdmin(<your current admin>)` cancels it. Watch for both
  `CapsRaiseQueued`, `OperatorGrantQueued` and `AdminTransferStarted`.
- **Where to watch.** The dashboard's Audit page has a "Capital controls" section read straight
  from the contracts: the lifetime budget (lent, lost, left), the caps, pause state, a queued
  raise and any pending admin, each with its deadline. `GET /api/governance` returns the same
  as JSON; alert whenever `pendingCapRaise` or a `pendingAdmin` is non-null and you did not
  start it. The same section lists the operator allowlist: alert whenever
  `operatorAllowlist.pendingGrants` is non-empty and you did not queue it, whenever an
  operator is `allowed` but not `configured` (not the daemon's `SNAPFALL_TREASURY_ADDRESS`),
  whenever `operatorAllowlist.discovery.status` stays other than `complete`, whenever
  `operatorAllowlist.unknown` is non-empty (an operator whose state could not be read), and
  whenever `operatorAllowlist.status` is `unavailable` (the allowlist itself could not be read). A pool
  deployed before the allowlist reports it as unsupported; see "Live pools deployed before
  the operator allowlist" above.
- **Move admin off the deployer** right after deploying (`SNAPFALL_ADMIN` in `Deploy.s.sol`
  starts the handoff; the new signer accepts after the delay), ideally to a multisig or
  hardware wallet, and keep it separate from every key the daemon holds.

It is not a guardian system. With both parties holding the same key, the attacker can re-queue
raises and transfers and unpause, and you can cancel them and pause again, but neither side can
finish a rotation the other contests. That stalemate is the designed outcome: it holds the loss
at the current lifetime budget while LPs withdraw idle capital, after which the deployment is
retired and redeployed under a clean key.

### Queued changes survive an admin handover

`acceptAdmin` does not clear a queued cap raise or a queued operator grant. That is deliberate,
and it is the same rule for both. Neither one applies itself: `executeCapsRaise` and
`executeOperatorGrant` are `onlyAdmin`. Once the new admin accepts, the old key can no longer
apply anything it queued, and the new key decides. Clearing them on handover would add no
safety. For grants it would also need extra bookkeeping, because they are a per-address
mapping that cannot be wiped in one write. `OperatorAllowlist.t.sol`
(`test_queuedGrantSurvivesHandoverButOnlyTheNewAdminCanActOnIt`) pins this.

What it asks of the new admin, right after `acceptAdmin` on both contracts:

- `capRaiseExecutableAt()` must read `0`. If it does not and you did not queue that raise,
  `cancelCapsRaise()`.
- List every operator named in an `OperatorGrantQueued` or `OperatorAllowed` log on FloatPool
  since the deployment block. For each one:
  - `operatorGrantExecutableAt(op)` must read `0` unless you queued that grant. Otherwise
    `cancelOperatorGrant(op)`.
  - `allowedOperator(op)` must be `true` only for operators you chose. Otherwise
    `setOperatorAllowed(op, false)`. This catches a grant the old key queued and executed
    before the handover, which is already live.

The dashboard's governance view reads the caps queue from state, but it has no per-address
view of operator grants. Until it does, the logs are the only place to see them.

## Use a new key. Not the testnet one.

The testnet operator key lives in cleartext in a shell file on the development machine, which
was fine for a network where the worst case costs nothing. It must never become a mainnet
admin: that key can pause, set caps, refund jobs (in a set from current source, the admin role
alone can refund only undelivered jobs past their deadline, plus `resolveDispute` on disputed
ones; where the admin is also a job's operator it keeps that operator's refund), and manage the
deposit allowlist. Generate a
fresh key for mainnet, keep it in an encrypted keystore or on a hardware wallet, and let it
touch nothing else.

There is a second reason, and it is the sharper one.

**Contract addresses are derived from the deployer address and its nonce, so deploying from the
same key at the same nonce produces the same addresses on both networks.** The mainnet deploy
simulated on 19 Sep 2026 predicted exactly the addresses already live on testnet:

```
nonce 0  0x7CDBF8a6D33d4c4C55fb94447E7E90905b3672c6   (AuditAnchor on testnet)
nonce 1  0xF3830D7C3B8ca873bB0b277c0e179999e3d52681   (JobVault on testnet)
nonce 2  0xde9F58A997Cf7A3258D09A797Eb5546877dc86E5   (FloatPool on testnet)
```

Identical addresses on two networks make a misconfiguration invisible. An RPC pointed at the
wrong chain still resolves every address, every view call still returns plausible numbers, and
the explorer link still opens a real contract. Nothing looks wrong until real money settles
against a network you did not mean. A distinct mainnet deployer makes the two sets of addresses
visibly different, and a mix-up becomes an obvious error instead of a silent one.

## Deploying

```bash
export ARC_RPC=https://rpc.mainnet.arc.io
export ARC_USDC_ADDRESS=0x3600000000000000000000000000000000000000
cast wallet import snapfall-mainnet --interactive
export DEPLOYER_ADDRESS=$(cast wallet address --account snapfall-mainnet)
```

Fund that address before deploying. The full deployment simulated at **4,844,161 gas**, which
at the 40 gwei seen on 19 Sep 2026 is about **0.19 USDC**. Gas is paid in native USDC on the
18-decimal surface; check the balance with `cast balance "$DEPLOYER_ADDRESS" --ether`.

Dry-run first. This executes the whole script against live mainnet state and broadcasts
nothing:

```bash
cd contracts && forge script script/Deploy.s.sol --rpc-url "$ARC_RPC" --sender "$DEPLOYER_ADDRESS"
```

Read the logged caps in its output before going further. If they are not the numbers you
intended, fix the environment — not the script.

The RPC hostname is `rpc.mainnet.arc.io`. `rpc.mainnet.arc.network` does **not** resolve —
unlike testnet, where both work.

Verify the chain before spending anything on it:

```bash
cast chain-id --rpc-url "$ARC_RPC"
```

That must print `5042`. Then confirm the USDC surface is the one the contracts will use:

```bash
cast call "$ARC_USDC_ADDRESS" "decimals()(uint8)" --rpc-url "$ARC_RPC"
```

That must print `6`. Verified 19 Sep 2026: mainnet USDC sits at the same precompile address as
testnet, `symbol()` is `USDC`, `name()` is `USDC`, and the x402 EIP-712 domain pinned in
`sidecar/src/usdc-domain.ts` — name `USDC`, version `2` — reproduces the live mainnet
`DOMAIN_SEPARATOR` exactly. The signing path needs no mainnet-specific change.

Then, with the caps exported:

```bash
cd contracts && forge script script/Deploy.s.sol --rpc-url "$ARC_RPC" --account snapfall-mainnet --sender "$DEPLOYER_ADDRESS" --broadcast
```

The script deploys, wires both directions, allows `SNAPFALL_OPERATOR` to borrow, and sets all
three caps **in one broadcast**. It aborts before broadcasting if any cap env var or
`SNAPFALL_OPERATOR` is missing. Afterwards, record the addresses and
the deployment block in `deployments/arc-mainnet.json` and `docs/addresses.md`.

The wiring setters are one-shot. A botched deploy is redeployed, never repointed.

## Pointing the services at mainnet

Each component picks its network once and reads only that network's RPC variable, so a
testnet URL can never end up under chain 5042 by sharing a name. Unset RPC variables fall back
to `https://rpc.mainnet.arc.io` (public, rate-limited; use a private one such as
`https://arc-mainnet.g.alchemy.com/v2/<key>` for anything real).

| Component | Selects mainnet with | RPC from | Also needs |
|---|---|---|---|
| daemon | `-deployment deployments/arc-mainnet.json` | `ARC_MAINNET_RPC` (the record's `rpcUrlEnv`) | the contract address env vars the record names; invoices and H3 payments then use chain 5042 |
| sidecar | `ARC_CHAIN_ID=5042` | `ARC_MAINNET_RPC` | the seller needs a mainnet settlement path: `SNAPFALL_CIRCLE_FACILITATOR_SERVICE=1` (Circle Facilitator Service, with `CIRCLE_API_KEY`, or `SELLER_PRIVATE_KEY` for the keyless trial) or `SNAPFALL_SELF_FACILITATOR=1` (self-relay). The default Circle Gateway client is testnet-only and refuses to start on mainnet |
| dashboard | `SNAPFALL_NETWORK=arc-mainnet` **at build time** (`--build-arg` for the Dockerfile) | `ARC_MAINNET_RPC`, read at runtime | `SNAPFALL_JOB_VAULT_ADDRESS`, `SNAPFALL_FLOAT_POOL_ADDRESS`, `SNAPFALL_AUDIT_ANCHOR_ADDRESS` until the record commits them, and `SNAPFALL_DEPLOYMENT_BLOCK`: the record's `startBlock` is 0, so with a private RPC the first Float history scan would otherwise start at genesis |

An unknown `ARC_CHAIN_ID` or `SNAPFALL_NETWORK` value refuses to start (the dashboard refuses
to build) instead of defaulting to testnet. The dashboard checks `eth_chainId` before every
read, and the daemon checks it before signing (`internal/chain`) and before indexing.

Not yet mainnet-ready, stated so nobody assumes otherwise: `capture-v1-fixture.ts` and the
demo loop are testnet-only by design (SEC-010), and `sidecar/.env.example` still says
`TREASURY_PRIVATE_KEY` must never be a funded mainnet key. Lifting that is a decision, not a
config change.

## Emergency stop

If anything looks wrong — an unexpected advance, an unrecognised depositor, a daemon behaving
oddly, an exploit reported anywhere in the stack — stop first and diagnose second. Pausing is
cheap and fully reversible.

```bash
cast send "$FLOATPOOL" "setPaused(bool)" true --rpc-url "$ARC_RPC" --account snapfall-mainnet
cast send "$JOBVAULT"  "setPaused(bool)" true --rpc-url "$ARC_RPC" --account snapfall-mainnet
```

Confirm both landed:

```bash
cast call "$FLOATPOOL" "paused()(bool)" --rpc-url "$ARC_RPC" && cast call "$JOBVAULT" "paused()(bool)" --rpc-url "$ARC_RPC"
```

Both must print `true`. New deposits and new advances are now impossible. Everything already in
flight can still complete, and every LP and customer can still get their money out.

Pausing the contracts does **not** stop the daemon from trying. Stop it too, or it will spend
gas on transactions that revert:

```bash
pkill -f snapfalld
```

## Recovery

Work down this list. Nothing here needs a redeployment except the last step.

1. **Establish the size of the problem.** `totalOutstanding` is the money actually at risk,
   `totalWrittenOff` is what has already been lost, and `maxTotalExposure` bounds their sum.

   ```bash
   cast call "$FLOATPOOL" "totalOutstanding()(uint256)" --rpc-url "$ARC_RPC" && cast call "$FLOATPOOL" "totalWrittenOff()(uint256)" --rpc-url "$ARC_RPC" && cast call "$FLOATPOOL" "totalAssets()(uint256)" --rpc-url "$ARC_RPC" && cast call "$FLOATPOOL" "reserve()(uint256)" --rpc-url "$ARC_RPC"
   ```

2. **Lower the ceiling rather than unpausing blind.** `setCaps` can be called while paused, so
   the system can be reopened at a smaller size instead of at the size that caused the
   incident. Lowering is immediate and cancels any queued raise. Raising it back later takes
   `CAP_RAISE_DELAY`, so do not lower further than you mean to. If the admin key itself is
   suspect, start `transferAdmin` to a clean key at once, watch for a competing
   `AdminTransferStarted` and cancel it, and after `ADMIN_TRANSFER_DELAY` call `acceptAdmin`
   from the clean key on **both** FloatPool and JobVault. The suspect key stays admin until
   that acceptance, and the clean key's admin-only calls revert before it. If the attacker keeps contesting, treat it as the stalemate above:
   keep the pool paused and the caps low, get LP capital out, and retire the deployment.

3. **Close open advances the normal way.** Each one ends through its job: `acceptDelivery`
   settles it and repays the pool, `refund` returns the customer's escrow and writes the
   advance off through the loss waterfall. Both work while paused. There is deliberately no
   admin path that moves an LP's or a customer's money for them.

4. **Let LPs exit.** `withdraw` works while paused, bounded by idle capital
   (`totalAssets - totalOutstanding`). Capital that is lent out becomes withdrawable as
   advances close in step 3.

5. **Close the allowlists.** `setDepositorAllowed(addr, false)` removes a supplier without
   touching anyone else. `setDepositAllowlistEnabled(true)` re-arms the gate if it was ever
   opened. `setOperatorAllowed(op, false)` stops an operator borrowing at once (its open
   advances still close through their jobs), and `cancelOperatorGrant(op)` drops a grant you
   did not queue.

6. **Unpause when the cause is understood and the ceiling reflects it.**

   ```bash
   cast send "$FLOATPOOL" "setPaused(bool)" false --rpc-url "$ARC_RPC" --account snapfall-mainnet
   ```

7. **Redeploy only for a contract-level defect.** The wiring is one-shot, so a new deployment
   is a new set of addresses: drain the old one through steps 3 and 4 first, leave it paused
   forever, and update `deployments/arc-mainnet.json`.

### What recovery cannot do

There is no admin function that moves another party's funds — no emergency withdraw, no
sweep, no forced settlement. That is deliberate: such a function is itself the largest risk in
most lending contracts, and its absence means even `admin` cannot simply take the funds. It is
not a guarantee against a compromised admin key: given `CAP_RAISE_DELAY` uncontested, it can
raise the caps and then lose the pool through ordinary advances and refunds (see "Choosing the
numbers").
The cost is that recovery runs at the speed of ordinary settlement, and a genuinely stuck
advance stays stuck until its job is accepted or refunded.

One known gap, inherited and recorded rather than fixed: `JobVault.fund` does not require the
FloatPool to be wired, while `acceptDelivery` and `refund` both do. A job funded into an
unwired vault would hold escrow that can be neither accepted nor refunded. Unreachable in any
deployment produced by `Deploy.s.sol`, which wires before it caps and never leaves a vault
unwired — but do not fund a hand-deployed vault.

## What a mainnet deployment does not claim

- **Unaudited.** One pass by the author over the settlement waterfall, reviewed by nobody else.
  The caps on this page bound the loss precisely because the code has not earned trust.
- **Not a lending product.** The allowlist is on and the operator is the only depositor. Taking
  third-party capital is a separate decision with separate obligations, not a config flag.
- **No track record.** Four accepted jobs on testnet and zero write-offs — `acceptedJobs` reads
  4 and `writtenOffJobs` reads 0 for the operator, checked 19 Sep 2026. The penalty path in
  `PENALTY_BPS` has never executed at all, against real money or otherwise.
- **Small on purpose.** The exposure ceiling is the point of the deployment, not a limitation
  of it.
