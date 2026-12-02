/**
 * The one runnable check on session ATR: `node scripts/atr-check.mts`.
 *
 * Covers what can be silently wrong: the gap from the previous close counts, an
 * unfinished session is never averaged, a missing hour skips the session rather than
 * measuring it short, and the window takes the newest sessions.
 */
import assert from "node:assert/strict";
import { sessionAtr, sessionRanges } from "../src/lib/sessionAtr.ts";

const H = 3600_000;
const D = 24 * H;
const day0 = Date.UTC(2026, 0, 1);

/** Flat hours at 100 with a 1-wide range, unless overridden. */
const hours = (days: number, at: (t: number) => { h: number; l: number; c: number } | null = () => ({ h: 100.5, l: 99.5, c: 100 })) => {
  const out = [];
  for (let t = day0; t < day0 + days * D; t += H) {
    const k = at(t);
    if (k) out.push({ t, ...k });
  }
  return out;
};

// Plain: Asia 00-08 on flat hours has a range of 1, measured from the 23:00 close.
{
  const r = sessionRanges(hours(3), 0, 8);
  assert.equal(r.length, 2, "first day has no prior close, so only two Asia sessions");
  assert.equal(r[0].usd, 1);
  assert.equal(r[0].pct, 1);
}

// Gap: the hour before London closes at 90, so the true range stretches down to it.
{
  const r = sessionRanges(hours(2, (t) => (t === day0 + D + 6 * H ? { h: 100, l: 90, c: 90 } : { h: 100.5, l: 99.5, c: 100 })), 7, 16);
  const london = r.find((x) => x.day === day0 + D)!;
  assert.equal(london.usd, 10.5, "gap from the prior close counts");
}

// Missing hour: the session is skipped, not measured short.
{
  const r = sessionRanges(hours(3, (t) => (t === day0 + 2 * D + 3 * H ? null : { h: 100.5, l: 99.5, c: 100 })), 0, 8);
  assert.equal(r.length, 1, "day with a gap dropped");
}

// Unfinished: with the 20:00 candle still forming, today's New York session is not counted.
{
  const candles = hours(3);
  const s = sessionAtr(candles, day0 + 2 * D + 20 * H).find((x) => x.name === "New York")!;
  assert.equal(s.windows.find((w) => w.days === 7)!.sessions, 2);
}

// Window takes the newest: last session wide, older ones narrow.
{
  const wide = day0 + 9 * D;
  const candles = hours(10, (t) => (t >= wide ? { h: 105, l: 95, c: 100 } : { h: 100.5, l: 99.5, c: 100 }));
  const s = sessionAtr(candles, day0 + 10 * D).find((x) => x.name === "Asia")!;
  assert.equal(s.last!.usd, 10);
  assert.ok(s.windows.find((w) => w.days === 7)!.usd! > s.windows.find((w) => w.days === 90)!.usd!);
}

console.log("atr-check: ok");
