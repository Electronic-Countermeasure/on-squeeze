"use client";

import { useState } from "react";
import { Card, ErrorState, Skeleton, Stat, Timeframe } from "@/components/ui/Card";
import { CandleSeries, DepthChart, SignedBars } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { readDvol, readGex, readOi, readOiDominance, readOrderBook, readSessionAtr } from "@/lib/reads";
import { ordinal, pct, price, toneClass, usd } from "@/lib/format";

// ------------------------------------------------------------------ DVOL

type Dvol = {
  candles: { t: number; o: number; h: number; l: number; c: number }[];
  current: number;
  change: number;
  high: number;
  low: number;
  percentile: number;
};

const DVOL_RANGES = ["7d", "30d", "90d", "1y"] as const;

export function DvolCard() {
  const [range, setRange] = useState<(typeof DVOL_RANGES)[number]>("90d");
  const [currency, setCurrency] = useState<"BTC" | "ETH">("BTC");
  const { data, error, isLoading, refresh } = useApi<Dvol>(
    `/api/crypto/dvol?currency=${currency}&range=${range}`,
    300_000,
  );

  const regime =
    data == null ? "" : data.percentile < 20 ? "compressed" : data.percentile > 80 ? "elevated" : "mid-range";

  return (
    <Card
      read={data ? readDvol(data, currency) : null}
      title={`${currency} DVOL — implied volatility`}
      subtitle={data ? `${regime} · ${ordinal(data.percentile)} percentile of window` : "Deribit"}
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={currency} options={["BTC", "ETH"] as const} onChange={setCurrency} />
          <Timeframe value={range} options={DVOL_RANGES} onChange={setRange} />
        </div>
      }
      info={
        <>
          <p>
            DVOL is the options market&apos;s forecast of how much {currency} will move over the next 30 days,
            in annualised percent. It is the crypto equivalent of the VIX.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> low DVOL means options are cheap
            and the market expects calm — but sustained calm often precedes a violent move. High DVOL means
            options are expensive and fear is already priced in, which historically clusters near local bottoms.
          </p>
          <p className="text-[var(--faint)]">
            The percentile tells you where today sits inside the selected window, so 90th percentile means vol
            is higher than 90% of the last {range}.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[212px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-4 gap-3">
            <Stat label="DVOL" value={data.current.toFixed(1)} />
            <Stat
              label="Change"
              value={<span className={toneClass(data.change)}>{data.change >= 0 ? "+" : ""}{data.change.toFixed(1)}</span>}
            />
            <Stat label="Window high" value={data.high.toFixed(1)} />
            <Stat label="Window low" value={Number.isFinite(data.low) ? data.low.toFixed(1) : "—"} />
          </div>
          <CandleSeries
            ohlc
            data={data.candles}
            height={170}
            intraday={range === "7d"}
            format={(v) => v.toFixed(0)}
          />
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ GEX

type Gex = {
  spot: number;
  totalGex: number;
  gammaFlip: number | null;
  strikes: { strike: number; callGex: number; putGex: number; netGex: number }[];
  expiries: { label: string; netGex: number }[];
  contracts: number;
};

export function GexCard() {
  const [currency, setCurrency] = useState<"BTC" | "ETH">("BTC");
  const [expiry, setExpiry] = useState<"all" | "near">("all");
  const { data, error, isLoading, refresh } = useApi<Gex>(
    `/api/crypto/gex?currency=${currency}&expiry=${expiry}`,
    300_000,
  );

  // Only strikes near spot carry meaningful gamma; the tails just compress the chart.
  const nearSpot = (data?.strikes ?? [])
    .filter((s) => data && s.strike > data.spot * 0.6 && s.strike < data.spot * 1.6)
    .map((s) => ({ strike: s.strike >= 1000 ? `${(s.strike / 1000).toFixed(0)}k` : String(s.strike), netGex: s.netGex }));

  const positive = (data?.totalGex ?? 0) > 0;

  return (
    <Card
      read={data ? readGex(data, currency) : null}
      title={`${currency} gamma exposure (GEX)`}
      subtitle={data ? `${data.contracts} live option series · Deribit` : "Deribit options"}
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={currency} options={["BTC", "ETH"] as const} onChange={setCurrency} />
          <Timeframe value={expiry} options={["all", "near"] as const} onChange={setExpiry} />
        </div>
      }
      info={
        <>
          <p>
            When you buy an option, a market maker sells it and then hedges by trading the underlying. Gamma
            exposure measures how much they must buy or sell as price moves.
          </p>
          <p>
            <strong className="text-[var(--text)]">Positive GEX</strong> means dealers hedge <em>against</em>{" "}
            the move — selling rallies, buying dips. That damps volatility and pins price in a range.
          </p>
          <p>
            <strong className="text-[var(--text)]">Negative GEX</strong> means they hedge <em>with</em> the
            move — buying rallies, selling dips. That amplifies volatility, so breakouts run further.
          </p>
          <p>
            The <strong className="text-[var(--text)]">gamma flip</strong> is the price where the sign changes:
            above it the market is usually calm, below it moves get violent. Bars show which strikes hold the
            most gamma — those act as magnets into expiry.
          </p>
          <p className="text-[var(--faint)]">
            Computed from Deribit&apos;s live open interest and implied vol using Black-Scholes, assuming
            dealers are long calls and short puts.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[240px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Stat
              label="Net GEX / 1% move"
              value={<span className={positive ? "text-[var(--pos)]" : "text-[var(--neg)]"}>{usd(data.totalGex)}</span>}
              hint="Dollar value of delta dealers must trade per 1% move in spot"
            />
            <Stat label="Gamma flip" value={data.gammaFlip ? price(data.gammaFlip) : "—"} />
            <Stat label="Spot" value={price(data.spot)} />
          </div>
          <div
            className={`mb-3 rounded-md border px-2.5 py-1.5 text-[11.5px] ${
              positive
                ? "border-[var(--border)] bg-[var(--pos-soft)] text-[var(--pos)]"
                : "border-[var(--border)] bg-[var(--neg-soft)] text-[var(--neg)]"
            }`}
          >
            {data.totalGex === 0
              ? "The chain nets out to no dealer gamma at all — a degenerate reading rather than a regime."
              : positive
              ? "Dealers are long gamma — expect moves to be damped and ranges to hold."
              : "Dealers are short gamma — expect moves to be amplified and breakouts to extend."}
            {/* The total is summed at spot, the flip is where the cumulative sum crosses
                zero, so the two can disagree. Saying only the first half asserted a regime
                the flip contradicted. */}
            {data.gammaFlip != null && data.spot !== data.gammaFlip && data.totalGex !== 0 && (data.spot > data.gammaFlip) !== positive && (
              <> Spot is on the other side of the gamma flip, so treat that as unsettled.</>
            )}
          </div>
          <SignedBars data={nearSpot} xKey="strike" dataKey="netGex" height={180} format={(v) => usd(v, 1)} />
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Session ATR

type SessionAtr = {
  sessions: {
    name: string;
    from: number;
    to: number;
    windows: { days: number; sessions: number; usd: number | null; pct: number | null }[];
    last: { day: number; usd: number; pct: number } | null;
  }[];
};

/** A UTC hour in the viewer's own clock, so "Asia" reads in local time. */
const localHour = (h: number) =>
  new Date(Date.UTC(2000, 0, 1, h)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const utcHour = (h: number) => `${String(h).padStart(2, "0")}:00`;

export function SessionAtrCard() {
  const { data, error, isLoading, refresh } = useApi<SessionAtr>("/api/crypto/session-atr", 600_000);
  // Bars share one scale across the whole table, so a cell can be compared with any other.
  const widest = Math.max(0, ...(data?.sessions ?? []).flatMap((s) => s.windows.map((w) => w.usd ?? 0)));

  return (
    <Card
      read={data ? readSessionAtr(data) : null}
      title="BTC session ranges"
      subtitle="Average true range per session · last 7, 30 and 90 sessions"
      info={
        <>
          <p>
            How far BTC typically travels during each trading session. For every day, we take the session&apos;s
            high-to-low range, stretched to include the price it opened from, so a jump between sessions still
            counts. That is the standard &quot;average true range&quot; measure, applied per session instead of
            per day. Each column averages the last 7, 30 or 90 sessions of that kind.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> it tells you how much room a normal
            session gives. If the 7-day figure is well above the 90-day one, ranges are widening and a stop
            sized for an ordinary day can get hit by noise. It says nothing about direction.
          </p>
          <p className="text-[var(--faint)]">
            Measured, not modelled: Binance&apos;s BTC perpetual, hourly candles. Sessions in UTC: Asia 00:00–08:00,
            London 07:00–16:00, New York 13:00–21:00. They overlap the way traders mean them, so 13:00–16:00
            counts for both London and New York. Weekends count too, because crypto trades every day. A session
            still in progress is left out until it closes. Dollar averages across 90 days mix different price
            levels, so the percentage is the fairer comparison over long windows.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[150px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[440px] border-collapse">
            <thead>
              <tr className="text-[9.5px] uppercase tracking-wider text-[var(--faint)]">
                <th className="w-[22%] px-1 py-1.5 text-left font-medium">Session</th>
                {data.sessions[0]?.windows.map((w) => (
                  <th key={w.days} className="px-2 py-1.5 text-left font-medium">
                    Last {w.days}
                  </th>
                ))}
                <th className="px-1 py-1.5 text-right font-medium" title="Last 7 sessions against the last 90, in percentage terms">
                  7d vs 90d
                </th>
              </tr>
            </thead>
            <tbody>
              {data.sessions.map((s) => {
                const w7 = s.windows.find((w) => w.days === 7)?.pct;
                const w90 = s.windows.find((w) => w.days === 90)?.pct;
                const change = w7 != null && w90 ? (w7 / w90 - 1) * 100 : null;
                return (
                  <tr key={s.name} className="border-t border-[var(--border)]">
                    <td className="px-1 py-2 align-top">
                      <div className="text-[12px] font-medium text-[var(--text)]">{s.name}</div>
                      <div className="tnum text-[10px] text-[var(--faint)]">
                        {localHour(s.from)}–{localHour(s.to)} your time
                      </div>
                      <div className="tnum text-[10px] text-[var(--faint)]">
                        {utcHour(s.from)}–{utcHour(s.to)} UTC
                      </div>
                    </td>
                    {s.windows.map((w) => (
                      <td key={w.days} className="px-2 py-2 align-top" title={`${w.sessions} sessions averaged`}>
                        <div className="tnum text-[13px] font-semibold text-[var(--text)]">{w.usd == null ? "—" : `$${Math.round(w.usd).toLocaleString("en-US")}`}</div>
                        <div className="tnum text-[10.5px] text-[var(--muted)]">
                          {w.pct == null ? "—" : `${w.pct.toFixed(2)}%`}
                        </div>
                        <div className="mt-1 h-1 rounded-full bg-[var(--border)]">
                          {/* Accent only on the newest window: it is the one being compared. */}
                          <div
                            className={`h-1 rounded-full ${w.days === 7 ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"}`}
                            style={{ width: `${widest > 0 ? ((w.usd ?? 0) / widest) * 100 : 0}%` }}
                          />
                        </div>
                      </td>
                    ))}
                    <td
                      className={`tnum px-1 py-2 text-right align-top text-[12px] ${
                        change != null && change >= 0 ? "text-[var(--accent)]" : "text-[var(--muted)]"
                      }`}
                    >
                      {change == null ? "—" : `${change >= 0 ? "wider " : "tighter "}${Math.abs(change).toFixed(0)}%`}
                    </td>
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

// ------------------------------------------------------------------ Open interest

type Oi = {
  series: Record<string, number>[];
  venues: string[];
  /** Null when the series is too short to compare — the card shows "—". */
  change: number | null;
  /** Older bars dropped because a venue's history starts later — the window is shorter. */
  trimmedBars: number;
  /** Bars dropped from inside the window because a venue had not reported them yet. */
  gapBars: number;
  current: number;
  /** Price over the SAME window, so the read can say which side the new leverage is on. */
  price: number | null;
  priceChange: number | null;
};

const OI_PERIODS = ["15m", "1h", "4h", "1d"] as const;
/** OKX is an initialism; `capitalize` and a naive uppercase both render it "Okx". */
const venueLabel = (v: string) => (v === "okx" ? "OKX" : v[0].toUpperCase() + v.slice(1));

export function OpenInterestCard() {
  const [period, setPeriod] = useState<(typeof OI_PERIODS)[number]>("1h");
  const [base, setBase] = useState<"BTC" | "ETH" | "SOL">("BTC");
  const { data, error, isLoading, refresh } = useApi<Oi>(
    `/api/crypto/oi?base=${base}&period=${period}&limit=168`,
    120_000,
  );

  return (
    <Card
      read={data && data.series.length ? readOi({ ...data, base }) : null}
      title="Aggregated open interest"
      // Names the venues actually drawn, not a fixed list: at the daily interval
      // Binance keeps only about a month of history, so the window shortens rather
      // than the chart stepping up on the day its data begins.
      subtitle={
        data
          ? `${base} perps · ${data.venues.map(venueLabel).join(" + ")}${
              data.trimmedBars > 2 ? ` · ${data.series.length} bars, the span where all of them report` : ""
            }${data.gapBars > 0 ? ` · ${data.gapBars} bar${data.gapBars > 1 ? "s" : ""} inside it not yet reported by all` : ""}`
          : `${base} perps · Binance + Bybit + OKX`
      }
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={base} options={["BTC", "ETH", "SOL"] as const} onChange={setBase} />
          <Timeframe value={period} options={OI_PERIODS} onChange={setPeriod} />
        </div>
      }
      info={
        <>
          <p>
            Open interest is the total dollar value of futures positions currently open. Every contract has a
            long and a short, so this measures how much leverage is in the market — not direction.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> price up with OI up means new
            leveraged longs are piling in (fragile — it can unwind fast). Price up with OI down means shorts
            are covering (healthier). Sharp OI drops are liquidation cascades or mass de-risking.
          </p>
          <p className="text-[var(--faint)]">
            Each candle runs from one bar&apos;s total to the next — green if open interest rose, red if it
            fell. There are no wicks: the exchanges publish one reading per bar, not a high and low inside
            it, so a wick would be invented. OKX only publishes this at
            hourly and daily resolution, so the 15m and 4h views cover Binance and Bybit alone — the total
            is a fifth lower there, and the subtitle always names the exchanges actually in the figure. A
            bar only counts when all of them have reported it, so the daily view is shorter than the others:
            Binance keeps about a month of daily history where the rest keep half a year.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[240px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && data.series.length > 0 && (
        <>
          <div className="mb-3 flex items-end justify-between gap-3">
            {/* The figure is the last bar EVERY exchange reported, which at the daily
                interval can be most of a day old. The chart's axis shows it, the number
                on its own does not, so it says as of when. */}
            <Stat
              label="Total open interest"
              value={usd(data.current)}
              hint={`As of ${new Date(data.series.at(-1)!.t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} — the last bar every exchange reported`}
            />
            <div className="text-right">
              <div className="text-[10.5px] uppercase tracking-wider text-[var(--faint)]">Window change</div>
              <div className={`tnum text-[15px] font-semibold ${toneClass(data.change)}`}>{pct(data.change, 1)}</div>
            </div>
          </div>
          <CandleSeries
            data={data.series}
            dataKey="total"
            height={180}
            intraday={period !== "1d"}
            format={(v) => usd(v, 2)}
          />
        </>
      )}
      {data && data.series.length === 0 && (
        <ErrorState message="No open-interest history returned for this pair." onRetry={refresh} />
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Order book

type Wall = { price: number; usd: number; distance: number };
type OrderBook = {
  mid: number;
  spread: number;
  reach: number;
  bidTotal: number;
  askTotal: number;
  bidShare: number | null;
  bands: { pct: number; bids: number; asks: number }[];
  curve: { price: number; bids: number | null; asks: number | null }[];
  walls: { bids: Wall[]; asks: Wall[] };
  /** Absent on a payload cached before it existed; null when the book stopped short of 0.5% or the history failed. */
  status?: DepthStatus | null;
};

type DepthLabel = "very thin" | "thin" | "normal" | "healthy" | "deep";
type DepthStatus =
  | { state: "learning"; days: number; samples: number }
  | { state: "ready"; bids: { label: DepthLabel; pct: number }; asks: { label: DepthLabel; pct: number }; byTimeOfDay: boolean; days: number };

/** Thin is the thing worth noticing, so it alone takes the accent. */
const depthTone = (l: DepthLabel) =>
  l === "very thin" || l === "thin"
    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
    : l === "normal"
      ? "border border-[var(--border-strong)] text-[var(--muted)]"
      : "border border-[var(--border-strong)] text-[var(--text)]";

function DepthStatusLine({ status }: { status: DepthStatus | null | undefined }) {
  if (!status) return null;
  if (status.state === "learning")
    return (
      <div className="text-[10.5px] text-[var(--faint)]" title={`${status.samples} readings recorded so far`}>
        Liquidity status: learning · {Math.min(status.days, 5)} of 5 days recorded
      </div>
    );
  const side = (name: string, s: { label: DepthLabel; pct: number }) => (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-[var(--muted)]">{name}</span>
      <span
        title={`Deeper than ${s.pct.toFixed(0)}% of this dashboard's recorded readings${status.byTimeOfDay ? " at this time of day" : ""}`}
        className={`rounded px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wider ${depthTone(s.label)}`}
      >
        {s.label}
      </span>
    </span>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px]">
      {side("Buyers", status.bids)}
      {side("Sellers", status.asks)}
    </div>
  );
}

function SplitBar({ bids, asks }: { bids: number; asks: number }) {
  const share = bids + asks > 0 ? (bids / (bids + asks)) * 100 : 50;
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-[var(--panel-alt)]">
      <div className="bg-[var(--pos)]" style={{ width: `${share}%` }} />
      <div className="bg-[var(--neg)]" style={{ width: `${100 - share}%` }} />
    </div>
  );
}

function WallList({ title, walls, tone }: { title: string; walls: Wall[]; tone: "pos" | "neg" }) {
  return (
    <div>
      <div className="mb-1 text-[9.5px] uppercase tracking-wider text-[var(--faint)]">{title}</div>
      {walls.length === 0 && <div className="text-[11px] text-[var(--faint)]">None within range</div>}
      {walls.map((w) => (
        <div key={w.price} className="flex items-baseline justify-between gap-2 py-0.5 text-[11.5px]">
          <span className="tnum text-[var(--text)]">{price(w.price)}</span>
          <span className={`tnum font-medium ${tone === "pos" ? "text-[var(--pos)]" : "text-[var(--neg)]"}`}>{usd(w.usd)}</span>
          <span className="tnum w-12 text-right text-[10.5px] text-[var(--faint)]">{pct(w.distance, 2)}</span>
        </div>
      ))}
    </div>
  );
}

export function OrderBookCard() {
  const { data, error, isLoading, refresh } = useApi<OrderBook>("/api/crypto/orderbook", 60_000);

  return (
    <Card
      read={data ? readOrderBook(data) : null}
      title="BTC order book depth"
      subtitle={
        data
          ? `Binance spot · resting orders within ${data.reach.toFixed(2)}% of price`
          : "Binance spot · resting buy and sell orders near the price"
      }
      info={
        <>
          <p>
            The buy orders (bids, green) and sell orders (asks, red) waiting on Binance&apos;s BTC spot market near
            the current price. The chart stacks them up: the further from the middle, the more dollars you would
            have to chew through to push price that far.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> a side that is much thicker is a
            cushion. Lots of bids under price soak up selling; lots of asks above it absorb buying. The walls
            are the single biggest orders, often parked on round numbers.
          </p>
          <p>
            <strong className="text-[var(--text)]">The catch:</strong> these orders can be cancelled in an
            instant, and big ones are sometimes placed only to be pulled. Treat the book as a lean, not a floor
            or a ceiling.
          </p>
          <p>
            <strong className="text-[var(--text)]">Thin or healthy:</strong> each side&apos;s dollars within 0.5% of
            price, leaving out its single biggest price level, compared with what this dashboard has recorded over the
            last 30 days. No free source keeps past order books, so the dashboard keeps its own: a reading every
            five minutes while it is open, nothing while the Mac is off. So the comparison is against the moments
            it was open, not a market-wide benchmark. Each day counts equally, however long it was open, and once
            there is enough history the comparison uses only readings from within three hours of the same time
            of day, because the book is naturally thinner overnight (weekends are not adjusted for). Very thin is the bottom
            10%, thin the bottom 25%, healthy the top 25%, deep the top 10%. Until it has readings from five different days (and at least 200 in all) it says &quot;learning&quot;. Depth is in dollars, so a big fall in BTC&apos;s price reads slightly thinner
            for the same amount of coin, and pulled or fake orders count like any other.
          </p>
          <p className="text-[var(--faint)]">
            Measured, not modelled: Binance&apos;s own snapshot of the nearest 5,000 orders on each side,
            refreshed every minute. That reaches a different distance on each side, so every comparison stops
            at the shorter side&apos;s reach, otherwise whichever side we happened to see further into would
            look heavier. One exchange only: futures and other venues have their own books.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[240px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-2">
                <Stat label="Mid price" value={price(data.mid)} hint={`Spread ${price(data.spread)}`} />
                <DepthStatusLine status={data.status} />
              </div>
              <div className="min-w-[200px] flex-1 sm:max-w-[320px]">
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span className="tnum text-[var(--pos)]">Bids {usd(data.bidTotal)}</span>
                  <span className="tnum text-[var(--neg)]">Asks {usd(data.askTotal)}</span>
                </div>
                <SplitBar bids={data.bidTotal} asks={data.askTotal} />
                <div className="mt-1 text-center text-[10px] text-[var(--faint)]">
                  {data.bidShare == null ? "—" : `${data.bidShare.toFixed(0)}% bids`}
                </div>
              </div>
            </div>
            <DepthChart data={data.curve} mid={data.mid} height={230} />
          </div>
          <div className="space-y-4 lg:col-span-4">
            {data.bands.length > 0 && (
              <div>
                <div className="mb-1 text-[9.5px] uppercase tracking-wider text-[var(--faint)]">Depth by distance</div>
                {data.bands.map((b) => (
                  <div key={b.pct} className="py-1">
                    <div className="flex items-baseline justify-between text-[11px]">
                      <span className="tnum text-[var(--pos)]">{usd(b.bids)}</span>
                      <span className="tnum text-[10px] text-[var(--muted)]">±{b.pct}%</span>
                      <span className="tnum text-[var(--neg)]">{usd(b.asks)}</span>
                    </div>
                    <div className="mt-1">
                      <SplitBar bids={b.bids} asks={b.asks} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
              <WallList title="Biggest sell orders" walls={data.walls.asks} tone="neg" />
              <WallList title="Biggest buy orders" walls={data.walls.bids} tone="pos" />
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ OI dominance

type OiDominance = { total: number; slices: { base: string; oiUsd: number; pct: number }[] };

export function OiDominanceCard() {
  const { data, error, isLoading, refresh } = useApi<OiDominance>("/api/crypto/oi-dominance", 180_000);

  return (
    <Card
      read={data ? readOiDominance(data) : null}
      title="Dominance by open interest"
      subtitle={data ? `${usd(data.total)} total across venues` : "Share of leveraged positioning"}
      info={
        <>
          <p>
            Market-cap dominance tells you where money is parked. This tells you where the{" "}
            <em>leverage</em> is — the share of all futures open interest sitting on each asset.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> when BTC&apos;s share of OI falls
            and altcoins&apos; rises, speculators are rotating out the risk curve — the classic alt-season
            setup. A spike in one small alt&apos;s share is a crowded, squeeze-prone trade.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[220px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <div className="space-y-1.5">
          {data.slices.map((s) => (
            <div key={s.base} className="flex items-center gap-2.5">
              <span className="w-14 shrink-0 truncate text-[11.5px] font-medium text-[var(--text)]">{s.base}</span>
              <div className="h-4 flex-1 overflow-hidden rounded-sm bg-[var(--panel-alt)]">
                <div
                  className="h-full rounded-sm bg-[var(--accent)]"
                  style={{ width: `${Math.max(1.5, Math.min(100, s.pct))}%`, opacity: s.base === "OTHERS" ? 0.4 : 0.85 }}
                />
              </div>
              <span className="tnum w-11 shrink-0 text-right text-[11px] text-[var(--text)]">{s.pct.toFixed(1)}%</span>
              <span className="tnum w-14 shrink-0 text-right text-[10.5px] text-[var(--faint)]">{usd(s.oiUsd, 1)}</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
