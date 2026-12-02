/**
 * The one runnable check on the watchlist's signal rules: `node scripts/watchlist-check.mts`.
 *
 * Same shape and same reasons as `reads-check.mts` and `wrap-check.mts` — no framework,
 * and the `@/` alias mapped by hand because Node does not know it. What is covered here
 * is what can be silently wrong rather than merely bland: that a signal needs its volume,
 * that a stale cross drops off, that the candle still forming is never read, that the
 * volume average excludes the bar it is judging, and that malformed candles produce no
 * signal rather than a confident one.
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

const { RULES, crossUp, ema, newHigh, signalsFor } = await import("../src/lib/watchlist.ts");
type Kline = Awaited<ReturnType<typeof import("../src/lib/sources/exchanges.ts").binanceKlines>>[number];

// ------------------------------------------------------------------ builders

const bars = (closes: number[], vols: number[], highs = closes): Kline[] =>
  closes.map((c, i) => ({ t: i * 3_600_000, o: c, h: highs[i], l: c, c, v: vols[i], takerBuy: 0 }));

/**
 * A long decline into a sharp rally. The 12 crosses the 25 on the SIXTH rally bar —
 * measured, not assumed — so `rally` positions the cross a known distance from the end.
 */
const declineThenRally = (rally: number) => {
  const closes = Array.from({ length: 50 }, (_, i) => 150 - i);
  for (let i = 0; i < rally; i++) closes.push(100 + (i + 1) * 6);
  return closes;
};
const CROSS_AT = 55;

/** Flat volume everywhere except one bar, so a signal's confirmation is unambiguous. */
const volumes = (n: number, spikeAt: number, spike: number) =>
  Array.from({ length: n }, (_, i) => (i === spikeAt ? spike : 100));

/**
 * The candle still forming, which every rule here must ignore. Its volume is a
 * parameter because the first version of this file hardcoded 1: the forming bar then
 * failed the volume gate on its own, and the assertion below meant to prove the bar is
 * EXCLUDED passed just as happily with the exclusion deleted. Proven by replacing
 * `closed()` with the identity function.
 */
const forming = (close: number, high = close, v = 1): Kline => ({ t: 9e12, o: close, h: high, l: close, c: close, v, takerBuy: 0 });

// ------------------------------------------------------------------ the average itself

const tooShort = ema([1, 2, 3], 5);
assert.equal(tooShort.length, 3, "the output tracks the input length even when it cannot seed");
assert.ok(tooShort.every((v) => v === undefined), "too short to seed must produce no averages");
const flat = ema(Array(30).fill(7), 12);
assert.equal(flat[11], 7, "the seed is the simple average of the first span bars");
assert.equal(flat[29], 7, "a flat series must not drift");
assert.equal(flat[10], undefined, "nothing before the seed bar");
// A rising series: the fast average must sit above the slow one, which is the whole
// basis of the cross. Asserted rather than assumed, because an EMA seeded or stepped
// the wrong way can still look plausible in a chart.
const rising = Array.from({ length: 60 }, (_, i) => 100 + i);
assert.ok(ema(rising, 12)[59]! > ema(rising, 25)[59]!, "on a rise the 12 must lead the 25");

// ------------------------------------------------------------------ the cross

const freshBars = [...bars(declineThenRally(6), volumes(56, CROSS_AT, 300)), forming(140)];
const hit = crossUp(freshBars, "12h");
assert.ok(hit, "a cross on triple its usual volume, on the last closed bar, must fire");
assert.equal(hit.kind, "cross");
assert.equal(hit.tf, "12h", "the timeframe is carried through, not inferred");
assert.equal(hit.barsAgo, 0);
assert.ok(Math.abs(hit.volMult - 3) < 1e-9, `volume multiple was ${hit.volMult}`);

// The same cross without the volume behind it is not a signal. The owner asked for
// crosses ON volume; a list mixing the two is a list you have to re-filter by eye.
assert.equal(
  crossUp([...bars(declineThenRally(6), volumes(56, -1, 0)), forming(140)], "12h"),
  null,
  "a cross on ordinary volume must not fire",
);

// Freshness, both sides of the boundary. Two bars back is still fresh; three is gone.
const at = (rally: number) =>
  crossUp([...bars(declineThenRally(rally), volumes(50 + rally, CROSS_AT, 300)), forming(200)], "1d");
assert.equal(at(8)?.barsAgo, 2, "the last bar inside the window must still fire");
assert.equal(at(9), null, "a cross older than the fresh window must drop off the list");

// The candle still forming is never read. Without the trailing forming bar the cross
// IS the last element — and must be ignored, because its close can still move back
// under the slow average before the bar ends.
assert.equal(
  crossUp(bars(declineThenRally(6), volumes(56, CROSS_AT, 300)), "12h"),
  null,
  "the forming candle must not produce a cross",
);

// Exactly on the line. A flat market has the two averages identical to the last bit, so
// the cross test's "was it at or below" is the only thing that lets a breakout out of
// one register at all; with a strict "was it below" this fires nothing.
const flatThenPop = [...bars([...Array(40).fill(100), 200], [...Array(40).fill(100), 400]), forming(200)];
const popped = crossUp(flatThenPop, "1d");
assert.ok(popped, "a breakout from a flat market must fire — the averages sat exactly equal until it");
assert.equal(popped.barsAgo, 0);

// ------------------------------------------------------------------ the 30-day high

