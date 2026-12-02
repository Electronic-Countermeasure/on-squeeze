/**
 * The one runnable check on the wrap-up rules: `node scripts/wrap-check.mts`.
 *
 * Same shape and same reasons as `reads-check.mts` — no framework, and the `@/` alias
 * mapped by hand because Node does not know it. What is covered here is what can be
 * silently wrong rather than merely bland: that a thin board makes no call at all, that
 * the stance agrees with the evidence sentence printed beside it, that the weighting
 * actually weights, that a watch row never appears without the reading behind it, and
 * that nothing leaks a broken number when a feed comes back malformed.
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

const { buildWrap } = await import("../src/lib/wrap.ts");

// ------------------------------------------------------------------ builders
// Each returns a payload that drives its read to a KNOWN tone, so a test can compose a
// board of a known shape. The tones are the ones reads-check already pins down.

/** bullish: OI falling into a rising price is shorts covering. FULL weight. */
const oiUp = { change: -4, current: 38e9, priceChange: 2, trimmedBars: 0 };
/** bearish: OI rising into a falling price is shorts building. FULL weight. */
const oiDown = { change: 4, current: 38e9, priceChange: -2, trimmedBars: 0 };
/** warning: most of the board paying to be long. FULL weight. */
const fundingCrowded = { stats: { count: 200, avgApr: 30, positive: 160, negative: 40 }, assets: [] };
/** bullish: shorts paying across the board. FULL weight. */
const fundingShorts = { stats: { count: 200, avgApr: -8, positive: 60, negative: 140 }, assets: [] };
/** bullish: price down while buyers absorb. FULL weight. */
const cvdBull = { net: 1200, priceChangePct: -2, divergence: "bullish" as const };
/** bearish: price up while sellers hit it. FULL weight. */
const cvdBear = { net: -1200, priceChangePct: 2, divergence: "bearish" as const };
/** bullish: locked value climbing. FULL weight. */
const tvlUp = { change7d: 6, change30d: 12, current: 120e9 };
/** bearish: locked value draining. FULL weight. */
const tvlDown = { change7d: -6, change30d: -12, current: 120e9 };
/** bullish: fee revenue jumping. FULL weight. */
const feesUp = { total24h: 40e6, change1d: 25, change30d: 30 };
/** bearish: fee revenue falling away. FULL weight. */
const feesDown = { total24h: 40e6, change1d: -25, change30d: -30 };
/** neutral: rotation with nothing to say. HALF weight. */
const ratiosFlat = { btcOthersChange: 0.2, ethOthersChange: -0.3 };
/** neutral: balanced desks. HALF weight. */
const whalesFlat = { coins: [{ coin: "BTC", skew: 4, total: 900e6, traders: 12, topTwoShare: 20 }], totalNotional: 900e6 };
/** neutral: vol sitting mid-range. HALF weight. */
const dvolFlat = { current: 45, percentile: 50, change: 1 };
/** neutral: dealers balanced, no rotation. HALF weight. */
const oiDomFlat = { slices: [{ base: "BTC", pct: 45 }, { base: "ETH", pct: 25 }] };
/** neutral: steady turnover. HALF weight. */
const volumeFlat = { totalPerpVol24h: 80e9, dex: { total24h: 9e9, change1d: 2 } };
/** neutral: the tape picking winners. HALF weight. */
const sectorsFlat = {
  sectors: Array.from({ length: 10 }, (_, i) => ({ name: `S${i}`, change24h: i < 5 ? 1 : -1 })),
  best: [{ name: "S0", change24h: 1 }],
  worst: [{ name: "S9", change24h: -1 }],
};
/** neutral: funds tracking spot. HALF weight. */
const etfFlat = { funds: [{ symbol: "IBIT", relativeToBtc: 0.05 }], btc: { changePct: 1 }, totalTurnover: 3e9 };
/** neutral: a thin premium. HALF weight. */
const datFlat = { rows: [{ ticker: "MSTR", mnav: 1.1, navUsd: 40e9 }], maxStaleDays: 3 };
/** neutral: the tape shrugging off its own headlines. HALF weight. */
const newsFlat = {
  stories: Array.from({ length: 6 }, () => ({ move: 0.01, reactionState: "measured", unusualness: 2 })),
};

