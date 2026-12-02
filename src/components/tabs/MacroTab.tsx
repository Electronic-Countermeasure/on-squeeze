"use client";

import { useState } from "react";
import clsx from "clsx";
import { Card, ErrorState, Skeleton, Stat, Timeframe } from "@/components/ui/Card";
import { AreaSeries, Sparkline } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { pct, toneClass } from "@/lib/format";

type Instrument = {
  symbol: string;
  label: string;
  note: string;
  price: number;
  changePct: number;
  rangeChangePct: number;
  series: { t: number; c: number }[];
  missing: boolean;
};

type Macro = Record<"fx" | "rates" | "risk" | "commodities", Instrument[]>;

type Cpi = {
  cpi: { t: number; label: string; value: number; yoy: number | null; mom: number | null }[];
  core: { label: string; yoy: number | null }[];
  headline: { label: string; yoy: number | null; mom: number | null; accelerating: boolean | null } | null;
  coreHeadline: { label: string; yoy: number | null } | null;
  unemploymentHeadline: { label: string; value: number } | null;
};

const RANGES = ["1mo", "6mo", "1y", "5y"] as const;

const GROUP_INFO: Record<keyof Macro, { title: string; info: React.ReactNode }> = {
  fx: {
    title: "Currencies",
    info: (
      <>
        <p>
          <strong className="text-[var(--text)]">USD/JPY</strong> is the one to watch. Japan kept interest
          rates near zero for decades, so investors borrow yen cheaply and buy higher-yielding assets
          elsewhere — the &quot;yen carry trade&quot;. A rising number means a weaker yen, which is
          risk-supportive.
        </p>
        <p>
          When the yen strengthens sharply (this number falling fast), those borrowed positions become more
          expensive to hold and get unwound all at once. That forces selling across everything — including
          crypto. August 2024 was the textbook example.
        </p>
        <p>
          <strong className="text-[var(--text)]">DXY</strong> measures the dollar against a basket of
          currencies. A rising dollar drains global liquidity and generally pressures crypto.
        </p>
      </>
    ),
  },
  rates: {
    title: "Interest rates",
    info: (
      <>
        <p>
          US Treasury yields are the price of risk-free money and the discount rate applied to every other
          asset. When you can earn 5% risk-free, speculative assets have to compete with that.
        </p>
        <p>
          <strong className="text-[var(--text)]">Rising long-end yields</strong> (10Y, 30Y) tighten financial
          conditions and typically pressure crypto. The <strong className="text-[var(--text)]">13-week bill</strong>{" "}
          tracks the Fed&apos;s policy rate closely — it falling means the market expects cuts, which is a
          liquidity tailwind.
        </p>
        <p className="text-[var(--faint)]">
          When the short rate exceeds the long rate (an inverted curve), the market is pricing a slowdown.
        </p>
      </>
    ),
  },
  risk: {
    title: "Risk appetite",
    info: (
      <>
        <p>
          These gauge how willing investors are to hold risky assets. Crypto is the highest-beta risk asset
          there is, so it amplifies whatever these are doing.
        </p>
        <p>
          <strong className="text-[var(--text)]">VIX</strong> below 15 is complacency, above 25 is stress.
          The <strong className="text-[var(--text)]">Nikkei</strong> is included because it is the most direct
          read on the yen carry trade — sharp Nikkei drops usually accompany carry unwinds.
        </p>
      </>
    ),
  },
  commodities: {
    title: "Commodities",
    info: (
      <>
        <p>
          <strong className="text-[var(--text)]">Gold</strong> is the original hard-money hedge and crypto&apos;s
          closest macro cousin. Gold rallying strongly while bitcoin lags often signals that debasement fears
          are real but crypto is being treated as a risk asset rather than a store of value that week.
        </p>
        <p>
          <strong className="text-[var(--text)]">Oil</strong> feeds directly into inflation, which feeds into
          Fed policy. <strong className="text-[var(--text)]">Copper</strong> is the classic proxy for global
          industrial demand.
        </p>
      </>
    ),
  },
};

function InstrumentGrid({ items, onSelect, selected }: { items: Instrument[]; onSelect: (s: string) => void; selected: string }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((q) => (
        <button
          key={q.symbol}
          type="button"
          onClick={() => onSelect(q.symbol)}
          disabled={q.missing}
          title={q.note || undefined}
          className={clsx(
            "rounded-lg border p-2.5 text-left transition-colors disabled:opacity-40",
            selected === q.symbol ? "border-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--border-strong)]",
          )}
        >
          <div className="truncate text-[10.5px] font-medium uppercase tracking-wider text-[var(--faint)]">
            {q.label}
          </div>
          <div className="tnum mt-0.5 text-[14px] font-semibold text-[var(--text)]">
            {q.missing ? "—" : q.price.toLocaleString("en-US", { maximumFractionDigits: 2 })}
          </div>
          <div className={clsx("tnum text-[11px]", toneClass(q.changePct))}>{q.missing ? "" : pct(q.changePct, 2)}</div>
          {!q.missing && (
            <div className="mt-1">
              <Sparkline data={q.series.slice(-45).map((s) => s.c)} height={16} />
            </div>
          )}
        </button>
      ))}
    </div>
  );
}

