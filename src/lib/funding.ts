import { cached } from "@/lib/http";
import { NON_CRYPTO_BASES, aggregateFunding, type FundingRow } from "@/lib/sources/exchanges";
import { cryptoSymbols } from "@/lib/sources/coingecko";

export type FundingAsset = {
  base: string;
  apr: number;
  price: number;
  change24hPct: number;
  volUsd24h: number;
  oiUsd: number;
  nextFundingTime: number | null;
  venues: Record<string, { apr: number; rate: number }>;
};

export type FundingBoard = {
  assets: FundingAsset[];
  stats: { count: number; avgApr: number; positive: number; negative: number };
};

/**
 * The blended funding board, behind ONE cache key and one definition of the blend.
 * `/api/crypto/funding` renders it and `/api/crypto/watchlist` filters on it, so the
 * two must agree: a second implementation of "what this coin pays" would eventually
 * let the watchlist list a coin as cheap that the funding card two sections above
 * shows as crowded. Sharing the key also means the scan costs no extra upstream call.
 *
 * Assets are sorted by 24h volume, descending — the watchlist's scan depth counts off
 * the top of this list.
 */
export function fundingBoard(): Promise<FundingBoard> {
  return cached("funding:agg", 60, async () => {
    const [rows, crypto] = await Promise.all([aggregateFunding(), cryptoSymbols().catch(() => new Set<string>())]);
    // An empty set means the lookup failed; filtering then would blank the table.
    const isCrypto = (base: string) => !NON_CRYPTO_BASES.has(base) && (crypto.size === 0 || crypto.has(base));

    const byBase = new Map<string, FundingRow[]>();
    for (const r of rows) {
      if (!isCrypto(r.base)) continue;
      if (!byBase.has(r.base)) byBase.set(r.base, []);
      byBase.get(r.base)!.push(r);
    }

    const assets = [...byBase.entries()]
      .map(([base, list]) => {
        const totalVol = list.reduce((a, b) => a + b.volUsd24h, 0);
        const totalOi = list.reduce((a, b) => a + b.oiUsd, 0);
        // Weight by venue OI where known so a thin venue cannot skew the blended rate.
        const weight = totalOi > 0 ? totalOi : totalVol;
        const wAvgApr =
          weight > 0
            ? list.reduce((a, b) => a + b.apr * (totalOi > 0 ? b.oiUsd : b.volUsd24h), 0) / weight
            : list.reduce((a, b) => a + b.apr, 0) / list.length;

        return {
          base,
          apr: wAvgApr,
          price: list[0].price,
          change24hPct: list.reduce((a, b) => a + b.change24hPct, 0) / list.length,
          volUsd24h: totalVol,
          oiUsd: totalOi,
          nextFundingTime: list.find((l) => l.nextFundingTime)?.nextFundingTime ?? null,
          venues: Object.fromEntries(list.map((l) => [l.venue, { apr: l.apr, rate: l.rate }])),
        };
      })
      .filter((a) => a.volUsd24h > 1_000_000)
      .sort((a, b) => b.volUsd24h - a.volUsd24h);

    const aprs = assets.map((a) => a.apr);
    return {
      assets: assets.slice(0, 80),
      stats: {
        count: assets.length,
        avgApr: aprs.reduce((a, b) => a + b, 0) / Math.max(1, aprs.length),
        positive: aprs.filter((x) => x > 0).length,
        negative: aprs.filter((x) => x < 0).length,
      },
    };
  });
}
