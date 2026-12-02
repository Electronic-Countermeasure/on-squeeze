/**
 * The one runnable check on the READ rules: `node scripts/reads-check.mts`.
 *
 * No test framework — the repo has none and this does not earn one. It covers the
 * rules that can be silently WRONG rather than merely bland: open interest against
 * price, the heat map's side split, the CVD divergence labels (whose two branches
 * were the wrong way round and which no live data exercised), the funding board's
 * crowded side, and the guards that must stop a read firing on absent data.
 *
 * Node strips the types itself, but it does not know the `@/` alias the app uses, so
 * the hook below maps it to `src/`. It is outside `tsconfig.json` (which excludes
 * `scripts/`) because it uses Node APIs newer than the pinned @types/node and imports
 * a `.ts` path the app's bundler settings forbid — neither matters to a script Node
 * runs directly. The MODULE_TYPELESS warning it prints is Node noting that this repo
 * is not `"type": "module"`; harmless, and setting that would change how Next resolves
 * its own config files.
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

const R = await import("../src/lib/reads.ts");
const { readOi, readHeatmap, readCvd, readFundingHeatmap, readOiDominance, readEtf, readWhales } = R;

const oi = (change: number, priceChange: number | null) =>
  readOi({ base: "BTC", change, current: 38e9, priceChange });

// The whole point of the widget: same open-interest move, opposite meaning by price.
assert.equal(oi(4, -2).tone, "bearish", "OI up into falling price is shorts building");
assert.match(oi(4, -2).text, /shorts/);
assert.equal(oi(4, 2).tone, "warning", "OI up with price up is leveraged longs chasing");
assert.equal(oi(-4, 2).tone, "bullish", "OI down with price up is shorts covering");
assert.equal(oi(-4, -2).tone, "neutral", "OI down with price down is a leverage flush");
assert.equal(oi(0.2, 0.1).tone, "neutral", "inside the deadband, nobody is committing size");
// A big build with a flat price is not "nobody is committing size" — it used to be.
assert.match(oi(8, 0.1).text, /size is being built quietly/);
assert.match(oi(-8, 0.1).text, /walking away/);
// "with BTC fell 2.4%" is not English; every branch has to survive both signs.
for (const [c, p] of [[4,-2],[4,2],[-4,2],[-4,-2],[8,0.1],[-8,0.1],[0.2,0.1]] as [number, number][])
  assert.doesNotMatch(oi(c, p).text, /(with|alongside) [A-Z]{2,4}? ?(rose|fell)/, `broken grammar at ${c}/${p}`);
// Price is the half that can fail on its own; the read must not invent a direction.
assert.equal(oi(4, null).tone, "neutral");
assert.match(oi(4, null).text, /size, not direction/);

const levels = (longs: number[], shorts: number[]) => [
  ...longs.map((value, i) => ({ price: 90_000 - i * 100, value, side: "long" as const })),
  ...shorts.map((value, i) => ({ price: 100_000 + i * 100, value, side: "short" as const })),
];
const candles = [{ c: 95_000 }];

assert.equal(readHeatmap({ levels: levels([80, 40], [10]), candles }).tone, "bearish", "longs trapped below");
assert.equal(readHeatmap({ levels: levels([10], [80, 40]), candles }).tone, "bullish", "shorts trapped above");
assert.equal(readHeatmap({ levels: levels([50], [50]), candles }).tone, "neutral", "evenly split");
assert.equal(readHeatmap({ levels: [], candles }).tone, "neutral", "no clusters at all");
assert.equal(readHeatmap({ levels: levels([50], [50]), candles: [] }).tone, "neutral", "no candles");
// Modelled, and it has to keep saying so.
for (const r of [levels([80, 40], [10]), levels([10], [80, 40]), levels([50], [50]), []])
  assert.match(readHeatmap({ levels: r, candles }).text, /modelled/i);

// CVD: the route calls it "bullish" when price FELL and delta ROSE, and the card
// prints "Price fell while aggressive buying rose". The read must say the same.
const cvdBull = readCvd({ net: 1800, priceChangePct: -3.1, divergence: "bullish" }, "spot", "BTC");
assert.equal(cvdBull.tone, "bullish");
assert.match(cvdBull.text, /fell 3\.1%/);
assert.match(cvdBull.text, /aggressive buying/);
const cvdBear = readCvd({ net: -1800, priceChangePct: 3.1, divergence: "bearish" }, "perp", "BTC");
assert.match(cvdBear.text, /rose 3\.1%/);
assert.match(cvdBear.text, /aggressive selling/);
// Net delta is base asset or contracts, never dollars — the card's own Stat says so.
assert.match(cvdBull.text, /1\.8K BTC/);
assert.match(cvdBear.text, /-1\.8K contracts/);
assert.doesNotMatch(cvdBull.text + cvdBear.text, /\$/);

// Funding: the call follows the SPLIT, not the mean, which one dislocated pair drags.
const crowdedLong = readFundingHeatmap({ stats: { count: 233, avgApr: -6.5, positive: 184, negative: 47 } });
assert.equal(crowdedLong.tone, "warning", "184 of 233 paying longs is a crowded long board");
assert.match(crowdedLong.text, /184 of 233/);
assert.equal(
  readFundingHeatmap({ stats: { count: 100, avgApr: -20, positive: 20, negative: 80 } }).tone,
  "bullish",
);

// No read may fire on missing or defaulted data (CLAUDE.md, Daily Brief rule).
assert.equal(readOiDominance({ slices: [] }).tone, "neutral");
assert.doesNotMatch(readOiDominance({ slices: [] }).text, /alt-season/);
assert.doesNotMatch(readOiDominance({}).text, /0%/);
// Asserted on the phrase the branch actually emits — an earlier version tested for
// words that appear in no branch at all, so it passed with the guard deleted.
const etfFunds = [{ symbol: "IBIT", relativeToBtc: -1.2 }];
assert.doesNotMatch(
  readEtf({ funds: etfFunds, btc: null, totalTurnover: 1e9 }).text,
  /spot tape/,
  "a spot tape that did not load must not be described",
);
// Nor a loaded one: it is a rolling 24h, the funds' gap is same-day, and mixing them misleads.
assert.doesNotMatch(readEtf({ funds: etfFunds, btc: { changePct: 1.2 }, totalTurnover: 1e9 }).text, /spot tape/);
assert.equal(readFundingHeatmap({}).tone, "neutral");
assert.equal(readWhales({}).tone, "neutral");
assert.equal(readHeatmap({}).tone, "neutral");

// A short whale lean carries the card's own market-maker caveat, not a flat bearish vote.
const shortWhales = readWhales({
  coins: [{ coin: "ETH", skew: -97, total: 461e6, traders: 18, topTwoShare: 54 }],
  totalNotional: 1.65e9,
});
assert.match(shortWhales.text, /market makers/);
assert.match(shortWhales.text, /54%/, "54% in two books is concentration, not a crowd");
assert.doesNotMatch(shortWhales.text, /1\.65B|25 desks/, "per-coin sentence must not quote board-wide figures");

// The heat map's disclosure has to name the input the model actually reads.
const hm = readHeatmap({ levels: levels([80, 40], [10]), candles });
assert.match(hm.text, /traded volume/);
assert.doesNotMatch(hm.text, /open interest/);
// And the heaviest cluster it names must be on the side the sentence named.
const mixed = readHeatmap({
  levels: [
    { price: 89_000, value: 45, side: "long" },
    { price: 88_000, value: 45, side: "long" },
    { price: 101_000, value: 50, side: "short" },
  ],
  candles,
});
assert.match(mixed.text, /trapped longs/);
assert.match(mixed.text, /\$89,000/, "must name the heaviest LONG, not the bigger short");

// GEX: the flip must describe where spot actually is, and a sign that disagrees with
// it must be hedged rather than asserted twice.
const gexAbove = R.readGex({ totalGex: 2.4e8, gammaFlip: 80_000, spot: 82_000 }, "BTC");
assert.match(gexAbove.text, /above the flip/);
assert.doesNotMatch(gexAbove.text, /disagree/);
const gexConflict = R.readGex({ totalGex: 2.4e8, gammaFlip: 80_000, spot: 78_500 }, "BTC");
assert.match(gexConflict.text, /below the flip/);
assert.match(gexConflict.text, /disagree/, "net long gamma below the flip is a conflict, not a regime");
assert.equal(R.readGex({ totalGex: NaN, gammaFlip: null, spot: NaN }, "BTC").tone, "neutral");

// Funding extremes: never call the board tame while a visible row is dislocated.
const withBroken = R.readFundingExtremes({
  assets: [
    { base: "XMR", apr: 56, volUsd24h: 1e9, change24hPct: 1.2 },
    { base: "T", apr: -2190, volUsd24h: 4e7, change24hPct: 42.6 },
  ],
});
assert.match(withBroken.text, /dislocated or stale/);
assert.match(withBroken.text, /\bT\b/);
// The bigger extreme is the one that gets named.
const bothExtreme = R.readFundingExtremes({
  assets: [
    { base: "AAA", apr: 120, volUsd24h: 1e9, change24hPct: 1 },
    { base: "BBB", apr: -300, volUsd24h: 1e9, change24hPct: -1 },
  ],
});
assert.equal(bothExtreme.tone, "bullish", "the -300% side is further out than the +120% one");
assert.match(bothExtreme.text, /BBB/);
assert.doesNotMatch(bothExtreme.text, /crowded enough to squeeze/, "not the neutral branch");

// Treasury companies: NAV-weighted, and broken rows dropped.
const dat = R.readDat({
  rows: [
    { ticker: "MSTR", mnav: 0.98, navUsd: 36.1e9 },
    { ticker: "RIOT", mnav: 4.86, navUsd: 0.5e9 },
    { ticker: "BMNR", mnav: 4.26, navUsd: 0.5e9 },
    { ticker: "SMLR", mnav: 0, navUsd: 0.4e9 },
  ],
  maxStaleDays: 230,
});
assert.equal(dat.tone, "neutral", "one 0.98x company holding 96% of the stack is not a 2.2x premium");
assert.match(dat.text, /MSTR at 0\.98x/);
assert.match(dat.text, /230 days old/);

// TVL: the month gets a say, and the stables toggle is disclosed.
assert.match(R.readTvl({ change7d: -0.4, change30d: 16.9, current: 85e9 }).text, /pause inside a move/);
assert.match(R.readTvl({ change7d: -0.4, change30d: 1, current: 85e9 }, "stables").text, /stablecoin supply/);
assert.equal(R.readTvl({ change7d: NaN, change30d: NaN, current: 0 }).tone, "neutral");

// DVOL says "across the window", never "on the session" — the picker goes to 1y.
const dvol = R.readDvol({ current: 37.1, percentile: 35, change: -13.6 }, "BTC");
assert.match(dvol.text, /across the window/);
assert.doesNotMatch(dvol.text, /session/);
assert.equal(R.readDvol({ current: NaN, percentile: NaN, change: 0 }, "BTC").tone, "neutral");

// Turnover has no direction in it, so it never carries a directional tone.
for (const c of [40, 0, -40]) {
  const v = R.readVolume({ totalPerpVol24h: 9e10, dex: { total24h: 9e9, change1d: c } });
  assert.ok(v.tone === "neutral" || v.tone === "warning", `turnover took a directional tone at ${c}`);
}
assert.match(R.readVolume({ totalPerpVol24h: 9e10, dex: { total24h: 9e9, change1d: 40 } }).text, /rising/);
assert.equal(R.readVolume({ totalPerpVol24h: 9e10, dex: { total24h: 9e9, change1d: -40 } }).tone, "warning");

// News averages only the moves the card itself does not call noise.
const noisy = R.readNews({
  stories: Array.from({ length: 6 }, () => ({ move: 2.5, reactionState: "measured", unusualness: 0.4 })),
});
assert.equal(noisy.tone, "neutral", "six noise-floor moves are not a bullish tape");
const signal = (move: number, n = 5) =>
  R.readNews({ stories: Array.from({ length: n }, () => ({ move, reactionState: "measured", unusualness: 2 })) });
assert.equal(signal(2.5).tone, "bullish", "five real moves up must still reach a call");
assert.equal(signal(-2.5).tone, "bearish");
assert.equal(signal(0.01).tone, "neutral");

// Nothing here may throw or print NaN on a malformed payload — there is no error boundary.
for (const [name, fn] of Object.entries(R)) {
  if (typeof fn !== "function" || !name.startsWith("read")) continue;
  const r = (fn as (a: unknown, b?: unknown, c?: unknown) => { tone: string; text: string })({}, "BTC", "BTC");
  assert.ok(r && typeof r.text === "string", `${name} returned nothing for {}`);
  assert.doesNotMatch(r.text, /NaN|undefined|Infinity/, `${name} leaked a broken number for {}`);
  assert.equal(r.tone, "neutral", `${name} made a directional call on absent data`);
}

// The open-interest change can cover a fraction of the chart; when it does, say so.
assert.match(
  readOi({ base: "BTC", change: 10.1, trimmedBars: 137, current: 15e9, priceChange: 20.6 }).text,
  /shortened window/,
);
assert.doesNotMatch(
  readOi({ base: "BTC", change: 10.1, trimmedBars: 1, current: 15e9, priceChange: 20.6 }).text,
  /shortened window/,
);
assert.equal(readOi({ base: "BTC", change: null, trimmedBars: 0, current: 15e9, priceChange: 2 }).tone, "neutral");
// Price moving on a flat book is spot doing the work, not "nothing is happening".
assert.match(
  readOi({ base: "BTC", change: 0.8, trimmedBars: 0, current: 15e9, priceChange: -2.8 }).text,
  /not coming from the futures book/,
);

// Sectors: the outlier caveat has to reach whichever branch fires, bearish included.
const red = R.readSectors({
  sectors: [...Array(28).fill({ name: "x", change24h: -2 }), ...Array(12).fill({ name: "y", change24h: 1 })],
  best: [{ name: "Tokenized Assets", change24h: 94.3 }],
  worst: [{ name: "Quantum-Resistant", change24h: -6.2 }],
});
assert.equal(red.tone, "bearish", "12 of 40 green is broad selling");
assert.match(red.text, /one thin token dragging its category/);
assert.match(R.readFees({ total24h: 8.1e7, change1d: 3, change30d: 15 }).text, /\+3% on the day before/);
assert.equal(R.readRatios({ btcOthersChange: -4, ethOthersChange: -4 }).tone, "bullish");
assert.equal(R.readTvl({ change7d: 5, change30d: 5, current: 85e9 }).tone, "bullish");
assert.equal(R.readTvl({ change7d: -5, change30d: -5, current: 85e9 }).tone, "bearish");
assert.equal(R.readDvol({ current: 20, percentile: 5, change: -2 }, "BTC").tone, "warning");
assert.equal(R.readDvol({ current: 90, percentile: 95, change: 2 }, "BTC").tone, "bullish");
assert.equal(R.readEtf({ funds: [{ symbol: "IBIT", relativeToBtc: 1.2 }], btc: { changePct: 1 }, totalTurnover: 1e9 }).tone, "bullish");
assert.equal(R.readEtf({ funds: [{ symbol: "IBIT", relativeToBtc: -1.2 }], btc: { changePct: 1 }, totalTurnover: 1e9 }).tone, "bearish");
// Under 1 point is inside the ~3h close mismatch, so no lean.
assert.equal(R.readEtf({ funds: [{ symbol: "IBIT", relativeToBtc: -0.5 }], btc: null, totalTurnover: 1e9 }).tone, "neutral");
assert.match(R.readEtf({ funds: [{ symbol: "IBIT", relativeToBtc: -0.5 }], btc: null, totalTurnover: 1e9 }).text, /0\.5 points behind on average/);
assert.match(R.readEtf({ funds: [{ symbol: "IBIT", relativeToBtc: -0.02 }], btc: null, totalTurnover: 1e9 }).text, /level with it on average/);
// BTC price missing for the funds' trading day: no "lagging"/"outpaced" verdict.
const noSpot = R.readEtf({ funds: [{ symbol: "IBIT", relativeToBtc: null }], btc: null, totalTurnover: 1e9 });
assert.equal(noSpot.tone, "neutral");
assert.match(noSpot.text, /bitcoin price didn't load/);
// The neutral funding branch names whichever side actually leans.
assert.match(readFundingHeatmap({ stats: { count: 100, avgApr: 2, positive: 45, negative: 55 } }).text, /mild short/);
assert.match(readFundingHeatmap({ stats: { count: 100, avgApr: 2, positive: 55, negative: 45 } }).text, /mild long/);
assert.equal(
  R.readFundingExtremes({ assets: [{ base: "AAA", apr: 180, volUsd24h: 1e9, change24hPct: 4 }] }).tone,
  "bearish",
);

// NaN is not absence: the formatters rescue null and undefined, nothing rescues NaN.
const NAN_CASES: [string, unknown, unknown?, unknown?][] = [
  ["readDvol", { current: NaN, percentile: NaN, change: NaN }, "BTC"],
  ["readGex", { totalGex: NaN, gammaFlip: NaN, spot: NaN }, "BTC"],
  ["readFundingHeatmap", { stats: { count: NaN, avgApr: NaN, positive: NaN, negative: NaN } }],
  ["readWhales", { coins: [{ coin: "ETH", skew: NaN, total: NaN, traders: 3, topTwoShare: NaN }] }],
  ["readCvd", { net: NaN, priceChangePct: NaN, divergence: "none" }, "spot", "BTC"],
  ["readHeatmap", { levels: [{ price: 1, value: NaN, side: "long" }], candles: [{ c: 100 }] }],
  ["readOiDominance", { slices: [{ base: "BTC", pct: NaN }] }],
  ["readOi", { base: "BTC", change: NaN, current: NaN, priceChange: NaN }],
  ["readTvl", { change7d: NaN, change30d: NaN, current: NaN }],
  ["readDat", { rows: [{ ticker: "X", mnav: NaN, navUsd: NaN }] }],
  // These six took a directional tone on NaN until the guards below them were added —
  // readSectors printed "Only 0 of the 2 sectors tracked are green" and called it bearish.
  [
    "readSectors",
    {
      sectors: [{ name: "A", change24h: NaN }, { name: "B", change24h: NaN }],
      best: [{ name: "A", change24h: NaN }],
      worst: [{ name: "B", change24h: NaN }],
    },
  ],
  ["readFees", { total24h: NaN, change1d: NaN, change30d: NaN }],
  ["readVolume", { totalPerpVol24h: NaN, dex: { total24h: NaN, change1d: NaN } }],
  ["readRatios", { btcOthersChange: NaN, ethOthersChange: NaN }],
  ["readNews", { stories: [{ move: NaN, reactionState: "measured", unusualness: 5 }] }],
  ["readEtf", { funds: [{ symbol: "IBIT", relativeToBtc: NaN }], btc: { changePct: NaN }, totalTurnover: NaN }],
];
for (const [name, ...args] of NAN_CASES) {
  const fn = (R as Record<string, (...a: unknown[]) => { tone: string; text: string }>)[name];
  const r = fn(...args);
  assert.doesNotMatch(r.text, /NaN|Infinity/, `${name} leaked a broken number`);
  assert.equal(r.tone, "neutral", `${name} made a directional call on NaN`);
}

// Session ATR: tone follows 7d against 90d; short or broken input reads nothing.
{
  const sess = (r: number) => ["Asia", "London", "New York"].map((name, i) => ({
    name,
    windows: [{ days: 90, usd: 1000, pct: 1 + i * 0.1 }, { days: 7, usd: 1000 * r, pct: (1 + i * 0.1) * r }],
  }));
  assert.equal(R.readSessionAtr({ sessions: sess(1.5) }).tone, "warning");
  assert.match(R.readSessionAtr({ sessions: sess(1.5) }).text, /New York/);
  assert.equal(R.readSessionAtr({ sessions: sess(0.6) }).tone, "neutral");
  assert.equal(R.readSessionAtr({ sessions: sess(1) }).tone, "neutral");
  assert.equal(R.readSessionAtr({ sessions: [] }).tone, "neutral");
  // One hot session must not be averaged away by two cool ones.
  const mixed = sess(1).map((s, i) => (i === 2 ? { ...s, windows: [s.windows[0], { days: 7, usd: 1600, pct: s.windows[0].pct * 1.6 }] } : { ...s, windows: [s.windows[0], { days: 7, usd: 900, pct: s.windows[0].pct * 0.9 }] }));
  assert.equal(R.readSessionAtr({ sessions: mixed }).tone, "warning");
  assert.match(R.readSessionAtr({ sessions: mixed }).text, /New York is running 60% wider/);
  assert.equal(R.readSessionAtr({ sessions: sess(NaN) }).tone, "neutral");
}

// Order book: lean only at a lopsided book; broken input reads nothing.
{
  const book = (bidShare: number | null) => ({ bidShare, reach: 0.7, bidTotal: 30e6, askTotal: 18e6 });
  assert.equal(R.readOrderBook(book(65)).tone, "bullish");
  assert.equal(R.readOrderBook(book(30)).tone, "bearish");
  assert.equal(R.readOrderBook(book(50)).tone, "neutral");
  assert.equal(R.readOrderBook(book(null)).tone, "neutral");
  assert.match(R.readOrderBook(book(65)).text, /cancelled/);
  // The threshold reads the same rounded figure the card prints.
  assert.equal(R.readOrderBook(book(61.5)).tone, "bullish");
  assert.equal(R.readOrderBook(book(38.4)).tone, "bearish");
  // Thin sides are named only once the history is ready.
  const ready = { state: "ready", bids: { label: "normal", pct: 50 }, asks: { label: "thin", pct: 15 } };
  assert.match(R.readOrderBook({ ...book(50), status: ready }).text, /Sellers are thin/);
  assert.doesNotMatch(R.readOrderBook({ ...book(50), status: { state: "learning" } }).text, /thin against/);
  assert.doesNotMatch(R.readOrderBook({ ...book(50), status: null }).text, /thin against/);
}

console.log("reads-check: all assertions passed");
