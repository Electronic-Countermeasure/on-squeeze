import { cached, ok, fail } from "@/lib/http";
import { binanceKlines } from "@/lib/sources/exchanges";

export const dynamic = "force-dynamic";

// Excluded from the OTHERS basket: majors tracked separately, plus stables and
// wrapped/staked derivatives that would double-count their underlying.
const EXCLUDE = new Set([
  "BTC", "ETH", "USDT", "USDC", "FDUSD", "TUSD", "DAI", "BUSD",
  "WBTC", "WBETH", "STETH", "WSTETH", "WETH",
]);

const BASKET = [
  "SOL", "XRP", "DOGE", "ADA", "AVAX", "LINK", "DOT", "MATIC",
  "LTC", "BCH", "NEAR", "APT", "ARB", "OP", "SUI", "TON",
].filter((s) => !EXCLUDE.has(s));

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const interval = searchParams.get("interval") ?? "4h";
  const limit = Math.min(Number(searchParams.get("limit") ?? 180), 500);

  try {
    const data = await cached(`ratios:${interval}:${limit}`, 300, async () => {
      const [btc, eth, ...alts] = await Promise.all([
        binanceKlines("BTCUSDT", interval, limit),
        binanceKlines("ETHUSDT", interval, limit),
        ...BASKET.map((s) =>
          binanceKlines(`${s}USDT`, interval, limit).catch(() => [] as Awaited<ReturnType<typeof binanceKlines>>),
        ),
      ]);

      const usable = alts.filter((k) => k.length >= limit * 0.8);
      if (!btc.length || !usable.length) throw new Error("insufficient kline coverage");

      const axis = btc.map((k) => k.t);
      const norm = (series: { t: number; c: number }[]) => {
        const byT = new Map(series.map((k) => [k.t, k.c]));
        const base = series[0]?.c ?? 0;
        return axis.map((t) => {
          const c = byT.get(t);
          return c && base ? c / base : null;
        });
      };

      const btcN = norm(btc);
      const ethN = norm(eth);
      const altN = usable.map(norm);

      // OTHERS = equal-weighted index of the alt basket, rebased to 1 at window start.
      const othersN = axis.map((_, i) => {
        const vals = altN.map((s) => s[i]).filter((v): v is number => v != null);
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      });

      const series = axis.map((t, i) => ({
        t,
        btcOthers: btcN[i] != null && othersN[i] ? btcN[i]! / othersN[i]! : null,
        ethOthers: ethN[i] != null && othersN[i] ? ethN[i]! / othersN[i]! : null,
        btcPrice: btc[i]?.c ?? null,
      }));

      const lastBtc = series.at(-1)?.btcOthers ?? 1;
      const lastEth = series.at(-1)?.ethOthers ?? 1;

      return {
        series,
        basket: usable.length,
        btcOthersChange: (lastBtc - 1) * 100,
        ethOthersChange: (lastEth - 1) * 100,
      };
    });
    return ok(data, 300);
  } catch (e) {
    return fail(e);
  }
}
