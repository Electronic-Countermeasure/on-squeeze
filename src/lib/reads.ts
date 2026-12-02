import { num, ordinal, pct, price, usd } from "@/lib/format";

/**
 * The READ strip's rules. One pure function per Crypto-tab widget: the data the
 * card already fetched goes in, one directional call comes out.
 *
 * Rule-based on purpose, the same way /api/brief is: thresholds are written down,
 * the same numbers always produce the same sentence, and nothing here calls out to
 * a model that could invent a figure. The house style is one call plus one hedge —
 * name the side the evidence points at, then say what would undo it.
 *
 * Three standing obligations, each of which the first verification pass caught this
 * file breaking:
 *  - A read may never contradict the numbers printed above it in its own card. If a
 *    card labels a figure in BTC, the read does too; if the card's info button hedges
 *    a claim, the read carries the same hedge.
 *  - A read may never fire on missing or defaulted data (CLAUDE.md, Daily Brief rule).
 *    Absent input returns the "nothing to read" branch, never a `?? 0` that lands in
 *    a directional one.
 *  - Anything modelled says so, and names what it is modelled FROM.
 *
 * Inputs are structural, so each card passes the object it already holds and nothing
 * has to export its response type. Arrays are read defensively because a widget that
 * throws here takes the whole tab down — there is no error boundary above it.
 */
export type ReadTone = "bullish" | "bearish" | "neutral" | "warning";
export type Read = { tone: ReadTone; text: string };

const p0 = (n: number) => pct(n, 0);
const p1 = (n: number) => pct(n, 1);
/** "rose 4.2%" / "fell 4.2%" — needs a subject in front of it. */
const moved = (n: number, d = 1) => `${n >= 0 ? "rose" : "fell"} ${Math.abs(n).toFixed(d)}%`;
/** The same move as a noun, for after "with" or "alongside", where a verb reads as broken English. */
const moveOf = (n: number, d = 1) => `a ${Math.abs(n).toFixed(d)}% ${n >= 0 ? "rise" : "fall"}`;

const NOTHING = (why: string): Read => ({ tone: "neutral", text: why });
/** A malformed payload must produce the "nothing to read" branch, never NaN or a throw. */
const ok = (...n: (number | null | undefined)[]) => n.every((v) => typeof v === "number" && Number.isFinite(v));
/** Reads a pair of sums as one guardable value — NaN in either poisons the share. */
const share_input = (a: number, b: number) => (Number.isFinite(a) && Number.isFinite(b) ? a + b : NaN);

// ------------------------------------------------------------------ News

/**
 * NOISE_FLOOR matches `News.tsx` — the card greys a move the model already called
 * noise, so averaging those in here would let the read call a direction the card
 * refuses to colour. The count is phrased as "top-ranked stories" because it runs
 * over the 24 the route ships, while the card shows only the notable few of those.
 */
export function readNews(d: {
  stories?: { move: number | null; reactionState: string; unusualness: number | null }[];
}): Read {
  const measured = (d.stories ?? []).filter((s) => s.reactionState === "measured" && ok(s.move));
  // NOISE_FLOOR matches News.tsx, which greys a move the model already called noise.
  // The average is taken over the stories that clear it, so the read can never call a
  // direction off moves the card itself refuses to colour.
  const signal = measured.filter((s) => (s.unusualness ?? 0) >= 1.2);
  if (measured.length < 3)
    return NOTHING(
      "Too few of the top-ranked stories have a measured price reaction to read the tape's mood. A reaction is only measured for headlines that name a major coin and are at least half an hour old.",
    );
  if (signal.length < 3)
    return NOTHING(
      `Of the ${measured.length} top-ranked stories with a measured reaction, only ${signal.length} moved their coin by more than the model calls noise — the tape is not reacting to its own headlines. That is a market waiting on something else, usually a macro print or a level.`,
    );
  const avg = signal.reduce((a, s) => a + (s.move ?? 0), 0) / signal.length;
  const up = signal.filter((s) => (s.move ?? 0) > 0).length;
  if (avg > 0.15)
    return {
      tone: "bullish",
      text: `The ${signal.length} top-ranked stories that moved their coin more than noise averaged ${p1(avg)}, ${up} of them upward — news is being bought, which is what a market that wants to go up does with headlines. One outsized story can carry that average on its own, so check the moves themselves before leaning on it.`,
    };
  if (avg < -0.15)
    return {
      tone: "bearish",
      text: `The ${signal.length} top-ranked stories that moved their coin more than noise averaged ${p1(avg)}, only ${up} upward — headlines are being sold. A tape that sells its own news has no bid underneath it, though a single heavy story can drag this average by itself.`,
    };
  return NOTHING(
    `Across the ${signal.length} stories that moved more than noise, the average half-hour move is ${p1(avg)} — the tape is shrugging news off. That is a market waiting on something else, usually a macro print or a level, rather than one trading on information.`,
  );
}

// ------------------------------------------------------------------ Liquidation heat map

/**
 * `levels` is the TWELVE heaviest clusters, not the whole grid (lib/liquidations.ts),
 * so the sentence counts them as that and nothing wider. Side is inferred from where
 * a level sits against the column's close, never measured, so "likely" survives into
 * the read exactly as the card's info button carries it.
 */
const HEATMAP_SOURCE =
  "Modelled from traded volume at the standard leverage tiers, not from exchange liquidation prints.";

