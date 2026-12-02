import { num, price, usd } from "@/lib/format";
import { readOrderBook } from "@/lib/reads";

/**
 * The Mechanics tab's rules: five forces that move BTC mechanically, each read off a
 * payload the dashboard already fetches, plus the trade setup they add up to.
 *
 * Same house rules as `reads.ts` and `wrap.ts`: pure functions, every threshold in
 * `RULES`, nothing fires on missing or defaulted data, anything modelled is named as
 * modelled. The order book takes its direction from the READ rule the Crypto tab already
 * prints, so the two tabs cannot disagree about the same card.
 *
 * Three forces carry a direction, but not equally. Order flow leads: a setup exists only
 * in the direction market orders are actually pushing. The order book and the liquidation
 * map can confirm or cancel it and never start it, because both lean against a trend by
 * construction: after a drop, bids stack below and fresh shorts pile up above, so equal
 * votes printed longs into a falling market (pre-build review, architecture.md 2026-11-17).
 * Two forces never carry a direction: dealer gamma says how far a move travels, the
 * calendar says when forced flows are due.
 *
 * `scripts/mechanics-check.mts` is the self-check.
 */

export const RULES = {
  /** Hourly bars of taker flow the order-flow force reads. */
  flowBars: 24,
  /** Net taker flow as a share of all one-sided flow over those bars, past which one side is in control. */
  flowShare: 0.5,
  /** Share of nearby cluster value on one side, past which the liquidation map leans (the Crypto tab's 60/40). */
  liqShare: 0.6,
  /** If a big resting order or a cluster sits within this percent beyond the stop, the stop moves past it by `stopPad`. */
  stopNear: 0.5,
  stopPad: 0.2,
  /** Target must sit between these multiples of the stop distance. */
  minReward: 1.5,
  maxReward: 4,
  /** A calendar event is flagged inside this many hours. */
  soonHours: 48,
  /** An options expiry is only worth a flag when it carries at least this share of near-dated dealer hedging: Deribit has one every day. */
  expiryShare: 0.25,
  /** ETF turnover against its own 20-day average: busy above, quiet below. */
  etfBusy: 1.5,
  etfQuiet: 0.6,
  /** BTC counts as tracking the Nasdaq above this 30-day correlation. */
  linked: 0.5,
} as const;

export type Dir = "up" | "down" | "flat";
export type Level = { label: string; value: string; note?: string };
export type Force = {
  id: "book" | "flow" | "liq" | "gamma" | "rebal";
  name: string;
  /** Directional forces vote; condition forces only describe how or when a move travels. */
  votes: boolean;
  dir: Dir;
  /** A condition worth noticing: dealers amplifying, or a forced-flow date close. */
  flag: boolean;
  /** How a sentence refers to it: "the liquidation map". */
  ref: string;
  /** Two or three words for the chip. */
  state: string;
  verdict: string;
  levels: Level[];
  modelled: boolean;
};

type Wall = { price: number; usd: number; distance: number };
type FlowSeries = { series?: { t: number; delta: number }[] };
type Cluster = { price: number; value: number; side: "long" | "short" };

export type MechInput = {
  now: number;
  book?: Parameters<typeof readOrderBook>[0] & { mid: number; walls?: { bids?: Wall[]; asks?: Wall[] } };
  spot?: FlowSeries;
  perp?: FlowSeries;
  heatmap?: { levels?: Cluster[]; candles?: { c: number }[] };
  gex?: {
    spot: number;
    totalGex: number;
    gammaFlip: number | null;
    strikes?: { strike: number; netGex: number }[];
    expiries?: { expiry: number; netGex: number }[];
  };
  etf?: { funds?: { turnover: number; avgTurnover20d: number }[] };
  atr?: { sessions?: { windows?: { days: number; pct: number | null }[] }[] };
  link?: { corr: number; days: number; qqqChangePct: number };
};

