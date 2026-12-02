"use client";

import { useState } from "react";
import clsx from "clsx";
import { Card, ErrorState, Skeleton, Stat, Timeframe } from "@/components/ui/Card";
import { AreaSeries, SignedBars, Sparkline } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { pct, toneClass } from "@/lib/format";

type Quote = {
  symbol: string;
  label: string;
  price: number;
  changePct: number;
  change1m: number;
  rangeChangePct: number;
  series: { t: number; c: number }[];
  missing: boolean;
};

type Stocks = {
  indices: Quote[];
  sectors: Quote[];
  cryptoEquities: Quote[];
  breadth: { advancing: number; declining: number };
};

const RANGES = ["1mo", "6mo", "1y", "5y"] as const;

export function StocksTab() {
  const [range, setRange] = useState<(typeof RANGES)[number]>("6mo");
  const { data, error, isLoading, refresh } = useApi<Stocks>(`/api/stocks/overview?range=${range}`, 600_000);
  const [focus, setFocus] = useState("SPY");

  const all = [...(data?.indices ?? []), ...(data?.cryptoEquities ?? [])];
  const focused = all.find((q) => q.symbol === focus) ?? all[0];

  if (error && !data) return <ErrorState message={error} onRetry={refresh} />;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {isLoading
          ? [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[86px] w-full rounded-xl" />)
          : (data?.indices ?? []).map((q) => (
              <button
                key={q.symbol}
                type="button"
                onClick={() => setFocus(q.symbol)}
                className={clsx(
                  "rounded-xl border bg-[var(--panel)] p-3 text-left transition-colors",
                  focus === q.symbol ? "border-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--border-strong)]",
                )}
              >
                <div className="truncate text-[10.5px] font-medium uppercase tracking-wider text-[var(--faint)]">
                  {q.label}
                </div>
                <div className="tnum mt-1 text-[16px] font-semibold text-[var(--text)]">
                  {q.price.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                </div>
                <div className={clsx("tnum text-[11.5px]", toneClass(q.changePct))}>{pct(q.changePct, 2)}</div>
                <div className="mt-1.5">
                  <Sparkline data={q.series.slice(-60).map((s) => s.c)} height={18} />
                </div>
              </button>
            ))}
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title={focused ? focused.label : "Index"}
          subtitle="Click any index or crypto equity above to change this chart"
          actions={<Timeframe value={range} options={RANGES} onChange={setRange} />}
          info={
            <>
              <p>
                Equity indices set the risk backdrop that crypto trades against. When stocks sell off hard,
                crypto almost always follows — correlations converge toward 1 in stress.
              </p>
              <p>
                <strong className="text-[var(--text)]">VIX</strong> is the fear gauge: below 15 is complacent,
                above 25 signals genuine stress. Sustained low VIX supports risk assets; spikes mark
                deleveraging events that hit crypto hardest.
              </p>
            </>
          }
        >
          {isLoading && <Skeleton className="h-[300px] w-full" />}
          {focused && (
            <>
              <div className="mb-3 grid grid-cols-3 gap-3">
                <Stat label="Last" value={focused.price.toLocaleString("en-US", { maximumFractionDigits: 2 })} />
                <Stat label="1 day" value={<span className={toneClass(focused.changePct)}>{pct(focused.changePct, 2)}</span>} />
                <Stat label={range} value={<span className={toneClass(focused.rangeChangePct)}>{pct(focused.rangeChangePct, 1)}</span>} />
              </div>
              <AreaSeries
                data={focused.series as unknown as Record<string, number>[]}
                dataKey="c"
                height={250}
                format={(v) => v.toFixed(0)}
              />
            </>
          )}
        </Card>

        <Card
          title="Sector performance"
          subtitle={data ? `${data.breadth.advancing} up · ${data.breadth.declining} down today` : "S&P sector ETFs"}
          info={
            <>
              <p>
                The eleven S&amp;P 500 sectors, tracked through their SPDR ETFs. Which sectors lead tells you
                what regime the market thinks it is in.
              </p>
              <p>
                <strong className="text-[var(--text)]">Technology and Communication Services</strong> leading
                means risk appetite is on, which historically correlates with crypto strength.{" "}
                <strong className="text-[var(--text)]">Utilities and Staples</strong> leading means investors
                are hiding in defensives — usually a poor backdrop for crypto.
              </p>
            </>
          }
        >
          {isLoading && <Skeleton className="h-[300px] w-full" />}
          {data && (
            <SignedBars
              data={data.sectors.map((s) => ({ name: s.label, change: s.changePct }))}
              xKey="name"
              dataKey="change"
              height={300}
              horizontal
              format={(v) => `${v.toFixed(2)}%`}
            />
          )}
        </Card>
      </div>

      <Card
        title="Crypto-linked equities"
        subtitle="Exchanges, miners and treasury companies"
        info={
          <>
            <p>
              These stocks are levered bets on crypto: exchanges (COIN, HOOD), miners (MARA, RIOT, CLSK, CIFR,
              WULF) and treasury companies (MSTR).
            </p>
            <p>
              <strong className="text-[var(--text)]">Why watch them:</strong> they trade during US market hours
              when crypto trades continuously, so they often front-run or confirm moves. Miners are the most
              levered — they typically amplify BTC&apos;s move by two to three times in either direction. When
              these names diverge sharply from BTC, equity-market forces are driving them rather than crypto.
            </p>
          </>
        }
      >
        {isLoading && <Skeleton className="h-[180px] w-full" />}
        {data && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {data.cryptoEquities.map((q) => (
              <button
                key={q.symbol}
                type="button"
                onClick={() => setFocus(q.symbol)}
                className={clsx(
                  "rounded-lg border p-2.5 text-left transition-colors",
                  focus === q.symbol ? "border-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--border-strong)]",
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[var(--text)]">{q.symbol}</span>
                  <span className={clsx("tnum text-[11px]", toneClass(q.changePct))}>{pct(q.changePct, 1)}</span>
                </div>
                <div className="tnum mt-0.5 text-[12px] text-[var(--muted)]">${q.price.toFixed(2)}</div>
                <div className="mt-1">
                  <Sparkline data={q.series.slice(-40).map((s) => s.c)} height={16} />
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
