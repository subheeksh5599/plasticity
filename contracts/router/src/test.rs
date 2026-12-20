extern crate std;

use super::*;
use plasticity_pool::{Asset, Pool, PoolClient as RealPool, PriceData, PRICE_ONE};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, Symbol,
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
    deep: RealPool<'a>,
    small: RealPool<'a>,
    router: RouterClient<'a>,
}

/// Two Plasticity pools for the same pair and oracle: a deep one and a small one.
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
    let mk = |env: &Env| env.register(Pool, (a.clone(), b.clone(), oracle_id.clone(), Asset::Other(Symbol::new(env, "A")), SETTLE, 600u64, 6u32));
    let (deep_id, small_id) = (mk(&env), mk(&env));
    let router_id = env.register(Router, (vec![&env, deep_id.clone(), small_id.clone()],));
    let w = W {
        deep: RealPool::new(&env, &deep_id),
        small: RealPool::new(&env, &small_id),
        router: RouterClient::new(&env, &router_id),
        env, a, b, oracle,
    };
    let lp = w.funded(1_000_000 * UNIT);
    w.deep.deposit(&lp, &(100_000 * UNIT), &(100_000 * UNIT));
    w.small.deposit(&lp, &(10_000 * UNIT), &(10_000 * UNIT));
    w
}

impl W<'_> {
    fn funded(&self, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.a).mint(&who, &amount);
        StellarAssetClient::new(&self.env, &self.b).mint(&who, &amount);
        who
    }
    fn bal(&self, token: &Address, who: &Address) -> i128 {
        TokenClient::new(&self.env, token).balance(who)
    }
    /// A trader the deep pool has learned to charge more: 12 trades there, each just before the
    /// oracle moves 5%, each settled toxic. The small pool has never seen them.
    fn shark(&self) -> Address {
        let shark = self.funded(100_000 * UNIT);
        for _ in 0..12 {
            let id = self.deep.swap(&shark, &self.b, &(3_000 * UNIT), &0);
            let (p, _) = self.deep.price();
            self.oracle.set(&(p * 105 / 100));
            self.env.ledger().with_mut(|l| {
                l.sequence_number += SETTLE;
                l.timestamp += 5 * SETTLE as u64;
            });
            self.deep.settle(&id.trader, &id.n);
            // the other pool's price follows the market, as arbitrage would make it
            let (ra, rb) = self.small.reserves();
            let lp = self.funded(1_000_000 * UNIT);
            let target = self.deep.price().0;
            let want_rb = ra * target / PRICE_ONE;
            if want_rb > rb { self.small.swap(&lp, &self.b, &((want_rb - rb) / 2), &0); }
            self.oracle.set(&self.deep.price().0);
        }
        shark
    }
}

#[test]
fn quotes_are_each_pools_own_answer() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    let legs = w.router.quotes(&t, &w.a, &(100 * UNIT));
    assert_eq!(legs.len(), 2);
    for (leg, pool) in legs.iter().zip([&w.deep, &w.small]) {
        let q = pool.quote(&t, &w.a, &(100 * UNIT));
        assert_eq!((leg.pool, leg.amount_out, leg.fee_bps, leg.score), (pool.address.clone(), q.amount_out, q.fee_bps, q.score));
    }
}

#[test]
fn an_ordinary_trade_goes_to_the_pool_that_pays_most() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    let dq = w.deep.quote(&t, &w.a, &(500 * UNIT));
    let sq = w.small.quote(&t, &w.a, &(500 * UNIT));
    assert!(dq.amount_out > sq.amount_out, "same fee, deeper pool, less price impact");
    let r = w.router.swap(&t, &w.a, &(500 * UNIT), &0, &1000);
    assert_eq!((r.pool.clone(), r.amount_out, r.fee_bps, r.over_cap), (w.deep.address.clone(), dq.amount_out, dq.fee_bps, 0));
    let tr = w.deep.trade(&t, &r.trade.n).unwrap();
    assert_eq!(tr.fee_bps, r.fee_bps, "the pool charged exactly the fee the router compared");
    assert_eq!(w.bal(&w.b, &t), 1_000 * UNIT + dq.amount_out);
    assert_eq!((w.bal(&w.a, &w.router.address), w.bal(&w.b, &w.router.address)), (0, 0), "the router never holds tokens");
    assert_eq!(w.small.trades(), 0);
}

#[test]
fn a_fee_cap_routes_around_a_pool_whose_network_charges_more() {
    let w = world();
    let shark = w.shark();
    let amount = 300 * UNIT;
    let dq = w.deep.quote(&shark, &w.b, &amount);
    let sq = w.small.quote(&shark, &w.b, &amount);
    assert!(dq.fee_bps > sq.fee_bps, "the deep pool learned this trader: {} vs {} bps", dq.fee_bps, sq.fee_bps);

    // capped at the small pool's fee, the router leaves the deep pool out
    let r = w.router.swap(&shark, &w.b, &amount, &0, &sq.fee_bps);
    assert_eq!((r.pool, r.fee_bps, r.over_cap), (w.small.address.clone(), sq.fee_bps, 1));
}

#[test]
fn a_cap_below_every_pools_fee_reverts_and_nothing_moves() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    let (a0, b0) = (w.bal(&w.a, &t), w.bal(&w.b, &t));
    let cap = plasticity_net::BASE_FEE_BPS - 1;
    assert_eq!(w.router.try_swap(&t, &w.a, &(100 * UNIT), &0, &cap), Err(Ok(Error::NoPoolUnderCap)));
    assert_eq!(w.router.best(&t, &w.a, &(100 * UNIT), &cap), None);
    assert_eq!((w.bal(&w.a, &t), w.bal(&w.b, &t), w.deep.trades(), w.small.trades()), (a0, b0, 0, 0));
}

#[test]
fn best_says_what_swap_will_do() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    let b = w.router.best(&t, &w.a, &(500 * UNIT), &1000).unwrap();
    let r = w.router.swap(&t, &w.a, &(500 * UNIT), &0, &1000);
    assert_eq!((b.pool, b.amount_out, b.fee_bps), (r.pool, r.amount_out, r.fee_bps));
}

#[test]
fn the_chosen_pool_still_enforces_min_out() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    let b = w.router.best(&t, &w.a, &(100 * UNIT), &1000).unwrap();
    assert!(w.router.try_swap(&t, &w.a, &(100 * UNIT), &(b.amount_out + 1), &1000).is_err());
}

#[test]
fn a_routed_swap_needs_the_traders_signature() {
    let w = world();
    let t = w.funded(1_000 * UNIT);
    w.env.set_auths(&[]);
    assert!(w.router.try_swap(&t, &w.a, &(100 * UNIT), &0, &1000).is_err());
}
