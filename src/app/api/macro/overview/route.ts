import { cached, ok, fail } from "@/lib/http";
import {
  RANGE_DAYS,
  cboeIndex,
  dollarIndex,
  eurUsd,
  nasdaqBatch,
  tenorSeries,
  treasuryCurve,
  usdPair,
  type Candle,
  type Quote,
} from "@/lib/sources/markets";

export const dynamic = "force-dynamic";

type Item = {
  symbol: string;
  label: string;
  note: string;
  price: number;
  changePct: number;
  rangeChangePct: number;
  series: { t: number; c: number }[];
  missing: boolean;
};

function toItem(label: string, note: string, q: Quote | null, symbol = label): Item {
  const candles = q?.candles ?? [];
  const first = candles[0]?.c ?? 0;
  const last = q?.price ?? 0;
  return {
    symbol,
    label,
    note,
    price: last,
    changePct: q?.changePct ?? 0,
    rangeChangePct: first ? ((last - first) / first) * 100 : 0,
    series: candles.map((c) => ({ t: c.t, c: c.c })),
    missing: !q || candles.length === 0,
  };
}

function fromCandles(symbol: string, candles: Candle[]): Quote | null {
  if (!candles.length) return null;
  const price = candles.at(-1)!.c;
  const prev = candles.at(-2)?.c ?? price;
  return {
    symbol,
    name: symbol,
    price,
    change: price - prev,
    changePct: prev ? ((price - prev) / prev) * 100 : 0,
    candles,
  };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const range = searchParams.get("range") ?? "6mo";
  const days = RANGE_DAYS[range] ?? 183;

  try {
    // Currencies stay outside the 15-minute cache below: the ECB rates have their own
    // (an hour, last good set kept through an outage), so a cold failure is retried on
    // the next request instead of showing blank tiles for 15 minutes.
    const fx = Promise.all([
      usdPair("JPY", days).catch(() => null),
      dollarIndex(days).catch(() => null),
      eurUsd(days).catch(() => null),
      usdPair("CNY", days).catch(() => null),
    ]);
    const data = await cached(`macro:overview:${range}`, 900, async () => {
      const [curve, vix, spx, commodities] = await Promise.all([
        treasuryCurve(range === "5y" ? 6 : 2).catch(() => []),
        cboeIndex("VIX", days).catch(() => null),
        cboeIndex("SPX", days).catch(() => null),
        // Commodity and Japan exposure via liquid ETFs, since there is no keyless
        // futures feed. Labelled as proxies in the UI.
        nasdaqBatch(
          [
            { symbol: "GLD", assetClass: "etf" },
            { symbol: "USO", assetClass: "etf" },
            { symbol: "SLV", assetClass: "etf" },
            { symbol: "CPER", assetClass: "etf" },
            { symbol: "EWJ", assetClass: "etf" },
            { symbol: "HYG", assetClass: "etf" },
          ],
          days,
        ).catch(() => []),
      ]);

      const etf = new Map(commodities.map((q) => [q.symbol, q]));
      const cutoff = Date.now() - days * 86400_000;
      const trimmed = curve.filter((c) => c.date >= cutoff);

      const yieldItem = (tenor: string, label: string, note: string) =>
        toItem(label, note, fromCandles(label, tenorSeries(trimmed, tenor)), tenor);

      return {
        rates: [
          yieldItem("10 Yr", "US 10Y", "Benchmark long rate"),
          yieldItem("5 Yr", "US 5Y", "Belly of the curve"),
          yieldItem("3 Mo", "US 3M", "Front end / policy proxy"),
          yieldItem("30 Yr", "US 30Y", "Long bond"),
        ],
        risk: [
          toItem("VIX", "Equity implied volatility", vix),
          toItem("S&P 500", "CBOE index close", spx),
          toItem("Japan (EWJ)", "ETF proxy for Japanese equities", etf.get("EWJ") ?? null, "EWJ"),
          toItem("Credit (HYG)", "High-yield bond ETF — credit risk appetite", etf.get("HYG") ?? null, "HYG"),
        ],
        commodities: [
          toItem("Gold (GLD)", "ETF proxy for spot gold", etf.get("GLD") ?? null, "GLD"),
          toItem("Oil (USO)", "ETF proxy for WTI crude", etf.get("USO") ?? null, "USO"),
          toItem("Silver (SLV)", "ETF proxy for spot silver", etf.get("SLV") ?? null, "SLV"),
          toItem("Copper (CPER)", "ETF proxy, global growth read", etf.get("CPER") ?? null, "CPER"),
        ],
        curve: trimmed.at(-1)?.tenors ?? {},
      };
    });

    const [jpy, dxy, eur, cny] = await fx;
    return ok(
      {
        ...data,
        fx: [
          toItem("USD/JPY", "Yen carry funding cost", jpy),
          toItem("DXY", "Dollar index, reconstructed from ECB rates", dxy),
          toItem("EUR/USD", "ECB reference rate", eur),
          toItem("USD/CNY", "ECB reference rate", cny),
        ],
      },
      900,
    );
  } catch (e) {
    return fail(e);
  }
}
