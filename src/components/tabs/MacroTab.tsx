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

type FedRange = { label: string; from: number | null; to: number | null; p: number; prev: number | null };
type FedSplit = { lower: number; same: number; higher: number };
type Fed = {
  today: { lower: number; upper: number; source: string; asOf: number } | null;
  meetings: {
    ticker: string;
    date: number;
    ranges: FedRange[];
    /** Null when the meeting is too thinly traded to read. */
    best: FedRange | null;
    vsToday: FedSplit | null;
  }[];
};

// Rounded to the tenth of a point shown, so 0.0099999… is "1.0%" everywhere, and no change reads 0.0, not +0.0.
const tenths = (p: number) => Math.round(p * 1000);
const odds = (p: number) => `${(tenths(p) / 10).toFixed(1)}%`;
const sinceYesterday = (now: number, prev: number | null) => {
  if (prev == null) return "—";
  const d = tenths(now) - tenths(prev);
  return `${d > 0 ? "+" : d < 0 ? "−" : ""}${(Math.abs(d) / 10).toFixed(1)}`;
};
// Decisions land at 2pm New York time, so the day is read there, not on the viewer's clock.
const meetingDay = (t: number, opts: Intl.DateTimeFormatOptions) =>
  new Date(t).toLocaleDateString("en-GB", { ...opts, timeZone: "America/New_York" });
const THIN = "Too thinly traded to read yet";

function moveTag(r: FedRange, upper: number | undefined) {
  if (upper == null || r.from == null || r.to == null || Math.abs(r.to - r.from - 0.25) > 1e-6) return null;
  const d = Math.round((r.to - upper) * 100) / 100;
  return d === 0 ? "hold" : `${d > 0 ? "hike" : "cut"} ${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(2)}`;
}

const HEAD = "text-[10.5px] font-medium uppercase tracking-wider text-[var(--faint)]";

