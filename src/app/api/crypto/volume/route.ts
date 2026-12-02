import { cached, ok, fail } from "@/lib/http";
import { NON_CRYPTO_BASES, aggregateFunding } from "@/lib/sources/exchanges";
import { dexOverview } from "@/lib/sources/llama";
import { cryptoSymbols } from "@/lib/sources/coingecko";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await cached("volume:market", 180, async () => {
      const [rows, dex, crypto] = await Promise.all([
        aggregateFunding(),
        dexOverview().catch(() => null),
        cryptoSymbols().catch(() => new Set<string>()),
      ]);
      const isCrypto = (base: string) =>
        !NON_CRYPTO_BASES.has(base) && (crypto.size === 0 || crypto.has(base));

      const byBase = new Map<string, { volUsd24h: number; venues: Record<string, number> }>();
      for (const r of rows) {
        if (!isCrypto(r.base)) continue;
        const e = byBase.get(r.base) ?? { volUsd24h: 0, venues: {} };
        e.volUsd24h += r.volUsd24h;
        e.venues[r.venue] = (e.venues[r.venue] ?? 0) + r.volUsd24h;
        byBase.set(r.base, e);
      }

      const assets = [...byBase.entries()]
        .map(([base, v]) => ({ base, ...v }))
        .sort((a, b) => b.volUsd24h - a.volUsd24h)
        .slice(0, 20);

      const byVenue = new Map<string, number>();
      for (const r of rows) byVenue.set(r.venue, (byVenue.get(r.venue) ?? 0) + r.volUsd24h);

      return {
        assets,
        venues: [...byVenue.entries()].map(([venue, vol]) => ({ venue, vol })),
        totalPerpVol24h: rows.reduce((a, b) => a + b.volUsd24h, 0),
        dex: dex ? { total24h: dex.total24h, change1d: dex.change1d, chart: dex.chart.slice(-90), top: dex.top } : null,
      };
    });
    return ok(data, 180);
  } catch (e) {
    return fail(e);
  }
}
