import { cached, fetchJson } from "@/lib/http";

/**
 * Fed rate odds, FedWatch-style, from Kalshi: a regulated US prediction market with one
 * event per FOMC meeting, each a ladder of "will the top of the target range be above K%"
 * contracts. Keyless. CME's own FedWatch blocks automated access and its terms forbid
 * scraping, so these are Kalshi's real-money odds, never presented as CME's.
 */

type KalshiMarket = {
  floor_strike: number;
  strike_type?: string;
  yes_bid_dollars: string;
  yes_ask_dollars: string;
  previous_yes_bid_dollars: string;
  previous_yes_ask_dollars: string;
  result: string;
  close_time?: string;
};
type KalshiEvent = { event_ticker: string; strike_date: string | null; markets?: KalshiMarket[] };

/** One step of the ladder: the odds the top of the range ends above `strike`, now and a day ago. */
export type Rung = { strike: number; p: number; prev: number | null };
export type RangeOdds = { label: string; from: number | null; to: number | null; p: number; prev: number | null };
export type Split = { lower: number; same: number; higher: number };
export type Today = { lower: number; upper: number; source: string; asOf: number };
/** The newest meeting whose trading has closed; `upper` is null until Kalshi settles it. */
export type Latest = { date: number; upper: number | null };

const STEP = 0.25;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const f = (n: number) => n.toFixed(2);

/**
 * Buy and sell offers more than this many cents apart say nothing: on 7 Dec 2026 July
 * 2027's steps sat 50–97 cents apart, and their midpoints put 26% on a rate above 6%.
 * Such a step is dropped and its odds merge into the ranges either side of it. Compared
 * in whole cents, so a quote exactly 20 cents wide is always kept.
 */
const MAX_SPREAD_CENTS = 20;

function mid(bid: string, ask: string): number | null {
  const b = Number(bid);
  const a = Number(ask);
  return Number.isFinite(b) && Number.isFinite(a) && a >= b && Math.round((a - b) * 100) <= MAX_SPREAD_CENTS
    ? (a + b) / 2
    : null;
}

/**
 * "Above K" can only get less likely as K rises. Neighbours priced out of order are
 * pooled to their average (pool-adjacent-violators), so one thin step neither drags
 * every step above it down nor props them up.
 */
function monotone(xs: number[]): number[] {
  const blocks: { sum: number; n: number }[] = [];
  for (const x of xs) {
    blocks.push({ sum: x, n: 1 });
    while (blocks.length > 1) {
      const [a, b] = blocks.slice(-2);
      if (a.sum / a.n >= b.sum / b.n) break;
      blocks.pop();
      a.sum += b.sum;
      a.n += b.n;
    }
  }
  return blocks.flatMap((b) => Array<number>(b.n).fill(b.sum / b.n));
}

export function ladder(markets: KalshiMarket[]): Rung[] {
  const live = markets
    .map((m) => ({
      strike: m.floor_strike,
      p: mid(m.yes_bid_dollars, m.yes_ask_dollars),
      prev: mid(m.previous_yes_bid_dollars, m.previous_yes_ask_dollars),
    }))
    .filter((r): r is { strike: number; p: number; prev: number | null } => Number.isFinite(r.strike) && r.p != null)
    .sort((a, b) => a.strike - b.strike);
  const p = monotone(live.map((r) => r.p));
  // A day-ago figure missing on any step would shift odds between ranges, so it is all or nothing.
  const prev = live.every((r) => r.prev != null) ? monotone(live.map((r) => r.prev!)) : null;
  return live.map((r, i) => ({ strike: r.strike, p: p[i], prev: prev?.[i] ?? null }));
}

/** Odds per target range: the gap between neighbouring "above" prices. Range i has its top in (K[i-1], K[i]]. */
export function ranges(rungs: Rung[]): RangeOdds[] {
  if (!rungs.length) return [];
  const at = (i: number, k: "p" | "prev") => (i < 0 ? 1 : i >= rungs.length ? 0 : rungs[i][k]);
  const gap = (a: number | null, b: number | null) => (a == null || b == null ? null : Math.max(0, a - b));
  return Array.from({ length: rungs.length + 1 }, (_, i) => {
    const from = i > 0 ? rungs[i - 1].strike : null;
    const to = i < rungs.length ? rungs[i].strike : null;
    return {
      label:
        from == null
          ? to! <= 0
            ? "Below zero"
            : `${f(to! - STEP)}–${f(to!)}% or lower`
          : to == null
            ? `${f(from)}–${f(from + STEP)}% or higher`
            : `${f(from)}–${f(to)}%`,
      from,
      to,
      p: gap(at(i - 1, "p"), at(i, "p"))!,
      prev: gap(at(i - 1, "prev"), at(i, "prev")),
    };
  });
}

/**
 * The likeliest range, or null when it is open-ended or wider than two ranges: thin
 * steps dropped around it, so the ladder cannot say where the market expects the rate.
 */