export function readHeatmap(d: {
  levels?: { price: number; value: number; side: "long" | "short" }[];
  candles?: { c: number }[];
}): Read {
  const levels = d.levels ?? [];
  const last = (d.candles ?? []).at(-1)?.c;
  const longVal = levels.filter((l) => l.side === "long").reduce((a, l) => a + l.value, 0);
  const shortVal = levels.filter((l) => l.side === "short").reduce((a, l) => a + l.value, 0);
  const total = longVal + shortVal;
  if (!last || total <= 0)
    return NOTHING(
      `No clusters of size on this map right now — leverage is spread thin enough that there is no obvious level for price to be pulled toward. ${HEATMAP_SOURCE}`,
    );
  if (!ok(share_input(longVal, shortVal))) return NOTHING(`No usable cluster sizes came back for this map. ${HEATMAP_SOURCE}`);
  const share = (longVal / total) * 100;
  // The heaviest cluster ON THE SIDE the sentence names — taking the biggest of all
  // twelve could point at the minority side and read as though it were one of them.
  const heaviestOn = (side: "long" | "short") =>
    levels.filter((l) => l.side === side).sort((a, b) => b.value - a.value)[0];
  const where = (side: "long" | "short") => {
    const top = heaviestOn(side);
    return top ? `, and the heaviest of them sits at ${price(top.price)}` : "";
  };
  if (share > 60)
    return {
      tone: "bearish",
      text: `${share.toFixed(0)}% of the twelve heaviest clusters are likely trapped longs, below ${price(last)}${where("long")}. Downside has more to feed on, and price tends to get pulled toward the fuel — unless spot demand shows up to absorb the flush, in which case that same cluster is where a low prints. ${HEATMAP_SOURCE}`,
    };
  if (share < 40)
    return {
      tone: "bullish",
      text: `${(100 - share).toFixed(0)}% of the twelve heaviest clusters are likely trapped shorts, above ${price(last)}${where("short")}. That is squeeze fuel: a push through it force-buys those shorts and the move extends on its own — though shorts stacked above price can equally cap it for as long as they keep adding. ${HEATMAP_SOURCE}`,
    };
  return NOTHING(
    `The twelve heaviest clusters are close to evenly split around ${price(last)} — ${share.toFixed(0)}% likely longs — so neither direction has an obvious magnet. Worth checking again once one side starts building. ${HEATMAP_SOURCE}`,
  );
}

// ------------------------------------------------------------------ Open interest

export function readOi(d: {
  base: string;
  change: number | null;
  trimmedBars?: number;
  current: number;
  priceChange: number | null;
}): Read {
  const { base, change: oi, priceChange: px } = d;
  // Only bars cut off the START shorten the window. Bars missing from the MIDDLE leave
  // it the length it looks, so counting those here had the sentence claiming a short
  // window over a series still spanning nearly its whole range.
  const span = (d.trimmedBars ?? 0) > 2 ? " over the shortened window the chart shows" : "";
  // Null change means no two bars in the window carried the same venues, so there is
  // no honest figure to build a call on (see api/crypto/oi/route.ts).
  if (!ok(oi))
    return NOTHING(
      `Open interest stands at ${usd(d.current)}, but there are too few bars with the same exchanges reporting to measure a change across them. Pick a shorter timeframe and the comparison holds.`,
    );
  if (px == null)
    return NOTHING(
      `Open interest ${moved(oi!)} over the window to ${usd(d.current)}. Price for the same window did not load, and open interest on its own is size, not direction — it takes the price move beside it to say which side is being added.`,
    );
  const oiUp = oi! > 1;
  const oiDown = oi! < -1;
  const up = px > 0.5;
  const down = px < -0.5;

  // Every combination is spelled out. An earlier version let a big open-interest move
  // with a flat price fall through to "neither side is committing size", which is the
  // opposite of what an 8% build means.
  if (oiUp && down)
    return {
      tone: "bearish",
      text: `Open interest ${moved(oi!)}${span} while ${base} ${moved(px)} — leverage is being added into a falling market, and positions opened on the way down are shorts. Bears have the upper hand while that holds; the catch is that a crowded short book is exactly what a squeeze runs on, so a reclaim of the window's highs turns this same reading inside out.`,
    };
  if (oiUp && up)
    return {
      tone: "warning",
      text: `Open interest ${moved(oi!)}${span} alongside ${moveOf(px)} in ${base} — new leveraged longs are chasing the move. The direction is real, but a rally built on fresh borrowed money is fragile: the first stop run down finds an unusually full book to liquidate.`,
    };
  if (oiDown && up)
    return {
      tone: "bullish",
      text: `${base} ${moved(px)} while open interest ${moved(oi!)}${span} — positions are closing into strength, which is shorts covering rather than new longs buying. Healthier than a leveraged rally because there is less left to unwind, though covering runs out of fuel on its own and needs spot demand to take over.`,
    };
  if (oiDown && down)
    return {
      tone: "neutral",
      text: `Open interest ${moved(oi!)}${span} alongside ${moveOf(px)} in ${base} — leverage is being flushed, either longs liquidated or a broad de-risking. Painful on the way through, but a market that has already shed its leverage is a cleaner base than one still carrying it.`,
    };
  if (oiUp)
    return {
      tone: "warning",
      text: `Open interest ${moved(oi!)}${span} while ${base} barely moved (${p1(px)}) — size is being built quietly, and a flat price hides which side it is on. Positions stacked without a move are the setup for one; the direction only shows when the book is forced to take a side.`,
    };
  if (oiDown)
    return {
      tone: "neutral",
      text: `Open interest ${moved(oi!)}${span} while ${base} barely moved (${p1(px)}) — leverage is walking away rather than being liquidated. A quieter, less fragile market, and a duller one until someone commits again.`,
    };
  return NOTHING(
    Math.abs(px) > 1.5
      ? `${base} ${moved(px)} while open interest barely moved (${p1(oi!)})${span} — this move is not coming from the futures book. Spot is doing the work, which makes the move less fragile than a leveraged one and gives positioning nothing to say about where it goes next.`
      : `Open interest ${moved(oi!)}${span} on a price move of ${p1(px)} — neither side is committing size. Positioning is not what is driving this tape; the thing to watch is the first directional move that brings open interest with it.`,
  );
}

