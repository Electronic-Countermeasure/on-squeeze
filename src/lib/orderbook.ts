/**
 * Order book depth, summarised from Binance's raw price levels.
 *
 * The free snapshot is the nearest 5000 levels each side, which reaches a different
 * distance on each side (measured: about 0.8% under price, 1.2% over). Comparing all
 * bids against all asks would then reward whichever side the snapshot happened to see
 * further into, so every comparison stops at `reach`: the shorter of the two sides.
 */

type Level = [price: number, qty: number];

export const BANDS = [0.1, 0.25, 0.5, 1] as const;
const CURVE_POINTS = 60;
/** The band a side's thin/healthy status is judged on. */
export const CORE_PCT = 0.5;

export function summariseBook(bids: Level[], asks: Level[]) {
  const ok = (l: Level) => Number.isFinite(l[0]) && Number.isFinite(l[1]) && l[0] > 0 && l[1] >= 0;
  const b = bids.filter(ok).sort((x, y) => y[0] - x[0]);
  const a = asks.filter(ok).sort((x, y) => x[0] - y[0]);
  if (b.length === 0 || a.length === 0) throw new Error("order book came back empty");

  const bestBid = b[0][0];
  const bestAsk = a[0][0];
  const mid = (bestBid + bestAsk) / 2;
  const dist = (p: number) => (Math.abs(p - mid) / mid) * 100;
  const reach = Math.min(dist(b.at(-1)![0]), dist(a.at(-1)![0]));

  const within = (side: Level[], pct: number) =>
    side.reduce((sum, [p, q]) => (dist(p) <= pct ? sum + p * q : sum), 0);

  const bands = BANDS.filter((pct) => pct <= reach).map((pct) => ({ pct, bids: within(b, pct), asks: within(a, pct) }));
  const bidTotal = within(b, reach);
  const askTotal = within(a, reach);

  // Cumulative dollars at evenly spaced distances, so the chart is ~120 points, not 10,000.
  const curve: { price: number; bids: number | null; asks: number | null }[] = [];
  for (let i = CURVE_POINTS; i >= 0; i--) {
    const pct = (reach * i) / CURVE_POINTS;
    curve.push({ price: mid * (1 - pct / 100), bids: within(b, pct), asks: null });
  }
  for (let i = 0; i <= CURVE_POINTS; i++) {
    const pct = (reach * i) / CURVE_POINTS;
    curve.push({ price: mid * (1 + pct / 100), bids: null, asks: within(a, pct) });
  }

  // A wall is one large resting order, not a price bucket: buckets just rank the
  // levels nearest the price, where the book is always thickest. Measured live, the
  // median level holds about $20 while the biggest hold $1-3M, usually on round numbers.
  const walls = (side: Level[]) =>
    side
      .filter(([p]) => dist(p) <= reach)
      .map(([p, q]) => ({ price: p, usd: p * q, distance: ((p - mid) / mid) * 100 }))
      .sort((x, y) => y.usd - x.usd)
      .slice(0, 3);

  // The 0.5% depth without each side's largest single price level: one $2M order coming or
  // going would otherwise swing a side's status by 10-15%. Null when the snapshot
  // does not reach 0.5%, so a shorter figure can never stand in for it.
  const core = (side: Level[]) => {
    const inBand = side.filter(([p]) => dist(p) <= CORE_PCT).map(([p, q]) => p * q);
    return inBand.reduce((x, y) => x + y, 0) - Math.max(0, ...inBand);
  };

  return {
    mid,
    core: reach >= CORE_PCT ? { bids: core(b), asks: core(a) } : null,
    spread: bestAsk - bestBid,
    reach,
    bidTotal,
    askTotal,
    /** Share of the resting dollars within `reach` that are bids, 0..100. */
    bidShare: bidTotal + askTotal > 0 ? (bidTotal / (bidTotal + askTotal)) * 100 : null,
    bands,
    curve,
    walls: { bids: walls(b), asks: walls(a) },
  };
}
