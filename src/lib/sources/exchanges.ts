import { inflateRawSync } from "node:zlib";
import { UA, fetchJson, settled } from "@/lib/http";

const BINANCE_F = "https://fapi.binance.com";
const BINANCE_S = "https://api.binance.com";
const BYBIT = "https://api.bybit.com";
const OKX = "https://www.okx.com";

export type Venue = "binance" | "bybit" | "okx";
export type Point = { t: number; v: number };

/** Funding is quoted per settlement period; venues differ, so normalise to APR before comparing. */
export type FundingRow = {
  symbol: string;
  base: string;
  venue: Venue;
  rate: number;
  apr: number;
  intervalHours: number;
  nextFundingTime: number | null;
  price: number;
  oiUsd: number;
  volUsd24h: number;
  change24hPct: number;
};

const toNum = (x: unknown) => {
  const n = typeof x === "number" ? x : parseFloat(String(x));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Venues increasingly list tokenised equity, metal and index perps next to crypto.
 * The authoritative filter is CoinGecko's coin universe, but that endpoint is
 * rate-limited, so this covers the common cases whenever the lookup is unavailable.
 */
export const NON_CRYPTO_BASES = new Set([
  // Metals, energy and indices
  "XAU", "XAG", "XPT", "XPD", "GOLD", "SILVER", "CL", "WTI", "USOIL", "UKOIL", "NGAS",
  "SPX", "NDX", "DJI", "US500", "US100", "VIX",
  // Tokenised US equities
  "AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "GOOG", "META", "AMD", "NFLX",
  "PLTR", "INTC", "SNDK", "SKHYNIX", "SNXX", "MU", "AVGO", "CRCL", "HOOD", "MSTR",
  "COIN", "IBIT", "GME", "AMC", "BABA", "TSM", "ORCL", "CRM", "UBER", "ABNB",
]);

export const baseOf = (symbol: string) =>
  symbol
    .replace(/-USDT-SWAP$|-USD-SWAP$/i, "")
    .replace(/USDT$|USDC$|USD$/i, "")
    .replace(/^1000+/, "")
    .toUpperCase();

// ---------------------------------------------------------------- Binance

type BinancePremium = { symbol: string; lastFundingRate: string; nextFundingTime: number; markPrice: string };
type BinanceTicker = { symbol: string; lastPrice: string; quoteVolume: string; priceChangePercent: string };
type BinanceOi = { symbol: string; openInterest: string };

async function binanceFunding(): Promise<FundingRow[]> {
  const [premium, tickers] = await Promise.all([
    fetchJson<BinancePremium[]>(`${BINANCE_F}/fapi/v1/premiumIndex`),
    fetchJson<BinanceTicker[]>(`${BINANCE_F}/fapi/v1/ticker/24hr`),
  ]);
  const tickerBy = new Map(tickers.map((t) => [t.symbol, t]));

  return premium
    .filter((p) => p.symbol.endsWith("USDT"))
    .map((p) => {
      const t = tickerBy.get(p.symbol);
      const rate = toNum(p.lastFundingRate);
      // Binance funds every 8h on most pairs, 4h on high-volatility ones. The premium
      // endpoint does not expose the interval, so infer it from the next settlement slot.
      const intervalHours = 8;
      return {
        symbol: p.symbol,
        base: baseOf(p.symbol),
        venue: "binance" as const,
        rate,
        apr: rate * (24 / intervalHours) * 365 * 100,
        intervalHours,
        nextFundingTime: p.nextFundingTime || null,
        price: toNum(p.markPrice),
        oiUsd: 0,
        volUsd24h: toNum(t?.quoteVolume),
        change24hPct: toNum(t?.priceChangePercent),
      };
    });
}

async function binanceOi(symbols: string[]): Promise<Map<string, number>> {
  const rows = await settled(
    symbols.map(async (symbol) => {
      const [oi, mark] = await Promise.all([
        fetchJson<BinanceOi>(`${BINANCE_F}/fapi/v1/openInterest?symbol=${symbol}`),
        fetchJson<BinancePremium>(`${BINANCE_F}/fapi/v1/premiumIndex?symbol=${symbol}`),
      ]);
      return [symbol, toNum(oi.openInterest) * toNum(mark.markPrice)] as const;
    }),
  );
  return new Map(rows);
}

// ---------------------------------------------------------------- Bybit

type BybitTicker = {
  symbol: string;
  lastPrice: string;
  fundingRate: string;
  nextFundingTime: string;
  openInterestValue: string;
  turnover24h: string;
  price24hPcnt: string;
};

async function bybitFunding(): Promise<FundingRow[]> {
  const res = await fetchJson<{ result: { list: BybitTicker[] } }>(
    `${BYBIT}/v5/market/tickers?category=linear`,
  );
  return (res.result?.list ?? [])
    .filter((r) => r.symbol.endsWith("USDT"))
    .map((r) => {
      const rate = toNum(r.fundingRate);
      const intervalHours = 8;
      return {
        symbol: r.symbol,
        base: baseOf(r.symbol),
        venue: "bybit" as const,
        rate,
        apr: rate * (24 / intervalHours) * 365 * 100,
        intervalHours,
        nextFundingTime: toNum(r.nextFundingTime) || null,
        price: toNum(r.lastPrice),
        oiUsd: toNum(r.openInterestValue),
        volUsd24h: toNum(r.turnover24h),
        change24hPct: toNum(r.price24hPcnt) * 100,
      };
    });
}

// ---------------------------------------------------------------- OKX

type OkxFunding = { instId: string; fundingRate: string; fundingTime: string };
type OkxOi = { instId: string; oiUsd: string };
type OkxTicker = { instId: string; last: string; volCcy24h: string; open24h: string };

async function okxFunding(): Promise<FundingRow[]> {
  const [oiRes, tickerRes] = await Promise.all([
    fetchJson<{ data: OkxOi[] }>(`${OKX}/api/v5/public/open-interest?instType=SWAP`),
    fetchJson<{ data: OkxTicker[] }>(`${OKX}/api/v5/market/tickers?instType=SWAP`),
  ]);
  const oiBy = new Map((oiRes.data ?? []).map((o) => [o.instId, toNum(o.oiUsd)]));
  const tickerBy = new Map((tickerRes.data ?? []).map((t) => [t.instId, t]));

  // Funding is a per-instrument call, so cover the most liquid contracts first —
  // slicing the unsorted list would drop BTC and ETH.
  const usdtSwaps = (tickerRes.data ?? [])
    .filter((t) => t.instId.endsWith("-USDT-SWAP"))
    .sort((a, b) => toNum(b.volCcy24h) * toNum(b.last) - toNum(a.volCcy24h) * toNum(a.last))
    .slice(0, 120);

  const rates = await settled(
    usdtSwaps.map(async (t) => {
      const r = await fetchJson<{ data: OkxFunding[] }>(
        `${OKX}/api/v5/public/funding-rate?instId=${t.instId}`,
      );
      return r.data?.[0];
    }),
  );

  return rates.filter(Boolean).map((f) => {
    const t = tickerBy.get(f!.instId);
    const rate = toNum(f!.fundingRate);
    const intervalHours = 8;
    const last = toNum(t?.last);
    const open = toNum(t?.open24h);
    return {
      symbol: f!.instId,
      base: baseOf(f!.instId),
      venue: "okx" as const,
      rate,
      apr: rate * (24 / intervalHours) * 365 * 100,
      intervalHours,
      nextFundingTime: toNum(f!.fundingTime) || null,
      price: last,
      oiUsd: oiBy.get(f!.instId) ?? 0,
      volUsd24h: toNum(t?.volCcy24h) * last,
      change24hPct: open ? ((last - open) / open) * 100 : 0,
    };
  });
}

// ---------------------------------------------------------------- Aggregates

export async function aggregateFunding(): Promise<FundingRow[]> {
  const groups = await settled([binanceFunding(), bybitFunding(), okxFunding()]);
  const rows = groups.flat();

  // Binance's funding feed carries no OI; backfill the majors so the table can rank by size.
  const binanceTop = rows
    .filter((r) => r.venue === "binance")
    .sort((a, b) => b.volUsd24h - a.volUsd24h)
    .slice(0, 40);
  const oiMap = await binanceOi(binanceTop.map((r) => r.symbol)).catch(() => new Map<string, number>());
  for (const r of rows) if (r.venue === "binance") r.oiUsd = oiMap.get(r.symbol) ?? 0;

  return rows;
}

export type OiHistory = { venue: Venue; series: Point[] };

export async function openInterestHistory(base: string, period: string, limit: number): Promise<OiHistory[]> {
  const binance = async (): Promise<OiHistory> => {
    const rows = await fetchJson<{ timestamp: number; sumOpenInterestValue: string }[]>(
      `${BINANCE_F}/futures/data/openInterestHist?symbol=${base}USDT&period=${period}&limit=${limit}`,
    );
    return { venue: "binance", series: rows.map((r) => ({ t: r.timestamp, v: toNum(r.sumOpenInterestValue) })) };
  };

  const bybit = async (): Promise<OiHistory> => {
    const map: Record<string, string> = { "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1h", "4h": "4h", "1d": "1d" };
    const res = await fetchJson<{ result: { list: { openInterest: string; timestamp: string }[] } }>(
      `${BYBIT}/v5/market/open-interest?category=linear&symbol=${base}USDT&intervalTime=${map[period] ?? "1h"}&limit=${Math.min(limit, 200)}`,
    );
    const ticker = await fetchJson<{ result: { list: { lastPrice: string }[] } }>(
      `${BYBIT}/v5/market/tickers?category=linear&symbol=${base}USDT`,
    );
    const price = toNum(ticker.result?.list?.[0]?.lastPrice);
    return {
      venue: "bybit",
      series: (res.result?.list ?? [])
        .map((r) => ({ t: toNum(r.timestamp), v: toNum(r.openInterest) * price }))
        .sort((a, b) => a.t - b.t),
    };
  };

  const okx = async (): Promise<OiHistory> => {
    const map: Record<string, string> = { "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1H", "4h": "4H", "1d": "1D" };
    const res = await fetchJson<{ data: string[][] }>(
      `${OKX}/api/v5/rubik/stat/contracts/open-interest-volume?ccy=${base}&period=${map[period] ?? "1H"}`,
    );
    return {
      venue: "okx",
      series: (res.data ?? [])
        .map((r) => ({ t: toNum(r[0]), v: toNum(r[1]) }))
        .sort((a, b) => a.t - b.t)
        .slice(-limit),
    };
  };

  return settled([binance(), bybit(), okx()]);
}

export type Kline = { t: number; o: number; h: number; l: number; c: number; v: number; takerBuy: number };

/** `endTime` pages backwards past the per-request cap (1500 bars on futures). */
export async function binanceKlines(symbol: string, interval: string, limit: number, spot = false, endTime?: number): Promise<Kline[]> {
  const host = spot ? BINANCE_S : BINANCE_F;
  const path = spot ? "/api/v3/klines" : "/fapi/v1/klines";
  const rows = await fetchJson<(string | number)[][]>(
    `${host}${path}?symbol=${symbol}&interval=${interval}&limit=${limit}${endTime ? `&endTime=${endTime}` : ""}`,
  );
  return rows.map((r) => ({
    t: toNum(r[0]),
    o: toNum(r[1]),
    h: toNum(r[2]),
    l: toNum(r[3]),
    c: toNum(r[4]),
    v: toNum(r[5]),
    takerBuy: toNum(r[9]),
  }));
}

/**
 * CVD = running sum of (taker buy volume - taker sell volume).
 * Spot klines expose taker-buy directly; for perps we use Binance's taker long/short
 * volume feed and OKX's taker-volume feed, since neither venue publishes a CVD series.
 */
export async function cvdSeries(base: string, period: string, limit: number, market: "spot" | "perp") {
  if (market === "spot") {
    const kl = await binanceKlines(`${base}USDT`, period, limit, true);
    let cum = 0;
    return kl.map((k) => {
      const buy = k.takerBuy;
      const sell = k.v - k.takerBuy;
      cum += buy - sell;
      return { t: k.t, delta: buy - sell, cvd: cum, close: k.c };
    });
  }

  const [taker, kl] = await Promise.all([
    fetchJson<{ buyVol: string; sellVol: string; timestamp: number }[]>(
      `${BINANCE_F}/futures/data/takerlongshortRatio?symbol=${base}USDT&period=${period}&limit=${Math.min(limit, 500)}`,
    ),
    binanceKlines(`${base}USDT`, period, limit).catch(() => [] as Kline[]),
  ]);
  const closeBy = new Map(kl.map((k) => [k.t, k.c]));
  let cum = 0;
  return taker.map((r) => {
    const delta = toNum(r.buyVol) - toNum(r.sellVol);
    cum += delta;
    return { t: r.timestamp, delta, cvd: cum, close: closeBy.get(r.timestamp) ?? 0 };
  });
}

/**
 * Binance spot order book snapshot. 5000 levels costs 250 of the 6000 request weight
 * Binance allows per minute, so callers must cache it for at least a minute.
 */
export async function binanceDepth(symbol: string, limit = 5000) {
  const raw = await fetchJson<{ bids: [string, string][]; asks: [string, string][] }>(
    `${BINANCE_S}/api/v3/depth?symbol=${symbol}&limit=${limit}`,
  );
  const levels = (side: [string, string][]) => side.map(([p, q]) => [toNum(p), toNum(q)] as [number, number]);
  return { bids: levels(raw.bids), asks: levels(raw.asks) };
}

/**
 * One day's file from Binance's public data archive (data.binance.vision), as CSV
 * text: `path` is everything after `/data/futures/um/daily/`. Null when the day is
 * not published (404); any other failure throws. Static files, so no request weight,
 * but each bookDepth day is ~0.55 MB: callers keep what they reduce from it.
 */
export async function binanceArchiveCsv(path: string): Promise<string | null> {
  const url = `https://data.binance.vision/data/futures/um/daily/${path}`;
  const res = await fetch(url, { cache: "no-store", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} :: ${url}`);
  // Each zip holds one CSV. Its central directory (found from the end record) gives
  // the compressed size, which the local header may leave as zero.
  const zip = Buffer.from(await res.arrayBuffer());
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error(`not a zip :: ${url}`);
  const cd = zip.readUInt32LE(end + 16);
  const method = zip.readUInt16LE(cd + 10);
  const size = zip.readUInt32LE(cd + 20);
  const local = zip.readUInt32LE(cd + 42);
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const body = zip.subarray(start, start + size);
  return (method === 8 ? inflateRawSync(body) : body).toString("utf8");
}
