import { cached, ok, fail } from "@/lib/http";
import { binanceKlines } from "@/lib/sources/exchanges";
import { buildLiquidationHeatmap } from "@/lib/liquidations";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const base = (searchParams.get("base") ?? "BTC").toUpperCase();
  const interval = searchParams.get("interval") ?? "1h";
  const limit = Math.min(Number(searchParams.get("limit") ?? 240), 500);

  try {
    const data = await cached(`liq:${base}:${interval}:${limit}`, 120, async () => {
      const klines = await binanceKlines(`${base}USDT`, interval, limit);
      return buildLiquidationHeatmap(klines);
    });
    return ok(data, 120);
  } catch (e) {
    return fail(e);
  }
}
