import { cached, ok, fail } from "@/lib/http";
import { RANGE_DAYS, cboeIndex, nasdaqBatch, nasdaqChart, type Quote } from "@/lib/sources/markets";

export const dynamic = "force-dynamic";

// Nasdaq's API does not serve index history, so broad-market exposure comes from
// the matching ETFs; SPX and VIX come straight from CBOE.
const INDEX_ETFS = [
  { symbol: "SPY", label: "S&P 500 (SPY)" },
  { symbol: "QQQ", label: "Nasdaq 100 (QQQ)" },
  { symbol: "DIA", label: "Dow 30 (DIA)" },
  { symbol: "IWM", label: "Russell 2000 (IWM)" },
];

const SECTOR_ETFS = [
  { symbol: "XLK", label: "Technology" },
  { symbol: "XLF", label: "Financials" },
  { symbol: "XLE", label: "Energy" },
  { symbol: "XLV", label: "Health Care" },
  { symbol: "XLY", label: "Cons. Discretionary" },
  { symbol: "XLP", label: "Cons. Staples" },
  { symbol: "XLI", label: "Industrials" },
  { symbol: "XLU", label: "Utilities" },
  { symbol: "XLB", label: "Materials" },
  { symbol: "XLRE", label: "Real Estate" },
  { symbol: "XLC", label: "Comm. Services" },
];

const CRYPTO_EQUITIES = ["COIN", "MSTR", "MARA", "RIOT", "CLSK", "HOOD", "CIFR", "WULF"];

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const range = searchParams.get("range") ?? "6mo";
  const days = RANGE_DAYS[range] ?? 183;

  try {
    const data = await cached(`stocks:${range}`, 900, async () => {
      const [vix, indexEtfs, sectorEtfs, equities, comp] = await Promise.all([
        cboeIndex("VIX", days).catch(() => null),
        nasdaqBatch(INDEX_ETFS.map((e) => ({ symbol: e.symbol, assetClass: "etf" as const })), days),
        nasdaqBatch(SECTOR_ETFS.map((e) => ({ symbol: e.symbol, assetClass: "etf" as const })), days),
        nasdaqBatch(CRYPTO_EQUITIES.map((s) => ({ symbol: s, assetClass: "stocks" as const })), days),
        nasdaqChart("COMP", "index", days).catch(() => null),
      ]);

      const shape = (q: Quote | null, symbol: string, label: string) => {
        const candles = q?.candles ?? [];
        const first = candles[0]?.c ?? 0;
        const last = q?.price ?? 0;
        const monthAgo = candles.at(-22)?.c ?? first;
        return {
          symbol,
          label,
          price: last,
          changePct: q?.changePct ?? 0,
          change1m: monthAgo ? ((last - monthAgo) / monthAgo) * 100 : 0,
          rangeChangePct: first ? ((last - first) / first) * 100 : 0,
          series: candles.map((c) => ({ t: c.t, c: c.c })),
          missing: !q || candles.length === 0,
        };
      };

      const byIndex = new Map(indexEtfs.map((q) => [q.symbol, q]));
      const bySector = new Map(sectorEtfs.map((q) => [q.symbol, q]));

      const indices = [
        ...INDEX_ETFS.map((e) => shape(byIndex.get(e.symbol) ?? null, e.symbol, e.label)),
        shape(comp, "COMP", "Nasdaq Composite"),
        shape(vix, "VIX", "VIX"),
      ];

      const sectors = SECTOR_ETFS.map((e) => shape(bySector.get(e.symbol) ?? null, e.symbol, e.label))
        .filter((s) => !s.missing)
        .sort((a, b) => b.changePct - a.changePct);

      return {
        indices,
        sectors,
        cryptoEquities: equities.map((q) => shape(q, q.symbol, q.symbol)).sort((a, b) => b.changePct - a.changePct),
        breadth: {
          advancing: sectors.filter((s) => s.changePct > 0).length,
          declining: sectors.filter((s) => s.changePct < 0).length,
        },
      };
    });

    return ok(data, 900);
  } catch (e) {
    return fail(e);
  }
}
