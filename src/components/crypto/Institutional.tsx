"use client";

import clsx from "clsx";
import { AlertTriangle } from "lucide-react";
import { Card, ErrorState, Skeleton, Stat } from "@/components/ui/Card";
import { Sparkline } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { readDat, readEtf } from "@/lib/reads";
import { num, pct, price, toneClass, usd } from "@/lib/format";

// ------------------------------------------------------------------ ETFs

type Etf = {
  funds: {
    symbol: string;
    issuer: string;
    price: number;
    changePct: number;
    relativeToBtc: number | null;
    turnover: number;
    turnoverRatio: number;
    series: { t: number; v: number; close: number }[];
  }[];
  btc: { price: number; changePct: number } | null;
  totalTurnover: number;
};

export function EtfCard() {
  const { data, error, isLoading, refresh } = useApi<Etf>("/api/crypto/etf", 900_000);

  return (
    <Card
      read={data ? readEtf(data) : null}
      title="BTC spot ETF complex"
      subtitle={data ? `${usd(data.totalTurnover)} traded today across ${data.funds.length} funds` : "US spot bitcoin ETFs"}
      info={
        <>
          <p>
            The US spot bitcoin ETFs are the main pipe through which traditional finance buys BTC. When they
            take in money, the issuer must buy actual bitcoin — so their activity is real, non-speculative
            demand.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read this:</strong> heavy turnover with funds
            outperforming spot BTC suggests institutions are accumulating. Heavy turnover with funds lagging
            spot suggests distribution. Turnover well above a fund&apos;s 20-day average means something is
            happening.
          </p>
          <p className="text-[var(--faint)]">
            Note: true creation and redemption flows are only published by paid providers such as Farside or
            Coinglass. This shows price, turnover and performance relative to spot BTC — a demand proxy, not
            the actual flow figure. Set ETF_FLOW_API_URL in .env.local to plug in a real flow feed.
          </p>
        </>
      }
      note="Turnover = shares traded x price. 'Day' is each fund's last trading day; 'vs BTC' compares it with bitcoin over the same day (bitcoin's day ends 3 hours after the US close)."
    >
      {isLoading && <Skeleton className="h-[260px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && data.funds.length === 0 && (
        <ErrorState message="Yahoo Finance rate-limited this request. It will recover shortly." onRetry={refresh} />
      )}
      {data && data.funds.length > 0 && (
        <>
          {data.btc && (
            <div className="mb-3 grid grid-cols-3 gap-3 border-b border-[var(--border)] pb-3">
              <Stat label="BTC spot" value={price(data.btc.price)} />
              <Stat label="BTC 24h" value={<span className={toneClass(data.btc.changePct)}>{pct(data.btc.changePct, 1)}</span>} />
              <Stat label="ETF turnover" value={usd(data.totalTurnover)} />
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-[var(--border)]">
                  <th className="py-1.5 pr-2 text-left font-medium text-[var(--faint)]">Fund</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">Price</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">Day</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">vs BTC</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">Turnover</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">vs 20d</th>
                  <th className="py-1.5 pl-2 text-right font-medium text-[var(--faint)]">30d</th>
                </tr>
              </thead>
              <tbody>
                {data.funds.map((f) => (
                  <tr key={f.symbol} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--panel-alt)]">
                    <td className="py-1.5 pr-2">
                      <span className="font-medium text-[var(--text)]">{f.symbol}</span>
                      <span className="ml-1.5 text-[10px] text-[var(--faint)]">{f.issuer}</span>
                    </td>
                    <td className="tnum px-2 py-1.5 text-right text-[var(--muted)]">{price(f.price)}</td>
                    <td className={clsx("tnum px-2 py-1.5 text-right", toneClass(f.changePct))}>{pct(f.changePct, 1)}</td>
                    <td className={clsx("tnum px-2 py-1.5 text-right", toneClass(f.relativeToBtc))}>
                      {pct(f.relativeToBtc, 1)}
                    </td>
                    <td className="tnum px-2 py-1.5 text-right text-[var(--muted)]">{usd(f.turnover, 1)}</td>
                    <td
                      className={clsx(
                        "tnum px-2 py-1.5 text-right",
                        f.turnoverRatio > 1.5 ? "text-[var(--accent)]" : "text-[var(--muted)]",
                      )}
                    >
                      {f.turnoverRatio ? `${f.turnoverRatio.toFixed(1)}x` : "—"}
                    </td>
                    <td className="w-20 py-1.5 pl-2">
                      <Sparkline data={f.series.map((s) => s.close)} height={20} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ DAT

type Dat = {
  rows: {
    ticker: string;
    name: string;
    asset: "BTC" | "ETH";
    coinAmount: number;
    price: number;
    changePct: number;
    navUsd: number;
    marketCap: number;
    mnav: number | null;
    staleDays: number;
    series: { t: number; c: number }[];
  }[];
  spot: { BTC: number; ETH: number };
  totals: { btcHeld: number; ethHeld: number; navUsd: number };
  maxStaleDays: number;
};

export function DatCard() {
  const { data, error, isLoading, refresh } = useApi<Dat>("/api/crypto/dat", 900_000);

  return (
    <Card
      read={data ? readDat(data) : null}
      title="Digital asset treasuries (DAT)"
      subtitle={data ? `${num(data.totals.btcHeld, 0)} BTC + ${num(data.totals.ethHeld, 0)} ETH tracked` : "Corporate crypto holdings"}
      info={
        <>
          <p>
            These are public companies that hold crypto on their balance sheet — Strategy (formerly
            MicroStrategy) being the largest. They raise money by issuing shares or debt and use it to buy
            coins, which makes them a persistent source of buying.
          </p>
          <p>
            <strong className="text-[var(--text)]">mNAV</strong> is the key number: the company&apos;s market
            value divided by the value of the crypto it holds. Above 1.0 means investors pay a premium for the
            coins — which lets the company issue new shares cheaply and buy more, a self-reinforcing loop.
            Below 1.0 that loop breaks, and in stress these companies can become forced sellers.
          </p>
          <p className="text-[var(--faint)]">
            Watching mNAV compress across the sector is one of the earlier warnings that the corporate bid is
            fading.
          </p>
        </>
      }
      note={
        <span className="flex items-start gap-1.5">
          <AlertTriangle size={11} className="mt-0.5 shrink-0 text-[var(--accent)]" />
          <span>
            Holdings are hand-maintained in <code className="text-[var(--muted)]">src/data/dat-companies.json</code>
            {data && data.maxStaleDays > 0 && ` (oldest entry is ${data.maxStaleDays} days old)`}. No free API
            publishes corporate treasury balances — update the file after each filing. Share prices and mNAV are live.
          </span>
        </span>
      }
    >
      {isLoading && <Skeleton className="h-[260px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-3 border-b border-[var(--border)] pb-3">
            <Stat label="Tracked NAV" value={usd(data.totals.navUsd)} />
            <Stat label="BTC held" value={num(data.totals.btcHeld, 0)} />
            <Stat label="ETH held" value={num(data.totals.ethHeld, 0)} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-[var(--border)]">
                  <th className="py-1.5 pr-2 text-left font-medium text-[var(--faint)]">Company</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">Holdings</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">NAV</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">Mkt cap</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">mNAV</th>
                  <th className="px-2 py-1.5 text-right font-medium text-[var(--faint)]">24h</th>
                  <th className="py-1.5 pl-2 text-right font-medium text-[var(--faint)]">3m</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.ticker} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--panel-alt)]">
                    <td className="py-1.5 pr-2">
                      <span className="font-medium text-[var(--text)]">{r.ticker}</span>
                      <span className="ml-1.5 text-[10px] text-[var(--faint)]">{r.asset}</span>
                    </td>
                    <td className="tnum px-2 py-1.5 text-right text-[var(--muted)]">{num(r.coinAmount, 0)}</td>
                    <td className="tnum px-2 py-1.5 text-right text-[var(--muted)]">{usd(r.navUsd, 1)}</td>
                    <td className="tnum px-2 py-1.5 text-right text-[var(--muted)]">{usd(r.marketCap, 1)}</td>
                    <td
                      className={clsx(
                        "tnum px-2 py-1.5 text-right font-semibold",
                        r.mnav != null && r.mnav > 1 ? "text-[var(--accent)]" : "text-[var(--muted)]",
                      )}
                      title={
                        r.mnav == null
                          ? "Not meaningful — crypto is a small part of this company's balance sheet"
                          : r.mnav > 1
                            ? "Trading above the value of its coins"
                            : "Trading below the value of its coins"
                      }
                    >
                      {r.mnav == null ? "n/m" : `${r.mnav.toFixed(2)}x`}
                    </td>
                    <td className={clsx("tnum px-2 py-1.5 text-right", toneClass(r.changePct))}>{pct(r.changePct, 1)}</td>
                    <td className="w-20 py-1.5 pl-2">
                      <Sparkline data={r.series.map((s) => s.c)} height={20} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}
