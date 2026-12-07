/**
 * The one runnable check on the Fed odds maths: `node scripts/fed-check.mts`.
 *
 * Same shape as `bls-check.mts`. Covers turning Kalshi's "top of the range above K%"
 * ladder into odds per range, the lower/same/higher split, reading a settled meeting,
 * and choosing between the New York Fed's report and a newer decision.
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

const { ladder, ranges, likeliest, versusToday, decidedUpper, todayRange } = await import("../src/lib/sources/fed.ts");

const m = (strike: number, bid: string, ask: string, pBid = bid, pAsk = ask, result = "") => ({
  floor_strike: strike,
  yes_bid_dollars: bid,
  yes_ask_dollars: ask,
  previous_yes_bid_dollars: pBid,
  previous_yes_ask_dollars: pAsk,
  result,
});
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

// A ladder like Dec 2026's: hike to 4.00–4.25% heavily favoured. Given out of order.
const rungs = ladder([
  m(4.25, "0.0100", "0.0200", "0.0300", "0.0400"),
  m(3.75, "0.9900", "1.0000"),
  m(4.0, "0.9800", "0.9900", "0.9500", "0.9700"),
]);
assert.deepEqual(rungs.map((r) => r.strike), [3.75, 4, 4.25]);
const rs = ranges(rungs);
assert.deepEqual(rs.map((r) => r.label), ["3.50–3.75% or lower", "3.75–4.00%", "4.00–4.25%", "4.25–4.50% or higher"]);
close(rs.reduce((a, r) => a + r.p, 0), 1);
close(rs[2].p, 0.985 - 0.015);
close(rs[2].prev!, 0.96 - 0.035);

assert.equal(likeliest(rs)!.label, "4.00–4.25%");

// The favourite must be a range or two wide, never open-ended or wide from dropped steps.
const wide = ranges(ladder([m(2.75, "0.9000", "0.9200"), m(5.0, "0.0500", "0.1000")]));
assert.equal(wide[1].label, "2.75–5.00%");
assert.equal(likeliest(wide), null);
assert.equal(likeliest(ranges(ladder([m(4.0, "0.0100", "0.0200")]))), null, "open-ended favourite");
assert.equal(ranges(ladder([m(0, "0.9700", "0.9900"), m(0.25, "0.9700", "0.9900")]))[0].label, "Below zero");

// Lower / same / higher against today's 3.75–4.00%.
const v = versusToday(rungs, 4)!;
close(v.lower, 1 - 0.995);
close(v.same, 0.995 - 0.985);
close(v.higher, 0.985);
assert.equal(versusToday(rungs, 5), null, "a range off the ladder gives no split");

// Steps priced out of order are averaged together, so no range goes negative.
const pooled = ranges(ladder([m(4.0, "0.5000", "0.6000"), m(4.25, "0.6000", "0.7000")]));
assert.ok(pooled.every((r) => r.p >= 0));
close(pooled[1].p, 0);
close(pooled[2].p, 0.6);

// One thin low step no longer drags every step above it down (March 2027 on 7 Dec).
const march = ladder([m(1.0, "0.9200", "1.0000"), m(1.25, "0.9700", "1.0000"), m(1.5, "0.9800", "0.9900"), m(4.0, "0.9600", "0.9900")]);
close(march[0].p, (0.96 + 0.985 + 0.985) / 3);
close(march[3].p, 0.975);

// Exactly 20 cents apart is always kept, whatever the float subtraction says.
assert.equal(ladder([m(4.0, "0.6000", "0.8000"), m(4.25, "0.7000", "0.9000")]).length, 2);

// Offers more than 20 cents apart: the step is dropped and its odds merge into a wider range.
const gap = ranges(ladder([m(4.0, "0.9000", "0.9200"), m(4.25, "0.0100", "0.5100"), m(4.5, "0.0100", "0.0300")]));
assert.deepEqual(gap.map((r) => r.label), ["3.75–4.00% or lower", "4.00–4.50%", "4.50–4.75% or higher"]);

// A day-ago price unusable on any step blanks "vs yesterday" for the whole meeting.
assert.ok(ranges(ladder([m(4.0, "0.5", "0.6"), m(4.25, "0.1", "0.2", "0.02", "0.68")])).every((r) => r.prev == null));

// A meeting nobody is quoting reads as nothing, not as odds.
assert.deepEqual(ranges(ladder([m(4.0, "0.2500", "0.9800"), m(4.25, "0.0100", "0.5100")])), []);

// Settled meeting: top of the range is the lowest "no" with "yes" one step below.
assert.equal(decidedUpper([m(3.75, "1", "1", "1", "1", "yes"), m(4, "0", "0", "0", "0", "no"), m(4.25, "0", "0", "0", "0", "no")]), 4);
assert.equal(decidedUpper([m(3.75, "1", "1", "1", "1", "yes"), m(4, "0", "0", "0", "0", "")]), null, "not settled yet");
assert.equal(decidedUpper([m(4, "0", "0", "0", "0", "no")]), null, "no step below to confirm");

// The report wins unless a decision is newer; a decision the same day beats that morning's report.
// Decided but not yet settled: today's range is unknown, never the old one.
assert.equal(todayRange({ lower: 3.75, upper: 4, source: "New York Fed", asOf: Date.parse("2026-12-09") }, { date: Date.parse("2026-12-09T19:00:00Z"), upper: null }), null);
const report = { lower: 3.75, upper: 4, source: "New York Fed", asOf: Date.parse("2026-12-09") };
assert.equal(todayRange(report, { date: Date.parse("2026-10-28T18:00:00Z"), upper: 4 })!.source, "New York Fed");
const after = todayRange(report, { date: Date.parse("2026-12-09T19:00:00Z"), upper: 4.25 })!;
assert.deepEqual([after.lower, after.upper, after.source], [4, 4.25, "Fed decision"]);
assert.equal(todayRange({ ...report, asOf: Date.parse("2026-12-10") }, { date: Date.parse("2026-12-09T19:00:00Z"), upper: 4.25 })!.source, "New York Fed");
assert.equal(todayRange(null, null), null);

console.log("fed-check: all passed");
