import { price, usd } from "@/lib/format";
import type { WatchRow } from "@/lib/watchlist";
import {
  readCvd,
  readDat,
  readDvol,
  readEtf,
  readFees,
  readFundingExtremes,
  readFundingHeatmap,
  readGex,
  readHeatmap,
  readNews,
  readOi,
  readOiDominance,
  readRatios,
  readSectors,
  readTvl,
  readVolume,
  readWhales,
  type Read,
  type ReadTone,
} from "@/lib/reads";

/**
 * The Crypto tab's closing summary: one function that takes every payload the tab's
 * widgets already hold and weighs their READ calls into a single stance, the evidence
 * behind it, and the levels that would change it.
 *
 * It adds no judgement of its own. Every directional call it counts was made by the
 * rule in `lib/reads.ts` that the widget above already prints, so the wrap can never
 * disagree with the card it is summarising — the way to change what it says is to
 * change the read, and both move together. Same house rules as `reads.ts` and
 * `/api/brief`: thresholds written down, nothing fires on missing data, and anything
 * modelled is named as modelled where it is used.
 *
 * `scripts/wrap-check.mts` is the self-check.
 */

export type Signal = {
  /** What the reader sees this called in the list of evidence. */
  label: string;
  tone: ReadTone;
  /** 1 for a measured, directional reading; 0.5 for one its own read hedges. */
  weight: number;
  /**
   * Whether this reading has a "crowded or fragile" branch at all. Only six of the
   * eighteen do, and they hold 4 of the board's 11.5 weight, so testing warnings
   * against the WHOLE board made a crowded book almost unreachable: on a live tape with
   * 233 of 249 pairs paying to be long, open interest building into the rally and
   * volatility compressed, the wrap still printed "positioning is not stretched".
   */
  canWarn: boolean;
};

export type Watch = { what: string; level: string; why: string };

export type Wrap = {
  /**
   * False when too little of the page loaded to weigh it. The card must then print no
   * stance and no balance bar: the header read "4 of 18 readings · flat" above a
   * headline saying it could not call anything, and the bar still split those four.
   */
  called: boolean;
  stance: "up" | "down" | "flat";
  /** True when enough of the board is crowded or fragile to change how the stance is phrased. */
  stretched: boolean;
  headline: string;
  thesis: string;
  /** Weighted net lean, −1 (every reading down) to +1 (every reading up). */
  lean: number;
  signals: Signal[];
  loaded: number;
  total: number;
  watch: Watch[];
};

/**
 * Full weight goes to a reading that is measured rather than modelled AND carries a
 * direction on its own. Everything else is halved, and in every one of the thirteen
 * cases the read itself says why, so no new judgement is being made here:
 *
 *  - Modelled, not measured: the liquidation map, dealer gamma, and ETF demand, which
 *    is turnover standing in for creations nobody publishes free.
 *  - Hedged by its own sentence: perp flow "turns before spot does and is wrong more
 *    often"; DVOL is "a lean, not a timing signal"; a day of sector spread "is not yet
 *    a trend"; treasury holdings are "self-reported between filings"; news reaction is
 *    stated as correlation, never cause; funding extremes reads single pairs and names
 *    a dislocated feed as dislocated; whale positioning is one venue and warns that a
 *    market maker's short is the hedge for spot held elsewhere; turnover "confirms a
 *    move, it never chooses one".
 *  - Rotation rather than direction: leverage rotation and major/alt rotation say where
 *    money is moving inside crypto, not where crypto is going.
 *
 * Five readings clear the bar: open interest, the funding board, spot flow, locked
 * value and protocol fees.
 */
const FULL = 1;
const HALF = 0.5;

/** Above this weighted lean the wrap calls a direction; inside it, no direction. */
const LEAN = 0.15;
/** Share of the readings that CAN flag fragility which have to be flagging before the wording changes. */
const STRETCH = 0.5;
/**
 * And at least this much of that crowding-capable weight has to have LOADED first —
 * half of the 4.0 that exists. Without the floor the share is computed over whatever
 * came back: a board where five of the six are down and the funding row alone is
 * flagging scores 1/1 and prints "the setup underneath is fragile" over a sentence
 * saying one reading flagged it. That is a line firing on a defaulted denominator,
 * which is the thing CLAUDE.md's brief rule forbids.
 */