/** Ten neutral HALF-weight readings: a full board with no lean of its own to add. */
const ballast = {
  ratios: ratiosFlat,
  whales: whalesFlat,
  dvol: dvolFlat,
  oiDominance: oiDomFlat,
  volume: volumeFlat,
  sectors: sectorsFlat,
  etf: etfFlat,
  dat: datFlat,
  news: newsFlat,
};

// ------------------------------------------------------------------ coverage

// Nothing at all. The wrap must decline rather than call a flat market, which is the
// one failure that would read exactly like a real neutral call.
const empty = buildWrap({});
assert.equal(empty.loaded, 0);
assert.match(empty.headline, /Not enough/, "an empty board must decline to call it");
assert.equal(empty.lean, 0);
assert.equal(empty.watch.length, 0, "no reading loaded, so no level may be named");

// Nine readings is one short of the floor: still no call, even though the ones that did
// load lean up and the temptation to call it is at its highest. Note the funding payload
// feeds TWO readings — the board and the extremes — so nine payloads is not nine readings.
const nine = buildWrap({ oi: oiUp, funding: fundingShorts, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp, ratios: ratiosFlat, whales: whalesFlat, dvol: dvolFlat });
assert.equal(nine.loaded, 9);
assert.match(nine.headline, /Not enough/, "below the floor the wrap makes no call");
assert.equal(nine.stance, "flat");

// Exactly ten: the floor itself, which the first version of this check never touched —
// it spread the nine-reading ballast onto six more and asserted `loaded >= 10`, so it
// passed on a board of fifteen and MIN_LOADED's own edge went untested.
const ten = buildWrap({ oi: oiUp, funding: fundingShorts, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp, ratios: ratiosFlat, whales: whalesFlat, dvol: dvolFlat, oiDominance: oiDomFlat });
assert.equal(ten.loaded, 10, "this board must sit exactly on the floor");
assert.equal(ten.called, true, "ten readings is the floor, so the call appears");
assert.doesNotMatch(ten.headline, /Not enough/);
assert.equal(ten.stance, "up", "four full-weight bullish readings against hedged ballast is an upward lean");
// And the declining branch must hand back no stance for the card header to print.
assert.equal(nine.called, false);
assert.equal(empty.called, false);
const full = buildWrap({ ...ballast, oi: oiUp, funding: fundingShorts, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp });
assert.equal(full.loaded, 15);
assert.equal(full.called, true);

// ------------------------------------------------------------------ the call agrees with its own evidence

// The headline, the stance and the sentence beneath must never disagree — a wrap that
// says "leaning up" over a paragraph naming five bearish readings is the failure mode
// the whole per-widget READ rewrite existed to kill.
const bear = buildWrap({ ...ballast, oi: oiDown, funding: fundingCrowded, cvdSpot: cvdBear, tvl: tvlDown, fees: feesDown });
assert.equal(bear.stance, "down");
assert.match(bear.headline, /Leaning down/);
assert.match(bear.thesis, /lean down/);
assert.ok(bear.lean < 0, "a bearish board must produce a negative lean");

const bull = buildWrap({ ...ballast, oi: oiUp, funding: fundingShorts, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp });
assert.equal(bull.stance, "up");
assert.match(bull.headline, /Leaning up/);
assert.ok(bull.lean > 0);

// Equal and opposite full-weight readings cancel: no direction, and it says so.
const split = buildWrap({ ...ballast, oi: oiUp, funding: fundingShorts, cvdSpot: cvdBear, tvl: tvlDown, fees: feesDown });
assert.equal(split.stance, "flat", "two up against three down inside the deadband is no call");
assert.match(split.headline, /No clear direction/);

