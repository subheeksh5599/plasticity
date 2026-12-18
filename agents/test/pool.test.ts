import { test } from "node:test";
import assert from "node:assert/strict";
import { isqrt, PRICE_ONE, profitAtOracle, tradeToPrice } from "../src/pool.ts";

test("isqrt is the integer square root", () => {
  for (const n of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 30n, 10n ** 30n + 7n]) {
    const r = isqrt(n);
    assert.ok(r * r <= n && (r + 1n) * (r + 1n) > n, `n=${n}`);
  }
});

test("tradeToPrice moves a constant-product pool onto the target price", () => {
  const ra = 5_000n * 10n ** 7n, rb = 574n * 10n ** 7n;
  for (const target of [(rb * PRICE_ONE) / ra * 103n / 100n, (rb * PRICE_ONE) / ra * 97n / 100n]) {
    const { aIn, amountIn } = tradeToPrice(ra, rb, target);
    const k = ra * rb;
    const [ra2, rb2] = aIn ? [ra + amountIn, k / (ra + amountIn)] : [k / (rb + amountIn), rb + amountIn];
    const price = (rb2 * PRICE_ONE) / ra2;
    const errBps = Number(((price > target ? price - target : target - price) * 10_000n) / target);
    assert.ok(errBps <= 1, `landed ${errBps} bps away`);
    assert.equal(aIn, target < (rb * PRICE_ONE) / ra, "sells A when the target is below the pool price");
  }
});

test("profitAtOracle signs the result from the trader's side", () => {
  // buy 10 A for 1 B when A is worth 0.2 B: the trader gains 1 B
  assert.equal(profitAtOracle(false, 10_000_000n, 100_000_000n, PRICE_ONE / 5n), 10_000_000n);
  // sell 10 A for 1 B when A is worth 0.2 B: the trader loses 1 B
  assert.equal(profitAtOracle(true, 100_000_000n, 10_000_000n, PRICE_ONE / 5n), -10_000_000n);
});
