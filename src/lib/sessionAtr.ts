/**
 * Average true range of BTC per trading session, from hourly candles.
 *
 * A session's true range is its high-to-low span, stretched to include the close of
 * the hour before it opened, so a gap between sessions counts as movement (the
 * standard ATR definition, applied to a session instead of a day). Averages are over
 * the last N COMPLETED sessions of each kind: one still trading would drag the 7-day
 * figure down simply because it has not finished.
 *
 * Sessions overlap, as traders mean them: London's 13:00-16:00 is also New York's.
 * Crypto trades every day, so weekends count too.
 */

type Candle = { t: number; h: number; l: number; c: number };

export const SESSIONS = [
  { name: "Asia", from: 0, to: 8 },
  { name: "London", from: 7, to: 16 },
  { name: "New York", from: 13, to: 21 },
] as const;

/** Newest first, so on a narrow screen the column that moves fastest is the one in view. */
export const WINDOWS = [7, 30, 90] as const;

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export type SessionRange = { day: number; usd: number; pct: number };

/** Every completed session of one kind, oldest first. */
export function sessionRanges(candles: Candle[], from: number, to: number): SessionRange[] {
  const byTime = new Map(candles.map((k) => [k.t, k]));
  const days = [...new Set(candles.map((k) => Math.floor(k.t / DAY) * DAY))].sort((a, b) => a - b);
  const out: SessionRange[] = [];

  for (const day of days) {
    const prev = byTime.get(day + from * HOUR - HOUR);
    const hours: Candle[] = [];
    for (let h = from; h < to; h++) {
      const k = byTime.get(day + h * HOUR);
      if (k) hours.push(k);
    }
    // A session missing any hour, or its opening reference, is skipped rather than
    // measured short. The newest one is always incomplete until its last hour closes.
    if (!prev || hours.length !== to - from) continue;
    if (![prev.c, ...hours.flatMap((k) => [k.h, k.l])].every((v) => Number.isFinite(v) && v > 0)) continue;

    const high = Math.max(prev.c, ...hours.map((k) => k.h));
    const low = Math.min(prev.c, ...hours.map((k) => k.l));
    out.push({ day, usd: high - low, pct: ((high - low) / prev.c) * 100 });
  }
  return out;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * `closedBefore` is the open time of the candle still forming. Anything at or after it
 * is dropped, so a live hour can never complete a session early.
 */
export function sessionAtr(candles: Candle[], closedBefore: number) {
  const closed = candles.filter((k) => k.t < closedBefore);
  return SESSIONS.map((s) => {
    const ranges = sessionRanges(closed, s.from, s.to);
    return {
      name: s.name,
      from: s.from,
      to: s.to,
      windows: WINDOWS.map((days) => {
        const slice = ranges.slice(-days);
        return {
          days,
          sessions: slice.length,
          usd: slice.length ? mean(slice.map((r) => r.usd)) : null,
          pct: slice.length ? mean(slice.map((r) => r.pct)) : null,
        };
      }),
      last: ranges.at(-1) ?? null,
    };
  });
}