// ------------------------------------------------------------------ OI dominance

export function readOiDominance(d: { slices?: { base: string; pct: number }[] }): Read {
  const slices = d.slices ?? [];
  const btcSlice = slices.find((s) => s.base === "BTC");
  // No BTC row means the venue symbol list failed, not that bitcoin holds 0% —
  // defaulting it would print an alt-season warning out of missing data.
  if (!btcSlice) return NOTHING("Bitcoin's share did not come back in this snapshot, so there is no rotation to read.");
  const btc = btcSlice.pct;
  if (!ok(btc)) return NOTHING("Bitcoin's share came back unreadable in this snapshot, so there is no rotation to read.");
  const topAlt = slices.find((s) => !["BTC", "ETH", "OTHERS"].includes(s.base));
  if (btc > 50)
    return {
      tone: "neutral",
      text: `Bitcoin holds ${btc.toFixed(0)}% of all futures open interest — speculation is concentrated in the safest thing on the board, which usually keeps alts quiet until BTC picks a direction. A falling BTC share is the early tell that risk appetite is rotating out.`,
    };
  if (btc < 40)
    return {
      tone: "warning",
      text: `Bitcoin is only ${btc.toFixed(0)}% of futures open interest${topAlt ? `, with ${topAlt.base} carrying ${topAlt.pct.toFixed(1)}%` : ""} — leverage has rotated out the risk curve. That is the alt-season configuration and also the fragile one: crowded alt books unwind harder and faster than BTC ever does.`,
    };
  return NOTHING(
    `Bitcoin's share of futures open interest is ${btc.toFixed(0)}% — leverage is spread across the majors with no obvious rotation either way. The direction this number travels matters more than the level: falling is risk-on, rising is money hiding.`,
  );
}

// ------------------------------------------------------------------ DVOL

export function readDvol(d: { current: number; percentile: number; change: number }, currency: string): Read {
  if (!ok(d.current, d.percentile)) return NOTHING(`No implied-volatility reading came back for ${currency}.`);
  const where = ordinal(d.percentile);
  // `change` spans the SELECTED RANGE, not a session — the card's picker goes to 1y.
  const over = `${d.change >= 0 ? "up" : "down"} ${Math.abs(d.change).toFixed(1)} across the window`;
  if (d.percentile < 20)
    return {
      tone: "warning",
      text: `${currency} implied volatility is at ${d.current.toFixed(1)}, the ${where} percentile of this window — options are cheap and the market is pricing calm. Compressed volatility resolves sharply far more often than it drifts, so a big move is likelier than the chart looks; the number says nothing about which way.`,
    };
  if (d.percentile > 80)
    return {
      tone: "bullish",
      text: `${currency} implied volatility at ${d.current.toFixed(1)} is the ${where} percentile — fear is already paid for, and protection this expensive historically clusters around local lows rather than highs. Vol can stay elevated for weeks before it breaks, so this is a lean, not a timing signal.`,
    };
  return NOTHING(
    `${currency} implied volatility sits at ${d.current.toFixed(1)}, the ${where} percentile of the window (${over}) — the options market is pricing an ordinary tape. Nothing to fade at this level; the edge in this number lives at the extremes.`,
  );
}

// ------------------------------------------------------------------ Session ATR

type SessionWindow = { days: number; usd: number | null; pct: number | null };

export function readSessionAtr(d: { sessions?: { name: string; windows?: SessionWindow[] }[] }): Read {
  const rows = (d.sessions ?? []).flatMap((s) => {
    const w7 = s.windows?.find((w) => w.days === 7);
    const w90 = s.windows?.find((w) => w.days === 90);
    return w7 && w90 && ok(w7.pct, w90.pct, w7.usd) && w90.pct! > 0
      ? [{ name: s.name, pct7: w7.pct!, usd7: w7.usd!, ratio: w7.pct! / w90.pct! }]
      : [];
  });
  if (rows.length < 3) return NOTHING("Not enough completed sessions came back to compare.");

  const busiest = rows.reduce((a, b) => (b.pct7 > a.pct7 ? b : a));
  // The most stretched session decides, not the average: one session running hot
  // while the other two cool would otherwise net out to "normal".
  const hot = rows.reduce((a, b) => (b.ratio > a.ratio ? b : a));
  const cold = rows.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  const lead = `${busiest.name} has been the widest session this week, averaging $${Math.round(busiest.usd7).toLocaleString("en-US")} (${busiest.pct7.toFixed(1)}%).`;
  // Range size says how far price travels, never which way.
  if (hot.ratio >= 1.2)
    return {
      tone: "warning",
      text: `${lead} ${hot.name} is running ${((hot.ratio - 1) * 100).toFixed(0)}% wider than its 90-day norm, so stops sized for a normal session there sit inside ordinary noise. Wider ranges say nothing about direction.`,
    };
  if (cold.ratio <= 0.8 && rows.every((r) => r.ratio < 1))
    return NOTHING(
      `${lead} Every session is tighter than its 90-day norm, ${cold.name} most of all at ${((1 - cold.ratio) * 100).toFixed(0)}% below. Quiet stretches like this tend to end in a sharp move, and the ranges say nothing about which way.`,
    );
  return NOTHING(`${lead} Ranges are close to their 90-day norm.`);
}

