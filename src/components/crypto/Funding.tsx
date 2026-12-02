"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { Card, ErrorState, Skeleton, Stat, Timeframe } from "@/components/ui/Card";
import { useApi } from "@/lib/useApi";
import { readFundingExtremes, readFundingHeatmap } from "@/lib/reads";
import { countdown, pct, price, toneClass, usd } from "@/lib/format";
import { LONG_STOPS, PLOT, SHORT_STOPS, gradient, rampAt } from "@/components/crypto/LiquidationHeatmap";

type Asset = {
  base: string;
  apr: number;
  price: number;
  change24hPct: number;
  volUsd24h: number;
  oiUsd: number;
  nextFundingTime: number | null;
  venues: Record<string, { apr: number; rate: number }>;
};

type Funding = {
  assets: Asset[];
  stats: { count: number; avgApr: number; positive: number; negative: number };
};

const VENUES = ["binance", "bybit", "okx"] as const;

/**
 * The liquidation map's own ink, on its own dark ground in both themes: red for longs
 * paying (the crowded, squeezable side), teal for shorts paying. Taken from that file,
 * never re-typed. Here the colour means "crowded", not a side: on the map red is trapped
 * shorts, and the owner chose red for longs paying, so the sides flip. The square root
 * lifts the small rates most coins pay; without it everything under ~20% sank into black.
 */
const HOT = SHORT_STOPS;
const COLD = LONG_STOPS;
const INK = "rgba(255,255,255,0.9)";
const DIM = "rgba(255,255,255,0.55)";

function aprColor(apr: number): { bg: string; fg: string } {
  if (Math.abs(apr) < 2) return { bg: "transparent", fg: DIM };
  const a = Math.sqrt(Math.min(1, Math.abs(apr) / 80));
  const hot = apr > 0;
  // Flip to dark text where it out-contrasts white: about 42% APR on red, 23% on teal.
  return { bg: rampAt(hot ? HOT : COLD, a), fg: a > (hot ? 0.73 : 0.54) ? PLOT.bg : INK };
}

const INFO = (
  <>
    <p>
      Perpetual futures have no expiry, so exchanges use a funding payment every 8 hours to keep the contract
      price tied to spot. If more people are long, longs pay shorts — and vice versa.
    </p>
    <p>
      <strong className="text-[var(--text)]">How to read it:</strong> shown as annualised percent (APR) so
      you can compare it to any other yield. High positive funding means the crowd is aggressively long and
      paying dearly to stay there — crowded, and prone to long squeezes. Negative funding means shorts are
      paying, which often marks capitulation lows.
    </p>
    <p className="text-[var(--faint)]">
      Roughly: above +30% APR is hot, above +100% is extreme. Blended across Binance, Bybit and OKX, weighted
      by each venue&apos;s open interest.
    </p>
  </>
);

