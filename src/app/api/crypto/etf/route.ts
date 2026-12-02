import { cached, ok, fail } from "@/lib/http";
import { RANGE_DAYS, cryptoSpot, nasdaqBatch } from "@/lib/sources/markets";
import { binanceKlines } from "@/lib/sources/exchanges";

export const dynamic = "force-dynamic";

const DAY = 86400_000;

const SPOT_BTC_ETFS = [
  { symbol: "IBIT", issuer: "BlackRock" },
  { symbol: "FBTC", issuer: "Fidelity" },
  { symbol: "BITB", issuer: "Bitwise" },
  { symbol: "ARKB", issuer: "ARK / 21Shares" },
  { symbol: "GBTC", issuer: "Grayscale" },
  { symbol: "BTCO", issuer: "Invesco" },
  { symbol: "HODL", issuer: "VanEck" },
  { symbol: "BRRR", issuer: "Valkyrie" },
];

/**
 * True creation/redemption flow is only published by paid providers (Farside,
 * Coinglass). From free sources we can measure real traded turnover and each
 * fund's return relative to spot BTC, which tracks demand pressure without
 * claiming to be flow.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const range = searchParams.get("range") ?? "3mo";
  const days = RANGE_DAYS[range] ?? 92;

  try {
    const data = await cached(`etf:${range}`, 900, async () => {
      const [spot, quotes, daily] = await Promise.all([
        cryptoSpot().catch(() => null),
        nasdaqBatch(SPOT_BTC_ETFS.map((e) => ({ symbol: e.symbol, assetClass: "etf" as const })), days),
        binanceKlines("BTCUSDT", "1d", 10, true).catch(() => []),
      ]);

      // BTC over the same two trading days as the fund's own change, not a rolling 24h:
      // after a Friday-to-Monday session a 24h window compared different days entirely.
      // ponytail: BTC's day closes at 24:00 UTC, the funds' at 21:00, so the pair is ~3h loose
      // (same pairing as /api/crypto/stocks-link); hourly candles at the US close if it matters.
      // The newest BTC candle is still forming, so during the US session it is the live price.
      const btcClose = new Map(daily.map((k) => [Math.floor(k.t / DAY), k.c]));
      const btcReturn = (t0?: number, t1?: number) => {
        const b0 = t0 == null ? undefined : btcClose.get(Math.floor(t0 / DAY));
        const b1 = t1 == null ? undefined : btcClose.get(Math.floor(t1 / DAY));
        // No BTC price for either day, no comparison: measuring against 0 would call every fund ahead or behind.
        return b0 && b1 ? (b1 / b0 - 1) * 100 : null;
      };

      const funds = quotes.map((q) => {
        const meta = SPOT_BTC_ETFS.find((e) => e.symbol === q.symbol);
        const last = q.candles.at(-1);
        const btcSameDay = btcReturn(q.candles.at(-2)?.t, last?.t);
        const turnover = (last?.v ?? 0) * q.price;
        const recent = q.candles.slice(-20);
        const avgTurnover = recent.length
          ? recent.reduce((a, c) => a + c.v * c.c, 0) / recent.length
          : 0;

        return {
          symbol: q.symbol,
          issuer: meta?.issuer ?? "",
          price: q.price,
          changePct: q.changePct,
          // Positive = the fund outran spot BTC today, a demand-pressure tell.
          relativeToBtc: btcSameDay == null ? null : q.changePct - btcSameDay,
          turnover,
          avgTurnover20d: avgTurnover,
          turnoverRatio: avgTurnover ? turnover / avgTurnover : 0,
          series: q.candles.slice(-90).map((c) => ({ t: c.t, v: c.v * c.c, close: c.c })),
        };
      });

      return {
        funds: funds.sort((a, b) => b.turnover - a.turnover),
        btc: spot?.BTC && Number.isFinite(spot.btcChange24h) ? { price: spot.BTC, changePct: spot.btcChange24h! } : null,
        totalTurnover: funds.reduce((a, b) => a + b.turnover, 0),
        estimated: true,
      };
    });
    return ok(data, 900);
  } catch (e) {
    return fail(e);
  }
}
