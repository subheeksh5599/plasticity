# Verified builds: "source verified" on stellar.expert

Stellar keeps a contract's compiled wasm on chain, but not its source. Anyone can claim a contract
was built from this repo. [SEP-55](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0055.md)
lets a reader check the claim. GitHub builds the wasm and signs a statement (an attestation) that
binds the file's sha256 to this repo, the commit and the workflow run. The wasm also carries
`source_repo=github:subheeksh5599/plasticity` in its metadata. stellar.expert reads that entry
from a deployed contract, asks GitHub for an attestation of the contract's wasm hash, and shows
the contract as **source verified** when one exists.

## What the release workflow does

[`.github/workflows/release.yml`](../.github/workflows/release.yml) runs when a tag like `v0.2.0`
is pushed, or by hand from the Actions tab with a tag name.

1. **test:** `cargo test --workspace`, plus the pool 9 and pool 10 feature tests.
2. **build:** one job per contract, on a clean GitHub runner with no build cache: stable Rust,
   stellar-cli 30.1.0 (the tarball is checked against a pinned sha256), then
   `stellar contract build --optimize --meta source_repo=github:<repo>`. Each job checks the
   size limit and attests its file with `actions/attest-build-provenance`. The chat job also
   checks that the release wasm still fits Soroban's instruction limit.
3. **release:** one GitHub release named after the tag, holding every wasm and a `SHA256SUMS`
   file. It then sends stellar.expert the same "new release" notice that stellar.expert's own
   build workflow sends. Verification does not depend on that notice.

| Release file | Built from |
|---|---|
| `plasticity-pool8.wasm` | `contracts/pool`, default build: pool 8, fee `30 + score/2` |
| `plasticity-pool9-surcharge.wasm` | `contracts/pool --features surcharge`: pool 9 |
| `plasticity-pool10-side.wasm` | `contracts/pool --features side`: pool 10 |
| `plasticity-guard.wasm` | `contracts/guard`, the fee-capped swap |
| `plasticity-router.wasm` | `contracts/router` |
| `plasticity-chat.wasm` | `contracts/chat`, Xork |

### Why it doesn't use stellar-expert/soroban-build-workflow

stellar.expert publishes a reusable workflow for SEP-55 releases. This repo can't use it yet, for
two reasons:

- **The CLI is too old.** Its `main` branch and its `v28.1.0` tag build with stellar-cli 28.1.0.
  This repo uses soroban-sdk 30.1.0, which refuses to build with an older CLI. Run locally with
  CLI 28.1.0, `stellar contract build` stops with
  `error: soroban-sdk requires stellar-cli v30.0.0+ to build a contract`. An open pull request on
  that repo (#11, "Update Stellar CLI to v30.1.0") would fix this, but it had not been merged as
  of 20 Dec 2026.
- **It has no input for cargo features.** Its inputs are `release_name`, `package`,
  `relative_path`, `make_target`, `release_description` and `home_domain`. Its build step is
  `stellar contract build --optimize --package <package> --out-dir ... --meta source_repo=...`.
  The only hook is `make <make_target>`, which runs before that build. Pools 9 and 10 need
  `--features`. A make target could make the feature the pool's default, but a default-feature
  build of pool 10 gives different bytes from a `--features side` build, though the interface is
  the same.

So `release.yml` follows SEP-55's own example workflow (build, add `source_repo` meta, attest,
release) and uses the same CLI flags as stellar.expert's workflow. Each build passes `--features`
directly.

## The first contract deployed from a release

