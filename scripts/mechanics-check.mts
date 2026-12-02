/**
 * The one runnable check on the Mechanics tab's rules: `node scripts/mechanics-check.mts`.
 *
 * Covers what can be silently wrong: a setup never fires against order flow, on flat
 * flow, or on a missing feed; the stop steps past a big order sitting just beyond it;
 * the target obeys the reward window; far clusters do not vote; the calendar dates.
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

const { buildMechanics, calendar, correlation, flowShare, sessionRange, RULES } = await import("../src/lib/mechanics.ts");

const now = Date.UTC(2026, 10, 17, 12); // Tue 17 Nov 2026
const HOUR = 3600_000;
// 30 closed hourly bars ending at `now`, plus nothing forming.
const flow = (delta: number) => ({ series: Array.from({ length: 30 }, (_, i) => ({ t: now - (30 - i) * HOUR, delta })) });
const book = (bidShare: number, walls = { bids: [] as object[], asks: [] as object[] }) => ({
  mid: 100_000, bidShare, reach: 1, bidTotal: bidShare, askTotal: 100 - bidShare, walls,
});
const atr = (week: number, month: number) => ({
  sessions: [0, 1, 2].map(() => ({ windows: [{ days: 7, pct: week }, { days: 30, pct: month }, { days: 90, pct: 1 }] })),
});
const map = (levels: [number, number, "long" | "short"][]) => ({
  candles: [{ c: 100_000 }],
  levels: levels.map(([price, value, side]) => ({ price, value, side })),
});
// Stop range 2% => stop 98,000 on a long; target window 3%..8%.
const base = { now, atr: atr(2, 1.5), heatmap: map([[104_000, 100, "short"], [97_000, 20, "long"]]) };

// Range: the larger of the 7- and 30-day means; null if a session is missing.
assert.equal(sessionRange(atr(2, 1.5)), 2);
assert.equal(sessionRange(atr(1, 1.5)), 1.5);
assert.equal(sessionRange({ sessions: [] }), null);

// Flow share: only closed hours count, tested by time; thin data is null.
assert.equal(flowShare(flow(5), now)!.share, 1);
assert.equal(flowShare({ series: [{ t: now - HOUR, delta: 1 }] }, now), null);
{
  const closed = Array.from({ length: 24 }, (_, i) => ({ t: now - (24 - i) * HOUR, delta: -1 }));
  // Spot ends in the forming hour: it must not count.
  assert.equal(flowShare({ series: [...closed, { t: now - 60_000, delta: 1e9 }] }, now)!.share, -1);
  // Futures end in a closed hour: the newest bar must count.
  assert.equal(flowShare({ series: closed }, now)!.net, -24);
}

// A series whose newest closed bar is hours old is stale, not the last 24 hours.
assert.equal(flowShare(flow(5), now + 10 * HOUR), null);

// Strong long: flow up, book up, fuel above.
{
  const m = buildMechanics({ ...base, book: book(70), spot: flow(5) });
  assert.ok(m.setup.fired && m.setup.side === "long" && m.setup.grade === "strong");
  if (m.setup.fired) {
    assert.equal(m.setup.target, 104_000);
    assert.ok(Math.abs(m.setup.stop - 98_000) < 1e-6);
    assert.ok(m.setup.reward >= RULES.minReward && m.setup.reward <= RULES.maxReward);
  }
}
// Moderate: book neutral.
{
  const m = buildMechanics({ ...base, book: book(50), spot: flow(5) });
  assert.ok(m.setup.fired && m.setup.grade === "moderate");
}
// The flaw the pre-build review found: book and map both lean up, flow is flat or down => nothing.
for (const spot of [flow(0), flow(-5)]) {
  const m = buildMechanics({ ...base, book: book(70), spot });
  assert.equal(m.setup.fired, false, "no long without buying pressure");
}
// Futures flow opposing spot makes the flow mixed => nothing.
assert.equal(buildMechanics({ ...base, book: book(70), spot: flow(5), perp: flow(-5) }).setup.fired, false);
// Flow up, book against => cancelled.
assert.equal(buildMechanics({ ...base, book: book(30), spot: flow(5) }).setup.fired, false);
// Flow up, nothing backs it => nothing.
assert.equal(buildMechanics({ ...base, heatmap: map([[104_000, 50, "short"], [97_000, 50, "long"]]), book: book(50), spot: flow(5) }).setup.fired, false);
// Any of the three feeds missing, or the ranges missing => nothing.
assert.equal(buildMechanics({ ...base, spot: flow(5) }).setup.fired, false);
assert.equal(buildMechanics({ ...base, book: book(70) }).setup.fired, false);
assert.equal(buildMechanics({ now, heatmap: base.heatmap, book: book(70), spot: flow(5) }).setup.fired, false);
// No target inside the window => nothing (cluster at +1% is under 1.5x a 2% stop).
assert.equal(buildMechanics({ ...base, heatmap: map([[101_000, 100, "short"]]), book: book(70), spot: flow(5) }).setup.fired, false);

// A big buy order just under the stop: the stop steps past it, and the reward is re-measured.
{
  const walls = { bids: [{ price: 97_800, usd: 3e6, distance: -2.2 }], asks: [] };
  const m = buildMechanics({ ...base, book: book(70, walls), spot: flow(5) });
  assert.ok(m.setup.fired);
  if (m.setup.fired) {
    assert.ok(m.setup.stop < 97_800 && m.setup.stop > 97_500, `stop should sit just under the wall, got ${m.setup.stop}`);
    assert.ok(Math.abs(m.setup.reward - 4000 / (100_000 - m.setup.stop)) < 1e-9);
  }
}

// Short mirror: stop above, target below, and an estimated cluster just past the stop moves it.
{
  const m = buildMechanics({ ...base, heatmap: map([[96_000, 100, "long"], [102_300, 20, "short"]]), book: book(30), spot: flow(-5) });
  assert.ok(m.setup.fired && m.setup.side === "short" && m.setup.grade === "strong");
  if (m.setup.fired) {
    assert.ok(m.setup.stop > 102_300 && m.setup.stopMoved && m.setup.target === 96_000);
  }
  assert.equal(m.lead, "down");
}
// The setup's stop is not called moved when nothing sat beyond it.
{
  const m = buildMechanics({ ...base, book: book(70), spot: flow(5) });
  assert.ok(m.setup.fired && !m.setup.stopMoved && m.lead === "up");
}
// Ranges missing: the liquidation map takes no side.
assert.equal(buildMechanics({ now, heatmap: base.heatmap }).forces.find((f) => f.id === "liq")!.dir, "flat");

// Far clusters do not vote: $1,000 of shorts 20% away must not outweigh $100 of longs 3% away.
{
  const m = buildMechanics({ ...base, heatmap: map([[120_000, 1000, "short"], [97_000, 100, "long"]]), book: book(50), spot: flow(-5) });
  assert.equal(m.forces.find((f) => f.id === "liq")!.dir, "down");
}

// A malformed feed drops its force rather than printing NaN.
{
  const m = buildMechanics({ now, book: { ...book(70), mid: NaN }, gex: { spot: NaN, totalGex: 1, gammaFlip: null } });
  assert.deepEqual(m.forces.map((f) => f.id), ["rebal"]);
  assert.ok(!JSON.stringify(m).includes("NaN"));
}

// Calendar from Tue 17 Nov 2026: month end Mon 30 Nov, CME last Friday 27 Nov, soonest first.
{
  const cal = calendar(now, [{ expiry: Date.UTC(2026, 10, 18, 8), netGex: -1 }, { expiry: Date.UTC(2026, 10, 27, 8), netGex: -9 }, { expiry: now - 1, netGex: 99 }]);
  const at = (name: string) => new Date(cal.find((e) => e.name.startsWith(name))!.t).toISOString().slice(0, 13);
  assert.equal(at("Month end"), "2026-11-30T21");
  assert.equal(at("CME"), "2026-11-27T16");
  assert.equal(at("Next options"), "2026-11-18T08");
  assert.equal(at("Biggest options"), "2026-11-27T08");
  // A daily expiry carrying 10% of the hedging is listed but not worth a flag; the 90% one is.
  assert.equal(cal.find((e) => e.name.startsWith("Next options"))!.major, false);
  assert.equal(cal.find((e) => e.name.startsWith("Biggest options"))!.major, true);
  assert.ok(calendar(now, [{ expiry: now + HOUR, netGex: 0 }]).every((e) => !e.note.includes(";  ")));
  assert.equal(calendar(now, [{ expiry: now + HOUR, netGex: 5 }]).filter((e) => e.name.includes("options")).length, 1);
  assert.ok(cal.every((e, i) => i === 0 || cal[i - 1].t <= e.t));
  // Once this month's date has passed, it rolls to the next: 31 Dec 2026 is a Thursday, and a quarter end.
  const dec = calendar(Date.UTC(2026, 10, 30, 22));
  assert.equal(dec.find((e) => e.name === "Quarter end")!.t, Date.UTC(2026, 11, 31, 21));
}

assert.ok(Math.abs(correlation([[1, 2], [2, 4], [3, 6]]) - 1) < 1e-12);
assert.equal(correlation([[1, 1], [1, 2]]), 0);

console.log("mechanics-check: ok");