// ------------------------------------------------------------------ weighting

// The point of the weights: hedged readings must not outvote measured ones. Here five
// FULL-weight readings lean up and nine HALF-weight ones are neutral — if the weights
// were ignored the neutral majority would flatten the call.
assert.ok(bull.lean > 0.15, `full-weight readings must carry the call, lean was ${bull.lean}`);
// And the weighted lean can never exceed the bounds it claims.
for (const w of [bull, bear, split, ten]) assert.ok(w.lean >= -1 && w.lean <= 1, "lean escaped its range");

// Both headline branches carry the word "fragile" — the stretched ones assert it, the
// clean ones deny it — so a bare /fragile/ match passes on either. Test the phrasing.
const FRAGILE = /fragile setup|setup underneath is fragile/;
const NOT_FRAGILE = /nothing (underneath )?is flagged fragile/;

// A crowded book changes the wording, not the direction. Real demand still leans up
// here — flow, locked value and fees — while six readings flag a stretched book:
// leverage chasing the move, the funding board crowded long, volatility compressed,
// leverage rotated out the risk curve, turnover draining and dealers short gamma.
const crowded = buildWrap({
  ...ballast,
  oi: { change: 4, current: 38e9, priceChange: 2, trimmedBars: 0 },
  funding: fundingCrowded,
  dvol: { current: 28, percentile: 8, change: -6 },
  oiDominance: { slices: [{ base: "BTC", pct: 35 }, { base: "SOL", pct: 20 }] },
  volume: { totalPerpVol24h: 80e9, dex: { total24h: 6e9, change1d: -25 } },
  gex: { totalGex: -2e6, gammaFlip: 64000, spot: 61000 },
  cvdSpot: cvdBull,
  tvl: tvlUp,
  fees: feesUp,
});
assert.equal(crowded.stance, "up", "a crowded book must not flip the direction the evidence points");
assert.equal(crowded.stretched, true, "a warning-heavy board must read as stretched");
assert.match(crowded.headline, FRAGILE);
assert.notEqual(crowded.headline, bull.headline, "stretched and clean must not print the same headline");
// One warning on an otherwise calm board is not a fragile setup — the threshold has to
// hold, or the wrap warns every day and the word stops meaning anything.
const oneWarning = buildWrap({ ...ballast, oi: oiUp, funding: fundingCrowded, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp });
assert.equal(oneWarning.stretched, false, "a single warning must not trip the fragile wording");

// The share is taken over the crowding-capable readings, so it has to be protected from
// a denominator that barely loaded: with the funding board the ONLY such reading back,
// 1/1 cleared the bar and printed a fragile setup over a sentence naming one flag.
const thinDenominator = buildWrap({
  funding: fundingCrowded,
  cvdSpot: cvdBull,
  cvdPerp: cvdBear,
  tvl: tvlUp,
  fees: feesUp,
  whales: whalesFlat,
  ratios: ratiosFlat,
  sectors: sectorsFlat,
  etf: etfFlat,
  dat: datFlat,
  news: newsFlat,
});
assert.ok(thinDenominator.loaded >= 10, "this board must clear the loaded floor, or it tests the wrong branch");
assert.equal(thinDenominator.stretched, false, "one crowding-capable reading must not decide the whole board");
assert.match(thinDenominator.headline, NOT_FRAGILE);