const CAN_WARN_FLOOR = 2;
/** Below this many readings the wrap makes no call at all, the way a brief line never fires on missing data. */
const MIN_LOADED = 10;

/**
 * Every payload the Crypto tab holds, each optional because a dead feed must leave the
 * wrap short of one reading rather than take it down. Typed off the read functions
 * themselves so a change to a read's input reaches here as a type error rather than as
 * a wrong sentence.
 */
export type WrapInput = {
  news?: Parameters<typeof readNews>[0];
  heatmap?: Parameters<typeof readHeatmap>[0];
  oi?: Omit<Parameters<typeof readOi>[0], "base">;
  oiDominance?: Parameters<typeof readOiDominance>[0];
  dvol?: Parameters<typeof readDvol>[0];
  gex?: Parameters<typeof readGex>[0];
  funding?: Parameters<typeof readFundingHeatmap>[0] & Parameters<typeof readFundingExtremes>[0];
  /**
   * The watchlist's own find. NOT a reading: `collect()` never touches it, it carries no
   * weight and casts no vote, so the stance and the "N of 18" count are identical with it
   * and without it. It is here for one thing — the level a breakout cleared is exactly the
   * kind of named level the watch list below exists to carry.
   */
  watch?: { rows: WatchRow[] };
  cvdSpot?: Parameters<typeof readCvd>[0];
  cvdPerp?: Parameters<typeof readCvd>[0];
  whales?: Parameters<typeof readWhales>[0];
  ratios?: Parameters<typeof readRatios>[0];
  sectors?: Parameters<typeof readSectors>[0];
  volume?: Parameters<typeof readVolume>[0];
  tvl?: Parameters<typeof readTvl>[0];
  fees?: Parameters<typeof readFees>[0];
  etf?: Parameters<typeof readEtf>[0];
  dat?: Parameters<typeof readDat>[0];
};

/** The board, in the order the widgets appear down the page. */
const TOTAL_SIGNALS = 18;

function collect(d: WrapInput): Signal[] {
  const out: Signal[] = [];
  const add = (label: string, weight: number, read: Read | null, canWarn = false) => {
    if (read) out.push({ label, tone: read.tone, weight, canWarn });
  };

  add("News reaction", HALF, d.news ? readNews(d.news) : null);
  add("Liquidation map", HALF, d.heatmap ? readHeatmap(d.heatmap) : null);
  add("Open interest", FULL, d.oi ? readOi({ ...d.oi, base: "BTC" }) : null, true);
  add("Leverage rotation", HALF, d.oiDominance ? readOiDominance(d.oiDominance) : null, true);
  add("Implied volatility", HALF, d.dvol ? readDvol(d.dvol, "BTC") : null, true);
  add("Dealer gamma", HALF, d.gex ? readGex(d.gex, "BTC") : null, true);
  add("Funding board", FULL, d.funding ? readFundingHeatmap(d.funding) : null, true);
  add("Funding extremes", HALF, d.funding ? readFundingExtremes(d.funding) : null);
  add("Spot flow", FULL, d.cvdSpot ? readCvd(d.cvdSpot, "spot", "BTC") : null);
  add("Perp flow", HALF, d.cvdPerp ? readCvd(d.cvdPerp, "perp", "BTC") : null);
  add("Whale positioning", HALF, d.whales ? readWhales(d.whales) : null);
  add("Major/alt rotation", HALF, d.ratios ? readRatios(d.ratios) : null);
  add("Turnover", HALF, d.volume ? readVolume(d.volume) : null, true);
  add("Sector breadth", HALF, d.sectors ? readSectors(d.sectors) : null);
  add("Locked value", FULL, d.tvl ? readTvl(d.tvl) : null);
  add("Protocol fees", FULL, d.fees ? readFees(d.fees) : null);
  add("ETF demand", HALF, d.etf ? readEtf(d.etf) : null);
  add("Treasury premium", HALF, d.dat ? readDat(d.dat) : null);
  return out;
}