export function likeliest(rs: RangeOdds[]): RangeOdds | null {
  const top = rs.length ? rs.reduce((a, b) => (b.p > a.p ? b : a)) : null;
  return top && top.from != null && top.to != null && top.to - top.from <= 2 * STEP + 1e-6 ? top : null;
}

/** Chance the rate after this meeting is below, at or above today's range, read straight off the ladder. */
export function versusToday(rungs: Rung[], upper: number): Split | null {
  const hi = rungs.find((r) => near(r.strike, upper));
  const lo = rungs.find((r) => near(r.strike, upper - STEP));
  return hi && lo ? { lower: 1 - lo.p, same: lo.p - hi.p, higher: hi.p } : null;
}

/** Top of the range a finished meeting set: the lowest step that settled "no", with the step below it "yes". */
export function decidedUpper(markets: KalshiMarket[]): number | null {
  if (!markets.length || markets.some((m) => m.result !== "yes" && m.result !== "no")) return null;
  const no = markets.filter((m) => m.result === "no").map((m) => m.floor_strike);
  if (!no.length) return null;
  const upper = Math.min(...no);
  return markets.some((m) => m.result === "yes" && near(m.floor_strike, upper - STEP)) ? upper : null;
}

/**
 * The New York Fed's daily report states the range in force, but runs a day or two
 * behind, so for about 40 hours after a move it still shows the old range. Whichever is
 * newer wins: the report, or the last meeting (a same-day decision beats the report
 * dated that morning). A meeting decided but not yet settled on Kalshi (about 20 minutes)
 * means today's range is unknown, never the old one.
 */
export function todayRange(report: Today | null, latest: Latest | null): Today | null {
  if (latest && (!report || latest.date >= report.asOf)) {
    return latest.upper == null
      ? null
      : { lower: latest.upper - STEP, upper: latest.upper, source: "Fed decision", asOf: latest.date };
  }
  return report;
}

/** Every meeting from 75 days back, parsed. Which are past is decided by the caller, outside the cache. */
function kalshiFed() {
  return cached("kalshi:fed", 300, async () => {
    // Reaching back 75 days also returns the last meeting already decided; meetings are at most ~8 weeks apart.
    const since = Math.floor(Date.now() / 1000) - 75 * 86400;
    const res = await fetchJson<{ events?: KalshiEvent[] }>(
      `https://api.elections.kalshi.com/trade-api/v2/events?series_ticker=KXFED&with_nested_markets=true&min_close_ts=${since}&limit=50`,
    );
    const meetings = (res.events ?? []).map((e) => {
      // The maths assumes "above K" contracts; anything else in the series is ignored.
      const markets = (e.markets ?? []).filter((m) => m.strike_type === "greater");
      return {
        ticker: e.event_ticker,
        date: Date.parse(e.strike_date ?? markets[0]?.close_time ?? ""),
        // Trading stops a few minutes before the decision; after that the book is empty.
        closes: Date.parse(markets[0]?.close_time ?? e.strike_date ?? ""),
        rungs: ladder(markets),
        upper: decidedUpper(markets),
      };
    });
    if (!meetings.length) throw new Error("Kalshi listed no Fed meetings");
    return meetings;
  });
}

function nyFedRange() {
  return cached("nyfed:range", 3600, async () => {
    const res = await fetchJson<{
      refRates?: { effectiveDate: string; targetRateFrom: number; targetRateTo: number }[];
    }>("https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json");
    const r = res.refRates?.[0];
    const asOf = Date.parse(r?.effectiveDate ?? "");
    if (!r || !Number.isFinite(r.targetRateFrom) || !Number.isFinite(r.targetRateTo) || !Number.isFinite(asOf)) {
      throw new Error("New York Fed: no target range");
    }
    return { lower: r.targetRateFrom, upper: r.targetRateTo, source: "New York Fed", asOf };
  });
}

/**
 * The next `count` meetings, each with odds per range, its likeliest range and odds
 * versus today's range. A meeting too thinly traded to read keeps its place with `best`
 * null, so the list never silently skips ahead to a later one. Past and upcoming are
 * split here, not in the cache, so a cached answer served while Kalshi is down never
 * shows a meeting already decided as still to come.
 */
export async function fedOdds(count = 6) {
  const [all, report] = await Promise.all([kalshiFed(), nyFedRange().catch(() => null)]);
  const now = Date.now();
  const valid = all.filter((m) => Number.isFinite(m.date) && Number.isFinite(m.closes)).sort((a, b) => a.date - b.date);
  const upcoming = valid.filter((m) => m.closes > now);
  if (!upcoming.length) throw new Error("Kalshi listed no upcoming Fed meetings");
  const latest = valid.filter((m) => m.closes <= now).at(-1);
  const today = todayRange(report, latest ? { date: latest.date, upper: latest.upper } : null);
  return {
    today,
    meetings: upcoming.slice(0, count).map((m) => {
      const rs = ranges(m.rungs);
      return { ticker: m.ticker, date: m.date, ranges: rs, best: likeliest(rs), vsToday: today ? versusToday(m.rungs, today.upper) : null };
    }),
  };
}