v0.2.0 was released by [this run](https://github.com/subheeksh5599/plasticity/actions/runs/50618008761),
which built commit `fb50440`. The repository's history was later edited for wording in comments and
docs only, so the tag now points at `a3eb161`, the same commit after that edit; the contract code is
unchanged and the attested files are the ones the run built. [`deploy-release.yml`](../.github/workflows/deploy-release.yml) deployed its guard file
unchanged on testnet, pointed at pool 8, by [this run](https://github.com/subheeksh5599/plasticity/actions/runs/50619555026):
guard [`CB2JMOVY…ANDJ`](https://stellar.expert/explorer/testnet/contract/CB2JMOVY6CNT527XEPGFMXPSJANXHIPME3OIB4V34KI5BTLIKIE4ANDJ),
wasm sha256 `6d49280b…10ba`. The run checked the file against the release's `SHA256SUMS` and its
GitHub attestation, fetched the deployed code back and got the same hash, and read
`source_repo: github:subheeksh5599/plasticity` from its meta
([record](../evidence/release/v0.2.0-guard.json)). Whether stellar.expert's page shows the badge
depends on stellar.expert indexing the attestation; check the contract page.

## The contracts deployed before v0.2.0 will not show "source verified"

A contract shows verified only when its wasm hash on chain equals the hash of a file that this
workflow built and attested. The contracts on testnet today were built before this workflow
existed, by `scripts/deploy-testnet.sh` and the proof workflows. Their wasm hashes (in
`deployments.testnet.json`, for example pool 8 `febc9566…` and the guard `45dcdf16…`) have no
attestation, and their wasm has no `source_repo` entry. They will not show verified. A rebuild
won't change that, because the same source built with another Rust or CLI version gives
different bytes. To get the badge, deploy a contract from a release file, as below. A new
deployment is a new contract with a new id, so the badge goes on the new contract. Pool 8's
learned state and trade history stay on the old one.

## Cut a release

```sh
git tag v0.2.0 && git push origin v0.2.0
```

Then wait for the `release` run in the Actions tab. Or start it by hand: Actions → release →
Run workflow, with a tag name. The workflow needs permission to write releases and attestations.
The `permissions:` block in the file asks for them. If the repo or organisation limits workflow
permissions (Settings → Actions → General → Workflow permissions), allow read and write.
Attestations on GitHub's free plans are for public repos only.

## Download and check a release file

```sh
gh release download v0.2.0 --repo subheeksh5599/plasticity --dir release
cd release && sha256sum -c SHA256SUMS && cd ..
gh attestation verify release/plasticity-guard.wasm --repo subheeksh5599/plasticity
stellar contract info meta --wasm release/plasticity-guard.wasm   # shows source_repo: github:subheeksh5599/plasticity
```

## Deploy it to testnet

Deploy the downloaded file exactly as it is. Don't rebuild it, and don't run it through
`stellar contract optimize`. Any change to the bytes changes the hash, and the attestation no
longer matches. These commands use the same account and constructor arguments as
`scripts/deploy-testnet.sh` and `.github/workflows/pool10-run.yml`:

```sh
stellar keys generate plas-deployer --network testnet --fund   # skip if you have it

# The guard, pointed at live pool 8: the quickest contract to see verified.
stellar contract deploy --wasm release/plasticity-guard.wasm --source plas-deployer --network testnet -- \
  --pool CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF

# The router over pools 8 and 9.
stellar contract deploy --wasm release/plasticity-router.wasm --source plas-deployer --network testnet -- \
  --pools '["CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF","CBWBU3G2VD6NGWED7OWK46FZI2STGWJG577CNYSRDVCDMZMFGBCEFWYW"]'

# A pool (here pool 10) on pool 8's tokens, Reflector's XLM/USD feed and pool 8's timing.
# It starts empty: the deposit and agent setup are in scripts/deploy-testnet.sh.
stellar contract deploy --wasm release/plasticity-pool10-side.wasm --source plas-deployer --network testnet -- \
  --token_a CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC \
  --token_b CCSDJNCAYOYSVLJXGOTYZHNW745OM373TZE2NAPVO5C543HFQ7WY5ZBX \
  --oracle CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63 --oracle_asset '{"Other":"XLM"}' \
  --settle_ledgers 60 --max_price_age 900 --vol_window 12

# Xork, reading a pool.
stellar contract deploy --wasm release/plasticity-chat.wasm --source plas-deployer --network testnet -- \
  --pool CBJX6HOQPIVFCDQWM46S3M2EJ5IT4TCXOB4CDYCZPZWH35RYKLBHFSRF
```

For a full pool deployment from a release file, with a fresh test dollar, seed liquidity and
funded agents, pass the file to the deploy script:

```sh
WASM=release/plasticity-pool10-side.wasm scripts/deploy-testnet.sh --yes
```

The script rewrites `deployments.testnet.json` and `agents/.env` for the new pool. Don't commit
that rewrite over the record of the live contracts unless that is the intent.

## Check it

```sh
ID=C...   # the id the deploy printed
stellar contract fetch --id "$ID" --network testnet | sha256sum    # equals the release file's line in SHA256SUMS
stellar contract info meta --contract-id "$ID" --network testnet  # source_repo: github:subheeksh5599/plasticity
curl -s https://api.github.com/repos/subheeksh5599/plasticity/attestations/sha256:<that hash> | head -c 300
```

Then open `https://stellar.expert/explorer/testnet/contract/<id>`. The contract page should show
the source as verified and link to the repo. stellar.expert may take a few minutes to pick up a
new contract.

Record the new id and the release tag in `deployments.testnet.json`, so the README and the SDK
point at the verified contract.

## Build the same files locally

```sh
scripts/build-release.sh   # writes target/release-wasm/*.wasm and SHA256SUMS
```

It uses the same packages, features, `--optimize` and `source_repo` meta as the workflow. It
checks that every release build works. Its hashes match the release only on the same rustc and
stellar-cli versions. On 20 Dec 2026, with rustc 1.97.0 and stellar-cli 30.1.0, it printed:

| Artifact | Bytes | sha256 |
|---|---:|---|
| `plasticity-pool8.wasm` | 30175 | `4eb51206975592a0ab7b3aeb1a3ebf5a56708cda04bd8759798b907634e57d34` |
| `plasticity-pool9-surcharge.wasm` | 30426 | `a47df493fcccfc17a5c19a2f1cf0965a5f1d5339965fd767b4b1e61b086fa338` |
| `plasticity-pool10-side.wasm` | 32559 | `b764a6ae8bccc8ce3b7fed15ca63eb6095c62795cc087e252edce9b6b5f200c5` |
| `plasticity-guard.wasm` | 4743 | `f25dcd8a07aa3a9cc8b99d2462139d6d38ee511f7b96e6459c7e64308e3862ed` |
| `plasticity-router.wasm` | 6552 | `a4cd46556bdeedf00447a6938a850d229c259221c8688ae3ad5c275b7af435c5` |
| `plasticity-chat.wasm` | 85033 | `03150853830cc97a1e1223f7b580a2cfb69900d56ad69961c95a1380978dc65e` |

These hashes are for a check only. Deploy the release file, not a local build. Any later change
to `contracts/` changes these hashes too.