/**
 * "the funding board, spot flow and locked value" — an Oxford-free list a person can
 * read aloud. A label that starts as an acronym keeps its capitals: lowercasing the
 * first letter of everything printed "eTF demand".
 */
function list(labels: string[]): string {
  const lower = labels.map((l) => (/^[A-Z]{2,}/.test(l) ? l : l[0].toLowerCase() + l.slice(1)));
  if (lower.length <= 1) return lower[0] ?? "";
  return `${lower.slice(0, -1).join(", ")} and ${lower.at(-1)}`;
}

/**
 * "Fragile" rather than "crowded", because the six readings that can flag do not all
 * flag the same thing: a crowded funding board and a leveraged rally are crowding, but
 * compressed volatility, draining turnover, dealers short gamma and leverage rotated
 * out the risk curve are not. The headline used to say "the book is crowded" over a
 * board whose only flags were cheap options and thinning volume.
 */
const HEADLINE = {
  up: {
    stretched: "Leaning up, on a fragile setup",
    clean: "Leaning up, and nothing underneath is flagged fragile",
  },
  down: {
    stretched: "Leaning down, on a fragile setup",
    clean: "Leaning down, and nothing underneath is flagged fragile",
  },
  flat: {
    stretched: "No clear direction, and the setup underneath is fragile",
    clean: "No clear direction, and nothing is flagged fragile",
  },
} as const;

const VERDICT = {
  up: {
    stretched:
      "The evidence leans up, but the ground under it is not solid — the flagged readings above name what is brittle, whether that is money borrowed to be long or a market too quiet to stay quiet. The destination and the path there are two different questions.",
    clean:
      "The evidence leans up and nothing underneath is flagged as brittle, which is the healthier version of the same call — there is less to unwind if it goes wrong.",
  },
  down: {
    stretched:
      "The evidence leans down and the ground under it is brittle too, so the path of least resistance stays lower until whatever the flagged readings name has worked its way out.",
    clean:
      "The evidence leans down without anything brittle underneath it, which usually means a grind rather than a flush.",
  },
  flat: {
    stretched:
      "Nothing here picks a direction, but something underneath is brittle — that is a market storing up a move rather than making one. The flagged readings above say what is carrying the strain.",
    clean:
      "Nothing here picks a direction and nothing is flagged as brittle. That is a market waiting on something else, usually a macro number or a level, rather than one trading on what it already knows.",
  },
} as const;

const HEDGE =
  "Every line above is a rule with a written-down threshold rather than an opinion, so the same numbers always produce the same call — and a weighing of readings is not a forecast.";

/**
 * Levels and triggers, taken from the data rather than described in general terms.
 * Each entry appears only when the reading behind it actually loaded, so a dead feed
 * removes a row instead of printing an invented one.
 */
