"use client";

import clsx from "clsx";
import { ExternalLink } from "lucide-react";
import { Card, ErrorState, Skeleton } from "@/components/ui/Card";
import { useApi } from "@/lib/useApi";
import { readWhales } from "@/lib/reads";
import { pct, price, usd } from "@/lib/format";

type Tag = "hedged" | "balanced" | "maker";

type Position = {
  address: string;
  tags?: Tag[];
  hedgeRatio: number | null;
  coin: string;
  side: "long" | "short";
  notional: number;
  entry: number | null;
  leverage: number;
  pnl: number;
  roe: number;
  liquidation: number | null;
  liquidationDistance: number | null;
};

type Whales = {
  positions: Position[];
  coins: {
    coin: string;
    long: number;
    short: number;
    total: number;
    skew: number;
    traders: number;
    topTwoShare: number;
  }[];
  scanned: number;
  holding: number;
  totalNotional: number;
  positionCount: number;
};

const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Labels and the sentence behind each guess, shown on hover. */
const TAGS: Record<Tag, { label: string; why: (p: Position) => string }> = {
  hedged: {
    label: "hedged",
    why: (p) =>
      `Possible delta-neutral hedge: this account holds ${p.coin} as spot on Hyperliquid worth ${((p.hedgeRatio ?? 0) * 100).toFixed(0)}% of this short, so the two largely cancel.`,
  },
  balanced: {
    label: "balanced",
    why: () =>
      "This account's perp longs and shorts roughly offset in dollars (within a quarter of each other). Different coins move differently, so offset in dollars is not the same as no risk.",
  },
  maker: {
    label: "market maker",
    why: () =>
      "Likely a firm: most of this account's last 14 days of volume was resting orders, on hundreds of millions of dollars traded, which is how market makers trade rather than one person.",
  },
};

