import { cached, ok, fail } from "@/lib/http";
import { cvdSeries } from "@/lib/sources/exchanges";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const base = (searchParams.get("base") ?? "BTC").toUpperCase();
  const period = searchParams.get("period") ?? "1h";
  const limit = Math.min(Number(searchParams.get("limit") ?? 200), 500);
  const market = searchParams.get("market") === "spot" ? "spot" : "perp";

  try {
    const data = await cached(`cvd:${base}:${period}:${limit}:${market}`, 90, async () => {
      const series = await cvdSeries(base, period, limit, market);
      const first = series[0]?.cvd ?? 0;
      const last = series.at(-1)?.cvd ?? 0;
      const priceFirst = series.find((s) => s.close > 0)?.close ?? 0;
      const priceLast = [...series].reverse().find((s) => s.close > 0)?.close ?? 0;

      return {
        series,
        net: last - first,
        priceChangePct: priceFirst ? ((priceLast - priceFirst) / priceFirst) * 100 : 0,
        // Price up on falling CVD (or the reverse) is the classic absorption/divergence read.
        divergence:
          priceLast > priceFirst && last < first
            ? "bearish"
            : priceLast < priceFirst && last > first
              ? "bullish"
              : "none",
      };
    });
    return ok(data, 90);
  } catch (e) {
    return fail(e);
  }
}
