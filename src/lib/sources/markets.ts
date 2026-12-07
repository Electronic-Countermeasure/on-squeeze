import { cached, fetchJson } from "@/lib/http";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };

export type Quote = {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  candles: Candle[];
};

const numeric = (s: string | number | null | undefined) => {
  if (s == null) return 0;
  const n = parseFloat(String(s).replace(/[$,%\s,]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

function quoteFrom(symbol: string, name: string, candles: Candle[]): Quote {
  const last = candles.at(-1);
  const prev = candles.at(-2);
  const price = last?.c ?? 0;
  const prevClose = prev?.c ?? price;
  return {
    symbol,
    name,
    price,
    change: price - prevClose,
    changePct: prevClose ? ((price - prevClose) / prevClose) * 100 : 0,
    candles,
  };
}

async function text(url: string, timeoutMs = 25_000): Promise<string> {
  const res = await fetch(url, {
    cache: "no-store",
    headers: { "User-Agent": UA, Accept: "text/csv,text/plain,*/*" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} :: ${url}`);
  return res.text();
}

export const RANGE_DAYS: Record<string, number> = {
  "1mo": 31,
  "3mo": 92,
  "6mo": 183,
  "1y": 366,
  "5y": 1830,
};

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------- Nasdaq

export type AssetClass = "stocks" | "etf" | "index";

/**
 * Nasdaq's public quote API needs no key and covers US stocks and ETFs, which is
 * what replaced Yahoo here after Yahoo began rate-limiting unauthenticated traffic
 * aggressively. Indices are not available on it — those come from CBOE instead.
 */
export async function nasdaqChart(symbol: string, assetClass: AssetClass, days: number): Promise<Quote> {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86400_000);

  const res = await fetchJson<{
    data: {
      symbol?: string;
      company?: string;
      chart?: { x: number; y: number; z: Record<string, string> }[];
    } | null;
    status?: { rCode?: number; bCodeMessage?: { errorMessage?: string }[] | null };
  }>(
    `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/chart?assetclass=${assetClass}&fromdate=${isoDay(from)}&todate=${isoDay(to)}`,
    { headers: { "User-Agent": UA } },
  );

  const chart = res.data?.chart ?? [];
  if (chart.length === 0) throw new Error(`nasdaq: no chart for ${symbol}`);

  const candles: Candle[] = chart.map((p) => ({
    t: p.x,
    o: numeric(p.z.open),
    h: numeric(p.z.high),
    l: numeric(p.z.low),
    c: numeric(p.z.close ?? p.z.value) || p.y,
    v: numeric(p.z.volume),
  }));

  return quoteFrom(symbol, res.data?.company ?? symbol, candles);
}

// ---------------------------------------------------------------- CBOE

const CBOE_INDEX: Record<string, string> = {
  VIX: "VIX_History.csv",
  SPX: "SPX_History.csv",
};

/** CBOE publishes full daily OHLC history for its own indices as open CSV. */
export async function cboeIndex(index: keyof typeof CBOE_INDEX, days: number): Promise<Quote> {
  const file = CBOE_INDEX[index];
  const csv = await text(`https://cdn.cboe.com/api/global/us_indices/daily_prices/${file}`);
  const cutoff = Date.now() - days * 86400_000;

  const candles: Candle[] = [];
  for (const line of csv.split("\n").slice(1)) {
    const cells = line.split(",");
    const date = cells[0];
    if (!date) continue;
    const t = new Date(date).getTime();
    if (!Number.isFinite(t) || t < cutoff) continue;

    // VIX ships as DATE,OPEN,HIGH,LOW,CLOSE while SPX ships close-only as DATE,SPX.
    const close = numeric(cells.length >= 5 ? cells[4] : cells[1]);
    if (!close) continue;
    const open = cells.length >= 5 ? numeric(cells[1]) : close;
    const high = cells.length >= 5 ? numeric(cells[2]) : close;
    const low = cells.length >= 5 ? numeric(cells[3]) : close;
    candles.push({ t, o: open, h: high, l: low, c: close, v: 0 });
  }

  candles.sort((a, b) => a.t - b.t);
  if (!candles.length) throw new Error(`cboe: no data for ${index}`);
  return quoteFrom(index, index === "VIX" ? "CBOE Volatility Index" : "S&P 500 Index", candles);
}

// ---------------------------------------------------------------- US Treasury

export type YieldCurve = { date: number; tenors: Record<string, number> };

/**
 * Treasury publishes the daily par yield curve as open CSV archives, no key required:
 * one file per year from 2024, and 2020–2023 in a single file whose headers are
 * lower-case ("10 yr"), so tenor keys are stored lower-case and looked up that way.
 */
export async function treasuryCurve(years = 2): Promise<YieldCurve[]> {
  const thisYear = new Date().getFullYear();
  const wanted = Array.from({ length: years }, (_, i) => thisYear - i);
  // ponytail: this year → file split is Treasury's archive layout as of Dec 2026; if it moves
  // again, /api/rates/manifest.json on home.treasury.gov lists every file.
  const files = [...new Set(wanted.map((y) => (y >= 2024 ? String(y) : "2020-2023")))];

  const out: YieldCurve[] = [];
  for (const file of files) {
    try {
      const csv = await text(
        `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rate-archives/par-yield-curve-rates-${file}.csv`,
      );
      const lines = csv.trim().split("\n");
      const header = lines[0].split(",").map((h) => h.replace(/"/g, "").trim());

      for (const line of lines.slice(1)) {
        const cells = line.split(",").map((c) => c.replace(/"/g, "").trim());
        const [mm, dd, yyyy] = cells[0].split("/").map(Number); // MM/DD/YYYY, read as UTC so the day never shifts
        const t = Date.UTC(yyyy, mm - 1, dd);
        if (!Number.isFinite(t)) continue;
        const tenors: Record<string, number> = {};
        for (let i = 1; i < header.length; i++) {
          const v = parseFloat(cells[i]);
          if (Number.isFinite(v)) tenors[header[i].toLowerCase()] = v;
        }
        out.push({ date: t, tenors });
      }
    } catch {
      // An individual file failing should not sink the series.
    }
  }

  return out.sort((a, b) => a.date - b.date);
}

export function tenorSeries(curve: YieldCurve[], tenor: string): Candle[] {
  const k = tenor.toLowerCase();
  return curve
    .filter((c) => c.tenors[k] != null)
    .map((c) => ({ t: c.date, o: c.tenors[k], h: c.tenors[k], l: c.tenors[k], c: c.tenors[k], v: 0 }));
}

// ---------------------------------------------------------------- ECB FX

const ECB_CURRENCIES = ["USD", "JPY", "CNY", "GBP", "CAD", "SEK", "CHF"];

/**
 * ECB reference rates, quoted per euro, for every currency derived from them, in ONE
 * request per window. The tab used to send eleven at once (the dollar four times) and
 * the ECB answered most of the burst with 503s; it sometimes refuses a single request
 * too, so a 5xx is retried twice. Rates publish once a day, so they are cached an hour,
 * and `cached()` keeps the last good set through a later outage.
 */
function ecbRates(days: number): Promise<Map<string, Map<string, number>>> {
  return cached(`ecb:${days}`, 3600, async () => {
    const start = isoDay(new Date(Date.now() - days * 86400_000));
    const url = `https://data-api.ecb.europa.eu/service/data/EXR/D.${ECB_CURRENCIES.join("+")}.EUR.SP00.A?format=csvdata&detail=dataonly&startPeriod=${start}`;
    let csv = "";
    for (let attempt = 1; ; attempt++) {
      try {
        // The ECB has taken 29s to answer one small request, so it gets longer than the usual 25.
        csv = await text(url, 45_000);
        break;
      } catch (e) {
        // Only the ECB's "try again" answers; a timeout already took 45 seconds.
        if (attempt === 3 || !/^5\d\d/.test((e as Error).message)) throw e;
        await new Promise((r) => setTimeout(r, 3000 * attempt));
      }
    }

    // Windows line endings: with `dataonly` OBS_VALUE is the last column and would read "OBS_VALUE\r".
    const lines = csv.trim().split(/\r?\n/);
    const header = lines[0].split(",");
    const ccyIdx = header.indexOf("CURRENCY");
    const dateIdx = header.indexOf("TIME_PERIOD");
    const valueIdx = header.indexOf("OBS_VALUE");
    if (ccyIdx < 0 || dateIdx < 0 || valueIdx < 0) throw new Error("ecb: unexpected csv shape");

    const rates = new Map<string, Map<string, number>>();
    for (const line of lines.slice(1)) {
      const cells = line.split(",");
      const v = parseFloat(cells[valueIdx]);
      if (!cells[dateIdx] || !Number.isFinite(v)) continue;
      if (!rates.has(cells[ccyIdx])) rates.set(cells[ccyIdx], new Map());
      rates.get(cells[ccyIdx])!.set(cells[dateIdx], v);
    }
    // A reply missing any currency fails, so the last good full set is served instead of
    // a blank tile being kept for an hour.
    const absent = ECB_CURRENCIES.filter((c) => !rates.has(c));
    if (absent.length) throw new Error(`ecb: no rates for ${absent.join(", ")}`);
    return rates;
  });
}

async function ecbSeries(currency: string, days: number): Promise<Map<string, number>> {
  return (await ecbRates(days)).get(currency) ?? new Map();
}

/** USD/XXX, derived as (XXX per EUR) / (USD per EUR). */
export async function usdPair(currency: string, days: number): Promise<Quote> {
  const [target, usd] = await Promise.all([ecbSeries(currency, days), ecbSeries("USD", days)]);

  const candles: Candle[] = [];
  for (const [date, value] of target) {
    const usdRate = usd.get(date);
    if (!usdRate) continue;
    const rate = value / usdRate;
    candles.push({ t: new Date(date).getTime(), o: rate, h: rate, l: rate, c: rate, v: 0 });
  }

  candles.sort((a, b) => a.t - b.t);
  if (!candles.length) throw new Error(`ecb: no data for USD/${currency}`);
  return quoteFrom(`USD${currency}`, `USD/${currency}`, candles);
}

export async function eurUsd(days: number): Promise<Quote> {
  const usd = await ecbSeries("USD", days);
  const candles = [...usd.entries()]
    .map(([date, v]) => ({ t: new Date(date).getTime(), o: v, h: v, l: v, c: v, v: 0 }))
    .sort((a, b) => a.t - b.t);
  if (!candles.length) throw new Error("ecb: no EUR/USD data");
  return quoteFrom("EURUSD", "EUR/USD", candles);
}

const DXY_WEIGHTS: [string, number][] = [
  ["JPY", 0.136],
  ["GBP", -0.119],
  ["CAD", 0.091],
  ["SEK", 0.042],
  ["CHF", 0.036],
];

/**
 * The official DXY is an ICE product with no free feed, so it is reconstructed
 * from ECB reference rates using the published formula and weights.
 */
export async function dollarIndex(days: number): Promise<Quote> {
  const currencies = ["USD", "JPY", "GBP", "CAD", "SEK", "CHF"];
  const series = await Promise.all(currencies.map((c) => ecbSeries(c, days)));
  const byCurrency = new Map(currencies.map((c, i) => [c, series[i]]));
  const usd = byCurrency.get("USD")!;

  const candles: Candle[] = [];
  for (const [date, usdPerEur] of usd) {
    // EUR/USD enters the formula directly; the rest as USD/XXX.
    let value = 50.14348112 * Math.pow(usdPerEur, -0.576);
    let complete = true;

    for (const [ccy, weight] of DXY_WEIGHTS) {
      const perEur = byCurrency.get(ccy)?.get(date);
      if (!perEur) {
        complete = false;
        break;
      }
      const usdRate = ccy === "GBP" ? usdPerEur / perEur : perEur / usdPerEur;
      value *= Math.pow(usdRate, weight);
    }

    if (complete) candles.push({ t: new Date(date).getTime(), o: value, h: value, l: value, c: value, v: 0 });
  }

  candles.sort((a, b) => a.t - b.t);
  if (!candles.length) throw new Error("ecb: could not build dollar index");
  return quoteFrom("DXY", "Dollar Index (reconstructed)", candles);
}

// ---------------------------------------------------------------- Crypto spot

export async function cryptoSpot(): Promise<{ BTC: number; ETH: number; btcChange24h?: number }> {
  const res = await fetchJson<Record<string, { usd: number; usd_24h_change?: number }>>(
    "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true",
  );
  return {
    BTC: res.bitcoin?.usd ?? 0,
    ETH: res.ethereum?.usd ?? 0,
    // Left undefined when missing: a 0 here would read as "bitcoin flat today".
    btcChange24h: res.bitcoin?.usd_24h_change,
  };
}

/** Nasdaq tolerates modest bursts; a short gap between calls keeps it happy. */
export async function nasdaqBatch(
  items: { symbol: string; assetClass: AssetClass }[],
  days: number,
): Promise<Quote[]> {
  const out: Quote[] = [];
  for (const item of items) {
    try {
      out.push(await nasdaqChart(item.symbol, item.assetClass, days));
    } catch {
      // A single dead ticker must not sink the row.
    }
    await new Promise((r) => setTimeout(r, 90));
  }
  return out;
}
