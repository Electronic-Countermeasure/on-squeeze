import { cached, ok, fail } from "@/lib/http";
import { binanceKlines } from "@/lib/sources/exchanges";
import { nasdaqChart } from "@/lib/sources/markets";
import { correlation } from "@/lib/mechanics";

export const dynamic = "force-dynamic";

const DAY = 86400_000;
const day = (t: number) => Math.floor(t / DAY);

/**
 * How closely BTC has tracked the Nasdaq 100 (QQQ) lately. Returns are measured
 * between the days QQQ actually traded, so a weekend's BTC move lands in Monday's
 * return the same way QQQ's Friday-to-Monday gap does. BTC's day closes at 24:00 UTC
 * and QQQ's at 21:00, so the pairing is a few hours loose.
 */
export async function GET() {
  try {
    const data = await cached("crypto:stocks-link", 900, async () => {
      const [btc, qqq] = await Promise.all([binanceKlines("BTCUSDT", "1d", 70, true), nasdaqChart("QQQ", "etf", 60)]);
      // The newest BTC candle is still forming; a half day against a full session is not a pair.
      const btcClose = new Map(btc.slice(0, -1).map((k) => [day(k.t), k.c]));
      const days = qqq.candles.filter((c) => c.c > 0 && btcClose.has(day(c.t)));
      const pairs: [number, number][] = [];
      for (let i = 1; i < days.length; i++) {
        const b0 = btcClose.get(day(days[i - 1].t))!;
        const b1 = btcClose.get(day(days[i].t))!;
        pairs.push([b1 / b0 - 1, days[i].c / days[i - 1].c - 1]);
      }
      const recent = pairs.slice(-30);
      if (recent.length < 20) throw new Error("too few shared trading days to compare BTC with QQQ");
      const last = qqq.candles.at(-1)!;
      return { corr: correlation(recent), days: recent.length, qqqChangePct: qqq.changePct, qqqDate: last.t };
    });
    return ok(data, 900);
  } catch (e) {
    return fail(e);
  }
}
