"use client";

import { useState } from "react";
import clsx from "clsx";
import { Card, ErrorState, Skeleton, Stat, Timeframe } from "@/components/ui/Card";
import { AreaSeries, SignedBars } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { readRatios, readSectors, readVolume } from "@/lib/reads";
import { pct, toneClass, usd } from "@/lib/format";

// ------------------------------------------------------------------ Ratios

type Ratios = {
  series: { t: number; btcOthers: number | null; ethOthers: number | null }[];
  basket: number;
  btcOthersChange: number;
  ethOthersChange: number;
};

const RATIO_TFS = ["1h", "4h", "1d"] as const;

export function RatiosCard() {
  const [interval, setInterval] = useState<(typeof RATIO_TFS)[number]>("4h");
  const [pair, setPair] = useState<"BTC" | "ETH">("BTC");
  const { data, error, isLoading, refresh } = useApi<Ratios>(
    `/api/crypto/ratios?interval=${interval}&limit=180`,
    300_000,
  );

  const key = pair === "BTC" ? "btcOthers" : "ethOthers";
  const change = pair === "BTC" ? data?.btcOthersChange : data?.ethOthersChange;

  return (
    <Card
      read={data ? readRatios(data) : null}
      title={`${pair} / OTHERS`}
      subtitle={data ? `vs equal-weighted basket of ${data.basket} large alts` : "Relative strength"}
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={pair} options={["BTC", "ETH"] as const} onChange={setPair} />
          <Timeframe value={interval} options={RATIO_TFS} onChange={setInterval} />
        </div>
      }
      info={
        <>
          <p>
            This divides {pair}&apos;s performance by the performance of a basket of large altcoins, rebased to
            1.0 at the start of the window. It strips out the overall market direction and shows only who is
            winning the relative race.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> a rising line means {pair} is
            outperforming alts — capital is defensive and consolidating into majors. A falling line means alts
            are outrunning {pair}, which is what an alt season looks like on this chart.
          </p>
          <p className="text-[var(--faint)]">
            Above 1.0 means {pair} has outperformed the basket since the window opened; below 1.0 means it has
            lagged.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[230px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Stat label="Ratio" value={(data.series.at(-1)?.[key] ?? 1).toFixed(4)} />
            <Stat label="Window change" value={<span className={toneClass(change)}>{pct(change ?? 0, 1)}</span>} />
            <Stat
              label="Regime"
              value={
                <span className={(change ?? 0) > 1 ? "text-[var(--accent)]" : "text-[var(--muted)]"}>
                  {(change ?? 0) > 1 ? `${pair} leading` : (change ?? 0) < -1 ? "alts leading" : "flat"}
                </span>
              }
            />
          </div>
          <AreaSeries
            data={data.series as unknown as Record<string, number>[]}
            dataKey={key}
            height={170}
            intraday={interval !== "1d"}
            format={(v) => v.toFixed(3)}
            yDomain={["auto", "auto"]}
            referenceY={1}
          />
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Sectors

type Sectors = {
  sectors: { id: string; name: string; marketCap: number; volume24h: number; change24h: number }[];
  best: { name: string; change24h: number }[];
  worst: { name: string; change24h: number }[];
};

export function SectorPerformanceCard() {
  const { data, error, isLoading, refresh } = useApi<Sectors>("/api/crypto/sectors", 300_000);
  const [view, setView] = useState<"heat" | "bars">("heat");

  const sectors = [...(data?.sectors ?? [])].sort((a, b) => b.change24h - a.change24h).slice(0, 24);

  const heat = (v: number) => {
    const a = Math.min(1, Math.abs(v) / 12);
    return v >= 0 ? `rgba(47,190,126,${0.12 + a * 0.68})` : `rgba(240,97,109,${0.12 + a * 0.68})`;
  };

  return (
    <Card
      read={data ? readSectors(data) : null}
      title="Sector performance"
      subtitle="24h market-cap change by category · CoinGecko"
      actions={<Timeframe value={view} options={["heat", "bars"] as const} onChange={setView} />}
      info={
        <>
          <p>
            Crypto assets are grouped into themes — AI, gaming, layer 1s, memes, DePIN and so on. This shows
            which themes are up and down today, sized by how much money sits in each.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> money rotates between narratives.
            Spotting which sector is leading early is often more profitable than picking individual coins,
            since a hot sector tends to lift everything in it. Broad green across all sectors means a market-wide
            move rather than rotation.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[280px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && view === "heat" && (
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
          {sectors.map((s) => (
            <div
              key={s.id}
              // Weightless: a tile lifts a touch under the pointer, so the one being read stands out.
              className="flex min-w-0 flex-col justify-between rounded-md border border-[var(--border)] p-2 transition-[translate,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:[box-shadow:var(--bubble-lift)] motion-reduce:hover:translate-y-0"
              style={{ background: heat(s.change24h) }}
              title={`${s.name} · ${usd(s.marketCap)} mcap · ${usd(s.volume24h)} 24h vol`}
            >
              <span className="truncate text-[10.5px] font-medium leading-tight text-[var(--text)]">{s.name}</span>
              <span className={clsx("tnum mt-1 text-[13px] font-semibold", toneClass(s.change24h))}>
                {pct(s.change24h, 1)}
              </span>
            </div>
          ))}
        </div>
      )}
      {data && view === "bars" && (
        <SignedBars
          data={sectors.slice(0, 14).map((s) => ({ name: s.name.replace(/ \(.*\)/, ""), change: s.change24h }))}
          xKey="name"
          dataKey="change"
          height={300}
          horizontal
          format={(v) => `${v.toFixed(1)}%`}
        />
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Volume

type Volume = {
  assets: { base: string; volUsd24h: number; venues: Record<string, number> }[];
  venues: { venue: string; vol: number }[];
  totalPerpVol24h: number;
  dex: { total24h: number; change1d: number; chart: { t: number; v: number }[] } | null;
};

export function MarketVolumeCard() {
  const { data, error, isLoading, refresh } = useApi<Volume>("/api/crypto/volume", 180_000);
  const [view, setView] = useState<"assets" | "dex">("assets");

  const assets = (data?.assets ?? []).slice(0, 16).map((a) => ({
    base: a.base,
    vol: a.volUsd24h,
  }));

  return (
    <Card
      read={data ? readVolume(data) : null}
      title="Market volume"
      subtitle={data ? `${usd(data.totalPerpVol24h)} perp volume across venues (24h)` : "24h traded volume"}
      actions={<Timeframe value={view} options={["assets", "dex"] as const} onChange={setView} />}
      info={
        <>
          <p>
            How much was actually traded in the last 24 hours. The <strong>assets</strong> view breaks perpetual
            futures volume down by coin; the <strong>dex</strong> view shows on-chain decentralised exchange
            volume over time.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> volume confirms price. A rally on
            rising volume has participation behind it; a rally on falling volume is thin and tends to reverse.
            Sudden volume spikes in a smaller coin usually mean news, a listing, or a coordinated move.
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[260px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && view === "assets" && (
        <SignedBars
          data={assets}
          xKey="base"
          dataKey="vol"
          height={240}
          format={(v) => usd(v, 0)}
          color="var(--accent)"
        />
      )}
      {data && view === "dex" && data.dex && (
        <>
          <div className="mb-3 grid grid-cols-2 gap-3">
            <Stat label="DEX volume 24h" value={usd(data.dex.total24h)} />
            <Stat label="24h change" value={<span className={toneClass(data.dex.change1d)}>{pct(data.dex.change1d, 1)}</span>} />
          </div>
          <AreaSeries data={data.dex.chart} dataKey="v" height={180} format={(v) => usd(v, 0)} />
        </>
      )}
      {data && view === "dex" && !data.dex && <ErrorState message="DEX volume feed unavailable." onRetry={refresh} />}
    </Card>
  );
}