function FedOddsCard() {
  const fed = useApi<Fed>("/api/macro/fed-odds", 300_000);
  const today = fed.data?.today ?? null;
  const next = fed.data?.meetings[0];
  const top = next?.best ?? null;
  // Steps under 1% are mostly the spread between buy and sell offers, not a view.
  const shown = next && top ? next.ranges.filter((r) => tenths(r.p) >= 10 || tenths(r.prev ?? 0) >= 10) : [];
  const hidden = next && shown.length ? next.ranges.filter((r) => !shown.includes(r)).reduce((a, r) => a + r.p, 0) : 0;
  const todayText = today
    ? `${today.lower.toFixed(2)}–${today.upper.toFixed(2)}% (${
        today.source === "Fed decision"
          ? `set at the ${meetingDay(today.asOf, { day: "numeric", month: "short" })} meeting`
          : // The report's date is a bare day, parsed as UTC midnight.
            `New York Fed, ${new Date(today.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`
      })`
    : null;

  return (
    <Card
      title="Fed rate odds"
      subtitle={
        next
          ? `Next decision ${meetingDay(next.date, { weekday: "short", day: "numeric", month: "short" })} · Kalshi prediction market`
          : "Kalshi prediction market"
      }
      info={
        <>
          <p>
            The odds traders give for where the Federal Reserve sets its interest rate at each upcoming meeting — the
            question CME&apos;s FedWatch tool answers.
          </p>
          <p>
            <strong className="text-[var(--text)]">Source: Kalshi</strong>, a regulated US prediction market where people
            bet real money on the Fed&apos;s rate. A price of 97¢ means the market puts that outcome at about 97%. These
            are Kalshi&apos;s odds, not CME&apos;s: FedWatch works its numbers out from interest-rate futures, and CME
            blocks automated access. Both price the same question, but they are different markets and can differ.
          </p>
          <p>
            Kalshi asks &quot;will the top of the range be above X%?&quot; at each quarter-point step; the gap between
            neighbouring prices is the chance of the range between them. Each price is the midpoint between the best offer
            to buy and to sell; where neighbouring steps are priced out of order, they are averaged together.
          </p>
          <p>
            A step whose buy and sell offers are more than 20¢ apart is barely trading, so it is left out and the ranges
            either side of it merge. That is why a later meeting can show a half-point range such as 4.25–4.75%: its odds
            look higher partly because the range is wider. Where too few steps are trading to place the likeliest range,
            the meeting reads &quot;{THIN}&quot;. Meetings further out trade less, so their odds are rougher.
          </p>
          <p>
            A hike tightens money and usually weighs on crypto; a cut does the opposite. A move the market already expects
            matters less than a surprise.
          </p>
          <p className="text-[var(--faint)]">
            Today&apos;s range comes from the New York Fed&apos;s daily rate report, or from the latest Fed decision when
            that is newer (the report runs a day or two behind). &quot;vs yesterday&quot; is the change in percentage
            points since Kalshi&apos;s prices a day ago. Market prices, not a model.
          </p>
        </>
      }
      note={
        !fed.data
          ? undefined
          : todayText
            ? `Today's range: ${todayText}.`
            : "Today's range is not known right now (a decision may be settling), so moves are not labelled."
      }
    >
      {fed.isLoading && <Skeleton className="h-[220px] w-full" />}
      {fed.error && !fed.data && <ErrorState message={fed.error} onRetry={fed.refresh} />}
      {next && fed.data && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="xl:col-span-5">
            <div className={clsx(HEAD, "grid grid-cols-[9rem_1fr_3.75rem_5.5rem] gap-3 pb-1.5")}>
              <span>Target range</span>
              <span />
              <span className="text-right">Odds</span>
              <span className="text-right">vs yesterday</span>
            </div>
            {shown.map((r) => {
              const tag = moveTag(r, today?.upper);
              return (
                <div key={r.label} className="grid grid-cols-[9rem_1fr_3.75rem_5.5rem] items-center gap-3 py-1.5">
                  <div className="min-w-0">
                    <div className="tnum truncate text-[12px] text-[var(--text)]">{r.label}</div>
                    {tag && <div className="text-[10.5px] text-[var(--faint)]">{tag}</div>}
                  </div>
                  <div className="h-2 rounded-full bg-[var(--border)]">
                    <div
                      className={clsx("h-full rounded-full", r.label === top?.label ? "bg-[var(--accent)]" : "bg-[var(--faint)]")}
                      style={{ width: `${r.p * 100}%` }}
                    />
                  </div>
                  <div className="tnum text-right text-[12px] font-semibold text-[var(--text)]">{odds(r.p)}</div>
                  <div className="tnum text-right text-[11px] text-[var(--muted)]">{sinceYesterday(r.p, r.prev)}</div>
                </div>
              );
            })}
            {!top && <p className="py-6 text-center text-[12px] text-[var(--muted)]">{THIN}.</p>}
            {hidden >= 0.0005 && (
              <p className="mt-1.5 text-[10.5px] text-[var(--faint)]">Ranges under 1% not shown ({odds(hidden)} together).</p>
            )}
          </div>

          <div className="xl:col-span-7">
            <table className="w-full text-[12px]">
              <thead>
                <tr className={HEAD}>
                  <th className="pb-1.5 text-left font-medium">Meeting</th>
                  <th className="pb-1.5 text-left font-medium">Most likely range</th>
                  <th className="pb-1.5 text-right font-medium">Odds</th>
                  <th className="pb-1.5 text-right font-medium">vs yesterday</th>
                  <th className="pb-1.5 text-right font-medium">Lower</th>
                  <th className="pb-1.5 text-right font-medium">Same</th>
                  <th className="pb-1.5 text-right font-medium">Higher</th>
                </tr>
              </thead>
              <tbody>
                {fed.data.meetings.map((m) => {
                  const best = m.best;
                  const v = m.vsToday;
                  const day = (
                    <td className="py-1.5 text-[var(--muted)]">
                      {meetingDay(m.date, { day: "numeric", month: "short", year: "numeric" })}
                    </td>
                  );
                  if (!best) {
                    return (
                      <tr key={m.ticker} className="tnum border-t border-[var(--border)]">
                        {day}
                        <td colSpan={6} className="py-1.5 text-[11px] text-[var(--faint)]">
                          {THIN}
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={m.ticker} className="tnum border-t border-[var(--border)]">
                      {day}
                      <td className="py-1.5 text-[var(--text)]">{best.label}</td>
                      <td className="py-1.5 text-right font-semibold text-[var(--accent)]">{odds(best.p)}</td>
                      <td className="py-1.5 text-right text-[11px] text-[var(--muted)]">{sinceYesterday(best.p, best.prev)}</td>
                      <td className="py-1.5 text-right text-[var(--text)]">{v ? odds(v.lower) : "—"}</td>
                      <td className="py-1.5 text-right text-[var(--text)]">{v ? odds(v.same) : "—"}</td>
                      <td className="py-1.5 text-right text-[var(--text)]">{v ? odds(v.higher) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-[10.5px] leading-relaxed text-[var(--faint)]">
              Lower, Same and Higher: the chance the rate after each meeting is below, at or above today&apos;s range.
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}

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
  const [focus, setFocus] = useState("USD/JPY");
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
          {focused?.missing && (
            <ErrorState
              message={`${focused.label} didn't load: ${
                macro.data?.fx.includes(focused) ? "the European Central Bank's rate feed" : "its data feed"
              } is having problems right now. Any tile below that loaded can still be charted.`}
              onRetry={macro.refresh}
            />
          )}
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

      <FedOddsCard />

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
