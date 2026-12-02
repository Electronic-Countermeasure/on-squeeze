/**
 * The one runnable check on the order book status: `node scripts/depth-check.mts`.
 *
 * Covers what can be silently wrong: no label before five days and 200 samples, the
 * label follows the percentile, every day counts equally however long the page was
 * open, the comparison narrows to the same time of day once it can, and one stray
 * reading cannot flip the label on its own.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Days are the Mac's local calendar days; pin the zone so the check means the same
// everywhere. And work in a throwaway folder: the module writes to <cwd>/.data, and
// the owner's real history must never be touched by a test.
process.env.TZ = "UTC";
const sandbox = mkdtempSync(join(tmpdir(), "depth-check-"));
process.chdir(sandbox);
const { depthStatus, readSamples, recordSample } = await import(new URL("../src/lib/depthHistory.ts", import.meta.url).href);
type DepthSample = { t: number; mid: number; b: number[]; a: number[]; bx: number; ax: number };

const H = 3600_000;
const D = 24 * H;
const start = Date.UTC(2026, 9, 1);
const sample = (t: number, bx: number, ax = bx): DepthSample => ({ t, mid: 80_000, b: [1, 2, bx], a: [1, 2, ax], bx, ax });

/** `days` days, `perDay` samples each five minutes apart from 08:00 UTC, depth from `at`. */
const history = (days: number, perDay: number, at: (day: number, i: number) => number) => {
  const out: DepthSample[] = [];
  for (let d = 0; d < days; d++) for (let i = 0; i < perDay; i++) out.push(sample(start + d * D + 8 * H + i * 5 * 60_000, at(d, i)));
  return out;
};

// Learning: four days is not enough however many samples; five days of 40 is.
assert.equal(depthStatus(history(4, 100, () => 10), { t: start + 4 * D + 9 * H, bx: 10, ax: 10 }).state, "learning");
assert.equal(depthStatus(history(5, 40, () => 10), { t: start + 5 * D + 9 * H, bx: 10, ax: 10 }).state, "ready");

// Labels follow the percentile. Each day holds 1..100, shuffled so every hour sees the full spread.
{
  const h = history(6, 100, (_, i) => ((i * 37) % 100) + 1);
  const at = (v: number) => depthStatus(h, { t: start + 6 * D + 10 * H, bx: v, ax: v });
  const s = (v: number) => (at(v) as Extract<ReturnType<typeof depthStatus>, { state: "ready" }>).bids.label;
  assert.equal(s(5), "very thin");
  assert.equal(s(20), "thin");
  assert.equal(s(50), "normal");
  assert.equal(s(85), "healthy");
  assert.equal(s(99), "deep");
}

// Every day counts equally: one marathon day at 100 does not outvote five short days at 10.
{
  const short = history(5, 40, () => 10);
  const marathon = history(1, 120, () => 100).map((x) => ({ ...x, t: x.t + 5 * D }));
  const r = depthStatus([...short, ...marathon], { t: start + 7 * D + 9 * H, bx: 50, ax: 50 });
  assert.equal(r.state, "ready");
  if (r.state === "ready") assert.ok(Math.abs(r.bids.pct - 100 * (5 / 6)) < 1e-6, `got ${r.bids.pct}`);
}

// Time of day: mornings are deep, nights thin. A night reading compares against nights
// only (exactly the median of them), not against everything (where it would sit low).
{
  const mornings = history(6, 30, () => 100);
  const nights = history(6, 40, () => 10).map((x) => ({ ...x, t: x.t + 12 * H }));
  const r = depthStatus([...mornings, ...nights], { t: start + 7 * D + 21 * H, bx: 10, ax: 10 });
  assert.equal(r.state, "ready");
  if (r.state === "ready") {
    assert.equal(r.byTimeOfDay, true);
    assert.ok(Math.abs(r.bids.pct - 50) < 1e-9, `nights only, got ${r.bids.pct}`);
  }
}

