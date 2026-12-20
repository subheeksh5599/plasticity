//! The pool against the real Reflector oracle contract, not a stand-in.
//!
//! `testdata/reflector_pulse.wasm` is ReflectorPulse built from its public source (see
//! `testdata/README.md` for the commit and how to rebuild it). Each test deploys it in the
//! Soroban test environment, configures it as its admin would, publishes prices with its own
//! `set_price` on its own 5-minute grid, and runs Plasticity's swap and settle against it.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    vec, Address, Bytes, Env, Symbol,
};

mod reflector {
    soroban_sdk::contractimport!(file = "testdata/reflector_pulse.wasm");
}

const UNIT: i128 = 10_000_000;
const DECIMALS: u32 = 14; // the testnet feed's, per deployments.testnet.json
const RESOLUTION_MS: u32 = 300_000; // five minutes
const T0: u64 = 1_800_000_000; // a multiple of 300 s
const SETTLE: u32 = 60; // pool 8's delay: 60 ledgers, 300 s nominal
const MAX_AGE: u64 = 900;

struct World<'a> {
    env: Env,
    a: Address,
    b: Address,
    oracle: reflector::Client<'a>,
    pool: PoolClient<'a>,
}

fn world<'a>() -> World<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1000;
        l.timestamp = T0;
    });
    let issuer = Address::generate(&env);
    let a = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let b = env.register_stellar_asset_contract_v2(issuer).address();

    let oracle_id = env.register(reflector::WASM, ());
    let oracle = reflector::Client::new(&env, &oracle_id);
    oracle.config(&reflector::ConfigData {
        admin: Address::generate(&env),
        history_retention_period: 24 * 3600 * 1000,
        assets: vec![&env, reflector::Asset::Other(Symbol::new(&env, "XLM"))],
        base_asset: reflector::Asset::Other(Symbol::new(&env, "USD")),
        decimals: DECIMALS,
        resolution: RESOLUTION_MS,
        cache_size: 0,
        fee_config: reflector::FeeConfig::None,
    });
    let w0 = World { env: env.clone(), a: a.clone(), b: b.clone(), oracle, pool: PoolClient::new(&env, &oracle_id) };
    w0.publish(PRICE_ONE); // 1 A = 1 B at T0
    let pool_id = env.register(
        Pool,
        (a.clone(), b.clone(), oracle_id.clone(), Asset::Other(Symbol::new(&env, "XLM")), SETTLE, MAX_AGE, 6u32),
    );
    World { pool: PoolClient::new(&env, &pool_id), ..w0 }
}

impl World<'_> {
    fn funded(&self, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.a).mint(&who, &amount);
        StellarAssetClient::new(&self.env, &self.b).mint(&who, &amount);
        who
    }
    /// Move the clock forward, one ledger per 5 seconds.
    fn advance_secs(&self, secs: u64) {
        self.env.ledger().with_mut(|l| {
            l.sequence_number += (secs / 5) as u32;
            l.timestamp += secs;
        });
    }
    /// Publish a price the way Reflector's nodes do: on the current 5-minute boundary, in ms.
    fn publish(&self, price: i128) {
        let now_ms = self.env.ledger().timestamp() * 1000;
        let ts = now_ms / RESOLUTION_MS as u64 * RESOLUTION_MS as u64;
        let mut mask = [0u8; 32];
        mask[0] = 1; // asset 0 (XLM) updated
        self.oracle.set_price(
            &reflector::PriceUpdate { prices: vec![&self.env, price], mask: Bytes::from_array(&self.env, &mask) },
            &ts,
        );
    }
    fn liquid(&self) {
        let lp = self.funded(1_000_000 * UNIT);
        self.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    }
}

#[test]
fn reads_the_real_oracles_price_and_decimals() {
    let w = world();
    assert_eq!(w.pool.config().oracle_decimals, DECIMALS);
    let p = w.oracle.lastprice(&reflector::Asset::Other(Symbol::new(&w.env, "XLM"))).unwrap();
    assert_eq!(p.timestamp, T0, "Reflector answers in seconds");
    w.liquid();
    let (pool_p, oracle_p) = w.pool.price();
    assert_eq!(oracle_p, PRICE_ONE);
    assert_eq!(pool_p, PRICE_ONE);
}