// ------------------------------------------------------------------ Order book

type DepthSide = { label: string; pct: number };

export function readOrderBook(d: {
  bidShare: number | null;
  reach: number;
  bidTotal: number;
  askTotal: number;
  status?: { state: string; bids?: DepthSide; asks?: DepthSide } | null;
}): Read {
  if (!ok(d.bidShare, d.reach, d.bidTotal, d.askTotal) || d.reach <= 0)
    return NOTHING("The order book did not come back in a usable shape.");
  const read = leanOf(d);
  // Only once the history is real: a learning status adds nothing to say.
  const thin = (s?: DepthSide) => s && (s.label === "thin" || s.label === "very thin");
  const st = d.status?.state === "ready" ? d.status : null;
  const note = !st
    ? ""
    : thin(st.asks) && thin(st.bids)
      ? " Both sides are thin against this dashboard's recorded history, so price can travel further than usual either way."
      : thin(st.asks)
        ? " Sellers are thin against this dashboard's recorded history, so a push up meets less resistance than usual."
        : thin(st.bids)
          ? " Buyers are thin against this dashboard's recorded history, so a drop meets less support than usual."
          : "";
  return { ...read, text: read.text + note };
}

function leanOf(d: { bidShare: number | null; reach: number; bidTotal: number; askTotal: number }): Read {
  // Rounded once, so the threshold and the printed figure can never disagree.
  const share = Math.round(d.bidShare!);
  const span = `within ${d.reach.toFixed(2)}% of price`;
  // Resting orders can be pulled in a second, so the book is a lean, never a call.
  const caveat = "Resting orders can be cancelled instantly and big ones are sometimes placed only to be pulled, so treat this as a lean, not a floor or a ceiling.";
  if (share >= 62)
    return {
      tone: "bullish",
      text: `Buyers have ${usd(d.bidTotal)} resting ${span} against ${usd(d.askTotal)} of sellers: ${share.toFixed(0)}% of the book is bids, so dips into it meet more demand than rallies meet supply. ${caveat}`,
    };
  if (share <= 38)
    return {
      tone: "bearish",
      text: `Sellers have ${usd(d.askTotal)} resting ${span} against ${usd(d.bidTotal)} of buyers: only ${share.toFixed(0)}% of the book is bids, so rallies run into more supply than dips find demand. ${caveat}`,
    };
  return NOTHING(`The book is roughly balanced ${span}: ${share.toFixed(0)}% bids, ${(100 - share).toFixed(0)}% asks. Neither side has a cushion worth leaning on.`);
}

// ------------------------------------------------------------------ GEX

const GEX_SOURCE = "Modelled from Deribit open interest with Black-Scholes, not a published dealer position.";

export function readGex(d: { totalGex: number; gammaFlip: number | null; spot: number }, currency: string): Read {
  if (!ok(d.totalGex, d.spot)) return NOTHING(`No usable option chain came back for ${currency}, so there is no dealer position to read.`);
  // Where spot actually sits decides which regime is in force RIGHT NOW. An earlier
  // version named the flip as a level to lose while spot had already lost it.
  const flip =
    d.gammaFlip == null
      ? "No flip level could be located in this chain, so there is no line to watch for the change."
      : d.spot > d.gammaFlip
        ? `Spot at ${price(d.spot)} is above the flip at ${price(d.gammaFlip)}; losing that level is what switches the regime.`
        : `Spot at ${price(d.spot)} is already below the flip at ${price(d.gammaFlip)}; reclaiming it is what switches the regime back.`;

  // The two figures are computed differently — the total is summed at spot, the flip
  // is where the cumulative-by-strike sum crosses zero — so they can disagree. When
  // they do, say so rather than asserting a regime the other half of the sentence denies.
  const above = d.gammaFlip == null ? null : d.spot > d.gammaFlip;
  const agrees = above == null || above === d.totalGex > 0;
  const conflict = agrees
    ? ""
    : " The two disagree at the moment, which usually means the position is finely balanced — treat the regime as unsettled rather than either of them as settled.";

  if (d.totalGex === 0) return NOTHING(`The chain nets out to no dealer gamma at all in ${currency}, which is a degenerate reading rather than a regime.`);
  if (d.totalGex > 0)
    return {
      tone: "neutral",
      text: `Dealers are net long ${usd(d.totalGex)} of gamma per 1% move, so their hedging pushes back against price — selling rallies, buying dips, which damps ${currency} and holds ranges together. ${flip}${conflict} ${GEX_SOURCE}`,
    };
  return {
    tone: "warning",
    text: `Dealers are net short ${usd(Math.abs(d.totalGex))} of gamma per 1% move, so their hedging runs with price — buying strength, selling weakness. Whatever direction ${currency} picks gets amplified and breakouts overshoot. ${flip}${conflict} ${GEX_SOURCE}`,
  };
}

// ------------------------------------------------------------------ Funding

