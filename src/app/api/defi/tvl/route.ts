import { cached, ok, fail } from "@/lib/http";
import { historicalTvl, chainTvl, stablecoinSupply } from "@/lib/sources/llama";

export const dynamic = "force-dynamic";

const WINDOWS: Record<string, number> = { "30d": 30, "90d": 90, "180d": 180, "1y": 365, all: Infinity };

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const range = searchParams.get("range") ?? "1y";
  const days = WINDOWS[range] ?? 365;

  try {
    const data = await cached(`tvl:${range}`, 600, async () => {
      const [full, chains, stables] = await Promise.all([
        historicalTvl(),
        chainTvl().catch(() => []),
        stablecoinSupply().catch(() => []),
      ]);

      const series = Number.isFinite(days) ? full.slice(-days) : full;
      const current = full.at(-1)?.v ?? 0;
      const at = (back: number) => full.at(-1 - back)?.v ?? current;
      const pct = (prev: number) => (prev ? ((current - prev) / prev) * 100 : 0);

      return {
        series,
        stables: Number.isFinite(days) ? stables.slice(-days) : stables,
        chains,
        current,
        change24h: pct(at(1)),
        change7d: pct(at(7)),
        change30d: pct(at(30)),
      };
    });
    return ok(data, 600);
  } catch (e) {
    return fail(e);
  }
}
