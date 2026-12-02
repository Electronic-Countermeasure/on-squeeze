"use client";

import { useState } from "react";
import { Card, ErrorState, Skeleton, Stat, Timeframe } from "@/components/ui/Card";
import { CvdChart } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { readCvd } from "@/lib/reads";
import { num, pct, toneClass } from "@/lib/format";

type Cvd = {
  series: { t: number; delta: number; cvd: number; close: number }[];
  net: number;
  priceChangePct: number;
  divergence: "bullish" | "bearish" | "none";
};

const PERIODS = ["5m", "15m", "1h", "4h"] as const;
const ASSETS = ["BTC", "ETH", "SOL"] as const;

function CvdCard({ market }: { market: "spot" | "perp" }) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>("1h");
  const [base, setBase] = useState<(typeof ASSETS)[number]>("BTC");
  const { data, error, isLoading, refresh } = useApi<Cvd>(
    `/api/crypto/cvd?base=${base}&period=${period}&limit=200&market=${market}`,
    90_000,
  );

  const label = market === "spot" ? "spot" : "perps";
  const unit = market === "spot" ? base : "contracts";

  return (
    <Card
      read={data ? readCvd(data, market, base) : null}
      title={`Aggregated CVD — ${label}`}
      subtitle={`${base} · cumulative volume delta`}
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={base} options={ASSETS} onChange={setBase} />
          <Timeframe value={period} options={PERIODS} onChange={setPeriod} />
        </div>
      }
      info={
        <>
          <p>
            Every trade has a buyer and a seller, but one side is the aggressor — the one who crossed the
            spread to get filled immediately. CVD adds up aggressive buying and subtracts aggressive selling,
            so a rising line means buyers are the ones forcing the issue.
          </p>
          <p>
            <strong className="text-[var(--text)]">The useful signal is divergence.</strong> If price makes a
            new high but CVD does not, the rally is running on thin aggression and is likely to fail. If price
            drops while CVD climbs, someone large is quietly absorbing the selling — often a bottom.
          </p>
          <p className="text-[var(--faint)]">
            {market === "spot"
              ? "Spot CVD reflects real buying with cash — slower and more meaningful than leverage-driven flow."
              : "Perp CVD reflects leveraged flow, which is faster and noisier. Spot leading perps is the healthier configuration."}
          </p>
        </>
      }
    >
      {isLoading && <Skeleton className="h-[280px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Stat
              label="Net delta"
              value={<span className={toneClass(data.net)}>{num(data.net, 1)}</span>}
              hint={`Net aggressive volume over the window, in ${unit}`}
            />
            <Stat
              label="Price change"
              value={<span className={toneClass(data.priceChangePct)}>{pct(data.priceChangePct, 1)}</span>}
            />
            <Stat
              label="Divergence"
              value={
                <span
                  className={
                    data.divergence === "bullish"
                      ? "text-[var(--pos)]"
                      : data.divergence === "bearish"
                        ? "text-[var(--neg)]"
                        : "text-[var(--muted)]"
                  }
                >
                  {data.divergence === "none" ? "aligned" : data.divergence}
                </span>
              }
              hint="Price and CVD disagreeing about direction"
            />
          </div>
          {data.divergence !== "none" && (
            <div
              className={`mb-3 rounded-md px-2.5 py-1.5 text-[11.5px] ${
                data.divergence === "bullish"
                  ? "bg-[var(--pos-soft)] text-[var(--pos)]"
                  : "bg-[var(--neg-soft)] text-[var(--neg)]"
              }`}
            >
              {data.divergence === "bullish"
                ? "Price fell while aggressive buying rose — buyers are absorbing supply."
                : "Price rose while aggressive selling rose — the move is being sold into."}
            </div>
          )}
          <CvdChart data={data.series} height={200} intraday format={(v) => num(v, 1)} />
        </>
      )}
    </Card>
  );
}

export const CvdPerpsCard = () => <CvdCard market="perp" />;
export const CvdSpotCard = () => <CvdCard market="spot" />;