/**
 * Keyed on how many pairs sit on each side, NOT on the mean APR. The mean is an
 * unweighted average over ~230 pairs, so one dislocated micro-cap at -2190% drags it
 * negative while 184 of 233 pairs have longs paying — which is how an earlier version
 * called a crowded-long board "bearish positioning" directly under a card saying the
 * opposite.
 */
export function readFundingHeatmap(d: {
  stats?: { count: number; avgApr: number; positive: number; negative: number };
}): Read {
  const s = d.stats;
  if (!s?.count) return NOTHING("No funding rows came back this cycle, so there is nothing to read.");
  const { count, avgApr, positive, negative } = s;
  if (!ok(count, avgApr, positive, negative)) return NOTHING("The funding board came back unreadable, so there is nothing to call.");
  const share = (positive / count) * 100;
  const mean = `The ${avgApr.toFixed(1)}% average is an unweighted one across all ${count} pairs, so a single dislocated micro-cap swings it — the split is the honest read.`;
  if (share > 70)
    return {
      tone: "warning",
      text: `Longs are paying on ${positive} of ${count} pairs — ${share.toFixed(0)}% of the board is crowded to the same side, and paying real money to stay there. That is squeeze fuel on the downside, though a genuine trend can keep funding hot for weeks. ${mean}`,
    };
  if (share < 40)
    return {
      tone: "bullish",
      text: `Shorts are paying on ${negative} of ${count} pairs — only ${share.toFixed(0)}% of the board has longs paying. Positioning that bearish and that expensive tends to unwind upward, though it can persist for as long as the tape keeps confirming it. ${mean}`,
    };
  return NOTHING(
    `Longs are paying on ${positive} of ${count} pairs and shorts on ${negative} — a ${positive >= negative ? "mild long" : "mild short"} lean, nothing crowded. Neither side is paying enough to be forced out of a position at these levels; it is the extremes that pay. ${mean}`,
  );
}

export function readFundingExtremes(d: {
  assets?: { base: string; apr: number; volUsd24h: number; change24hPct: number }[];
}): Read {
  // The SAME $20M floor the card's own hottest/coldest lists use (Funding.tsx). A
  // stricter floor here let the read call the extremes "tame" directly beneath a row
  // showing -2190% APR. The sanity band decides what gets called a trade, not what
  // gets acknowledged: a pair past 500% APR is a dislocated or stale feed, and it is
  // named as one rather than dropped.
  const liquid = (d.assets ?? []).filter((a) => a.volUsd24h > 20e6 && ok(a.apr));
  const sane = liquid.filter((a) => Math.abs(a.apr) < 500);
  const broken = [...liquid]
    .filter((a) => Math.abs(a.apr) >= 500)
    .sort((a, b) => Math.abs(b.apr) - Math.abs(a.apr))[0];
  const dislocated = broken
    ? ` ${broken.base} shows ${broken.apr.toFixed(0)}% APR on the board, which is a dislocated or stale feed rather than positioning — ignore it.`
    : "";
  if (!sane.length)
    return NOTHING(
      `Nothing readable at the extremes today.${dislocated || " Every pair is below the $20M daily volume floor, and funding on a thin pair is noise rather than positioning."}`,
    );
  const hot = [...sane].sort((a, b) => b.apr - a.apr)[0];
  const cold = [...sane].sort((a, b) => a.apr - b.apr)[0];
  // Whichever side is further out, so the bigger extreme is never the one left unsaid.
  if (hot.apr > 100 && hot.apr >= Math.abs(cold.apr))
    return {
      tone: "bearish",
      text: `${hot.base} is the most crowded long on the board at ${hot.apr.toFixed(0)}% APR, with ${moveOf(hot.change24hPct)} on the day. Paying that much to hold a position only works while it keeps moving your way, and funding this hot is where long squeezes start — though it can run for days before it breaks.${dislocated}`,
    };
  if (cold.apr < -100)
    return {
      tone: "bullish",
      text: `${cold.base} shorts are paying ${Math.abs(cold.apr).toFixed(0)}% APR to stay short, with ${moveOf(cold.change24hPct)} on the day. Being paid to be long a crowded short is the cleanest squeeze setup on this board; it still needs a catalyst, and without one an expensive short can stay expensive.${dislocated}`,
    };
  return NOTHING(
    `Nothing on the board is crowded enough to squeeze: ${hot.base} is the hottest long at ${hot.apr.toFixed(0)}% APR and ${cold.base} the coldest at ${cold.apr.toFixed(0)}%. Worth checking again when a liquid name pushes past ±100%.${dislocated}`,
  );
}

// ------------------------------------------------------------------ CVD

/**
 * The route's labels, which this must match: "bullish" is price DOWN with cumulative
 * delta UP, "bearish" is price UP with delta DOWN (api/crypto/cvd/route.ts). An
 * earlier version had the two bodies the wrong way round and described the opposite
 * of the banner printed two inches above it.
 *
 * `net` is base-asset volume for spot and contracts for perps, never dollars — the
 * card's own Stat renders it with `num` and names the unit, so this does the same.
 */
