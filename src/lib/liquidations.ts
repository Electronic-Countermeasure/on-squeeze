import type { Kline } from "@/lib/sources/exchanges";

export type LiqHeatmap = {
  priceBins: number[];
  times: number[];
  /** grid[timeIndex][priceIndex] = remaining leverage notional clustered at that level */
  grid: number[][];
  max: number;
  candles: { t: number; o: number; h: number; l: number; c: number }[];
  levels: { price: number; value: number; side: "long" | "short" }[];
};

/** Weighting reflects that most retail size sits at low-to-mid leverage. */
const TIERS: { lev: number; weight: number }[] = [
  { lev: 10, weight: 0.34 },
  { lev: 25, weight: 0.28 },
  { lev: 50, weight: 0.22 },
  { lev: 100, weight: 0.16 },
];

type Pending = { price: number; value: number; side: "long" | "short" };

/**
 * There is no free feed of real liquidation events, so this reconstructs where
 * leverage is likely clustered: each bar's traded volume is treated as positions
 * opened near that bar's close, projected to the liquidation price implied by each
 * leverage tier. A level is removed once price trades through it, which is what
 * produces the characteristic decaying bands. This is a model, not observed data.
 */
export function buildLiquidationHeatmap(klines: Kline[], priceBinCount = 120): LiqHeatmap {
  const candles = klines.map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c }));
  if (klines.length === 0) {
    return { priceBins: [], times: [], grid: [], max: 0, candles, levels: [] };
  }

  const lo = Math.min(...klines.map((k) => k.l));
  const hi = Math.max(...klines.map((k) => k.h));
  // Pad the range so liquidation levels sitting outside the traded range stay visible.
  const pad = (hi - lo) * 0.12;
  const min = Math.max(0, lo - pad);
  const max = hi + pad;
  const step = (max - min) / priceBinCount;

  const priceBins = Array.from({ length: priceBinCount }, (_, i) => min + step * (i + 0.5));
  const binOf = (p: number) => Math.floor((p - min) / step);

  let pending: Pending[] = [];
  const grid: number[][] = [];
  const times: number[] = [];

  // Positions are closed voluntarily as well as liquidated, so untouched levels
  // fade with age. Without this the newest columns accumulate every prior bar's
  // levels and saturate into a solid block.
  const DECAY = 0.985;

  for (const k of klines) {
    const notional = k.v * k.c;

    for (const p of pending) p.value *= DECAY;

    for (const { lev, weight } of TIERS) {
      // Long liquidations sit below entry, shorts above; maintenance margin is folded
      // into the tier as a small haircut.
      const longPrice = k.c * (1 - 1 / lev);
      const shortPrice = k.c * (1 + 1 / lev);
      if (longPrice > min) pending.push({ price: longPrice, value: notional * weight * 0.5, side: "long" });
      if (shortPrice < max) pending.push({ price: shortPrice, value: notional * weight * 0.5, side: "short" });
    }

    // Levels swept by this bar's range are consumed, and faded ones stop mattering.
    pending = pending.filter((p) => (p.price < k.l || p.price > k.h) && p.value > notional * 0.0005);

    const col = new Array<number>(priceBinCount).fill(0);
    for (const p of pending) {
      const b = binOf(p.price);
      if (b >= 0 && b < priceBinCount) col[b] += p.value;
    }
    grid.push(col);
    times.push(k.t);
  }

  // Normalise against a high percentile rather than the single largest cell, so one
  // outlier cluster cannot wash out the rest of the map.
  const nonZero = grid.flat().filter((v) => v > 0).sort((a, b) => a - b);
  const gridMax = nonZero.length
    ? Math.max(1, nonZero[Math.floor(nonZero.length * 0.985)] ?? nonZero.at(-1)!)
    : 1;

  const levels = [...pending]
    .sort((a, b) => b.value - a.value)
    .slice(0, 12)
    .map((p) => ({ price: p.price, value: p.value, side: p.side }));

  return { priceBins, times, grid, max: gridMax, candles, levels };
}
