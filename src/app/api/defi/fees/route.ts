import { cached, ok, fail } from "@/lib/http";
import { feesOverview } from "@/lib/sources/llama";

export const dynamic = "force-dynamic";

const WINDOWS: Record<string, number> = { "30d": 30, "90d": 90, "180d": 180, "1y": 365, all: Infinity };

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const range = searchParams.get("range") ?? "90d";
  const days = WINDOWS[range] ?? 90;

  try {
    const data = await cached(`fees:${range}`, 600, async () => {
      const o = await feesOverview();
      const chart = Number.isFinite(days) ? o.chart.slice(-days) : o.chart;
      const last30 = o.chart.slice(-30).reduce((a, b) => a + b.v, 0);
      const prev30 = o.chart.slice(-60, -30).reduce((a, b) => a + b.v, 0);

      return {
        chart,
        total24h: o.total24h,
        total7d: o.total7d,
        change1d: o.change1d,
        change30d: prev30 ? ((last30 - prev30) / prev30) * 100 : 0,
        top: o.top,
      };
    });
    return ok(data, 600);
  } catch (e) {
    return fail(e);
  }
}