export function readCvd(
  d: { net: number; priceChangePct: number; divergence: "bullish" | "bearish" | "none" },
  market: "spot" | "perp",
  base: string,
): Read {
  if (!ok(d.net, d.priceChangePct)) return NOTHING("No usable flow came back for this pair, so there is nothing to read.");
  const who = market === "spot" ? "Spot" : "Perp";
  const unit = market === "spot" ? base : "contracts";
  const delta = `${num(d.net, 1)} ${unit}`;
  const hedge =
    market === "spot"
      ? "Spot flow is the slower and more honest of the two, so it carries more weight than the perp read — but this is Binance alone."
      : "Perp flow is leveraged, fast and noisy, so it turns before spot does and is wrong more often.";
  if (d.divergence === "bullish")
    return {
      tone: "bullish",
      text: `${who} price ${moved(d.priceChangePct)} while aggressive buying rose — net delta of ${delta} against a falling price. Buyers absorbing supply on the way down is accumulation, and it usually resolves upward, unless the seller they are absorbing simply is not finished. ${hedge}`,
    };
  if (d.divergence === "bearish")
    return {
      tone: "bearish",
      text: `${who} price ${moved(d.priceChangePct)} while aggressive selling rose — net delta of ${delta} against a rising price. A move being sold into like that is distribution, and it usually resolves downward, though a strong bid can keep grinding through the supply. ${hedge}`,
    };
  return NOTHING(
    `${who} flow and price agree: net delta of ${delta} against a price move of ${p1(d.priceChangePct)}. Nothing is hiding here — the move is being driven by the flow you can see, which is the ordinary state and gives no edge either way. ${hedge}`,
  );
}

// ------------------------------------------------------------------ Whales

/**
 * The card's own info button warns that many of these accounts are market makers
 * whose short is the other half of spot held elsewhere, so a short lean is not
 * automatically a bearish vote. The read has to carry that caveat rather than
 * overrule it, which is the hedge the short branch spends its one slot on.
 */
export function readWhales(d: {
  coins?: { coin: string; skew: number; total: number; traders: number; topTwoShare: number }[];
  totalNotional?: number;
}): Read {
  const top = [...(d.coins ?? [])].filter((c) => ok(c.skew, c.total, c.topTwoShare)).sort((a, b) => b.total - a.total)[0];
  if (!top)
    return NOTHING(
      "No open whale positions came back this cycle, so there is nothing to read. This board sees Hyperliquid only — a desk on Binance, or holding spot, does not appear here at all.",
    );
  // Figures kept to the coin being named: an earlier version quoted the whole board's
  // notional and the count of accounts holding anything beside one coin's skew.
  const size = `${usd(top.total)} of ${top.coin} across ${top.traders} desks`;
  const concentration =
    top.topTwoShare > 40
      ? ` Two accounts hold ${top.topTwoShare.toFixed(0)}% of it, so this is a read on two books rather than on a crowd.`
      : "";
  if (top.skew > 25)
    return {
      tone: "bullish",
      text: `The largest desks on Hyperliquid are net long ${top.coin} by ${top.skew.toFixed(0)}% — ${size}. Size like that leans the tape upward while it is held, and marks exactly where the pain is if it starts coming off.${concentration}`,
    };
  if (top.skew < -25)
    return {
      tone: "bearish",
      text: `The largest desks on Hyperliquid are net short ${top.coin} by ${Math.abs(top.skew).toFixed(0)}% — ${size}. Read it carefully rather than as a vote for lower: many of these accounts are market makers whose short here is the other half of spot they hold somewhere this board cannot see.${concentration}`,
    };
  return NOTHING(
    `Whale positioning in ${top.coin} is close to balanced (${top.skew >= 0 ? "net long" : "net short"} ${Math.abs(top.skew).toFixed(0)}%) — ${size}. No consensus at the top of the book, so there is no crowd to squeeze in either direction.${concentration}`,
  );
}

// ------------------------------------------------------------------ Market structure

export function readRatios(d: { btcOthersChange: number; ethOthersChange: number }): Read {
  const { btcOthersChange: b, ethOthersChange: e } = d;
  if (!ok(b, e)) return NOTHING("The ratio series came back unreadable, so there is no rotation to read.");
  if (b < -2 && e < -2)
    return {
      tone: "bullish",
      text: `BTC lost ${Math.abs(b).toFixed(1)}% and ETH ${Math.abs(e).toFixed(1)}% against the rest of the market this window — money is rotating down the risk curve, the classic risk-on configuration. It is also the late-cycle one: alts leading says appetite, not safety.`,
    };
  if (b > 2 && e > 2)
    return {
      tone: "bearish",
      text: `BTC gained ${b.toFixed(1)}% and ETH ${e.toFixed(1)}% on the rest of the market this window — capital is hiding in the majors, which is what it does when it expects trouble. Alts usually keep bleeding against BTC until this ratio rolls over, though the majors falling can end it as easily as alts rallying.`,
    };
  return NOTHING(
    `BTC is ${p1(b)} and ETH ${p1(e)} against the rest of the market — no clear rotation either way. This is the ratio to watch for the turn: it usually moves before the alt tape does.`,
  );
}

/**
 * Turnover confirms a move, it never chooses one, so this read stays off the
 * bullish/bearish tones — a green arrow visible while the strip is shut would say
 * "up" about a number that has no direction in it.
 */
