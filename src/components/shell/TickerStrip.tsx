"use client";

import { useApi } from "@/lib/useApi";
import { pct, price, toneClass, usd } from "@/lib/format";
import { Skeleton } from "@/components/ui/Card";
import { Live } from "@/components/ui/Live";

type Sectors = {
  global: { totalMcap: number; totalVolume: number; dominance: Record<string, number>; mcapChange24h: number };
};
type Funding = { assets: { base: string; price: number; change24hPct: number }[] };

export function TickerStrip() {
  const sectors = useApi<Sectors>("/api/crypto/sectors", 120_000);
  const funding = useApi<Funding>("/api/crypto/funding", 60_000);

  const majors = (funding.data?.assets ?? []).filter((a) => ["BTC", "ETH", "SOL", "BNB", "XRP"].includes(a.base));
  const g = sectors.data?.global;

  if (funding.isLoading && sectors.isLoading) {
    return (
      <div className="flex items-center gap-5 overflow-hidden">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-4 w-28" />
        ))}
      </div>
    );
  }

  const items = (
    <>
      {majors.map((m) => (
        <span key={m.base} className="flex items-center gap-1.5">
          <span className="font-semibold text-[var(--text)]">{m.base}</span>
          <span className="tnum text-[var(--muted)]">
            <Live text={price(m.price)} flash />
          </span>
          <span className={`tnum ${toneClass(m.change24hPct)}`}>
            <Live text={pct(m.change24hPct, 1)} />
          </span>
        </span>
      ))}
      {g && (
        <>
          <span className="flex items-center gap-1.5">
            <span className="text-[var(--faint)]">MCAP</span>
            <span className="tnum text-[var(--muted)]">
              <Live text={usd(g.totalMcap)} flash />
            </span>
            <span className={`tnum ${toneClass(g.mcapChange24h)}`}>{pct(g.mcapChange24h, 1)}</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-[var(--faint)]">BTC.D</span>
            <span className="tnum text-[var(--muted)]">{g.dominance.btc?.toFixed(1)}%</span>
          </span>
        </>
      )}
    </>
  );

  // Two copies end to end, scrolled one copy's width per loop (globals.css .marquee).
  // The copies are hidden from screen readers so each price is read out once. The edge
  // mask fades prices in and out rather than cutting them off.
  return (
    <div className="overflow-x-auto text-[11.5px] whitespace-nowrap [mask-image:linear-gradient(to_right,transparent,black_4%,black_96%,transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="marquee flex w-max">
        {/* Each half repeats the strip twice so it always spans the widest header. */}
        <div className="flex items-center gap-7 pr-7">
          {items}
          <span className="contents" aria-hidden>
            {items}
          </span>
        </div>
        <div className="flex items-center gap-7 pr-7" aria-hidden>
          {items}
          {items}
        </div>
      </div>
    </div>
  );
}
