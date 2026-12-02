/**
 * The one runnable check on the volatility <-> liquidity test: `node scripts/vol-liquidity-check.mts`.
 *
 * The maths was checked number for number against the owner's Python script on 90
 * real days (2026-12-01, every figure within 3e-10). This guards what a later edit
 * could break quietly: the CSV reduction and its band filter, the regression and
 * prediction scores, the quantile rule, and how the verdicts add up.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith("@/")) return next(pathToFileURL(resolve("src", spec.slice(2) + ".ts")).href, ctx);
    return next(spec, ctx);
  },
});

const { reduceDay, ols, grangerF, quantile, judgeLeadLag, judgeAsymmetry, overall } = await import("../src/lib/volLiquidity.ts");

const t0 = Date.UTC(2026, 10, 30);
const MIN = 60_000;

// Ten 1-minute candles: the first bar (00:00-00:05) ends where its open began, the
// second climbs. Header row included, as Binance now ships it.
const prices = [100, 101, 99, 102, 100, 100.5, 101, 101.5, 102, 103];
const klines = [
  "open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore",
  ...prices.map((c, i) => [t0 + i * MIN, i ? prices[i - 1] : 100, 0, 0, c, 0, 0, 1000, 0, 0, 600, 0].join(",")),
].join("\n");
const ts = (m: number) => new Date(t0 + m * MIN).toISOString().replace("T", " ").slice(0, 19);
const depth = [
  "timestamp,percentage,depth,notional",
  ...[0.5, 1.5, 5.5, 6.5].flatMap((m) => [
    `${ts(m)},-1.00,0,200`,
    `${ts(m)},1.00,0,100`,
    `${ts(m)},-0.20,0,999999`, // the tighter band must be ignored
    `${ts(m)},0.20,0,999999`,
  ]),
].join("\n");

const day = reduceDay("2026-11-30", klines, depth);
assert.deepEqual(day.t, [t0, t0 + 5 * MIN]);
assert.equal(day.ret[0], 0, "a bar that ends where it began is exactly flat, not rounding noise");
assert.ok(Math.abs(day.ret[1] - Math.log(103 / 100)) < 1e-12);
assert.ok(day.rv[0] > 0, "the flat bar still swung inside");
assert.deepEqual(day.depth, [300, 300], "depth is +/-1% only, bids plus asks");
assert.deepEqual([day.bid[0], day.ask[0]], [200, 100]);
assert.equal(day.vol[0], 5000);
assert.equal(day.flow[0], 5 * (2 * 600 - 1000), "net flow = taker buys minus taker sells");

// Least squares recovers an exact line, and numpy's quantile rule.
const fit = ols([3, 5, 7, 9], [[1], [2], [3], [4]]);
assert.ok(Math.abs(fit.beta[0] - 1) < 1e-9 && Math.abs(fit.beta[1] - 2) < 1e-9);
assert.ok(Math.abs(quantile([1, 2, 3, 4], 0.95) - 3.85) < 1e-12);

// A planted lead: y follows x one step later. x must predict y, not the reverse.
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) - 0.5;
const x = Array.from({ length: 2000 }, rnd);
const y = x.map((_, i) => (i ? 0.8 * x[i - 1] : 0) + 0.2 * rnd());
assert.ok(grangerF(y, x, 6) > 100, "x leads y");
assert.ok(grangerF(x, y, 6) < 5, "y does not lead x");

// Verdicts: both scores past 2.1 is a loop; one is one-way.
const ll = (vd: number, dv: number) => judgeLeadLag({ fVolToDepth: vd, fDepthToVol: dv } as never);
assert.equal(ll(3, 3).tone, "yes");
assert.equal(ll(3, 1).tone, "partly");
assert.equal(ll(1, 1).tone, "no");

// Selloff vs rally: "drains more" follows the sign, not the size. Selloffs draining
// while rallies add depth is the theory's own case, not "about equal".
const side = { n: 0, bid: 0, ask: 0 };
const asym = (up: number, down: number, diffT: number) =>
  judgeAsymmetry({ up: { b: up, t: up * 1000 }, down: { b: down, t: down * 1000 }, diffT, selloffs: side, rallies: side });
assert.equal(asym(0.004, -0.004, -6).state, "selloffs drain more");
assert.match(asym(0.004, -0.004, -6).text, /only selloffs drain/);
assert.equal(asym(-0.002, -0.004, -3).state, "selloffs drain more");
assert.equal(asym(-0.004, -0.002, 3).state, "rallies drain more");
assert.equal(asym(-0.004, -0.0039, 0.2).state, "about equal");
assert.equal(asym(0.001, 0.001, 0).tone, "no");

// The overall call. A test that could not run is left out of the count, never scored as a no.
const v = (tone: "yes" | "partly" | "no" | "na") => ({ tone, state: "", text: "", short: "" });
assert.match(overall(-0.3, [v("yes"), v("yes"), v("yes"), v("yes")], v("no")).headline, /^Yes\. 4 of 4/);
assert.match(overall(-0.3, [v("yes"), v("yes"), v("yes"), v("no")], v("no")).headline, /^Mostly yes\. 3 of 4/);
assert.match(overall(-0.3, [v("yes"), v("partly"), v("partly"), v("no")], v("no")).headline, /^Partly\. 1 of 4 tests fully back it, 2 in part/);
assert.match(overall(-0.3, [v("no"), v("partly"), v("no"), v("no")], v("no")).headline, /^Mostly no/);
assert.match(overall(-0.3, [v("yes"), v("yes"), v("na"), v("yes")], v("no")).headline, /^Yes\. 3 of 3/);
assert.match(overall(0.1, [v("yes"), v("yes"), v("yes"), v("yes")], v("no")).headline, /^No\./, "no starting point, no loop");
assert.match(overall(-0.3, [v("yes"), v("yes"), v("yes"), v("yes")], v("yes")).bottomLine, /^Price impact grows faster/);
assert.match(overall(-0.3, [v("yes"), v("yes"), v("yes"), v("no")], v("no")).bottomLine, /^Price impact stops growing.*no sign/);
assert.match(overall(-0.3, [v("no"), v("no"), v("no"), v("no")], { ...v("no"), state: "absorbed" }).bottomLine, /^Price impact grows slower/);

console.log("vol-liquidity-check: all assertions passed");