const HOUR = 3600_000;
const fin = (...n: unknown[]) => n.every((v) => typeof v === "number" && Number.isFinite(v));
const toneDir = (tone: string): Dir => (tone === "bullish" ? "up" : tone === "bearish" ? "down" : "flat");
const dist = (p: number, from: number) => `${p >= from ? "+" : "−"}${Math.abs(((p - from) / from) * 100).toFixed(1)}%`;

/** Pearson correlation of paired returns; 0 when either side never moves. */
export function correlation(pairs: [number, number][]): number {
  const n = pairs.length;
  if (n < 2) return 0;
  const mx = pairs.reduce((a, p) => a + p[0], 0) / n;
  const my = pairs.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

// ------------------------------------------------------------------ 1. Order book

function bookForce(d: MechInput["book"]): Force | null {
  if (!d || !fin(d.mid, d.bidShare, d.reach)) return null;
  const dir = toneDir(readOrderBook(d).tone);
  const share = Math.round(d.bidShare!);
  const bid = d.walls?.bids?.[0];
  const ask = d.walls?.asks?.[0];
  const levels: Level[] = [];
  if (ask && fin(ask.price, ask.usd))
    levels.push({ label: "Biggest sell order", value: price(ask.price), note: `${usd(ask.usd)} resting, ${dist(ask.price, d.mid)}` });
  if (bid && fin(bid.price, bid.usd))
    levels.push({ label: "Biggest buy order", value: price(bid.price), note: `${usd(bid.usd)} resting, ${dist(bid.price, d.mid)}` });
  const span = `within ${d.reach.toFixed(1)}% of price`;
  return {
    id: "book",
    name: "Order book",
    ref: "order book",
    votes: true,
    dir,
    flag: false,
    state: dir === "up" ? "buyers heavier" : dir === "down" ? "sellers heavier" : "balanced",
    verdict:
      dir === "up"
        ? `${share}% of the resting orders ${span} are buys, so a drop has more to chew through than a rally does.`
        : dir === "down"
          ? `Only ${share}% of the resting orders ${span} are buys, so a rally has more to chew through than a drop does.`
          : `Resting orders ${span} are close to even (${share}% buys), so neither direction is the easier path.`,
    levels,
    modelled: false,
  };
}

// ------------------------------------------------------------------ 2. Order flow

/**
 * Net taker flow over the last closed hourly bars, and how one-sided those hours were
 * (−1..1): the net as a share of the bars' summed imbalances. It measures how persistently
 * one side pushed, not how much traded, which is why the net amount is printed beside it.
 * Null on thin data.
 */
export function flowShare(d: FlowSeries | undefined, now: number): { share: number; net: number } | null {
  // Only hours that have closed, so the call changes on the hour. Tested by time, not by
  // position: the spot series ends in the forming hour, the futures series does not.
  const closed = (d?.series ?? []).filter((b) => fin(b.t) && b.t + HOUR <= now).slice(-RULES.flowBars);
  const bars = closed.map((b) => b.delta);
  // A stale series (the cache re-serving an old payload through an outage) is not "the last 24 hours".
  if (bars.length < RULES.flowBars || !fin(...bars) || closed.at(-1)!.t + 2 * HOUR <= now) return null;
  const gross = bars.reduce((a, b) => a + Math.abs(b), 0);
  const net = bars.reduce((a, b) => a + b, 0);
  return gross > 0 ? { share: net / gross, net } : null;
}

const flowDir = (f: { share: number } | null): Dir =>
  f == null ? "flat" : f.share >= RULES.flowShare ? "up" : f.share <= -RULES.flowShare ? "down" : "flat";

function flowForce(d: MechInput): Force | null {
  const spot = flowShare(d.spot, d.now);
  if (spot == null) return null;
  const perp = flowShare(d.perp, d.now);
  const spotDir = flowDir(spot);
  const perpDir = flowDir(perp);
  const mixed = spotDir !== "flat" && perpDir !== "flat" && spotDir !== perpDir;
  const dir: Dir = mixed ? "flat" : spotDir;
  const who = (f: { share: number }) => `${Math.abs(f.share * 100).toFixed(0)}% net ${f.share >= 0 ? "buying" : "selling"}`;
  const amount = (f: { net: number }, unit: string) => `net ${f.net >= 0 ? "bought" : "sold"} ${num(Math.abs(f.net), 1)} ${unit} at market`;

  const levels: Level[] = [
    { label: "Spot, last 24h", value: who(spot), note: `${amount(spot, "BTC")} on Binance. 100% would mean every hour leaned the same way; past ${RULES.flowShare * 100}% one side is in control` },
  ];
  if (perp != null) levels.push({ label: "Futures, last 24h", value: who(perp), note: `${amount(perp, "BTC")} on Binance futures` });
  const l = d.link;
  if (l && fin(l.corr, l.qqqChangePct, l.days))
    levels.push({
      label: "Nasdaq link",
      value: l.corr.toFixed(2),
      note: `${l.corr >= RULES.linked ? "BTC has been moving with tech stocks" : l.corr <= -RULES.linked ? "BTC has been moving against tech stocks" : "BTC has not been tracking tech stocks"} over ${l.days} trading days; Nasdaq 100 last session ${l.qqqChangePct >= 0 ? "+" : "−"}${Math.abs(l.qqqChangePct).toFixed(1)}%. Context only, it does not vote.`,
    });

  return {
    id: "flow",
    name: "Order flow",
    ref: "order flow",
    votes: true,
    dir,
    flag: false,
    state: mixed ? "spot and futures disagree" : dir === "up" ? "buyers in control" : dir === "down" ? "sellers in control" : "no one in control",
    verdict: mixed
      ? `Market orders on spot lean to ${spotDir === "up" ? "buyers" : "sellers"} while futures lean the other way, so the flow is not one push.`
      : dir === "flat"
        ? "Neither buyers nor sellers have pushed consistently enough over the last 24 hours to count as in control."
        : `${dir === "up" ? "Buyers" : "Sellers"} have been hitting the market harder for 24 hours, which is what walks price through the resting orders.`,
    levels,
    modelled: false,
  };
}

// ------------------------------------------------------------------ 3. Liquidations

/** Usable clusters on the right side of `from`, nearest first. */
function clusters(d: MechInput["heatmap"], side: "long" | "short", from: number): Cluster[] {
  return (d?.levels ?? [])
    .filter((l) => l.side === side && fin(l.price, l.value) && l.value > 0 && (side === "long" ? l.price < from : l.price > from))
    .sort((a, b) => Math.abs(a.price - from) - Math.abs(b.price - from));
}

/**
 * Not `readHeatmap`'s rule, on purpose. That one weighs all twelve clusters, including
 * ones 10% and more away that a trade held for hours to days never reaches. This weighs
 * only the clusters a setup could use as a target: within `maxReward` session ranges.
 */
function liqForce(d: MechInput["heatmap"], range: number | null, mid?: number): Force | null {
  // From the live price when the order book loaded, as the setup does, so the two agree in a fast move.
  const last = fin(mid) && fin(d?.candles?.at(-1)?.c) ? mid : d?.candles?.at(-1)?.c;
  if (!d || !fin(last) || !Array.isArray(d.levels)) return null;
  const reach = range == null ? Infinity : (range * RULES.maxReward) / 100;
  const inReach = (c: Cluster) => Math.abs(c.price - last!) / last! <= reach;
  const shorts = clusters(d, "short", last!).filter(inReach);
  const longs = clusters(d, "long", last!).filter(inReach);
  const sum = (cs: Cluster[]) => cs.reduce((a, c) => a + c.value, 0);
  const total = sum(shorts) + sum(longs);
  const longShare = total > 0 ? sum(longs) / total : 0.5;
  // Without the session ranges, near clusters cannot be told from unreachable ones, so it takes no side.
  const dir: Dir = range == null ? "flat" : longShare > RULES.liqShare ? "down" : longShare < 1 - RULES.liqShare ? "up" : "flat";
  const span = range == null ? "on the map" : `within ${(reach * 100).toFixed(0)}% of price`;
  const levels: Level[] = [];
  if (shorts[0]) levels.push({ label: "Nearest forced buying", value: price(shorts[0].price), note: `about ${usd(shorts[0].value)} of shorts, ${dist(shorts[0].price, last!)}` });
  if (longs[0]) levels.push({ label: "Nearest forced selling", value: price(longs[0].price), note: `about ${usd(longs[0].value)} of longs, ${dist(longs[0].price, last!)}` });
  return {
    id: "liq",
    name: "Liquidations",
    ref: "liquidation map",
    votes: true,
    dir,
    flag: false,
    state: range == null ? "ranges not loaded" : total <= 0 ? "nothing nearby" : dir === "up" ? "fuel above" : dir === "down" ? "fuel below" : "even both sides",
    verdict:
      range == null
        ? "The session ranges did not load, so the clusters near enough to matter cannot be told from the far ones. No lean until they do."
        : total <= 0
        ? `No sizeable cluster of leverage sits ${span}, so there is nothing nearby for a move to feed on.`
        : dir === "up"
          ? `${Math.round((1 - longShare) * 100)}% of the leverage waiting to be force-closed ${span} is shorts above. A push into them triggers forced buying that carries the move further.`
          : dir === "down"
            ? `${Math.round(longShare * 100)}% of the leverage waiting to be force-closed ${span} is longs below. A drop into them triggers forced selling that carries the move further.`
            : `Leverage waiting to be force-closed ${span} is close to even above and below, so neither side is the bigger magnet.`,
    levels,
    modelled: true,
  };
}

// ------------------------------------------------------------------ 4. Options hedging

function gammaForce(d: MechInput["gex"]): Force | null {
  if (!d || !fin(d.totalGex, d.spot) || d.totalGex === 0) return null;
  const amplify = d.totalGex < 0;
  const levels: Level[] = [];
  if (d.gammaFlip != null && fin(d.gammaFlip))
    levels.push({
      label: "Flip level",
      value: price(d.gammaFlip),
      note: `${dist(d.gammaFlip, d.spot)}; around here dealers' hedging switches ${amplify ? "from an accelerator to a brake" : "from a brake to an accelerator"}`,
    });
  // The strike carrying the most hedging near price is where the pull or push is strongest.
  const near = (d.strikes ?? [])
    .filter((s) => fin(s.strike, s.netGex) && Math.abs(s.strike - d.spot) / d.spot <= 0.1)
    .sort((a, b) => Math.abs(b.netGex) - Math.abs(a.netGex))[0];
  if (near) levels.push({ label: "Heaviest strike", value: price(near.strike), note: `${usd(Math.abs(near.netGex))} of hedging per 1% move, ${dist(near.strike, d.spot)}` });
  return {
    id: "gamma",
    name: "Options hedging",
    ref: "options hedging",
    votes: false,
    dir: "flat",
    flag: amplify,
    state: amplify ? "amplifying moves" : "damping moves",
    verdict: amplify
      ? `Option dealers have to buy as price rises and sell as it falls (about ${usd(Math.abs(d.totalGex))} per 1% move), so whichever way BTC breaks, it travels further.`
      : `Option dealers have to sell as price rises and buy as it falls (about ${usd(d.totalGex)} per 1% move), which drags price back toward the middle of its range.`,
    levels,
    modelled: true,
  };
}

// ------------------------------------------------------------------ 5. Rebalancing

/** `major` is false for an event too small to flag: a daily options expiry carrying little hedging. */
export type CalEvent = { name: string; t: number; note: string; major: boolean };

/** The last day of the month matching `want` (0 Sunday … 6 Saturday), at `hour` UTC. */
function lastDayOfMonth(year: number, month: number, hour: number, want: (dow: number) => boolean): number {
  const d = new Date(Date.UTC(year, month + 1, 0, hour));
  while (!want(d.getUTCDay())) d.setUTCDate(d.getUTCDate() - 1);
  return d.getTime();
}

/** The next occurrence of a monthly date, rolling to next month once this month's has passed. */
function nextMonthly(now: number, at: (y: number, m: number) => number): number {
  const d = new Date(now);
  const t = at(d.getUTCFullYear(), d.getUTCMonth());
  return t > now ? t : at(d.getUTCFullYear(), d.getUTCMonth() + 1);
}

/** The dated, forced flows ahead, soonest first. Times are the nominal ones; the flows build into them. */
export function calendar(now: number, expiries: { expiry: number; netGex: number }[] = []): CalEvent[] {
  const out: CalEvent[] = [];
  // ponytail: US close taken as 21:00 UTC all year (it is 20:00 in summer), and US holidays
  // are not skipped; countdowns are shown in hours and days, so an hour is noise.
  const monthEnd = nextMonthly(now, (y, m) => lastDayOfMonth(y, m, 21, (dow) => dow >= 1 && dow <= 5));
  const quarter = (new Date(monthEnd).getUTCMonth() + 1) % 3 === 0;
  out.push({
    name: quarter ? "Quarter end" : "Month end",
    t: monthEnd,
    major: true,
    note: "Stock and bond funds that hold fixed mixes trade back to target into the last US close of the month, whatever the price. It reaches BTC second-hand, through the ETFs and risk appetite.",
  });
  // ponytail: 16:00 London taken as 16:00 UTC (15:00 UTC in summer).
  out.push({
    name: "CME futures expiry (approx.)",
    major: true,
    t: nextMonthly(now, (y, m) => lastDayOfMonth(y, m, 16, (dow) => dow === 5)),
    note: "The monthly bitcoin futures on CME settle on the last Friday, or a day earlier when that is a holiday; positions are closed or rolled into it.",
  });

  const live = expiries.filter((e) => fin(e.expiry, e.netGex) && e.expiry > now).sort((a, b) => a.expiry - b.expiry);
  const gross = live.reduce((a, e) => a + Math.abs(e.netGex), 0);
  const biggest = [...live].sort((a, b) => Math.abs(b.netGex) - Math.abs(a.netGex))[0];
  for (const e of new Set([live[0], biggest])) {
    if (!e) continue;
    const share = gross > 0 ? Math.abs(e.netGex) / gross : null;
    out.push({
      name: live[0] === biggest ? "Next and biggest options expiry" : e === biggest ? "Biggest options expiry" : "Next options expiry",
      t: e.expiry,
      major: share != null && share >= RULES.expiryShare,
      note: `Deribit options expire at 08:00 UTC${share == null ? "" : `; ${Math.round(share * 100)}% of near-dated dealer hedging rolls off with this one`}, and the hedging tied to it stops. Modelled.`,
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

export function until(t: number, now: number): string {
  const h = Math.max(0, (t - now) / HOUR);
  return h < 48 ? `in ${Math.round(h)}h` : `in ${Math.round(h / 24)} days`;
}

function rebalForce(d: MechInput): Force {
  const events = calendar(d.now, d.gex?.expiries);
  const soon = events.filter((e) => e.major && e.t - d.now <= RULES.soonHours * HOUR);
  const names = (es: CalEvent[]) => (es.length > 1 ? `${es.slice(0, -1).map((e) => e.name).join(", ")} and ${es.at(-1)!.name}` : es[0].name);
  const levels: Level[] = events.map((e) => ({ label: e.name, value: until(e.t, d.now), note: e.note }));

  const funds = (d.etf?.funds ?? []).filter((f) => fin(f.turnover, f.avgTurnover20d) && f.avgTurnover20d > 0);
  const avg = funds.reduce((a, f) => a + f.avgTurnover20d, 0);
  const ratio = funds.length && avg > 0 ? funds.reduce((a, f) => a + f.turnover, 0) / avg : null;
  if (ratio != null)
    levels.push({
      label: "ETF activity",
      value: `${ratio.toFixed(1)}x usual`,
      note: `${ratio >= RULES.etfBusy ? "Busy" : ratio <= RULES.etfQuiet ? "Quiet" : "Ordinary"}: the bitcoin ETFs' latest session of trading against their 20-day average. Turnover, not money in or out, and it can read low while the US session is still open.`,
    });

  const first = events[0];
  return {
    id: "rebal",
    name: "Rebalancing",
    ref: "calendar",
    votes: false,
    dir: "flat",
    flag: soon.length > 0,
    state: soon.length ? `${soon[0].name} ${until(soon[0].t, d.now)}` : "nothing major due",
    verdict: soon.length
      ? `${names(soon)} ${soon.length > 1 ? "fall" : "falls"} inside the next two days. Flows tied to a date trade regardless of price, so expect moves that the other forces do not explain.`
      : `No major dated flow inside the next two days. The nearest date is ${first.name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}, ${until(first.t, d.now)}${first.major ? "" : ", which is too small to flag"}.`,
    levels,
    modelled: false,
  };
}

// ------------------------------------------------------------------ Summary and setup

export type Setup =
  | { fired: false; why: string }
  | {
      fired: true;
      side: "long" | "short";
      grade: "strong" | "moderate";
      entry: number;
      stop: number;
      target: number;
      stopPct: number;
      /** True when the stop was stepped past a nearby order or (modelled) cluster, so it is no longer purely measured. */
      stopMoved: boolean;
      reward: number;
      because: string;
      notes: string[];
    };

export type Mechanics = {
  forces: Force[];
  /** How many of the five came back. */
  loaded: number;
  /** Order flow's direction when nothing opposes it; flat otherwise. Colours the headline. */
  lead: Dir;
  headline: string;
  setup: Setup;
};

/**
 * One session's typical range in percent: each window averaged across the three sessions,
 * and the larger of the 7- and 30-day figures, so a stop sized in a calm month is not
 * inside the noise of a wild week.
 */
export function sessionRange(d: MechInput["atr"]): number | null {
  const mean = (days: number) => {
    const pcts = (d?.sessions ?? []).map((s) => s.windows?.find((w) => w.days === days)?.pct);
    return pcts.length === 3 && fin(...pcts) && pcts.every((p) => p! > 0) ? pcts.reduce<number>((a, p) => a + p!, 0) / 3 : null;
  };
  const week = mean(7);
  const month = mean(30);
  return week == null || month == null ? null : Math.max(week, month);
}

function buildSetup(d: MechInput, forces: Force[], range: number | null): Setup {
  const by = (id: Force["id"]) => forces.find((f) => f.id === id);
  const flow = by("flow");
  const book = by("book");
  const liq = by("liq");
  if (!flow || !book || !liq)
    return { fired: false, why: "Order flow, the order book and the liquidation map did not all load, and a setup built on part of the picture would look as sure as one built on all of it." };
  if (flow.dir === "flat")
    return { fired: false, why: `No setup: ${flow.state}. Order flow has to be pushing one way before anything else counts, because the order book and the liquidation map both lean against a trend on their own.` };

  const long = flow.dir === "up";
  const word = long ? "up" : "down";
  const against = [book, liq].filter((f) => f.dir !== "flat" && f.dir !== flow.dir);
  if (against.length)
    return { fired: false, why: `No setup: order flow points ${word}, but ${against.map((f) => `the ${f.ref} (${f.state})`).join(" and ")} ${against.length > 1 ? "point" : "points"} the other way.` };
  const agree = [book, liq].filter((f) => f.dir === flow.dir);
  if (!agree.length)
    return { fired: false, why: `No setup: order flow points ${word}, but neither the order book nor the liquidation map backs it.` };

  const entry = d.book?.mid;
  if (range == null || !fin(entry))
    return { fired: false, why: `The forces line up ${word}, but the session ranges that size the stop did not load.` };

  // The stop starts one session range away, then steps past any big resting order or
  // cluster sitting just beyond it: that is where a stop run is aimed.
  const sign = long ? 1 : -1;
  let stop = entry! * (1 - (sign * range) / 100);
  const walls = ((long ? d.book?.walls?.bids : d.book?.walls?.asks) ?? []).map((w) => w.price);
  const pools = clusters(d.heatmap, long ? "long" : "short", entry!).map((c) => c.price);
  const beyond = [...walls, ...pools].filter((p) => fin(p) && (stop - p) * sign >= 0 && (stop - p) * sign <= (stop * RULES.stopNear) / 100);
  const moved = beyond.length > 0;
  if (moved) stop = (long ? Math.min(...beyond) : Math.max(...beyond)) * (1 - (sign * RULES.stopPad) / 100);
  const stopPct = (Math.abs(entry! - stop) / entry!) * 100;

  const reach = (p: number) => Math.abs(((p - entry!) / entry!) * 100) / stopPct;
  // Measured from the live price, not the map's last close, so a level already traded through cannot be handed back.
  const target = clusters(d.heatmap, long ? "short" : "long", entry!).find((c) => reach(c.price) >= RULES.minReward && reach(c.price) <= RULES.maxReward);
  if (!target)
    return { fired: false, why: `The forces line up ${word}, but no cluster of forced ${long ? "buying" : "selling"} sits between ${RULES.minReward}x and ${RULES.maxReward}x the stop distance (${stopPct.toFixed(1)}%), so there is no target worth the risk.` };

  const gamma = by("gamma");
  const rebal = by("rebal");
  const notes = [
    `The target is an estimated level, modelled from traded volume. The stop is ${moved ? "one typical session's range, moved past a big resting order or an estimated cluster that sat just beyond it" : "one typical session's range, which is measured"}.`,
    gamma
      ? gamma.flag
        ? "Dealers are amplifying moves, so a break can overshoot, in either direction."
        : "Dealers are damping moves, so expect a slower path and fades along the way."
      : "Dealer hedging did not load, so there is no read on how far a move travels.",
  ];
  if (rebal?.flag) notes.push(rebal.verdict);

  return {
    fired: true,
    side: long ? "long" : "short",
    grade: agree.length === 2 ? "strong" : "moderate",
    entry: entry!,
    stop,
    target: target.price,
    stopPct,
    stopMoved: moved,
    reward: reach(target.price),
    because:
      agree.length === 2
        ? `Order flow points ${word}, and both the order book and the liquidation map back it.`
        : `Order flow points ${word} and the ${agree[0].ref} backs it; the ${[book, liq].find((f) => f.dir === "flat")!.ref} is neutral.`,
    notes,
  };
}

export function buildMechanics(d: MechInput): Mechanics {
  const range = sessionRange(d.atr);
  const forces = [flowForce(d), bookForce(d.book), liqForce(d.heatmap, range, d.book?.mid), gammaForce(d.gex), rebalForce(d)].filter((f): f is Force => f != null);
  const flow = forces.find((f) => f.id === "flow");
  const others = forces.filter((f) => f.id === "book" || f.id === "liq");
  const gamma = forces.find((f) => f.id === "gamma");
  const refs = (fs: Force[]) => fs.map((f) => `the ${f.ref}`).join(" and ");
  let lean = "Order flow did not load, so there is no lead to follow";
  let lead: Dir = "flat";
  if (flow && flow.dir === "flat") lean = `Order flow is not pushing either way (${flow.state})`;
  else if (flow) {
    const backs = others.filter((f) => f.dir === flow.dir);
    const fights = others.filter((f) => f.dir !== "flat" && f.dir !== flow.dir);
    lean = `Order flow points ${flow.dir}${backs.length ? `, backed by ${refs(backs)}` : ""}${fights.length ? `, against ${refs(fights)}` : ""}${!backs.length && !fights.length ? ", with nothing backing it" : ""}`;
    if (!fights.length) lead = flow.dir;
  }
  return {
    forces,
    loaded: forces.length,
    lead,
    headline: `${lean}${gamma ? `. Dealers are ${gamma.state}` : ""}`,
    setup: buildSetup(d, forces, range),
  };
}