function watchlist(d: WrapInput): Watch[] {
  const out: Watch[] = [];

  // The watchlist's top breakout, named. First in the list because it is the only row
  // here about a specific coin rather than the board as a whole, and the only one whose
  // level was cleared today rather than standing as a threshold.
  //
  // Only a breakout can appear: it is the signal that HAS a level. A 12/25 cross says a
  // trend turned, which is a reading and not a price to watch, so a watchlist showing
  // only crosses puts no row here rather than inventing one.
  for (const row of d.watch?.rows ?? []) {
    const high = row.signals.find((sig) => sig.kind === "high");
    if (!high || high.kind !== "high") continue;
    if (!Number.isFinite(high.level) || !Number.isFinite(row.apr) || !Number.isFinite(high.volMult)) continue;
    out.push({
      what: `${row.base} cleared`,
      level: price(high.level),
      why:
        `${row.base} closed above every daily close of the last 30 days, on ${high.volMult.toFixed(1)}x its usual volume, ` +
        `while funding ${
          row.apr < 0
            ? `pays ${Math.abs(row.apr).toFixed(1)}% a year to hold it long — the shorts are paying`
            : `costs ${row.apr.toFixed(1)}% a year to hold it long, next to nothing`
        }. That level is what turns into support if the break holds, and losing it back is the break failing. From the watchlist above; it is not counted in the reading split.`,
    });
    break;
  }

  // Gated on a usable last close, exactly as `readHeatmap` is: without one the card
  // above says there is no cluster to read, and these rows would be naming levels
  // "below price" beside it. Currently unreachable — an empty kline array yields no
  // levels either — but the two must not be able to drift apart.
  const lastClose = d.heatmap?.candles?.at(-1)?.c;
  const levels = Number.isFinite(lastClose) ? d.heatmap?.levels ?? [] : [];
  const heaviest = (side: "long" | "short") =>
    levels.filter((l) => l.side === side && Number.isFinite(l.price) && Number.isFinite(l.value)).sort((a, b) => b.value - a.value)[0];
  const trappedLongs = heaviest("long");
  const trappedShorts = heaviest("short");
  if (trappedLongs)
    out.push({
      what: "Heaviest trapped longs",
      level: price(trappedLongs.price),
      why: "The thickest cluster of long liquidations below price. Price is pulled toward fuel like that, and it is also where a flush tends to end. Modelled from traded volume, not from exchange liquidation prints.",
    });
  if (trappedShorts)
    out.push({
      what: "Heaviest trapped shorts",
      level: price(trappedShorts.price),
      why: "The thickest cluster of short liquidations above price — the level a squeeze up would run at. Modelled from traded volume, not from exchange liquidation prints.",
    });

  const gex = d.gex;
  if (gex && gex.gammaFlip != null && Number.isFinite(gex.gammaFlip) && Number.isFinite(gex.spot))
    out.push({
      what: "Gamma flip",
      level: price(gex.gammaFlip),
      why:
        gex.spot > gex.gammaFlip
          ? "Above this level option dealers damp moves and ranges hold. Losing it is what turns their hedging from a brake into an accelerator. Modelled from Deribit open interest."
          : "Below this level option dealers amplify whatever direction price picks. Reclaiming it is what puts the brake back on. Modelled from Deribit open interest.",
    });

  const s = d.funding?.stats;
  if (s?.count && Number.isFinite(s.positive) && Number.isFinite(s.count))
    out.push({
      what: "Funding board",
      level: `${s.positive} of ${s.count} paying`,
      // The thresholds alone read as a future trigger. On a board already past one of
      // them — 233 of 249 on the tape this was written against — that is the wrong tense.
      why: `Pairs where longs are paying to hold. ${
        s.positive > s.count * 0.7
          ? `Past ${Math.round(s.count * 0.7)} the board counts as crowded long, and it already is: the fuel for a squeeze down is built, and a drop back under that line is the crowd thinning out.`
          : s.positive < s.count * 0.4
            ? `Under ${Math.round(s.count * 0.4)} the board counts as crowded short, and it already is: the fuel for a squeeze up is built, and a climb back over that line is the crowd thinning out.`
            : `Past ${Math.round(s.count * 0.7)} of them the board counts as crowded long and squeeze fuel builds on the downside; under ${Math.round(s.count * 0.4)} it is the shorts who are crowded. Neither yet.`
      }`,
    });

  const oi = d.oi;
  if (oi && Number.isFinite(oi.current))
    out.push({
      what: "Aggregate open interest",
      level: usd(oi.current),
      why: "Total money in live futures positions. Watch which way it moves against price: rising into a falling price is new shorts, rising into a rising price is fresh longs chasing.",
    });

  const dvol = d.dvol;
  if (dvol && Number.isFinite(dvol.current) && Number.isFinite(dvol.percentile))
    out.push({
      what: "Implied volatility",
      level: dvol.current.toFixed(1),
      why:
        dvol.percentile < 20
          ? "Compressed against its own recent range. Volatility this low resolves sharply far more often than it drifts — the reading says nothing about which way."
          : dvol.percentile > 80
            ? "Elevated against its own recent range, so a large move is already paid for. Protection this expensive clusters nearer lows than highs."
            : "Ordinary against its own recent range. The edge in this number lives at the extremes, so it is the move out of the middle that matters.",
    });

  const rated = (d.dat?.rows ?? []).filter((r) => r.mnav != null && r.mnav > 0 && Number.isFinite(r.navUsd) && r.navUsd > 0);
  const nav = rated.reduce((a, r) => a + r.navUsd, 0);
  if (rated.length && nav)
    out.push({
      what: "Treasury premium",
      level: `${(rated.reduce((a, r) => a + (r.mnav ?? 0) * r.navUsd, 0) / nav).toFixed(2)}x`,
      why: "What listed companies trade at against the coins they hold, weighted by the size of each stack. 1.00x is the line: above it they can issue stock and buy more coin, below it that buyer disappears. Holdings are self-reported between filings, so it is approximate.",
    });

  return out;
}

