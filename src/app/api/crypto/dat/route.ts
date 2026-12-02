import { cached, ok, fail } from "@/lib/http";
import { cryptoSpot, nasdaqBatch } from "@/lib/sources/markets";
import dataset from "@/data/dat-companies.json";

export const dynamic = "force-dynamic";

type Company = {
  ticker: string;
  name: string;
  asset: "BTC" | "ETH";
  coinAmount: number;
  sharesOutstanding: number;
  asOf: string;
  verified: boolean;
  treasuryPureplay: boolean;
};

/**
 * Corporate treasury holdings are not available from any free API, so coin counts
 * come from the hand-maintained dataset in src/data/dat-companies.json. Share
 * prices are live, which is what makes mNAV (market cap / value of coins held)
 * meaningful — the premium is the part that moves daily.
 */
export async function GET() {
  try {
    const data = await cached("dat", 900, async () => {
      const companies = dataset.companies as Company[];

      const [spot, quotes] = await Promise.all([
        cryptoSpot().catch(() => ({ BTC: 0, ETH: 0, btcChange24h: 0 })),
        nasdaqBatch(companies.map((c) => ({ symbol: c.ticker, assetClass: "stocks" as const })), 92),
      ]);

      const quoteBy = new Map(quotes.map((q) => [q.symbol, q]));

      const rows = companies.map((c) => {
        const q = quoteBy.get(c.ticker);
        const navUsd = c.coinAmount * (spot[c.asset] ?? 0);
        const marketCap = (q?.price ?? 0) * c.sharesOutstanding;
        const staleDays = Math.floor((Date.now() - new Date(c.asOf).getTime()) / 86400_000);

        return {
          ...c,
          price: q?.price ?? 0,
          changePct: q?.changePct ?? 0,
          navUsd,
          marketCap,
          // mNAV > 1 means the market pays a premium over the coins on the balance sheet.
          // Only meaningful where the crypto stack dominates the balance sheet — for an
          // operating company like Tesla the ratio is just its business valuation.
          mnav: navUsd && c.treasuryPureplay ? marketCap / navUsd : null,
          coinPerShare: c.sharesOutstanding ? c.coinAmount / c.sharesOutstanding : 0,
          staleDays,
          series: (q?.candles ?? []).slice(-60).map((k) => ({ t: k.t, c: k.c })),
        };
      });

      return {
        rows: rows.sort((a, b) => b.navUsd - a.navUsd),
        spot: { BTC: spot.BTC, ETH: spot.ETH },
        totals: {
          btcHeld: rows.filter((r) => r.asset === "BTC").reduce((a, b) => a + b.coinAmount, 0),
          ethHeld: rows.filter((r) => r.asset === "ETH").reduce((a, b) => a + b.coinAmount, 0),
          navUsd: rows.reduce((a, b) => a + b.navUsd, 0),
        },
        maxStaleDays: Math.max(0, ...rows.map((r) => r.staleDays)),
        manualDataset: true,
      };
    });
    return ok(data, 900);
  } catch (e) {
    return fail(e);
  }
}
