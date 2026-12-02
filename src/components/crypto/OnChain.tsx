"use client";

import { useState } from "react";
import { Card, ErrorState, Skeleton, Stat, Timeframe } from "@/components/ui/Card";
import { AreaSeries } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { readFees, readTvl } from "@/lib/reads";
import { pct, toneClass, usd } from "@/lib/format";

// ------------------------------------------------------------------ TVL

type Tvl = {
  series: { t: number; v: number }[];
  stables: { t: number; v: number }[];
  chains: { name: string; tvl: number; change1d: number; change7d: number }[];
  current: number;
  change24h: number;
  change7d: number;
  change30d: number;
};

const RANGES = ["30d", "90d", "180d", "1y", "all"] as const;

export function TvlCard() {
  const [range, setRange] = useState<(typeof RANGES)[number]>("1y");
  const [layer, setLayer] = useState<"tvl" | "stables">("tvl");
  const { data, error, isLoading, refresh } = useApi<Tvl>(`/api/defi/tvl?range=${range}`, 600_000);

  const series = layer === "tvl" ? data?.series : data?.stables;

  return (
    <Card
      read={data ? readTvl(data, layer) : null}
      title="On-chain TVL"
      subtitle="Total value locked across all DeFi protocols · DefiLlama"
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={layer} options={["tvl", "stables"] as const} onChange={setLayer} />
          <Timeframe value={range} options={RANGES} onChange={setRange} />
        </div>
      }
      info={
        <>
          <p>
            TVL is the total dollar value of crypto deposited into DeFi protocols — lending markets, exchanges,
            staking, and so on. It is the closest thing to a measure of how much capital is actually being put
            to work on-chain rather than sitting idle.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> TVL rises both when people deposit
            more and when the price of what they deposited goes up, so compare it against price. TVL climbing
            faster than prices means genuine new capital arriving.
          </p>
          <p className="text-[var(--faint)]">
            Switch to <strong>stables</strong> for total stablecoin supply — dry powder waiting to be deployed.
            Rising stablecoin supply is one of the cleaner bullish liquidity signals.
          </p>
        </>
      }
      note={
        data?.chains?.length ? (
          <span>
            Top chains: {data.chains.slice(0, 5).map((c) => `${c.name} ${usd(c.tvl, 1)}`).join(" · ")}
          </span>
        ) : null
      }
    >
      {isLoading && <Skeleton className="h-[250px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-4 gap-3">
            <Stat label={layer === "tvl" ? "Total TVL" : "Stablecoin supply"} value={usd(series?.at(-1)?.v ?? 0)} />
            <Stat label="24h" value={<span className={toneClass(data.change24h)}>{pct(data.change24h, 1)}</span>} />
            <Stat label="7d" value={<span className={toneClass(data.change7d)}>{pct(data.change7d, 1)}</span>} />
            <Stat label="30d" value={<span className={toneClass(data.change30d)}>{pct(data.change30d, 1)}</span>} />
          </div>
          <AreaSeries data={series ?? []} dataKey="v" height={190} format={(v) => usd(v, 0)} />
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Fees

type Fees = {
  chart: { t: number; v: number }[];
  total24h: number;
  total7d: number;
  change1d: number;
  change30d: number;
  top: { name: string; value: number; change1d: number }[];
};

export function FeesCard() {
  const [range, setRange] = useState<(typeof RANGES)[number]>("90d");
  const { data, error, isLoading, refresh } = useApi<Fees>(`/api/defi/fees?range=${range}`, 600_000);

  return (
    <Card
      read={data ? readFees(data) : null}
      title="Total fees paid to protocols"
      subtitle="All chains, all protocols · DefiLlama"
      actions={<Timeframe value={range} options={RANGES} onChange={setRange} />}
      info={
        <>
          <p>
            The total amount users actually paid to use crypto protocols — swap fees, borrowing costs, gas,
            trading fees. Unlike TVL or market cap, this is cash that changed hands.
          </p>
          <p>
            <strong className="text-[var(--text)]">Why it matters:</strong> it is the industry&apos;s revenue
            line. Prices can rally on narrative alone, but fees only rise when people are genuinely
            transacting. Fees making new highs while prices lag is a strong sign of real underlying demand;
            prices rising while fees fall is a warning that the move is speculative.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[250px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-4 gap-3">
            <Stat label="24h fees" value={usd(data.total24h)} />
            <Stat label="7d fees" value={usd(data.total7d)} />
            <Stat label="24h chg" value={<span className={toneClass(data.change1d)}>{pct(data.change1d, 1)}</span>} />
            <Stat label="30d trend" value={<span className={toneClass(data.change30d)}>{pct(data.change30d, 1)}</span>} />
          </div>
          <AreaSeries data={data.chart} dataKey="v" height={160} format={(v) => usd(v, 0)} />
          {data.top.length > 0 && (
            <div className="mt-3 border-t border-[var(--border)] pt-3">
              <h4 className="mb-2 text-[10.5px] font-medium uppercase tracking-wider text-[var(--faint)]">
                Top earners (24h)
              </h4>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                {data.top.slice(0, 9).map((p) => (
                  <div key={p.name} className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="truncate text-[var(--muted)]">{p.name}</span>
                    <span className="tnum shrink-0 text-[var(--text)]">{usd(p.value, 1)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Rising revenue

type Rising = {
  kind: "revenue" | "holders";
  rows: { key: string; name: string; category: string; rev30d: number; growth30d: number | null; growth7d: number | null }[];
};

export function RisingRevenueCard() {
  const [kind, setKind] = useState<"revenue" | "holders">("revenue");
  const [sort, setSort] = useState<"30d" | "7d">("30d");
  const res = useApi<Rising>(`/api/defi/revenue-growth?kind=${kind}`, 600_000);
  // useApi keeps the previous kind's rows while the new one loads; never show them under the new labels.
  const data = res.data?.kind === kind ? res.data : undefined;
  const { error, refresh } = res;
  const isLoading = !data && !error;

  const key = sort === "30d" ? "growth30d" : "growth7d";
  // No percent sorts last: either new this month or too small last week to compare against.
  const rows = [...(data?.rows ?? [])]
    .sort((a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity))
    .slice(0, 25);

  const cell = (g: number | null, empty: string) =>
    g == null ? <span className="text-[var(--faint)]">{empty}</span> : <span className={toneClass(g)}>{pct(g, 0)}</span>;

  return (
    <Card
      title="Rising revenue"
      subtitle={`${kind === "holders" ? "Revenue paid to token holders" : "Revenue protocols keep"} · outside the top 20 · DefiLlama`}
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={kind} options={["revenue", "holders"] as const} onChange={setKind} />
          <Timeframe value={sort} options={["30d", "7d"] as const} onChange={setSort} />
        </div>
      }
      info={
        <>
          <p>
            Protocols whose earnings are growing fastest, leaving out the 20 biggest earners so the list shows
            names that are not yet the consensus. Each row compares the last 30 days with the 30 before, and the
            last 7 days with the 7 before. Versions of one protocol are added together (Aave V2, V3 and V4 count
            as Aave), since they share one token.
          </p>
          <p>
            <strong className="text-[var(--text)]">revenue</strong> is what the protocol keeps after paying its
            users. <strong className="text-[var(--text)]">holders</strong> is the part that actually reaches
            token holders through buybacks, burns or staking payouts. Fewer protocols report it.
          </p>
          <p className="text-[var(--faint)]">
            Measured, not modelled: figures as reported to DefiLlama. A protocol needs $100k over the last 30
            days to be listed. <strong>new</strong> means it earned under $10k the month before, so a percent
            would be meaningless. One big week can make a protocol look like it&apos;s taking off, so check both
            columns. A protocol is not always a tradable token.
          </p>
        </>
      }
      bodyClassName="p-0"
    >
      {isLoading && <Skeleton className="m-4 h-[300px]" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full border-collapse text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-[var(--panel)]">
              <tr className="border-b border-[var(--border)] text-[var(--faint)]">
                <th className="px-3 py-2 text-left font-medium">Protocol</th>
                <th className="px-2 py-2 text-left font-medium">Type</th>
                <th className="px-2 py-2 text-right font-medium">30d {kind === "holders" ? "to holders" : "revenue"}</th>
                <th className="px-2 py-2 text-right font-medium">7d growth</th>
                <th className="px-3 py-2 text-right font-medium">30d growth</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--panel-alt)]">
                  <td className="px-3 py-1.5 font-medium text-[var(--text)]">{r.name}</td>
                  <td className="px-2 py-1.5 text-[var(--muted)]">{r.category}</td>
                  <td className="tnum px-2 py-1.5 text-right text-[var(--text)]">{usd(r.rev30d, 1)}</td>
                  <td className="tnum px-2 py-1.5 text-right">{cell(r.growth7d, "—")}</td>
                  <td className="tnum px-3 py-1.5 text-right">{cell(r.growth30d, "new")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