// "Fragile", not "crowded": every flag here is compressed volatility, draining turnover,
// leverage rotated out the risk curve or dealers short gamma, and not one of them is a
// crowded book — open interest and the funding board both lean up. The headline used to
// call that a crowded book. Dealer gamma is in the board because the threshold is half
// of the crowding-capable weight: without it this fixture flags 1.5 of 3.5 and tests the
// clean branch while asserting the stretched one.
const quietFragile = buildWrap({
  ...ballast,
  dvol: { current: 28, percentile: 8, change: -6 },
  volume: { totalPerpVol24h: 80e9, dex: { total24h: 6e9, change1d: -25 } },
  oiDominance: { slices: [{ base: "BTC", pct: 35 }, { base: "SOL", pct: 20 }] },
  gex: { totalGex: -2e6, gammaFlip: 64000, spot: 61000 },
  oi: oiUp,
  funding: fundingShorts,
  cvdSpot: cvdBull,
  tvl: tvlUp,
  fees: feesUp,
});
assert.equal(quietFragile.stretched, true);
assert.doesNotMatch(quietFragile.headline, /crowded/, "a board flagged only on vol and turnover is not a crowded book");
assert.match(quietFragile.headline, FRAGILE);

// Singular counts take singular verbs. It printed "1 lean up (spot flow)".
const one = buildWrap({ ...ballast, cvdSpot: cvdBull, oi: oiDown, funding: fundingShorts, tvl: tvlDown, fees: feesDown });
assert.doesNotMatch(one.thesis, /\b1 lean\b|\b1 flag\b|\b1 call\b/, "a count of one took a plural verb");
for (const w of [one, bull, bear, split, crowded]) {
  assert.doesNotMatch(w.thesis, /\b0 (lean|flag|call)/, "a zero count must read as \"none\", not \"0 call it flat\"");
}

// ------------------------------------------------------------------ watch rows

// A level is only ever named when the reading behind it came back.
// Every row's payload present, then each removed in turn. The first version of this
// check removed four payloads the board had never carried, so both of its assertions
// passed against a board that could not have produced those rows either way.
const everyRow = {
  ...ballast,
  oi: oiUp,
  funding: fundingCrowded,
  gex: { totalGex: -2e6, gammaFlip: 64000, spot: 61000 },
  heatmap: { candles: [{ c: 61000 }], levels: [{ price: 58000, value: 900, side: "long" as const }] },
};
const rows = (o: Parameters<typeof buildWrap>[0]) => buildWrap(o).watch.map((w) => w.what);
for (const [drop, key] of [
  ["gex", "Gamma flip"],
  ["oi", "Aggregate open interest"],
  ["funding", "Funding board"],
  ["heatmap", "Heaviest trapped longs"],
  ["dvol", "Implied volatility"],
  ["dat", "Treasury premium"],
] as const) {
  assert.ok(rows(everyRow).includes(key), `${key} must appear when its payload is present, or removing it proves nothing`);
  assert.ok(!rows({ ...everyRow, [drop]: undefined }).includes(key), `${key} appeared with no ${drop} payload behind it`);
}
// Clusters but no usable last close must name no level: `readHeatmap` says there is
// nothing to read there, and these rows would be naming levels "below price" beside it.
assert.ok(
  !rows({ ...everyRow, heatmap: { candles: [], levels: [{ price: 58000, value: 900, side: "long" as const }] } }).some((w) => w.startsWith("Heaviest")),
  "no last close, no cluster level",
);

const withLevels = buildWrap({
  ...ballast,
  oi: oiUp,
  funding: fundingCrowded,
  gex: { totalGex: -2e6, gammaFlip: 64000, spot: 61000 },
  heatmap: {
    candles: [{ c: 61000 }],
    levels: [
      { price: 58000, value: 900, side: "long" },
      { price: 59000, value: 400, side: "long" },
      { price: 66000, value: 700, side: "short" },
    ],
  },
  dat: datFlat,
  dvol: dvolFlat,
});
const at = (what: string) => withLevels.watch.find((w) => w.what === what);
// The heaviest cluster ON EACH SIDE, not the heaviest of all of them — naming the
// biggest overall would put a short level under a "trapped longs" label.
assert.equal(at("Heaviest trapped longs")?.level, "$58,000.00");
assert.equal(at("Heaviest trapped shorts")?.level, "$66,000.00");
// Spot is below the flip here, so the row must describe reclaiming it, not losing it.
assert.match(at("Gamma flip")!.why, /Reclaiming/);
assert.match(at("Gamma flip")!.why, /Modelled/, "a modelled level must say it is modelled");
assert.match(at("Heaviest trapped longs")!.why, /Modelled/);
assert.equal(at("Funding board")?.level, "160 of 200 paying");
// 160 of 200 is already past the crowded line, so the row must say so rather than name
// it as something still to come — it read "Past 140 of them the board is crowded long
// and squeeze fuel is building" over a board that had already crossed it.
assert.match(at("Funding board")!.why, /already is/);
const balanced = buildWrap({ ...ballast, oi: oiUp, funding: { stats: { count: 200, avgApr: 5, positive: 110, negative: 90 }, assets: [] }, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp });
assert.match(balanced.watch.find((w) => w.what === "Funding board")!.why, /Neither yet/, "a board inside both lines must say neither has been crossed");