export function FundingHeatmapCard() {
  const { data, error, isLoading, refresh } = useApi<Funding>("/api/crypto/funding", 60_000);
  const [count, setCount] = useState<"30" | "60" | "80">("30");

  const assets = (data?.assets ?? []).slice(0, Number(count));

  return (
    <Card
      read={data ? readFundingHeatmap(data) : null}
      title="Funding APR heatmap"
      subtitle={
        data
          ? `${data.stats.positive} paying longs · ${data.stats.negative} paying shorts · avg ${data.stats.avgApr.toFixed(1)}% APR`
          : "Annualised funding by venue"
      }
      actions={<Timeframe value={count} options={["30", "60", "80"] as const} onChange={setCount} />}
      info={INFO}
      bodyClassName="p-0"
      note={
        <span className="flex flex-wrap items-center gap-2">
          {[
            { label: "longs paying", stops: HOT },
            { label: "shorts paying", stops: COLD },
          ].map((r) => (
            <span key={r.label} className="flex items-center gap-1.5">
              <span>{r.label}</span>
              <span
                className="inline-block h-2 w-20 rounded-sm border border-[var(--border)]"
                style={{ backgroundColor: PLOT.bg, backgroundImage: gradient(r.stops) }}
              />
            </span>
          ))}
          <span>brighter = more expensive to hold, full at ±80% APR</span>
        </span>
      }
    >
      {isLoading && <Skeleton className="m-4 h-[300px]" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <div className="max-h-[420px] overflow-auto" style={{ backgroundColor: PLOT.bg, color: INK }}>
          <table className="w-full border-separate border-spacing-x-0 border-spacing-y-[3px] px-2 text-[11.5px]">
            <thead className="sticky top-0 z-10" style={{ backgroundColor: PLOT.bg }}>
              <tr className="text-[10px] uppercase tracking-wider" style={{ color: DIM }}>
                <th className="px-2 py-2 text-left font-medium">Asset</th>
                <th className="px-2 py-2 text-right font-medium">Price</th>
                <th className="px-2 py-2 text-right font-medium">24h</th>
                {VENUES.map((v) => (
                  <th key={v} className="w-[13%] px-0.5 py-2 text-center font-medium">
                    {v}
                  </th>
                ))}
                <th className="w-[13%] px-0.5 py-2 text-center font-medium">Blended</th>
                <th className="px-2 py-2 text-right font-medium">OI</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => {
                const tile = (apr: number, title: string, bold = false) => {
                  const c = aprColor(apr);
                  return (
                    <div
                      className={clsx("tnum rounded-[3px] py-1 text-center text-[11px]", bold ? "font-semibold" : "font-medium")}
                      style={{ background: c.bg, color: c.fg }}
                      title={title}
                    >
                      {apr.toFixed(1)}
                    </div>
                  );
                };
                return (
                  <tr key={a.base} className="hover:bg-white/[0.04]">
                    <td className="px-2 py-0.5 font-medium">{a.base}</td>
                    <td className="tnum px-2 py-0.5 text-right" style={{ color: DIM }}>{price(a.price)}</td>
                    <td className="tnum px-2 py-0.5 text-right" style={{ color: a.change24hPct >= 0 ? PLOT.up : PLOT.down }}>
                      {pct(a.change24hPct, 1)}
                    </td>
                    {VENUES.map((v) => {
                      const cell = a.venues[v];
                      return (
                        <td key={v} className="px-0.5 py-0">
                          {cell ? (
                            tile(cell.apr, `${v}: ${cell.apr.toFixed(1)}% APR (${(cell.rate * 100).toFixed(4)}% per 8h)`)
                          ) : (
                            <div className="text-center" style={{ color: DIM }}>—</div>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-0 pl-2 pr-0.5">{tile(a.apr, `Blended: ${a.apr.toFixed(1)}% APR`, true)}</td>
                    <td className="tnum px-2 py-0.5 text-right" style={{ color: DIM }}>{usd(a.oiUsd, 1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function FundingExtremesCard() {
  const { data, error, isLoading, refresh } = useApi<Funding>("/api/crypto/funding", 60_000);

  const { hottest, coldest, majors } = useMemo(() => {
    const liquid = (data?.assets ?? []).filter((a) => a.volUsd24h > 20e6);
    return {
      hottest: [...liquid].sort((a, b) => b.apr - a.apr).slice(0, 6),
      coldest: [...liquid].sort((a, b) => a.apr - b.apr).slice(0, 6),
      majors: (data?.assets ?? []).filter((a) => ["BTC", "ETH", "SOL"].includes(a.base)),
    };
  }, [data]);

  const next = majors[0]?.nextFundingTime ?? null;

  return (
    <Card
      read={data ? readFundingExtremes(data) : null}
      title="Funding rate extremes"
      subtitle={next ? `Next settlement in ${countdown(next)}` : "Most crowded positioning"}
      info={INFO}
      infoTitle="Funding rate"
    >
      {isLoading && <Skeleton className="h-[240px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3 border-b border-[var(--border)] pb-3">
            {majors.map((m) => (
              <Stat
                key={m.base}
                label={`${m.base} funding`}
                value={<span className={toneClass(m.apr)}>{m.apr.toFixed(1)}%</span>}
                delta={<span className="text-[var(--faint)]">APR</span>}
              />
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <h4 className="mb-2 text-[10.5px] font-medium uppercase tracking-wider text-[var(--accent)]">
                Longs paying most
              </h4>
              <ul className="space-y-1">
                {hottest.map((a) => (
                  <li key={a.base} className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-medium text-[var(--text)]">{a.base}</span>
                    <span className="tnum text-[var(--accent)]">{a.apr.toFixed(1)}%</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mb-2 text-[10.5px] font-medium uppercase tracking-wider text-[#3b82f6]">
                Shorts paying most
              </h4>
              <ul className="space-y-1">
                {coldest.map((a) => (
                  <li key={a.base} className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-medium text-[var(--text)]">{a.base}</span>
                    <span className="tnum text-[#3b82f6]">{a.apr.toFixed(1)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
