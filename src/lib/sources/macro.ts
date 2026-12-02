import { cached, fetchJson } from "@/lib/http";

// ---------------------------------------------------------------- BLS (CPI)

export type BlsPoint = { t: number; label: string; value: number; yoy: number | null; mom: number | null };

const BLS_SERIES: Record<string, string> = {
  cpi: "CUUR0000SA0",        // CPI-U, all items, NSA
  coreCpi: "CUUR0000SA0L1E", // CPI-U less food & energy
  unemployment: "LNS14000000",
  payrolls: "CES0000000001",
};

/**
 * FRED's CSV host is unreachable from many networks and its JSON API needs a key,
 * so BLS's keyless public API is the default. It allows only 25 requests/day, so the
 * series is cached here for six hours: the brief re-runs every five minutes and would
 * otherwise spend the day's allowance in about two hours.
 */
export function blsSeries(kind: keyof typeof BLS_SERIES): Promise<BlsPoint[]> {
  return cached(`bls:${kind}`, 6 * 3600, () => blsFetch(BLS_SERIES[kind]));
}

async function blsFetch(id: string): Promise<BlsPoint[]> {
  const year = new Date().getFullYear();
  const res = await fetchJson<{
    status: string;
    Results?: { series: { data: { year: string; period: string; periodName: string; value: string }[] }[] };
  }>("https://api.bls.gov/publicAPI/v1/timeseries/data/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seriesid: [id], startyear: String(year - 4), endyear: String(year) }),
  });

  if (res.status !== "REQUEST_SUCCEEDED") throw new Error(`BLS: ${res.status}`);
  return blsPoints(res.Results?.series?.[0]?.data ?? []);
}

/**
 * BLS marks a month it never published with "-" (October 2025, the shutdown), so a
 * month whose value is not a number is dropped rather than carried as NaN, and each
 * change is taken against the calendar month it names, found by date, never by row
 * position: a gap leaves that change null instead of comparing the wrong months.
 */
export function blsPoints(data: { year: string; period: string; periodName: string; value: string }[]): BlsPoint[] {
  const raw = data
    .filter((d) => d.period.startsWith("M") && d.period !== "M13")
    .map((d) => ({
      y: Number(d.year),
      m: Number(d.period.slice(1)) - 1,
      label: `${d.periodName.slice(0, 3)} ${d.year}`,
      value: parseFloat(d.value),
    }))
    .filter((d) => Number.isFinite(d.value))
    .map((d) => ({ ...d, t: Date.UTC(d.y, d.m, 1) }))
    .sort((a, b) => a.t - b.t);

  const byT = new Map(raw.map((p) => [p.t, p.value]));
  const change = (p: (typeof raw)[number], monthsBack: number) => {
    const old = byT.get(Date.UTC(p.y, p.m - monthsBack, 1));
    return old ? ((p.value - old) / old) * 100 : null;
  };

  return raw.map((p) => ({ t: p.t, label: p.label, value: p.value, mom: change(p, 1), yoy: change(p, 12) }));
}