export function WhalesCard() {
  const { data, error, isLoading, refresh } = useApi<Whales>("/api/crypto/whales", 300_000);

  return (
    <Card
      read={data ? readWhales(data) : null}
      weight="primary"
      hideTitle
      title="Whale positions"
      subtitle={
        data
          ? `${usd(data.totalNotional)} held by the ${data.holding} desks holding, of ${data.scanned} scanned on Hyperliquid`
          : "Largest live positions on Hyperliquid"
      }
      info={
        <>
          <p>
            Hyperliquid is an exchange that runs on its own chain, which means every trader&apos;s position is
            public. This opens the largest active accounts and lists what they are actually holding right now:
            size in dollars, entry price, leverage, profit so far, and the price that would wipe them out.
          </p>
          <p>
            <strong className="text-[var(--text)]">This is measured, not modelled</strong> — it is the
            exchange&apos;s own record of live positions, not an estimate. The addresses are real; paste one into
            Arkham or Debank if you want to work out who it belongs to.
          </p>
          <p>
            <strong className="text-[var(--text)]">The catch, and it matters:</strong> a lot of these accounts
            are market makers, whose short here is the other half of spot they hold somewhere else. So a heavy
            short lean is not automatically a bearish vote — it is often just a hedge. Read it as where the
            leverage sits, not as what smart money thinks.
          </p>
          <p>
            <strong className="text-[var(--text)]">Read &quot;top 2&quot; before you read the lean.</strong> A
            coin can show eighteen desks leaning short while half those dollars are two books. When that figure
            is high, the tile is telling you about two traders rather than about a consensus.
          </p>
          <p>
            <strong className="text-[var(--text)]">The tags are educated guesses, not identities.</strong> Hover
            one for the reason. <em>Hedged</em>: a short where the same account holds at least half that size of
            the coin as spot on Hyperliquid, so the two largely cancel. <em>Balanced</em>: the account&apos;s perp
            longs and shorts are within a quarter of each other in dollars, which is not the same as no risk. <em>Market maker</em>: at least 70% of the
            account&apos;s last 14 days of volume was resting orders, on over $250M traded, which is how a firm
            trades rather than one person. A short with no tag can still be a hedge: most desks hold their spot on
            other exchanges, which this cannot see.
          </p>
          <p>
            The small percentage beside each profit figure is the return on the margin that trader put up, not
            on the position&apos;s full size — which is why leverage pushes it past 100% so easily.
          </p>
          <p className="text-[var(--faint)]">
            One exchange only. A desk trading on Binance, or holding spot on-chain, does not appear here at all.
            &quot;To liq&quot; is how far price has to travel from where it is now to force that position closed.
          </p>
        </>
      }
      note={
        data
          ? `${data.positionCount} open positions across the accounts scanned · updates every 5 minutes`
          : undefined
      }
    >
      {isLoading && <Skeleton className="h-[360px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}

      {data && (
        <div className="space-y-4">
          {/* Where the leverage sits, by coin. */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
            {data.coins.map((c) => {
              const longShare = c.total > 0 ? (c.long / c.total) * 100 : 0;
              return (
                <div key={c.coin} className="rounded-lg border border-[var(--border)] p-2">
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-[11.5px] font-semibold text-[var(--text)]">{c.coin}</span>
                    <span className="tnum text-[10px] text-[var(--faint)]">{usd(c.total)}</span>
                  </div>
                  <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-[var(--panel-alt)]">
                    <div className="bg-[var(--pos)]" style={{ width: `${longShare}%` }} />
                    <div className="bg-[var(--neg)]" style={{ width: `${100 - longShare}%` }} />
                  </div>
                  <div className="mt-1 flex items-baseline justify-between text-[9.5px] text-[var(--faint)]">
                    {c.skew === 0 ? (
                      <span>evenly split</span>
                    ) : (
                      <span className={c.skew > 0 ? "text-[var(--pos)]" : "text-[var(--neg)]"}>
                        {c.skew > 0 ? "net long" : "net short"} {Math.abs(c.skew).toFixed(0)}%
                      </span>
                    )}
                    <span title="Share of this coin's whale money held by the two biggest books">
                      {c.traders} desks · top 2 = {c.topTwoShare.toFixed(0)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="text-[9.5px] uppercase tracking-wider text-[var(--faint)]">
                  <th className="px-1 py-1.5 text-left font-medium">Coin</th>
                  <th className="px-1 py-1.5 text-right font-medium">Size</th>
                  <th className="px-1 py-1.5 text-right font-medium">Lev</th>
                  <th className="px-1 py-1.5 text-right font-medium">Entry</th>
                  <th className="px-1 py-1.5 text-right font-medium">P&amp;L</th>
                  <th className="px-1 py-1.5 text-right font-medium">To liq</th>
                  <th className="px-1 py-1.5 text-right font-medium">Trader</th>
                </tr>
              </thead>
              <tbody>
                {data.positions.map((p) => (
                  <tr
                    key={`${p.address}-${p.coin}`}
                    className="border-t border-[var(--border)] hover:bg-[var(--panel-alt)]"
                  >
                    <td className="px-1 py-1.5">
                      <span className="text-[11.5px] font-medium text-[var(--text)]">{p.coin}</span>
                      <span
                        className={clsx(
                          "ml-1.5 rounded px-1 py-0.5 text-[9px] font-semibold uppercase",
                          p.side === "long"
                            ? "bg-[var(--pos-soft)] text-[var(--pos)]"
                            : "bg-[var(--neg-soft)] text-[var(--neg)]",
                        )}
                      >
                        {p.side}
                      </span>
                    </td>
                    <td className="tnum px-1 py-1.5 text-right text-[11.5px] text-[var(--text)]">
                      {usd(p.notional)}
                    </td>
                    <td className="tnum px-1 py-1.5 text-right text-[11px] text-[var(--muted)]">{p.leverage}x</td>
                    <td className="tnum px-1 py-1.5 text-right text-[11px] text-[var(--muted)]">
                      {p.entry == null ? "—" : price(p.entry)}
                    </td>
                    <td
                      className={clsx(
                        "tnum px-1 py-1.5 text-right text-[11.5px]",
                        p.pnl >= 0 ? "text-[var(--pos)]" : "text-[var(--neg)]",
                      )}
                    >
                      {p.pnl >= 0 ? "+" : "-"}
                      {usd(Math.abs(p.pnl))}
                      <span className="ml-1 text-[9.5px] text-[var(--faint)]">{pct(p.roe, 0)}</span>
                    </td>
                    <td className="tnum px-1 py-1.5 text-right text-[11px]">
                      {p.liquidationDistance == null ? (
                        <span className="text-[var(--faint)]">—</span>
                      ) : (
                        <span
                          className={
                            Math.abs(p.liquidationDistance) < 15 ? "text-[var(--neg)]" : "text-[var(--muted)]"
                          }
                        >
                          {Math.abs(p.liquidationDistance).toFixed(0)}%
                        </span>
                      )}
                    </td>
                    <td className="px-1 py-1.5 text-right">
                      {/* `?? []`: a payload cached before tags existed must not take the page down. */}
                      {(p.tags ?? []).map((t) => (
                        <span
                          key={t}
                          title={TAGS[t].why(p)}
                          className="mr-1.5 inline-block rounded border border-[var(--border-strong)] px-1 py-px font-mono text-[9px] uppercase tracking-wider text-[var(--muted)]"
                        >
                          {TAGS[t].label}
                        </span>
                      ))}
                      <a
                        href={`https://app.hyperliquid.xyz/explorer/address/${p.address}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tnum inline-flex items-center gap-1 text-[10.5px] text-[var(--muted)] hover:text-[var(--accent)]"
                      >
                        {short(p.address)}
                        <ExternalLink size={9} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
