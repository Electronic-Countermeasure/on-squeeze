import { cached, ok, fail } from "@/lib/http";
import { binanceKlines } from "@/lib/sources/exchanges";
import { sessionAtr } from "@/lib/sessionAtr";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // Two pages of 1500 hourly bars is ~125 days: 90 sessions of each kind plus room
    // for the odd missing hour. A session only completes on the hour, so ten minutes
    // of staleness costs nothing.
    const data = await cached("crypto:session-atr", 600, async () => {
      const recent = await binanceKlines("BTCUSDT", "1h", 1500);
      if (recent.length === 0) throw new Error("no BTC candles returned");
      const older = await binanceKlines("BTCUSDT", "1h", 1500, false, recent[0].t - 1);
      const candles = [...older, ...recent];
      // The newest candle is still forming; everything before it has closed.
      return { sessions: sessionAtr(candles, recent.at(-1)!.t) };
    });
    return ok(data, 600);
  } catch (e) {
    return fail(e);
  }
}
