/**
 * The one runnable check on the order book summary: `node scripts/orderbook-check.mts`.
 *
 * Covers what can be silently wrong: totals stop at the shorter side's reach, so a
 * deeper snapshot on one side cannot fake an imbalance; walls are the largest single
 * orders within reach; and junk levels are ignored rather than poisoning a sum.
 */
import assert from "node:assert/strict";
import { summariseBook } from "../src/lib/orderbook.ts";

// Bids reach 1% under 100,000; asks reach 2% over. Equal $ per level.
const bids: [number, number][] = [];
const asks: [number, number][] = [];
for (let i = 0; i <= 100; i++) bids.push([99_995 - i * 10, 1]);
for (let i = 0; i <= 200; i++) asks.push([100_005 + i * 10, 1]);

const s = summariseBook(bids, asks);
assert.ok(Math.abs(s.mid - 100_000) < 1e-9);
assert.equal(s.spread, 10);
assert.ok(s.reach > 0.99 && s.reach < 1.01, `reach is the shorter side, got ${s.reach}`);
assert.ok(Math.abs(s.bidShare! - 50) < 2, `same depth per level within reach should be ~even, got ${s.bidShare}`);
assert.ok(s.bands.every((b) => b.pct <= s.reach), "no band past the reach");
assert.ok(s.curve.length > 0 && s.curve.every((p) => (p.bids == null) !== (p.asks == null)));

// A wall: the biggest single resting order, and nothing past the reach.
{
  const withWall = [...bids, [99_510, 40] as [number, number], [97_000, 500] as [number, number]];
  const w = summariseBook(withWall, asks).walls.bids[0];
  assert.equal(w.price, 99_510);
  assert.ok(w.distance < 0);
}

// Junk levels are skipped.
{
  const junk = summariseBook([...bids, [NaN, 5], [-1, 3]], asks);
  assert.ok(Number.isFinite(junk.bidTotal));
}

// Core depth leaves out the largest order, and is null when the book stops short of 0.5%.
{
  const c = summariseBook([...bids, [99_800, 50] as [number, number]], asks).core!;
  const plain = summariseBook(bids, asks).bands.find((x) => x.pct === 0.5)!.bids;
  assert.ok(Math.abs(c.bids - plain) < 1e-6, "the big order is excluded, everything else kept");
  const shallow = summariseBook(bids.slice(0, 20), asks).core;
  assert.equal(shallow, null);
}

assert.throws(() => summariseBook([], asks));
console.log("orderbook-check: ok");
