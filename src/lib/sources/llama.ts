import { fetchJson } from "@/lib/http";

const LLAMA = "https://api.llama.fi";

export type Series = { t: number; v: number }[];

export async function historicalTvl(): Promise<Series> {
  const rows = await fetchJson<{ date: number; tvl: number }[]>(`${LLAMA}/v2/historicalChainTvl`);
  return rows.map((r) => ({ t: r.date * 1000, v: r.tvl }));
}

export async function chainTvl(): Promise<{ name: string; tvl: number; change1d: number; change7d: number }[]> {
  const rows = await fetchJson<
    { name: string; tvl: number; change_1d: number | null; change_7d: number | null }[]
  >(`${LLAMA}/v2/chains`);
  return rows
    .filter((r) => r.tvl > 0)
    .sort((a, b) => b.tvl - a.tvl)
    .slice(0, 20)
    .map((r) => ({ name: r.name, tvl: r.tvl, change1d: r.change_1d ?? 0, change7d: r.change_7d ?? 0 }));
}

type Overview = {
  totalDataChart: [number, number][];
  total24h: number;
  total7d: number;
  change_1d: number | null;
  protocols?: { name: string; total24h: number | null; change_1d: number | null; category?: string }[];
};

async function overview(kind: "fees" | "dexs") {
  return fetchJson<Overview>(
    `${LLAMA}/overview/${kind}?excludeTotalDataChart=false&excludeTotalDataChartBreakdown=true`,
  );
}

export async function feesOverview() {
  const o = await overview("fees");
  return {
    chart: (o.totalDataChart ?? []).map(([t, v]) => ({ t: t * 1000, v })),
    total24h: o.total24h ?? 0,
    total7d: o.total7d ?? 0,
    change1d: o.change_1d ?? 0,
    top: (o.protocols ?? [])
      .filter((p) => (p.total24h ?? 0) > 0)
      .sort((a, b) => (b.total24h ?? 0) - (a.total24h ?? 0))
      .slice(0, 15)
      .map((p) => ({ name: p.name, value: p.total24h ?? 0, change1d: p.change_1d ?? 0 })),
  };
}

export async function dexOverview() {
  const o = await overview("dexs");
  return {
    chart: (o.totalDataChart ?? []).map(([t, v]) => ({ t: t * 1000, v })),
    total24h: o.total24h ?? 0,
    change1d: o.change_1d ?? 0,
    top: (o.protocols ?? [])
      .filter((p) => (p.total24h ?? 0) > 0)
      .sort((a, b) => (b.total24h ?? 0) - (a.total24h ?? 0))
      .slice(0, 15)
      .map((p) => ({ name: p.name, value: p.total24h ?? 0, change1d: p.change_1d ?? 0 })),
  };
}

export async function stablecoinSupply(): Promise<Series> {
  const rows = await fetchJson<{ date: string; totalCirculatingUSD: Record<string, number> }[]>(
    "https://stablecoins.llama.fi/stablecoincharts/all",
  );
  return rows.map((r) => ({
    t: Number(r.date) * 1000,
    v: Object.values(r.totalCirculatingUSD ?? {}).reduce((a, b) => a + b, 0),
  }));
}

type RevenueRow = {
  name: string;
  category?: string;
  protocolType?: string;
  parentProtocol?: string | null;
  linkedProtocols?: string[] | null;
  total7d: number | null;
  total14dto7d: number | null;
  total30d: number | null;
  total60dto30d: number | null;
};

/** Growth in percent, or null when the earlier window is too small for a percent to mean anything. */
const growth = (now: number, before: number, floor: number) =>
  before >= floor ? ((now - before) / before) * 100 : null;

/**
 * Protocols whose revenue is rising, minus the biggest earners. Versions are summed
 * under their parent (Aave V2/V3/V4 → Aave) because that is one token. A protocol
 * needs $100k over the last 30 days to be listed, so a jump from $50 to $500 never
 * ranks; one that earned under $10k the month before has no 30-day percent at all.
 */
export async function revenueGrowth(kind: "revenue" | "holders") {
  const dataType = kind === "holders" ? "dailyHoldersRevenue" : "dailyRevenue";
  const o = await fetchJson<{ protocols?: RevenueRow[] }>(
    `${LLAMA}/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=${dataType}`,
  );
  const groups = new Map<string, { key: string; name: string; category: string; d30: number; p30: number; d7: number; p7: number }>();
  for (const p of o.protocols ?? []) {
    if (p.protocolType === "chain") continue;
    const key = p.parentProtocol ?? p.name;
    const g = groups.get(key) ?? {
      key,
      name: p.parentProtocol ? (p.linkedProtocols?.[0] ?? p.name) : p.name,
      category: p.category ?? "",
      d30: 0, p30: 0, d7: 0, p7: 0,
    };
    g.d30 += p.total30d ?? 0;
    g.p30 += p.total60dto30d ?? 0;
    g.d7 += p.total7d ?? 0;
    g.p7 += p.total14dto7d ?? 0;
    groups.set(key, g);
  }
  return [...groups.values()]
    .sort((a, b) => b.d30 - a.d30)
    .slice(20)
    .filter((g) => g.d30 >= 100_000)
    .map((g) => ({
      key: g.key,
      name: g.name,
      category: g.category,
      rev30d: g.d30,
      growth30d: growth(g.d30, g.p30, 10_000),
      growth7d: growth(g.d7, g.p7, 2_500),
    }));
}
