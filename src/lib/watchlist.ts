/**
 * The watchlist's signal rules: pure functions over candles the route already fetched,
 * the same shape as `lib/reads.ts` and `lib/liquidations.ts` — no fetching, no state,
 * so the same candles always produce the same signals.
 *
 * Everything here is measured, not modelled: these are exchange candles and arithmetic
 * over them. The one judgement is where the thresholds sit, and they are all in RULES
 * below so the widget can print the numbers it filtered on rather than restating them
 * in prose that can drift.
 *
 * `scripts/watchlist-check.mts` is the self-check.
 */
import type { Kline } from "@/lib/sources/exchanges";

export const RULES = {
  /** How far down the funding board, by 24h volume, the scan reaches. */
  scan: 40,
  /** "Low on funding": blended APR below this. Shorts paying, or longs paying next to nothing. */
  maxApr: 5,
  /** A cross counts as fresh for this many closed bars after it happens. */
  freshBars: 3,
  /** The signal bar's volume, as a multiple of its own trailing average, before it counts. */
  volMult: 1.5,
  /** Bars in that trailing volume average. */
  volWindow: 20,
  /** The rolling high, in daily bars. */
  highWindow: 30,
  fast: 12,
  slow: 25,
} as const;

export type Signal =
  | { kind: "cross"; tf: "12h" | "1d"; barsAgo: number; volMult: number }
  | { kind: "high"; tf: "1d"; barsAgo: number; volMult: number; level: number };

/**
 * Binance returns the candle currently forming as the last element. It has partial
 * volume and a high that is still moving, so every rule here works on closed bars
 * only: left in, a breakout would fire intrabar and then un-fire, and the volume test
 * would fail every morning purely because the day is young. The cost is that a signal
 * appears when its bar closes — up to 12 hours late on the daily.
 */
const closed = (bars: Kline[]) => bars.slice(0, -1);

/** Standard EMA, seeded with the simple average of the first `span` bars. Sparse before then. */
export function ema(values: number[], span: number): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(values.length);
  if (values.length < span || span < 1) return out;
  const k = 2 / (span + 1);
  let prev = values.slice(0, span).reduce((a, b) => a + b, 0) / span;
  out[span - 1] = prev;
  for (let i = span; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Bar `i`'s volume against the average of the `volWindow` bars BEFORE it — the bar
 * itself is excluded, or a big bar quietly raises the bar it is being measured against.
 * Null when there is no history to measure against, which is not a failed test: a
 * missing multiple must never read as a confirmed one.
 */
function volumeMultiple(bars: Kline[], i: number): number | null {
  if (i < RULES.volWindow) return null;
  let sum = 0;
  for (let j = i - RULES.volWindow; j < i; j++) {
    if (!Number.isFinite(bars[j].v)) return null;
    sum += bars[j].v;
  }
  const avg = sum / RULES.volWindow;
  if (!(avg > 0) || !Number.isFinite(bars[i].v)) return null;
  return bars[i].v / avg;
}

/** The most recent 12-over-25 cross up, if it happened inside the fresh window AND on volume. */
export function crossUp(all: Kline[], tf: "12h" | "1d"): Signal | null {
  const bars = closed(all);
  const closes = bars.map((b) => b.c);
  if (closes.some((c) => !Number.isFinite(c))) return null;
  const fast = ema(closes, RULES.fast);
  const slow = ema(closes, RULES.slow);

  const last = bars.length - 1;
  for (let i = last; i > Math.max(0, last - RULES.freshBars); i--) {
    const f = fast[i];
    const s = slow[i];
    const pf = fast[i - 1];
    const ps = slow[i - 1];
    if (f === undefined || s === undefined || pf === undefined || ps === undefined) continue;
    if (!(f > s && pf <= ps)) continue;
    const mult = volumeMultiple(bars, i);
    // The cross is real but unconfirmed. Dropped rather than downgraded: the owner
    // asked for crosses ON volume, and a list that mixes the two is a list you have
    // to re-filter by eye.
    if (mult === null || mult < RULES.volMult) return null;
    return { kind: "cross", tf, barsAgo: last - i, volMult: mult };
  }
  return null;
}

/**
 * A CLOSE above every close of the previous 30 days, on volume.
 *
 * Closes, not highs, on both sides of the comparison. Measured against the bar's high,
 * a spike that gets sold counts as a breakout: AKE wicked to 0.1647 on 20 September
 * 2026 — a genuine 30-day high — then closed at 0.0586, 65% below it, and traded at
 * 0.0495 the next day. The card would have listed it as a break, printing "broke
 * $0.0885" underneath a price of $0.0495. A wick is where a move was rejected; the
 * close is where the market actually settled, and it ignores wicks on both sides of the
 * test — a coin closing at a 30-day high without ever clearing some older spike is the
 * stronger signal of the two, and this counts it.
 */
export function newHigh(all: Kline[]): Signal | null {
  const bars = closed(all);
  const i = bars.length - 1;
  if (i < RULES.highWindow) return null;

  let prior = -Infinity;
  for (let j = i - RULES.highWindow; j < i; j++) {
    if (!Number.isFinite(bars[j].c)) return null;
    prior = Math.max(prior, bars[j].c);
  }
  if (!Number.isFinite(bars[i].c) || !(bars[i].c > prior)) return null;

  const mult = volumeMultiple(bars, i);
  if (mult === null || mult < RULES.volMult) return null;
  // The level is the close it cleared, which is what becomes support if the break holds
  // — more use on a watchlist than the new high itself, which is just today's number.
  return { kind: "high", tf: "1d", barsAgo: 0, volMult: mult, level: prior };
}

export type WatchRow = {
  base: string;
  apr: number;
  price: number;
  change24hPct: number;
  volUsd24h: number;
  signals: Signal[];
};

/**
 * Whether there is enough closed history to run the rules at all. A coin listed last
 * week returns ten candles and can never fire, so counting it as examined would report
 * it as looked-at and quiet when it was never readable — the same distinction the route
 * draws between a coin examined and one whose candles never arrived.
 */
export function enoughBars(h12: Kline[], d1: Kline[]): boolean {
  return d1.length - 1 >= RULES.highWindow + 1 && h12.length - 1 >= RULES.slow + 1;
}

/** Every signal one coin is currently showing. Empty means it does not belong on the list. */
export function signalsFor(h12: Kline[], d1: Kline[]): Signal[] {
  return [crossUp(h12, "12h"), crossUp(d1, "1d"), newHigh(d1)].filter((s): s is Signal => s !== null);
}