export function MacroTab() {
  const [range, setRange] = useState<(typeof RANGES)[number]>("6mo");
  const [focus, setFocus] = useState("JPY=X");
  const macro = useApi<Macro>(`/api/macro/overview?range=${range}`, 600_000);
  const cpi = useApi<Cpi>("/api/macro/cpi", 3_600_000);

  const all = Object.values(macro.data ?? {}).flat();
  const focused = all.find((q) => q.symbol === focus) ?? all[0];

  if (macro.error && !macro.data) return <ErrorState message={macro.error} onRetry={macro.refresh} />;

  const cpiSeries = (cpi.data?.cpi ?? []).filter((p) => p.yoy != null).map((p) => ({ t: p.t, v: p.yoy! }));

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title={focused ? focused.label : "Instrument"}
          subtitle={focused?.note || "Select any instrument below"}
          actions={<Timeframe value={range} options={RANGES} onChange={setRange} />}
          info={
            <>
              <p>
                Macro sets the tide that crypto swims in. Liquidity conditions — the dollar, interest rates,
                and the yen carry trade — explain far more of crypto&apos;s medium-term direction than
                crypto-native news does.
              </p>
              <p>Click any tile below to chart it here.</p>
            </>
          }
        >
          {macro.isLoading && <Skeleton className="h-[280px] w-full" />}
          {focused && !focused.missing && (
            <>
              <div className="mb-3 grid grid-cols-3 gap-3">
                <Stat label="Last" value={focused.price.toLocaleString("en-US", { maximumFractionDigits: 3 })} />
                <Stat label="1 day" value={<span className={toneClass(focused.changePct)}>{pct(focused.changePct, 2)}</span>} />
                <Stat label={range} value={<span className={toneClass(focused.rangeChangePct)}>{pct(focused.rangeChangePct, 1)}</span>} />
              </div>
              <AreaSeries
                data={focused.series as unknown as Record<string, number>[]}
                dataKey="c"
                height={230}
                format={(v) => v.toFixed(2)}
              />
            </>
          )}
        </Card>

        <Card
          title="US inflation (CPI)"
          subtitle={cpi.data?.headline ? `Latest print: ${cpi.data.headline.label}` : "Bureau of Labor Statistics"}
          info={
            <>
              <p>
                CPI measures how fast consumer prices are rising. It is the single most important scheduled
                data release for risk assets, because it drives what the Federal Reserve does with interest
                rates.
              </p>
              <p>
                <strong className="text-[var(--text)]">Hot CPI</strong> (above expectations) means the Fed
                stays restrictive for longer — less liquidity, and crypto typically sells off on the print.{" "}
                <strong className="text-[var(--text)]">Cool CPI</strong> opens the door to rate cuts, which is
                a liquidity tailwind.
              </p>
              <p className="text-[var(--faint)]">
                The year-over-year rate is what gets quoted. The Fed targets 2%. Watch whether the trend is
                accelerating or decelerating rather than any single month. Source: BLS public API, updated
                monthly. BLS published nothing for October 2025 (the US government shutdown), so any change
                measured against that month shows a dash.
              </p>
            </>
          }
        >
          {cpi.isLoading && <Skeleton className="h-[280px] w-full" />}
          {cpi.error && !cpi.data && <ErrorState message={cpi.error} onRetry={cpi.refresh} />}
          {cpi.data?.headline && (
            <>
              <div className="mb-3 grid grid-cols-3 gap-3">
                <Stat
                  label="Headline YoY"
                  value={
                    <span className={(cpi.data.headline.yoy ?? 0) > 3 ? "text-[var(--neg)]" : "text-[var(--text)]"}>
                      {cpi.data.headline.yoy != null ? `${cpi.data.headline.yoy.toFixed(1)}%` : "—"}
                    </span>
                  }
                />
                <Stat label="Core YoY" value={cpi.data.coreHeadline?.yoy != null ? `${cpi.data.coreHeadline.yoy.toFixed(1)}%` : "—"} />
                <Stat label="Unemployment" value={cpi.data.unemploymentHeadline ? `${cpi.data.unemploymentHeadline.value.toFixed(1)}%` : "—"} />
              </div>
              {cpi.data.headline.accelerating != null && (
                <div
                  className={clsx(
                    "mb-3 rounded-md px-2.5 py-1.5 text-[11.5px]",
                    cpi.data.headline.accelerating
                      ? "bg-[var(--neg-soft)] text-[var(--neg)]"
                      : "bg-[var(--pos-soft)] text-[var(--pos)]",
                  )}
                >
                  {cpi.data.headline.accelerating
                    ? "Inflation accelerated versus the prior month — hawkish for policy."
                    : "Inflation decelerated versus the prior month — dovish for policy."}
                </div>
              )}
              <AreaSeries data={cpiSeries} dataKey="v" height={150} format={(v) => `${v.toFixed(1)}%`} referenceY={2} />
            </>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(Object.keys(GROUP_INFO) as (keyof Macro)[]).map((key) => (
          <Card key={key} title={GROUP_INFO[key].title} info={GROUP_INFO[key].info}>
            {macro.isLoading ? (
              <Skeleton className="h-[170px] w-full" />
            ) : (
              <InstrumentGrid items={macro.data?.[key] ?? []} onSelect={setFocus} selected={focus} />
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
