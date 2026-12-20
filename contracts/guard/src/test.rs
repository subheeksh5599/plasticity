extern crate std;

use super::*;
use plasticity_pool::{Asset, Pool, PoolClient as RealPool, PriceData, PRICE_ONE};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env, Symbol,
};

const UNIT: i128 = 10_000_000;
const SETTLE: u32 = 12;

// A stand-in for Reflector, as in the pool's own tests.
#[contract]
pub struct TestOracle;

#[contractimpl]
impl TestOracle {
    pub fn set(env: Env, price: i128) {
        env.storage().instance().set(&0u32, &(price, env.ledger().timestamp()));
        let mut h: soroban_sdk::Vec<(i128, u64)> = env.storage().instance().get(&1u32).unwrap_or(soroban_sdk::Vec::new(&env));
        h.push_back((price, env.ledger().timestamp()));
        env.storage().instance().set(&1u32, &h);
    }
    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        let v: Option<(i128, u64)> = env.storage().instance().get(&0u32);
        v.map(|(price, timestamp)| PriceData { price, timestamp })
    }
    /// The latest price set at or before `timestamp`, like Reflector's record for a time.
    pub fn price(env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        let h: soroban_sdk::Vec<(i128, u64)> = env.storage().instance().get(&1u32).unwrap_or(soroban_sdk::Vec::new(&env));
        h.iter().filter(|(_, t)| *t <= timestamp).last().map(|(price, timestamp)| PriceData { price, timestamp })
    }
    pub fn decimals(_env: Env) -> u32 {
        14
    }
}

struct W<'a> {
    env: Env,
    a: Address,
    b: Address,
    oracle: TestOracleClient<'a>,
    pool: RealPool<'a>,
    guard: GuardClient<'a>,
}

fn world<'a>() -> W<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1000;
        l.timestamp = 1_800_000_000;
    });
    let issuer = Address::generate(&env);
    let a = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let b = env.register_stellar_asset_contract_v2(issuer).address();
    let oracle_id = env.register(TestOracle, ());
    let oracle = TestOracleClient::new(&env, &oracle_id);
    oracle.set(&PRICE_ONE);
    let pool_id = env.register(Pool, (a.clone(), b.clone(), oracle_id, Asset::Other(Symbol::new(&env, "A")), SETTLE, 600u64, 6u32));
    let pool = RealPool::new(&env, &pool_id);
    let guard_id = env.register(Guard, (pool_id,));
    let guard = GuardClient::new(&env, &guard_id);
    let w = W { env, a, b, oracle, pool, guard };
    let lp = w.funded(1_000_000 * UNIT);
    w.pool.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    w
}

impl W<'_> {
    fn funded(&self, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.a).mint(&who, &amount);
        StellarAssetClient::new(&self.env, &self.b).mint(&who, &amount);
        who
    }
    fn advance(&self, ledgers: u32) {
        self.env.ledger().with_mut(|l| {
            l.sequence_number += ledgers;
            l.timestamp += 5 * ledgers as u64;
        });
    }
    fn bal(&self, token: &Address, who: &Address) -> i128 {
        TokenClient::new(&self.env, token).balance(who)
    }
    /// A trader whose record is mostly toxic: it trades just before the oracle moves, 12 times.
    fn shark(&self) -> Address {
        let shark = self.funded(100_000 * UNIT);
        for _ in 0..12 {
            let id = self.pool.swap(&shark, &self.b, &(3_000 * UNIT), &0);
            let (p, _) = self.pool.price();
            self.oracle.set(&(p * 105 / 100));
            self.advance(SETTLE);
            self.pool.settle(&id.trader, &id.n);
            self.oracle.set(&self.pool.price().0);
        }
        shark
    }
}

#[test]
fn an_ordinary_trade_under_the_cap_goes_through_at_the_quoted_fee() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    let q = w.pool.quote(&t, &w.a, &(100 * UNIT));
    assert_eq!(q.fee_bps, plasticity_net::BASE_FEE_BPS);
    let g = w.guard.swap(&t, &w.a, &(100 * UNIT), &0, &50);
    assert_eq!((g.fee_bps, g.amount_out), (q.fee_bps, q.amount_out));
    let tr = w.pool.trade(&t, &g.trade.n).unwrap();
    assert_eq!(tr.fee_bps, g.fee_bps, "the pool charged exactly the fee the guard checked");
    assert_eq!(w.bal(&w.b, &t), 1_000 * UNIT + q.amount_out);
    assert_eq!(w.bal(&w.a, &w.guard.address), 0, "the guard never holds tokens");
}

#[test]
fn a_fee_over_the_cap_reverts_and_nothing_moves() {
    let w = world();
    let shark = w.shark();
    let q = w.pool.quote(&shark, &w.b, &(3_000 * UNIT));
    assert!(q.fee_bps > plasticity_net::BASE_FEE_BPS, "the network charges this trader more: {}", q.fee_bps);

    let (a0, b0, trades0) = (w.bal(&w.a, &shark), w.bal(&w.b, &shark), w.pool.trades());
    let cap = q.fee_bps - 1;
    assert_eq!(w.guard.try_swap(&shark, &w.b, &(3_000 * UNIT), &0, &cap), Err(Ok(Error::FeeAboveCap)));
    assert_eq!((w.bal(&w.a, &shark), w.bal(&w.b, &shark), w.pool.trades()), (a0, b0, trades0));

    // the same trade at a cap that covers the fee goes through, at that fee
    let g = w.guard.swap(&shark, &w.b, &(3_000 * UNIT), &0, &q.fee_bps);
    assert_eq!(g.fee_bps, q.fee_bps);
    assert_eq!(w.pool.trades(), trades0 + 1);
}

#[test]
fn check_says_what_swap_will_do() {
    let w = world();
    let shark = w.shark();
    let t = w.funded(1_000 * UNIT);
    for (who, tin, amount) in [(&t, &w.a, 100 * UNIT), (&shark, &w.b, 3_000 * UNIT)] {
        let v = w.guard.check(who, tin, &amount, &60);
        let q = w.pool.quote(who, tin, &amount);
        assert_eq!((v.fee_bps, v.score, v.amount_out, v.allowed), (q.fee_bps, q.score, q.amount_out, q.fee_bps <= 60));
        assert_eq!(w.guard.try_swap(who, tin, &amount, &0, &60).is_ok(), v.allowed);
    }
}

#[test]
fn the_pool_still_enforces_min_out() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    let q = w.pool.quote(&t, &w.a, &(100 * UNIT));
    assert!(w.guard.try_swap(&t, &w.a, &(100 * UNIT), &(q.amount_out + 1), &1000).is_err());
}

#[test]
fn a_guarded_swap_needs_the_traders_signature() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    w.env.set_auths(&[]);
    assert!(w.guard.try_swap(&t, &w.a, &(100 * UNIT), &0, &1000).is_err());
}