// The window wraps midnight: a 23:00 reading compares with 01:00 history, not 12:00.
{
  const late = history(6, 12, () => 10).map((x) => ({ ...x, t: x.t + 17 * H })); // 01:00-01:55 next day
  const noon = history(6, 40, () => 100).map((x) => ({ ...x, t: x.t + 4 * H })); // 12:00-15:15
  const r = depthStatus([...noon, ...late].sort((a, b) => a.t - b.t), { t: start + 8 * D + 23 * H, bx: 10, ax: 10 });
  assert.equal(r.state, "ready");
  if (r.state === "ready") {
    assert.equal(r.byTimeOfDay, true);
    assert.ok(Math.abs(r.bids.pct - 50) < 1e-9, `wraparound, got ${r.bids.pct}`);
  }
}

// One stray reading: two recent normal samples hold the label.
{
  const h = history(6, 100, (_, i) => ((i * 37) % 100) + 1);
  const now = h.at(-1)!.t + 5 * 60_000;
  const recent = [sample(now - 10 * 60_000, 50), sample(now - 5 * 60_000, 50)];
  const r = depthStatus([...h.slice(0, -1), ...recent], { t: now, bx: 1, ax: 1 });
  assert.equal(r.state, "ready");
  if (r.state === "ready") assert.equal(r.bids.label, "normal");
}

// A day needs six readings in the window to count: one stray 01:00 reading at an
// extreme value must not weigh as much as a full night.
{
  const nights = history(6, 40, () => 10).map((x) => ({ ...x, t: x.t + 12 * H }));
  const stray = sample(start + 6 * D + 20 * H, 1_000);
  const live = { t: start + 7 * D + 21 * H, bx: 10, ax: 10 };
  const a = depthStatus(nights, live);
  const b = depthStatus([...nights, stray].sort((x, y) => x.t - y.t), live);
  assert.ok(a.state === "ready" && b.state === "ready");
  if (a.state === "ready" && b.state === "ready") assert.equal(b.bids.pct, a.bids.pct, "a lone reading does not move the label");
}

// The file: a read glitch can never be taken for an empty history and wipe it, and a
// row from the future cannot block new readings.
{
  mkdirSync(".data", { recursive: true });
  const file = join(".data", "orderbook-depth.jsonl");
  const now = Date.now();
  const rows = Array.from({ length: 400 }, (_, i) => sample(now - (400 - i) * 5 * 60_000, 10));
  const stale = Array.from({ length: 300 }, (_, i) => sample(now - 31 * D - i * 60_000, 10));
  writeFileSync(file, [...stale, ...rows].map((r) => JSON.stringify(r)).join("\n") + "\n");

  await recordSample(sample(now, 10), []); // as if the first read had failed
  const left = readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(left.length, 401, "old rows pruned, all 400 recent rows and the new one kept");
  assert.ok((await readSamples(now + 1)).length === 401, "a failed read must not shrink the history");

  // A month-plus file whose rows a future format change can no longer read: no prune.
  const old = Array.from({ length: 300 }, (_, i) => ({ ...sample(now - 31 * D - i * 60_000, 10), mid: undefined }));
  writeFileSync(file, [...old, ...rows].map((r) => JSON.stringify({ ...r, mid: "x" })).join("\n") + "\n");
  await recordSample(sample(now + 6 * 60_000, 10), []);
  assert.ok(readFileSync(file, "utf8").split("\n").filter(Boolean).length >= 700, "unreadable rows are never pruned away");

  writeFileSync(file, JSON.stringify(sample(now + 10 * D, 10)) + "\n" + '{"t":12');
  const h = await readSamples(now);
  assert.equal(h.length, 0, "future and torn rows are ignored");
  await recordSample(sample(now, 10), h);
  assert.equal((await readSamples(now)).length, 1, "the new reading survives a torn last line");
  assert.ok(readFileSync(file, "utf8").includes(`"t":${now}`));
}

console.log("depth-check: ok");
