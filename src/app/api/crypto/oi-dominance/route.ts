import { cached, ok, fail } from "@/lib/http";
import { NON_CRYPTO_BASES, aggregateFunding } from "@/lib/sources/exchanges";
import { cryptoSymbols } from "@/lib/sources/coingecko";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await cached("oi:dominance", 180, async () => {
      const [rows, crypto] = await Promise.all([aggregateFunding(), cryptoSymbols().catch(() => new Set<string>())]);
      const byBase = new Map<string, number>();
      for (const r of rows) {
        if (NON_CRYPTO_BASES.has(r.base)) continue;
        if (crypto.size > 0 && !crypto.has(r.base)) continue;
        byBase.set(r.base, (byBase.get(r.base) ?? 0) + r.oiUsd);
      }

      const entries = [...byBase.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      const total = entries.reduce((a, [, v]) => a + v, 0);
      const top = entries.slice(0, 9);
      const others = entries.slice(9).reduce((a, [, v]) => a + v, 0);

      return {
        total,
        slices: [
          ...top.map(([base, v]) => ({ base, oiUsd: v, pct: total ? (v / total) * 100 : 0 })),
          ...(others > 0 ? [{ base: "OTHERS", oiUsd: others, pct: total ? (others / total) * 100 : 0 }] : []),
        ],
      };
    });
    return ok(data, 180);
  } catch (e) {
    return fail(e);
  }
}
