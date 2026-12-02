import { cached, ok, fail } from "@/lib/http";
import { dvol } from "@/lib/sources/deribit";

export const dynamic = "force-dynamic";

const RANGES: Record<string, { hours: number; resolution: string }> = {
  "1d": { hours: 24, resolution: "3600" },
  "7d": { hours: 24 * 7, resolution: "3600" },
  "30d": { hours: 24 * 30, resolution: "43200" },
  "90d": { hours: 24 * 90, resolution: "43200" },
  "1y": { hours: 24 * 365, resolution: "43200" },
};

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const currency = searchParams.get("currency") === "ETH" ? "ETH" : "BTC";
  const range = searchParams.get("range") ?? "90d";
  const cfg = RANGES[range] ?? RANGES["90d"];

  try {
    const data = await cached(`dvol:${currency}:${range}`, 300, async () => {
      const candles = await dvol(currency, cfg.hours, cfg.resolution);
      const values = candles.map((c) => c.c);
      const current = values.at(-1) ?? 0;
      const sorted = [...values].sort((a, b) => a - b);
      const rank = sorted.findIndex((v) => v >= current);

      return {
        candles,
        current,
        change: current - (values[0] ?? current),
        high: Math.max(...values, 0),
        low: Math.min(...values, Infinity),
        // Where current IV sits within the window's own range — the IV-rank read.
        percentile: sorted.length ? (rank / sorted.length) * 100 : 0,
      };
    });
    return ok(data, 300);
  } catch (e) {
    return fail(e);
  }
}