export function readVolume(d: {
  totalPerpVol24h: number;
  dex?: { total24h: number; change1d: number } | null;
}): Read {
  const dex = d.dex && ok(d.dex.total24h, d.dex.change1d) ? d.dex : null;
  if (!ok(d.totalPerpVol24h)) return NOTHING("No usable turnover figures came back, so there is nothing to read.");
  if (!dex)
    return NOTHING(
      `${usd(d.totalPerpVol24h)} of perpetual turnover in the last 24 hours. On-chain volume did not load, so this is the leveraged half of the picture only.`,
    );
  if (dex.change1d > 15)
    return NOTHING(
      `${usd(d.totalPerpVol24h)} of perp turnover, with on-chain DEX volume ${moved(dex.change1d, 0)} to ${usd(dex.total24h)} — participation is rising, and a move backed by rising turnover is the kind that follows through. Which way it follows through is not in this number: read it as conviction behind whatever direction price has already taken.`,
    );
  if (dex.change1d < -15)
    return {
      tone: "warning",
      text: `${usd(d.totalPerpVol24h)} of perp turnover, but on-chain DEX volume ${moved(dex.change1d, 0)} to ${usd(dex.total24h)} — participation is draining. Moves on thinning volume reverse more often than they extend, in either direction; a quiet weekend produces this same reading.`,
    };
  return NOTHING(
    `${usd(d.totalPerpVol24h)} of perp turnover and ${usd(dex.total24h)} on-chain, ${p0(dex.change1d)} on the day — participation is steady. Nothing to act on; it matters when it breaks out of its own range.`,
  );
}

export function readSectors(d: {
  sectors?: { name: string; change24h: number }[];
  best?: { name: string; change24h: number }[];
  worst?: { name: string; change24h: number }[];
}): Read {
  const sectors = d.sectors ?? [];
  const b = (d.best ?? [])[0];
  const w = (d.worst ?? [])[0];
  if (!sectors.length || !b || !w || !ok(b.change24h, w.change24h) || !sectors.every((x) => ok(x.change24h)))
    return NOTHING("Sector data came back unreadable, so there is no rotation to read today.");
  const up = sectors.filter((s) => s.change24h > 0).length;
  const breadth = (up / sectors.length) * 100;
  // A 24h sector move past 50% is one thin token dragging its category, not a sector.
  // The caveat has to reach whichever branch fires, including the bearish one.
  const odd = (x: { name: string; change24h: number }) =>
    Math.abs(x.change24h) > 50 ? ` (a move that size in a day is usually one thin token dragging its category, not the sector)` : "";
  if (breadth > 70)
    return {
      tone: "bullish",
      text: `${up} of the ${sectors.length} sectors tracked are green, led by ${b.name} at ${p1(b.change24h)}${odd(b)} — broad participation, which is what a real risk-on day looks like rather than one narrative running. Breadth this wide often comes from BTC dragging everything with it, so check whether leadership is actually rotating.`,
    };
  if (breadth < 40)
    return {
      tone: "bearish",
      text: `Only ${up} of the ${sectors.length} sectors tracked are green — ${b.name} leads at ${p1(b.change24h)}${odd(b)} and ${w.name} is worst at ${p1(w.change24h)}${odd(w)}. The selling is broad rather than one sector's problem. That is risk coming off the whole book; a single day's spread is still noise on its own.`,
    };
  return NOTHING(
    `${b.name} leads at ${p1(b.change24h)}${odd(b)} while ${w.name} lags at ${p1(w.change24h)}${odd(w)}, with ${up} of the ${sectors.length} tracked green — the tape is picking winners rather than moving as one. Leadership tends to persist for days, but one day's spread is not yet a trend.`,
  );
}

// ------------------------------------------------------------------ On-chain

export function readTvl(
  d: { change7d: number; change30d: number; current: number },
  layer: "tvl" | "stables" = "tvl",
): Read {
  if (!ok(d.change7d, d.change30d)) return NOTHING("No on-chain history came back, so there is nothing to read.");
  const hedge =
    (layer === "stables"
      ? "Note the chart and the headline above are showing stablecoin supply; every figure in this sentence is locked value, which does not change with that switch. "
      : "") +
    "One caveat that matters: this is counted in dollars, so a rising coin price lifts it without a single new deposit.";
  if (d.change7d > 3)
    return {
      tone: "bullish",
      text: `Locked value ${moved(d.change7d)} this week and ${moved(d.change30d)} over the month, to ${usd(d.current)} — capital is moving on-chain, which is real demand rather than leverage. ${hedge}`,
    };
  if (d.change7d < -3)
    return {
      tone: "bearish",
      text: `Locked value ${moved(d.change7d)} this week and ${moved(d.change30d)} over the month, to ${usd(d.current)} — money is leaving on-chain positions, and that usually leads price rather than following it. ${hedge}`,
    };
  // The month still gets a say: "flat" must not be printed over a 17% monthly move.
  if (Math.abs(d.change30d) > 8)
    return {
      tone: d.change30d > 0 ? "bullish" : "bearish",
      text: `Locked value is flat this week (${p1(d.change7d)}) at ${usd(d.current)}, but ${moved(d.change30d)} over the month — the week is a pause inside a move, not the absence of one. ${hedge}`,
    };
  return NOTHING(
    `Locked value is flat this week (${p1(d.change7d)}) at ${usd(d.current)} and ${p1(d.change30d)} over the month — no migration in or out. ${hedge}`,
  );
}

