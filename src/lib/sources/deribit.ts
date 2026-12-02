import { fetchJson } from "@/lib/http";

const DERIBIT = "https://www.deribit.com/api/v2";

export type DvolCandle = { t: number; o: number; h: number; l: number; c: number };

export async function dvol(currency: "BTC" | "ETH", hours: number, resolution: string): Promise<DvolCandle[]> {
  const end = Date.now();
  const start = end - hours * 3600_000;
  const res = await fetchJson<{ result: { data: number[][] } }>(
    `${DERIBIT}/public/get_volatility_index_data?currency=${currency}&start_timestamp=${start}&end_timestamp=${end}&resolution=${resolution}`,
  );
  return (res.result?.data ?? []).map(([t, o, h, l, c]) => ({ t, o, h, l, c }));
}

type BookSummary = {
  instrument_name: string;
  open_interest: number;
  mark_iv: number | null;
  underlying_price: number;
  volume: number;
};

const MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};

/** BTC-27JUN25-100000-C -> expiry ms, strike, right */
function parseInstrument(name: string) {
  const m = /^[A-Z]+-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/.exec(name);
  if (!m) return null;
  const [, dd, mon, yy, strike, right] = m;
  const month = MONTHS[mon];
  if (month === undefined) return null;
  // Deribit options expire at 08:00 UTC.
  const expiry = Date.UTC(2000 + Number(yy), month, Number(dd), 8, 0, 0);
  return { expiry, strike: Number(strike), right: right as "C" | "P" };
}

const normPdf = (x: number) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);

function bsGamma(S: number, K: number, sigma: number, T: number) {
  if (!(S > 0 && K > 0 && sigma > 0 && T > 0)) return 0;
  const d1 = (Math.log(S / K) + 0.5 * sigma * sigma * T) / (sigma * Math.sqrt(T));
  return normPdf(d1) / (S * sigma * Math.sqrt(T));
}

export type GexStrike = { strike: number; callGex: number; putGex: number; netGex: number; callOi: number; putOi: number };

export type GexResult = {
  spot: number;
  totalGex: number;
  gammaFlip: number | null;
  strikes: GexStrike[];
  expiries: { expiry: number; label: string; netGex: number }[];
  contracts: number;
};

/**
 * Deribit publishes the chain (OI + mark IV) but not greeks in bulk, so gamma is
 * computed per contract. Sign convention follows the common dealer assumption:
 * dealers long calls / short puts, so calls add gamma and puts subtract it.
 * GEX is expressed as notional USD change in dealer delta per 1% spot move.
 */
export async function gex(currency: "BTC" | "ETH", expiryFilter?: "all" | "near"): Promise<GexResult> {
  const res = await fetchJson<{ result: BookSummary[] }>(
    `${DERIBIT}/public/get_book_summary_by_currency?currency=${currency}&kind=option`,
  );
  const rows = res.result ?? [];
  const now = Date.now();
  const spot = rows.find((r) => r.underlying_price > 0)?.underlying_price ?? 0;

  const horizon = expiryFilter === "near" ? now + 30 * 86400_000 : Infinity;

  const byStrike = new Map<number, GexStrike>();
  const byExpiry = new Map<number, number>();
  let total = 0;
  let contracts = 0;

  for (const r of rows) {
    const parsed = parseInstrument(r.instrument_name);
    if (!parsed || !r.mark_iv || r.open_interest <= 0) continue;
    if (parsed.expiry <= now || parsed.expiry > horizon) continue;

    const T = (parsed.expiry - now) / (365 * 86400_000);
    const sigma = r.mark_iv / 100;
    const gamma = bsGamma(spot, parsed.strike, sigma, T);
    // OI is in contracts (1 contract = 1 unit of the underlying).
    const notional = gamma * r.open_interest * spot * spot * 0.01;
    const signed = parsed.right === "C" ? notional : -notional;

    const entry = byStrike.get(parsed.strike) ?? {
      strike: parsed.strike, callGex: 0, putGex: 0, netGex: 0, callOi: 0, putOi: 0,
    };
    if (parsed.right === "C") {
      entry.callGex += notional;
      entry.callOi += r.open_interest;
    } else {
      entry.putGex -= notional;
      entry.putOi += r.open_interest;
    }
    entry.netGex += signed;
    byStrike.set(parsed.strike, entry);

    byExpiry.set(parsed.expiry, (byExpiry.get(parsed.expiry) ?? 0) + signed);
    total += signed;
    contracts += 1;
  }

  const strikes = [...byStrike.values()].sort((a, b) => a.strike - b.strike);

  // Gamma flip = strike where cumulative net GEX crosses through zero.
  let gammaFlip: number | null = null;
  let cum = 0;
  for (let i = 0; i < strikes.length; i++) {
    const prev = cum;
    cum += strikes[i].netGex;
    if (i > 0 && prev < 0 && cum >= 0) gammaFlip = strikes[i].strike;
  }

  const expiries = [...byExpiry.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, 12)
    .map(([expiry, netGex]) => ({
      expiry,
      label: new Date(expiry).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
      netGex,
    }));

  return { spot, totalGex: total, gammaFlip, strikes, expiries, contracts };
}