// 59 closed bars plus the one still forming. The last closed bar is index 58, so its
// 30-bar window is bars 28..57 — index 28 is the oldest bar INSIDE it, index 27 the
// first one outside. Every bar carries a close AND a high, because the rule reads the
// close and the two assertions at the end of this section prove it: a fixture built
// only out of closes cannot tell a close-based rule from a high-based one.
const HIGH_LAST = 58;
type Bar = { c: number; v: number; h?: number };
const closeSeries = (last: Bar, opts: { older?: Bar & { at: number }; forming?: Bar } = {}) => {
  const closes = [...Array(58).fill(100), last.c];
  const highs = [...Array(58).fill(100), last.h ?? last.c];
  const vols = [...Array(58).fill(100), last.v];
  if (opts.older) {
    closes[opts.older.at] = opts.older.c;
    highs[opts.older.at] = opts.older.h ?? opts.older.c;
  }
  const f = opts.forming;
  return [...bars(closes, vols, highs), forming(f?.c ?? 100, f?.h ?? f?.c ?? 100, f?.v ?? 1)];
};

const broke = newHigh(closeSeries({ c: 105, v: 150 }));
assert.ok(broke, "a close above the previous 30 days, on volume, must fire");
assert.equal(broke.kind, "high");
assert.equal(broke.tf, "1d");
assert.equal(broke.level, 100, "the level reported is the close it cleared, not the new one");
// Exactly at the threshold, and it is the bar's OWN trailing average: 150 against 20
// bars of 100 is 1.5. Folding the signal bar into its own average gives 1.46 and this
// fires nothing — which is the quiet version of the bug, a rule that never triggers.
assert.ok(Math.abs(broke.volMult - 1.5) < 1e-9, `volume multiple was ${broke.volMult}`);

assert.equal(newHigh(closeSeries({ c: 105, v: 100 })), null, "a break on ordinary volume is not a signal");
assert.equal(newHigh(closeSeries({ c: 100, v: 150 })), null, "matching the old close is not clearing it");
assert.equal(
  newHigh(closeSeries({ c: 100, v: 150 }, { forming: { c: 500, h: 500, v: 10_000 } })),
  null,
  "a high set by the forming candle must not fire",
);

// The window's exact length, both edges. With every prior close identical the rule could
// read any number of bars and still find 100 — so a shortened window survived the whole
// suite. A higher close on the OLDEST bar inside the window must block the break; the
// same close one bar further back must not.
assert.equal(
  newHigh(closeSeries({ c: 105, v: 150 }, { older: { at: HIGH_LAST - RULES.highWindow, c: 110, v: 100 } })),
  null,
  `a close ${RULES.highWindow} bars old must still count against the break`,
);
const clearedIt = newHigh(
  closeSeries({ c: 105, v: 150 }, { older: { at: HIGH_LAST - RULES.highWindow - 1, c: 110, v: 100 } }),
);
assert.ok(clearedIt, "a close older than the window must not block the break");
assert.equal(clearedIt.level, 100, "the level is the highest close INSIDE the window");
assert.equal(newHigh(bars([1, 2, 3], [1, 1, 1])), null, "too little history to know what the high was");

// Closes, not wicks — both directions. These two are the whole reason the rule changed,
// and each one alone fails against a rule reading highs.
//
// A spike inside the window must not block a genuine break: this coin closed at 105
// against 30 days of closes at 100, while one old bar wicked to 200 and closed at 90.
// Read on highs, 105 never clears 200 and the signal is lost.
const pastSpike = newHigh(closeSeries({ c: 105, v: 150 }, { older: { at: 40, c: 90, h: 200, v: 100 } }));
assert.ok(pastSpike, "an old rejected spike must not hide a real close-based break");
assert.equal(pastSpike.level, 100, "the level is the highest CLOSE cleared, not the old wick");

// And a spike on the signal bar itself must not count as one: wicked to 200, closed at
// 95, below the window's closes. This is AKE on 20 September 2026 in miniature, the row
// that read "broke $0.0885" under a price of $0.0495. Read on highs, it fires.
assert.equal(
  newHigh(closeSeries({ c: 95, h: 200, v: 150 })),
  null,
  "a spike that closes back below the range is a rejection, not a break",
);

// ------------------------------------------------------------------ both at once, and garbage in

// Three, not two: the daily fixture is 58 flat closes then a jump on volume, which is
// both a break of the 30-day close AND a cross out of a flat market, and the 12-hour
// series carries its own cross. A coin really can show all three at once.
const both = signalsFor(freshBars, closeSeries({ c: 105, v: 150 }));
assert.deepEqual(both.map((x) => `${x.kind}:${x.tf}`).sort(), ["cross:12h", "cross:1d", "high:1d"]);
assert.equal(new Set(both.map((x) => `${x.kind}:${x.tf}`)).size, both.length, "no signal may be listed twice");
assert.equal(signalsFor([], []).length, 0, "no candles, no signals");

// Malformed candles must produce nothing rather than a confident wrong row — the same
// rule the Daily Brief and the READ strip work to: no line fires on missing data.
const broken = bars(Array(60).fill(NaN), Array(60).fill(NaN));
for (const [name, fn] of [
  ["crossUp", () => crossUp(broken, "1d")],
  ["newHigh", () => newHigh(broken)],
] as const) {
  let out;
  assert.doesNotThrow(() => (out = fn()), `${name} threw on NaN candles`);
  assert.equal(out, null, `${name} signalled on NaN candles`);
}
const partial = bars(Array(60).fill(100), [...Array(59).fill(100), NaN]);
assert.equal(newHigh(partial), null, "a NaN volume must not pass the volume test");

// And the thresholds the widget prints are the ones the rules ran on.
assert.equal(RULES.fast, 12);
assert.equal(RULES.slow, 25);
assert.equal(RULES.highWindow, 30);

console.log("watchlist-check: all assertions passed");