// Acronyms keep their capitals in the evidence sentence — it printed "eTF demand".
const acronym = buildWrap({ ...ballast, etf: { funds: [{ symbol: "IBIT", relativeToBtc: 1.2 }], btc: { changePct: 1 }, totalTurnover: 3e9 }, oi: oiUp, funding: fundingShorts, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp });
assert.match(acronym.thesis, /ETF demand/);
assert.doesNotMatch(acronym.thesis, /eTF/);
// Every row names a level, and none of them leaks a broken number.
for (const w of withLevels.watch) {
  assert.ok(w.level.length > 0, `${w.what} printed an empty level`);
  assert.doesNotMatch(`${w.level} ${w.why}`, /NaN|Infinity|undefined|null/, `${w.what} leaked a broken value`);
}

// ------------------------------------------------------------------ malformed feeds

// A feed that answers with the right shape and unusable numbers must not reach the
// sentences. Reads return their neutral branch on NaN (reads-check covers that); what
// is checked here is that the wrap survives them and prints nothing broken.
const broken = buildWrap({
  ...ballast,
  oi: { change: NaN, current: NaN, priceChange: NaN },
  funding: { stats: { count: NaN, avgApr: NaN, positive: NaN, negative: NaN }, assets: [] },
  cvdSpot: { net: NaN, priceChangePct: NaN, divergence: "none" },
  tvl: { change7d: NaN, change30d: NaN, current: NaN },
  fees: { total24h: NaN, change1d: NaN, change30d: NaN },
  gex: { totalGex: NaN, gammaFlip: NaN, spot: NaN },
  heatmap: { candles: [{ c: NaN }], levels: [{ price: NaN, value: NaN, side: "long" }] },
  dvol: { current: NaN, percentile: NaN, change: NaN },
  dat: { rows: [{ ticker: "X", mnav: NaN, navUsd: NaN }], maxStaleDays: 0 },
});
assert.doesNotMatch(broken.thesis, /NaN|Infinity|undefined/, "the thesis leaked a broken number");
assert.doesNotMatch(broken.headline, /NaN|undefined/);
assert.ok(Number.isFinite(broken.lean), "lean must stay a real number on a broken board");
for (const w of broken.watch) assert.doesNotMatch(`${w.level} ${w.why}`, /NaN|Infinity|undefined/, `${w.what} leaked a broken value`);
// A board of unusable numbers is a board of neutral reads, so it must not take a side.
assert.equal(broken.stance, "flat", "unusable numbers must not produce a direction");

// The evidence sentence must always account for every reading that loaded, so the
// counts in it add up to the number the footer prints.
for (const w of [bull, bear, split, crowded, ten]) {
  const counted = w.signals.length;
  assert.equal(counted, w.loaded, "signal list and loaded count disagree");
  assert.ok(w.loaded <= w.total, "more readings loaded than exist");
}

// ------------------------------------------------------------------ the watchlist's level