export function buildWrap(d: WrapInput): Wrap {
  const signals = collect(d);
  const loaded = signals.length;

  const total = signals.reduce((a, s) => a + s.weight, 0);
  const score = signals.reduce((a, s) => a + (s.tone === "bullish" ? s.weight : s.tone === "bearish" ? -s.weight : 0), 0);
  const lean = total ? score / total : 0;
  // Measured against the readings that have a crowding branch at all, not against the
  // whole board — see Signal.canWarn.
  const canWarn = signals.reduce((a, s) => a + (s.canWarn ? s.weight : 0), 0);
  const warned = signals.reduce((a, s) => a + (s.tone === "warning" ? s.weight : 0), 0);
  const stretched = canWarn >= CAN_WARN_FLOOR && warned / canWarn >= STRETCH;
  const stance: Wrap["stance"] = lean > LEAN ? "up" : lean < -LEAN ? "down" : "flat";
  const watch = watchlist(d);

  // Too little of the board came back to weigh it. Said plainly rather than called
  // from whatever loaded: a stance drawn from four readings would read exactly like
  // one drawn from eighteen (CLAUDE.md — no line fires on missing or defaulted data).
  if (loaded < MIN_LOADED)
    return {
      called: false,
      stance: "flat",
      stretched: false,
      headline: "Not enough of the page has loaded to call it",
      thesis: `Only ${loaded} of the ${TOTAL_SIGNALS} readings on this page came back this cycle, and a stance drawn from a handful of them would read as confidently as one drawn from all of them. The feeds behind this dashboard are free and rate-limited, so this usually clears on its own — refresh a widget above and this fills in.`,
      lean: 0,
      signals,
      loaded,
      total: TOTAL_SIGNALS,
      watch,
    };

  const named = (tone: ReadTone) => signals.filter((x) => x.tone === tone).map((x) => x.label);
  const up = named("bullish");
  const down = named("bearish");
  const caution = named("warning");
  const flat = loaded - up.length - down.length - caution.length;

  // A count of one is ordinary, so every clause carries both verbs: it printed
  // "1 lean up (spot flow)" and "0 call it flat" beside "none lean down".
  const clause = (n: string[], one: string, many: string) =>
    n.length === 0 ? `none ${many}` : `${n.length} ${n.length === 1 ? one : many} (${list(n)})`;
  const evidence = [
    clause(up, "leans up", "lean up"),
    clause(down, "leans down", "lean down"),
    clause(caution, "flags something fragile", "flag something fragile"),
    flat === 0 ? "none call it flat" : `${flat} ${flat === 1 ? "calls" : "call"} it flat`,
  ].join(", ");

  return {
    called: true,
    stance,
    stretched,
    headline: HEADLINE[stance][stretched ? "stretched" : "clean"],
    thesis: `Of the ${loaded} readings on this page that came back, ${evidence}. ${VERDICT[stance][stretched ? "stretched" : "clean"]} ${HEDGE}`,
    lean,
    signals,
    loaded,
    total: TOTAL_SIGNALS,
    watch,
  };
}
