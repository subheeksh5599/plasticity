# testdata/reflector_pulse.wasm

The real Reflector oracle contract (ReflectorPulse, the 5-minute feed), used by
`src/test_reflector.rs` so the pool is tested against Reflector's own code, not a stand-in.

| | |
|---|---|
| Source | https://github.com/reflector-network/reflector-contract |
| Commit | `b006d297ac1a11dbf97de5f74b9e45dac1acb14a` (14 Oct 2026) |
| Package | `reflector-pulse-contract` 7.1.0 (soroban-sdk 28) |
| Built with | `stellar contract build --package reflector-pulse-contract`, stellar-cli 30.1.0, rustc 1.97.0 |
| sha256 | `82019f6432b91af0671a2dc2eba2574e406d8bf5676e8ed890082f0f831c7979` |

This is built from source, not fetched from the testnet contract Plasticity reads
(`CCYOZJCO…RN63`), so its bytes are not that deployment's. The interface the pool uses
(`lastprice`, `price(asset, timestamp)`, `decimals`, the `Asset` and `PriceData` types) is
the SEP-40 one both share.

Rebuild:

```bash
git clone https://github.com/reflector-network/reflector-contract && cd reflector-contract
git checkout b006d297ac1a11dbf97de5f74b9e45dac1acb14a
stellar contract build --package reflector-pulse-contract
sha256sum target/wasm32v1-none/release/reflector_pulse_contract.wasm
```
