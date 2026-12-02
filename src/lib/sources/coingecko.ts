import { cached, fetchJson } from "@/lib/http";

// The demo key is optional; without it CoinGecko allows roughly 10 calls/min,
// which is why every caller goes through the shared TTL cache.
const KEY = process.env.COINGECKO_API_KEY;
const BASE = KEY ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";

function url(path: string) {
  const sep = path.includes("?") ? "&" : "?";
  return KEY ? `${BASE}${path}${sep}x_cg_pro_api_key=${KEY}` : `${BASE}${path}`;
}

export async function global() {
  const res = await fetchJson<{
    data: {
      total_market_cap: Record<string, number>;
      total_volume: Record<string, number>;
      market_cap_percentage: Record<string, number>;
      market_cap_change_percentage_24h_usd: number;
      active_cryptocurrencies: number;
    };
  }>(url("/global"));
  const d = res.data;
  return {
    totalMcap: d.total_market_cap?.usd ?? 0,
    totalVolume: d.total_volume?.usd ?? 0,
    dominance: d.market_cap_percentage ?? {},
    mcapChange24h: d.market_cap_change_percentage_24h_usd ?? 0,
    activeCoins: d.active_cryptocurrencies ?? 0,
  };
}

export type Category = {
  id: string;
  name: string;
  marketCap: number;
  volume24h: number;
  change24h: number;
  top: string[];
};

export async function categories(): Promise<Category[]> {
  const rows = await fetchJson<
    {
      id: string;
      name: string;
      market_cap: number | null;
      volume_24h: number | null;
      market_cap_change_24h: number | null;
      top_3_coins_id?: string[];
    }[]
  >(url("/coins/categories?order=market_cap_desc"));

  return rows
    .filter((r) => (r.market_cap ?? 0) > 0)
    .slice(0, 40)
    .map((r) => ({
      id: r.id,
      name: r.name,
      marketCap: r.market_cap ?? 0,
      volume24h: r.volume_24h ?? 0,
      change24h: r.market_cap_change_24h ?? 0,
      top: r.top_3_coins_id ?? [],
    }));
}

export type MarketCoin = {
  id: string;
  symbol: string;
  name: string;
  price: number;
  marketCap: number;
  volume24h: number;
  change24h: number;
  change7d: number;
  image: string;
  sparkline: number[];
};

export async function markets(perPage = 100): Promise<MarketCoin[]> {
  const rows = await fetchJson<
    {
      id: string; symbol: string; name: string; current_price: number; market_cap: number;
      total_volume: number; price_change_percentage_24h: number | null;
      price_change_percentage_7d_in_currency: number | null; image: string;
      sparkline_in_7d?: { price: number[] };
    }[]
  >(
    url(
      `/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${perPage}&page=1&sparkline=true&price_change_percentage=24h,7d`,
    ),
  );

  return rows.map((r) => ({
    id: r.id,
    symbol: r.symbol.toUpperCase(),
    name: r.name,
    price: r.current_price ?? 0,
    marketCap: r.market_cap ?? 0,
    volume24h: r.total_volume ?? 0,
    change24h: r.price_change_percentage_24h ?? 0,
    change7d: r.price_change_percentage_7d_in_currency ?? 0,
    image: r.image,
    sparkline: r.sparkline_in_7d?.price ?? [],
  }));
}

/**
 * Venues now list tokenised equity and commodity perps (XAU, SNDK, SKHYNIX…)
 * alongside crypto. Ranking them in a crypto dashboard is misleading, so the
 * aggregates filter against the actual coin universe rather than a hand-kept
 * blocklist that would need updating every time a venue adds a ticker.
 */
export async function cryptoSymbols(): Promise<Set<string>> {
  // The coin universe barely changes, and CoinGecko's free tier allows only ~10
  // calls/minute, so this is cached hard and shared across every aggregate route.
  return cached("coingecko:symbols", 6 * 3600, async () => {
    const pages: { symbol: string }[][] = [];
    for (const page of [1, 2]) {
      pages.push(
        await fetchJson<{ symbol: string }[]>(
          url(`/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${page}&sparkline=false`),
        ),
      );
      await new Promise((r) => setTimeout(r, 1500));
    }
    return new Set(pages.flat().map((c) => c.symbol.toUpperCase()));
  });
}