export function readFees(d: { total24h: number; change1d: number; change30d: number }): Read {
  if (!ok(d.total24h, d.change1d, d.change30d)) return NOTHING("No usable fee figures came back, so there is nothing to read.");
  const hedge = `A single day is noisy; the 30-day change (${p0(d.change30d)}) is the trend worth reading.`;
  if (d.change1d > 15)
    return {
      tone: "bullish",
      text: `Protocols earned ${usd(d.total24h)} in the last day, ${p0(d.change1d)} on the day before — usage is picking up, and fees are cash users actually paid rather than a number that moves with price. ${hedge}`,
    };
  if (d.change1d < -15)
    return {
      tone: "bearish",
      text: `Protocols earned ${usd(d.total24h)} in the last day, ${p0(d.change1d)} on the day before — people are using these apps less, which is demand cooling at the source. ${hedge}`,
    };
  return NOTHING(
    `Protocols earned ${usd(d.total24h)} in the last day, ${p0(d.change1d)} on the day before — steady usage, no shift in real demand. ${hedge}`,
  );
}

// ------------------------------------------------------------------ Institutional

const ETF_SOURCE =
  "This is turnover and price, not creations and redemptions — those are only published by paid providers, so read it as a proxy for interest rather than money in or out.";

export function readEtf(d: {
  funds?: { symbol: string; relativeToBtc: number | null }[];
  btc?: { changePct: number } | null;
  totalTurnover: number;
}): Read {
  const funds = (d.funds ?? []).filter((f) => ok(f.relativeToBtc));
  if (d.funds?.length && !funds.length)
    return NOTHING(`The bitcoin price didn't load, so the funds can't be compared with it right now. ${ETF_SOURCE}`);
  if (!funds.length || !ok(d.totalTurnover))
    return NOTHING(`No usable fund data came back, so there is nothing to read. ${ETF_SOURCE}`);
  const avgRel = funds.reduce((a, f) => a + f.relativeToBtc!, 0) / funds.length;
  // No "into a spot tape that fell X%" here: `btc.changePct` is a rolling 24h, the gap above is same-day.
  // 1 point, not less: BTC's daily close is ~3h after the US close, so smaller gaps can be timing alone.
  if (avgRel > 1)
    return {
      tone: "bullish",
      text: `The funds outpaced spot bitcoin by ${avgRel.toFixed(1)} points on average on their last trading day, on ${usd(d.totalTurnover)} of turnover — the regulated wrapper is being bid harder than the coin, which is what fresh institutional demand looks like. ${ETF_SOURCE}`,
    };
  if (avgRel < -1)
    return {
      tone: "bearish",
      text: `The funds lagged spot bitcoin by ${Math.abs(avgRel).toFixed(1)} points on average on their last trading day, on ${usd(d.totalTurnover)} of turnover — the wrapper is being sold, which is institutional money stepping back. ${ETF_SOURCE}`,
    };
  return NOTHING(
    `The funds tracked spot bitcoin closely on their last trading day (${Math.abs(avgRel) < 0.05 ? "level with it" : `${Math.abs(avgRel).toFixed(1)} points ${avgRel < 0 ? "behind" : "ahead"}`} on average) on ${usd(d.totalTurnover)} of turnover — no divergence between the wrapper and the coin. ${ETF_SOURCE}`,
  );
}

/**
 * NAV-weighted, not a plain average. The rated set is heterogeneous — one $36B
 * treasury alongside miners whose market cap is mostly not their coin stack — so an
 * unweighted mean of seven ratios read 2.20x while the company holding 96% of the
 * stack traded at 0.98x. That is the same mistake `readFundingHeatmap` was fixed for.
 * Rows with no market cap (mnav 0) are broken, not cheap, and are dropped.
 */
export function readDat(d: {
  rows?: { ticker: string; mnav: number | null; navUsd: number }[];
  maxStaleDays?: number;
}): Read {
  const rated = (d.rows ?? []).filter((r) => r.mnav != null && r.mnav > 0 && ok(r.navUsd) && r.navUsd > 0);
  const nav = rated.reduce((a, r) => a + r.navUsd, 0);
  if (!rated.length || !nav)
    return NOTHING("No treasury company has a usable premium figure right now, so there is nothing to read here.");
  const mnav = rated.reduce((a, r) => a + (r.mnav ?? 0) * r.navUsd, 0) / nav;
  const biggest = [...rated].sort((a, b) => b.navUsd - a.navUsd)[0];
  const stale = d.maxStaleDays ?? 0;
  const hedge =
    (stale > 7 ? `Holdings are self-reported between filings and the stalest here is ${Math.round(stale)} days old, so the premium is approximate. ` : "Holdings are self-reported between filings, so the premium is approximate. ") +
    `Weighted by the size of each stack, so ${biggest.ticker} at ${biggest.mnav!.toFixed(2)}x carries most of it.`;
  // The card's own TRACKED NAV total includes companies with no usable ratio, so say
  // which total this is rather than printing a second, smaller one unexplained.
  const stack = `, ${usd(nav)} of stack between the ${rated.length} with a usable ratio`;
  if (mnav > 1.3)
    return {
      tone: "bullish",
      text: `Treasury companies trade at ${mnav.toFixed(2)}x the value of the coins they hold${stack}. That premium is a standing bid: it lets them issue stock and buy more coin, which is reflexive on the way up and vanishes on the way down. ${hedge}`,
    };
  if (mnav < 1)
    return {
      tone: "bearish",
      text: `Treasury companies trade at ${mnav.toFixed(2)}x the value of their coins${stack} — below the stack itself. Issuing stock to buy more is now dilutive, so that buyer steps away, and the ones carrying debt are where forced selling would start. ${hedge}`,
    };
  return NOTHING(
    `Treasury companies trade at ${mnav.toFixed(2)}x the value of their coins${stack} — a thin premium. Above 1x they can still issue stock and buy more; below it that bid disappears, so this is the level to watch. ${hedge}`,
  );
}
