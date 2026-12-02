import { cached, ok, fail } from "@/lib/http";
import { binanceDepth } from "@/lib/sources/exchanges";
import { summariseBook } from "@/lib/orderbook";
import { depthStatus, readSamples, recordSample, type DepthStatus } from "@/lib/depthHistory";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // 60s: the full snapshot weighs 250 of Binance's 6000 per minute, and every open
    // tab polls it.
    const data = await cached("crypto:orderbook", 60, async () => {
      const { bids, asks } = await binanceDepth("BTCUSDT");
      const book = summariseBook(bids, asks);

      // The status is extra: any trouble with the history file costs the label,
      // never the book. No sample is stored when the snapshot stops short of 0.5%.
      let status: DepthStatus | null = null;
      if (book.core) {
        try {
          const now = Date.now();
          const history = await readSamples(now);
          status = depthStatus(history, { t: now, bx: book.core.bids, ax: book.core.asks });
          const band = (pct: number) => book.bands.find((b) => b.pct === pct);
          recordSample(
            {
              t: now,
              mid: book.mid,
              b: [0.1, 0.25, 0.5].map((p) => band(p)?.bids ?? 0),
              a: [0.1, 0.25, 0.5].map((p) => band(p)?.asks ?? 0),
              bx: book.core.bids,
              ax: book.core.asks,
            },
            history,
          ).catch(() => {});
        } catch {
          status = null;
        }
      }
      return { ...book, status };
    });
    return ok(data, 60);
  } catch (e) {
    return fail(e);
  }
}
