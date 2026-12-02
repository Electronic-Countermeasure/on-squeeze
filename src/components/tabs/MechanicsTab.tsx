"use client";

import type { ReactNode } from "react";
import clsx from "clsx";
import { AlertTriangle, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { Card, ErrorState, Skeleton, Stat } from "@/components/ui/Card";
import { Section } from "@/components/tabs/CryptoTab";
import { VolLiquidity } from "@/components/crypto/VolLiquidity";
import { useApi } from "@/lib/useApi";
import { price } from "@/lib/format";
import { buildMechanics, RULES, type Force, type MechInput } from "@/lib/mechanics";

const TONE = {
  up: { icon: TrendingUp, cls: "text-[var(--pos)]", bg: "bg-[var(--pos-soft)]" },
  down: { icon: TrendingDown, cls: "text-[var(--neg)]", bg: "bg-[var(--neg-soft)]" },
  flag: { icon: AlertTriangle, cls: "text-[var(--accent)]", bg: "bg-[var(--accent-soft)]" },
  flat: { icon: Minus, cls: "text-[var(--muted)]", bg: "bg-[var(--panel-alt)]" },
} as const;

const toneOf = (f: Force) => TONE[f.dir !== "flat" ? f.dir : f.flag ? "flag" : "flat"];

/** What each force is, in the owner's words. Order here is the order on the page. */
const FORCES: { id: Force["id"]; name: string; role: string; span: string; info: ReactNode }[] = [
  {
    id: "flow",
    name: "Order flow",
    role: "leads · decides the direction",
    span: "xl:col-span-4",
    info: (
      <>
        <p>
          Who is hitting the market harder. Each hour, market buys minus market sells on Binance gives that hour a
          lean. The percentage says how one-sided the last 24 completed hours were: 100% means every hour leaned the
          same way, 0% means they cancelled out. It is not the share of orders that were sells. Past{" "}
          {RULES.flowShare * 100}% one side counts as in control. If futures flow is past that line in the opposite
          direction, the flow is called mixed.
        </p>
        <p>
          This is the only force that can start a trade setup: market orders are what actually use up resting orders
          and move price. Measured, from Binance alone. The hour still in progress is left out, so this can only change
          on the hour.
        </p>
        <p className="text-[var(--faint)]">
          The Nasdaq link is the 30-day correlation of BTC&apos;s daily moves with the Nasdaq 100 fund QQQ. Context
          only.
        </p>
      </>
    ),
  },
  {
    id: "book",
    name: "Order book",
    role: "confirms or cancels",
    span: "xl:col-span-4",
    info: (
      <>
        <p>
          The buy and sell orders resting near price on Binance spot. When one side holds 62% or more of the dollars, it
          is the heavier side, and price has more to get through in that direction.
        </p>
        <p>
          It can back a setup or cancel one, never start one: resting orders can be pulled in a second, and after a drop
          buy orders stack up below on their own. Measured, same data as the order book card on the Crypto tab.
        </p>
      </>
    ),
  },
  {
    id: "liq",
    name: "Liquidations",
    role: "confirms or cancels · gives the target",
    span: "xl:col-span-4",
    info: (
      <>
        <p>
          Where leveraged positions would be force-closed. Forced closes are market orders, so price reaching a cluster
          feeds the move. Only clusters near enough to matter over hours to days are weighed (within{" "}
          {RULES.maxReward} typical session ranges); when more than {RULES.liqShare * 100}% of that sits on one side, that
          side is the bigger magnet.
        </p>
        <p>
          <strong className="text-[var(--text)]">Estimated, not measured.</strong> No free source publishes real
          liquidation levels, so these are modelled from traded volume at common leverage levels, the same model as the
          heat map on the Crypto tab. This differs from that card&apos;s READ, which weighs all twelve clusters however
          far away.
        </p>
      </>
    ),
  },
  {
    id: "gamma",
    name: "Options hedging",
    role: "how far a move travels",
    span: "xl:col-span-6",
    info: (
      <>
        <p>
          Firms that sell options hedge by trading BTC as price moves. In one state they buy rises and sell falls, which
          stretches moves; in the other they do the opposite, which holds price in a range. This never picks a
          direction, it says how far a move is likely to run.
        </p>
        <p>
          <strong className="text-[var(--text)]">Estimated, not measured.</strong> Worked out from Deribit&apos;s open
          options, assuming dealers hold calls and have sold puts. Dealers&apos; real positions are not published.
        </p>
      </>
    ),
  },
  {
    id: "rebal",
    name: "Rebalancing",
    role: "when forced flows are due",
    span: "xl:col-span-6",
    info: (
      <>
        <p>
          Dates when money has to trade whatever the price: month and quarter end (funds resetting their mix), options
          expiry on Deribit, and the monthly bitcoin futures expiry on CME. A date inside the next{" "}
          {RULES.soonHours} hours is flagged. Deribit has an expiry every day, so one is flagged only when it carries
          at least {RULES.expiryShare * 100}% of the estimated dealer hedging in the nearest twelve expiries.
        </p>
        <p>
          It is a schedule, not measured flows: nobody publishes fund rebalancing for free. Times are nominal (the CME
          date moves a day earlier on holidays). ETF activity is trading volume in the bitcoin ETFs against their own
          20-day average, not money going in or out.
        </p>
      </>
    ),
  },
];

export function MechanicsTab() {
  // The volatility test has its own feed, so it renders even when the forces' feeds are down.
  return (
    <div className="space-y-3">
      <Forces />
      <VolLiquidity />
    </div>
  );
}

function Forces() {
  // Same URLs and intervals as the Crypto tab's cards, so the server cache answers both.
  const book = useApi<MechInput["book"]>("/api/crypto/orderbook", 60_000);
  const spot = useApi<MechInput["spot"]>("/api/crypto/cvd?base=BTC&period=1h&limit=200&market=spot", 90_000);
  const perp = useApi<MechInput["perp"]>("/api/crypto/cvd?base=BTC&period=1h&limit=200&market=perp", 90_000);
  const heatmap = useApi<MechInput["heatmap"]>("/api/crypto/liquidations?base=BTC&interval=1h&limit=240", 120_000);
  const gex = useApi<MechInput["gex"]>("/api/crypto/gex?currency=BTC&expiry=all", 300_000);
  const etf = useApi<MechInput["etf"]>("/api/crypto/etf", 900_000);
  const atr = useApi<MechInput["atr"]>("/api/crypto/session-atr", 600_000);
  const link = useApi<MechInput["link"]>("/api/crypto/stocks-link", 900_000);

  const feed: Partial<Record<Force["id"], typeof book | typeof spot | typeof heatmap | typeof gex>> = {
    flow: spot,
    book,
    liq: heatmap,
    gamma: gex,
  };
  const feeds = [book, spot, perp, heatmap, gex, etf, atr, link];
  // The clock comes from a response, never from render, so nothing time-derived can reach prerendered HTML.
  const now = Math.max(0, ...feeds.map((f) => f.fetchedAt ?? 0));
  const dead = now === 0 && feeds.every((f) => f.error);

  if (now === 0)
    return dead ? (
      <ErrorState message="None of the feeds behind this tab came back. They are free and rate-limited, so this usually clears on its own." onRetry={() => feeds.forEach((f) => f.refresh())} />
    ) : (
      <div className="space-y-3 pt-6">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );

  const m = buildMechanics({
    now,
    book: book.data,
    spot: spot.data,
    perp: perp.data,
    heatmap: heatmap.data,
    gex: gex.data,
    etf: etf.data,
    atr: atr.data,
    link: link.data,
  });
  const s = m.setup;
  const head = TONE[m.lead];
  const HeadIcon = head.icon;

  return (
    <div className="space-y-3">
      <Section note="what is mechanically pushing BTC right now, and whether it adds up to a trade">The read</Section>
      <Card
        title="Where the forces point"
        subtitle={`BTC · ${m.loaded} of 5 forces loaded`}
        infoTitle="The mechanics board"
        note="Fixed rules over the numbers below, not an AI and not a forecast: the same numbers always give the same answer. The setup rules have not been tested against history. Liquidation levels and dealer hedging are estimates."
        info={
          <>
            <p>
              This tab reads BTC through five forces that move price mechanically, whatever anyone thinks it is worth:
              market orders, resting orders, forced liquidations, option dealers&apos; hedging, and dated rebalancing.
            </p>
            <p>
              <strong className="text-[var(--text)]">A setup appears only when</strong> order flow is pushing one way,
              neither the order book nor the liquidation map points the other way, and at least one of them backs it.
              Strong means both back it. The stop is one typical session&apos;s range (the larger of the 7- and 30-day
              averages), moved past one of the three biggest resting orders or an estimated liquidation cluster if one
              sits just beyond it. The target is the
              nearest liquidation cluster between {RULES.minReward} and {RULES.maxReward} times the stop distance away;
              with none there, no setup is shown.
            </p>
            <p>
              <strong className="text-[var(--text)]">What it cannot do:</strong> it sees one snapshot a minute, so it
              is built for holds of hours to days, not scalps. It remembers nothing: a setup can disappear on the next
              refresh if the forces stop lining up. The target is an estimated level. Built to inform your own
              judgement, not as advice.
            </p>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <span className={clsx("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md", head.bg, head.cls)}>
              <HeadIcon size={15} strokeWidth={2.4} aria-hidden />
            </span>
            <h3 className="text-[17px] font-semibold leading-snug tracking-tight text-[var(--text)]">{m.headline}</h3>
          </div>

          <div className="rounded-md border border-[var(--border)] bg-[var(--panel-alt)] p-3.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h4 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--faint)]">Trade setup</h4>
              {s.fired && (
                <span
                  className={clsx(
                    "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em]",
                    s.side === "long" ? "bg-[var(--pos-soft)] text-[var(--pos)]" : "bg-[var(--neg-soft)] text-[var(--neg)]",
                  )}
                >
                  {s.side} · {s.grade}
                </span>
              )}
              <span className="text-[10.5px] text-[var(--faint)]">rule-based, untested against history</span>
            </div>
            {s.fired ? (
              <>
                <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Stat label="Entry, around" value={price(s.entry)} />
                  <Stat label="Stop" value={price(s.stop)} delta={<span className="text-[var(--muted)]">{s.stopPct.toFixed(1)}% away · {s.stopMoved ? "moved past a nearby level" : "measured"}</span>} />
                  <Stat label="Target" value={price(s.target)} delta={<span className="text-[var(--accent)]">estimated level</span>} />
                  <Stat label="Reward to risk" value={`${s.reward.toFixed(1)}x`} />
                </div>
                <p className="mt-3 max-w-[80ch] text-[12.5px] leading-relaxed text-[var(--text)]">{s.because}</p>
                <ul className="mt-1.5 max-w-[80ch] space-y-1 text-[11.5px] leading-relaxed text-[var(--muted)]">
                  {s.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-2 max-w-[80ch] text-[12.5px] leading-relaxed text-[var(--muted)]">{s.why}</p>
            )}
          </div>
        </div>
      </Card>

      <Section note="order flow leads, the next two confirm or cancel, the last two never pick a side">The five forces</Section>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        {FORCES.map((meta) => {
          const f = m.forces.find((x) => x.id === meta.id);
          const src = feed[meta.id];
          const tone = f ? toneOf(f) : TONE.flat;
          const Icon = tone.icon;
          return (
            <Card
              key={meta.id}
              className={meta.span}
              title={meta.name}
              subtitle={meta.role}
              info={meta.info}
              note={f?.modelled ? "Estimated, not measured. See the info button for what it is modelled from." : undefined}
            >
              {!f ? (
                src?.isLoading ? (
                  <Skeleton className="h-32 w-full" />
                ) : (
                  <ErrorState message={src?.error ?? "This feed came back without enough data to read."} onRetry={src?.refresh} />
                )
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className={clsx("grid h-6 w-6 shrink-0 place-items-center rounded-md", tone.bg, tone.cls)}>
                      <Icon size={13} strokeWidth={2.4} aria-hidden />
                    </span>
                    <span className={clsx("font-mono text-[11px] font-semibold uppercase tracking-[0.14em]", tone.cls)}>{f.state}</span>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-[var(--text)]">{f.verdict}</p>
                  {f.levels.length > 0 && (
                    <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                      {f.levels.map((l) => (
                        <li key={l.label} className="py-2">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-[11.5px] font-medium text-[var(--muted)]">{l.label}</span>
                            <span className="tnum text-[13px] font-semibold text-[var(--accent)]">{l.value}</span>
                          </div>
                          {l.note && <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--faint)]">{l.note}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