#[test]
fn a_swap_is_priced_with_the_real_oracle_and_settled_at_maturity() {
    let w = world();
    w.liquid();
    w.advance_secs(120); // swap at T0 + 120
    let t = w.funded(1_000 * UNIT);
    let id = w.pool.swap(&t, &w.a, &(100 * UNIT), &0); // sells A
    assert_eq!(w.pool.trade(&id.trader, &id.n).unwrap().timestamp, T0 + 120);

    // Maturity is T0 + 420; Reflector's record for it is the T0 + 300 one.
    w.advance_secs(180); // T0 + 300
    w.publish(PRICE_ONE * 90 / 100); // A fell 10%
    w.advance_secs(120); // T0 + 420: matured
    let s = w.pool.settle(&id.trader, &id.n);
    assert_eq!(s.label, 1, "the pool took A that was worth 10% less by maturity");
    assert!(s.pool_pnl < 0);
}

#[test]
fn a_late_settle_against_the_real_oracle_gets_the_same_label() {
    let settle_after = |extra_secs: u64| {
        let w = world();
        w.liquid();
        w.advance_secs(120);
        let t = w.funded(1_000 * UNIT);
        let id = w.pool.swap(&t, &w.a, &(100 * UNIT), &0);
        w.advance_secs(180);
        w.publish(PRICE_ONE * 90 / 100); // the record at maturity
        w.advance_secs(120);
        // later rounds: the price swings back up, which would make the trade look benign
        let mut left = extra_secs;
        while left >= 300 {
            w.advance_secs(300);
            w.publish(PRICE_ONE * 125 / 100);
            left -= 300;
        }
        w.pool.settle(&id.trader, &id.n)
    };
    let on_time = settle_after(0);
    for late in [300, 900, 3_000] {
        let s = settle_after(late);
        assert_eq!((s.label, s.pool_pnl), (on_time.label, on_time.pool_pnl), "settled {late} s late");
    }
}

#[test]
fn no_record_for_the_maturity_round_is_refused() {
    let w = world();
    w.liquid();
    w.advance_secs(120);
    let t = w.funded(1_000 * UNIT);
    let id = w.pool.swap(&t, &w.a, &(100 * UNIT), &0);
    // The T0 + 300 round is skipped (no update published), so maturity has no record.
    w.advance_secs(300);
    assert_eq!(w.pool.try_settle(&id.trader, &id.n).unwrap_err().unwrap(), Error::NoMaturityPrice.into());
    // A record from a later round doesn't stand in for it.
    w.advance_secs(300);
    w.publish(PRICE_ONE);
    assert_eq!(w.pool.try_settle(&id.trader, &id.n).unwrap_err().unwrap(), Error::NoMaturityPrice.into());
}

#[test]
fn a_record_from_before_the_swap_is_never_the_label() {
    // A pool configured with a delay shorter than Reflector's resolution: maturity can round
    // down to the round the trader already saw. Settle must refuse rather than use it.
    let w = world();
    let short = w.env.register(
        Pool,
        (w.a.clone(), w.b.clone(), w.oracle.address.clone(), Asset::Other(Symbol::new(&w.env, "XLM")), 12u32, MAX_AGE, 6u32),
    );
    let pool = PoolClient::new(&w.env, &short);
    let lp = w.funded(1_000_000 * UNIT);
    pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    w.advance_secs(60);
    let t = w.funded(1_000 * UNIT);
    let id = pool.swap(&t, &w.a, &(100 * UNIT), &0); // at T0 + 60, maturity T0 + 120 -> round T0
    w.advance_secs(60);
    assert_eq!(pool.try_settle(&id.trader, &id.n).unwrap_err().unwrap(), Error::NoMaturityPrice.into());
}

#[test]
fn a_stale_real_oracle_stops_swaps() {
    let w = world();
    w.liquid();
    w.advance_secs(MAX_AGE + 5); // no new rounds published
    let t = w.funded(1_000 * UNIT);
    assert_eq!(w.pool.try_swap(&t, &w.a, &(10 * UNIT), &0).unwrap_err().unwrap(), Error::StaleOraclePrice.into());
    w.publish(PRICE_ONE);
    w.pool.swap(&t, &w.a, &(10 * UNIT), &0);
}

#[test]
fn an_asset_the_oracle_does_not_quote_is_refused() {
    let w = world();
    let other = w.env.register(
        Pool,
        (w.a.clone(), w.b.clone(), w.oracle.address.clone(), Asset::Other(Symbol::new(&w.env, "BTC")), SETTLE, MAX_AGE, 6u32),
    );
    let pool = PoolClient::new(&w.env, &other);
    let lp = w.funded(1_000_000 * UNIT);
    pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    let t = w.funded(1_000 * UNIT);
    assert_eq!(pool.try_swap(&t, &w.a, &(10 * UNIT), &0).unwrap_err().unwrap(), Error::NoOraclePrice.into());
}