// The watchlist is a level, never a reading. Everything about the stance must be
// identical with it and without it — this is the assertion that keeps it that way, and
// the one that fails if a future change quietly routes it through `collect()`.
const watchRow = {
  base: "ONE",
  apr: -236.5,
  price: 0.0044139,
  change24hPct: 15.8,
  volUsd24h: 673e6,
  signals: [{ kind: "high" as const, tf: "1d" as const, barsAgo: 0, volMult: 2.94, level: 0.003936 }],
};
const board = { ...ballast, oi: oiUp, funding: fundingShorts, cvdSpot: cvdBull, tvl: tvlUp, fees: feesUp };
const without = buildWrap(board);
const with_ = buildWrap({ ...board, watch: { rows: [watchRow] } });

assert.equal(with_.loaded, without.loaded, "the watchlist must not count as a reading");
assert.equal(with_.total, without.total, "the board is still eighteen readings");
assert.equal(with_.stance, without.stance, "the watchlist must not move the stance");
assert.equal(with_.lean, without.lean, "the watchlist must not move the lean");
assert.equal(with_.headline, without.headline);
assert.equal(with_.thesis, without.thesis, "the evidence sentence must not mention it");

// What it DOES do: add exactly one named level, first, carrying the coin and the price.
assert.equal(with_.watch.length, without.watch.length + 1, "exactly one row is added");
assert.equal(with_.watch[0].what, "ONE cleared", "the coin is named, and its row leads");
assert.match(with_.watch[0].level, /0\.003936/, "the level is the close it cleared");
assert.match(with_.watch[0].why, /236\.5% a year/, "negative funding reads as the shorts paying");
assert.match(with_.watch[0].why, /shorts are paying/);

// And the absent-feed rule the whole watch list works to: no feed, no row.
assert.equal(without.watch.some((w) => w.what.includes("cleared")), false, "no watchlist, no row");
assert.equal(
  buildWrap({ ...board, watch: { rows: [] } }).watch.some((w) => w.what.includes("cleared")),
  false,
  "an empty watchlist names no level",
);

// A cross is not a level. A watchlist carrying only crosses must add no row rather than
// invent a price out of a signal that has none.
const crossOnly = buildWrap({
  ...board,
  watch: { rows: [{ ...watchRow, signals: [{ kind: "cross" as const, tf: "12h" as const, barsAgo: 0, volMult: 2.1 }] }] },
});
assert.equal(crossOnly.watch.some((w) => w.what.includes("cleared")), false, "a cross carries no level to watch");

// A coin carrying BOTH signals must still yield its level. Reading whichever signal
// happens to sit first in the list loses it whenever the cross is listed first, which is
// the order `signalsFor` actually produces — the 12-hour cross is built before the high.
const bothSignals = buildWrap({
  ...board,
  watch: {
    rows: [
      {
        ...watchRow,
        signals: [
          { kind: "cross" as const, tf: "12h" as const, barsAgo: 0, volMult: 2.1 },
          { kind: "high" as const, tf: "1d" as const, barsAgo: 0, volMult: 2.94, level: 0.003936 },
        ],
      },
    ],
  },
});
assert.equal(bothSignals.watch[0].what, "ONE cleared", "a coin with a cross AND a break must still name its level");
assert.match(bothSignals.watch[0].level, /0\.003936/);

// Positive-but-cheap funding takes the other clause, and neither may leak a broken number.
const cheapPositive = buildWrap({ ...board, watch: { rows: [{ ...watchRow, apr: 1.2 }] } });
assert.match(cheapPositive.watch[0].why, /next to nothing/);
// A malformed row must drop out rather than print through, the same as every other feed.
for (const bad of [{ ...watchRow, apr: NaN }, { ...watchRow, signals: [{ kind: "high" as const, tf: "1d" as const, barsAgo: 0, volMult: 2.9, level: NaN }] }]) {
  const w = buildWrap({ ...board, watch: { rows: [bad] } });
  assert.equal(w.watch.some((x) => x.what.includes("cleared")), false, "a broken watchlist row must name no level");
}

console.log("wrap-check: all assertions passed");
