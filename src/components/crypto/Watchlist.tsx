"use client";

import clsx from "clsx";
import { Card, ErrorState, Skeleton } from "@/components/ui/Card";
import { useApi } from "@/lib/useApi";
import { RULES, type Signal, type WatchRow } from "@/lib/watchlist";
import { pct, price, since, toneClass, usd } from "@/lib/format";

type Watchlist = {
  rows: WatchRow[];
  counts: { scanned: number; cheap: number; covered: number };
  scannedAt: number;
};

/** "now" reads better than "0 bars ago" on the bar that just closed. */
const age = (barsAgo: number, tf: string) =>
  barsAgo === 0 ? `on the last ${tf} candle` : `${barsAgo} ${tf} candle${barsAgo === 1 ? "" : "s"} ago`;

function Badge({ signal }: { signal: Signal }) {
  const cross = signal.kind === "cross";
  return (
    <span
      title={
        cross
          ? `The ${RULES.fast} crossed above the ${RULES.slow} ${age(signal.barsAgo, signal.tf)}, on ${signal.volMult.toFixed(1)}x its usual volume.`
          : `Closed above every close of the last ${RULES.highWindow} days, on ${signal.volMult.toFixed(1)}x its usual volume. It cleared ${price(signal.level)}.`
      }
      className={clsx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.12em]",
        cross
          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
          : "border-[var(--pos)] bg-[var(--pos-soft)] text-[var(--pos)]",
      )}
    >
      {cross ? `${signal.tf} ${RULES.fast}/${RULES.slow} cross` : `${RULES.highWindow}d high`}
      <span className="tnum opacity-70">{signal.volMult.toFixed(1)}x</span>
    </span>
  );
}

const INFO = (
  <>
    <p>
      A shortlist, not a recommendation. It starts with the {RULES.scan} biggest coins by trading volume, keeps
      only the ones that are cheap to hold — and then lists the ones where something just happened.
    </p>
    <p>
      <strong className="text-[var(--text)]">Cheap to hold</strong> means the funding payment is below{" "}
      {RULES.maxApr}% a year: either shorts are paying longs, or longs are paying almost nothing. Nobody is
      crowded into the trade yet, so there is less built-up leverage to unwind if it moves.
    </p>
    <p>
      <strong className="text-[var(--text)]">Signal one: the {RULES.fast}/{RULES.slow} cross.</strong> Take the
      average price over the last {RULES.fast} candles, and the average over the last {RULES.slow}. The short
      average reacts to a move first. When it crosses above the long one, the recent stretch has been stronger
      than the longer stretch — the usual marker that a trend has turned up. (They are weighted averages, so
      the newest candles count for more than the oldest.) Checked on both the 12-hour and the daily candles,
      and only counted for the last {RULES.freshBars} candles, so old crosses drop off the list.
    </p>
    <p>
      <strong className="text-[var(--text)]">Signal two: the {RULES.highWindow}-day high.</strong> The coin
      finished a day above every daily close of the last {RULES.highWindow} days. Measured on where it closed,
      not on the highest price it touched: a coin that spikes and gets sold back down the same day has been
      rejected, not broken out, and counting that spike would put it on this list. The price it cleared is
      shown under its current price, because that is the level that matters if it comes back to test it.
    </p>
    <p>
      Both signals need volume behind them — at least {RULES.volMult}x what that coin normally trades in a
      candle — or a quiet drift over a line would count as an event. The figure on each badge is exactly that
      multiple: &ldquo;4.1x&rdquo; means four times its usual volume went through.
    </p>
    <p className="text-[var(--faint)]">
      Measured, not modelled: these are Binance candles and the same blended funding shown in the Funding
      section above. Signals are read off finished candles only, so a breakout today appears once the day
      closes — an unfinished candle can take back its own high, and its volume is not comparable yet.
    </p>
  </>
);

/**
 * An empty list has three causes and they are not interchangeable. Nothing cheap is a
 * statement about the whole market. Nothing checked is a statement about this scan, not
 * about the coins. Only the third case has actually looked and found nothing — saying
 * "none of them" over coins that were never read is the line-fires-on-missing-data
 * failure CLAUDE.md rules out.
 */
function emptyReason({ scanned, cheap, covered }: { scanned: number; cheap: number; covered: number }): string {
  if (cheap === 0)
    return `None of the top ${scanned} coins are cheap to hold right now — funding is above ${RULES.maxApr}% a year across the board.`;
  if (covered === 0)
    return `${cheap} of the top ${scanned} coins are cheap to hold, but none of them could be checked for a signal — the last scan got no candles back.`;
  const held = `${cheap} of the top ${scanned} coins are cheap to hold`;
  return covered === cheap
    ? `${held}, and none of them crossed up or made a new ${RULES.highWindow}-day high on volume.`
    : `${held}. Of the ${covered} we could check, none crossed up or made a new ${RULES.highWindow}-day high on volume.`;
}

export function WatchlistCard() {
  const { data, error, isLoading, refresh } = useApi<Watchlist>("/api/crypto/watchlist", 900_000);

  const counts = data?.counts;
  const missing = counts ? counts.cheap - counts.covered : 0;

  return (
    <Card
      title="Cheap funding, fresh signal"
      subtitle={
        counts
          ? `${counts.scanned} scanned · ${counts.cheap} cheap to hold · ${data!.rows.length} with a signal`
          : `The top ${RULES.scan} coins, filtered to the ones nobody is crowded into`
      }
      info={INFO}
      infoTitle="The watchlist"
      note={
        `Cheap to hold is blended funding under ${RULES.maxApr}% APR, read live. A signal needs ${RULES.volMult}x normal volume behind it and is read off finished candles, so it appears when the candle closes.` +
        // Guarded, not assumed: a payload held over from an older shape of this route has
        // no timestamp, and `since(undefined)` prints "NaNd ago" into the note. Seen once,
        // from a browser-cached response during development.
        (Number.isFinite(data?.scannedAt) ? ` Candles last checked ${since(data!.scannedAt)}.` : "")
      }
    >
      {isLoading && <Skeleton className="h-[200px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}

      {data && data.rows.length === 0 && (
        <p className="py-6 text-center text-[12px] leading-relaxed text-[var(--muted)]">
          Nothing on the list today.
          <br />
          <span className="text-[var(--faint)]">{emptyReason(counts!)}</span>
        </p>
      )}

      {data && data.rows.length > 0 && (
        <div className="-mx-3.5 overflow-x-auto">
          <table className="w-full border-collapse text-[11.5px]">
            <thead>
              <tr className="border-b border-[var(--border)]">
                <th className="px-3.5 py-2 text-left font-medium text-[var(--faint)]">Asset</th>
                <th className="px-2 py-2 text-right font-medium text-[var(--faint)]">Funding</th>
                <th className="px-2 py-2 text-right font-medium text-[var(--faint)]">Price</th>
                <th className="px-2 py-2 text-right font-medium text-[var(--faint)]">24h</th>
                <th className="px-2 py-2 text-left font-medium text-[var(--faint)]">Signal</th>
                <th className="px-3.5 py-2 text-right font-medium text-[var(--faint)]">24h vol</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.base} className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--panel-alt)]">
                  <td className="px-3.5 py-2 font-medium text-[var(--text)]">{r.base}</td>
                  {/* Funding keeps the Funding section's own convention rather than the
                      page's gain/loss one: blue is shorts paying longs, and on this card
                      that is the good side. Green here would say "up", which it is not. */}
                  <td
                    className="tnum px-2 py-2 text-right"
                    style={{ color: r.apr < 0 ? "var(--cool)" : "var(--muted)" }}
                  >
                    {/* Two decimals, not one: a coin paying 4.977% rounds to "5.0%" and
                        then sits under a note saying cheap is under 5%, which reads as a
                        card contradicting itself. Observed on HBAR. */}
                    {r.apr.toFixed(2)}%
                  </td>
                  {/* The level a breakout cleared is the actionable number on this row —
                      it is what becomes support if the break holds — so it is rendered,
                      not hidden in a hover tooltip that touch and keyboard never reach. */}
                  <td className="tnum px-2 py-2 text-right text-[var(--muted)]">
                    {price(r.price)}
                    {r.signals.map((sig) =>
                      sig.kind === "high" ? (
                        <span key="cleared" className="block text-[10px] text-[var(--faint)]">
                          cleared {price(sig.level)}
                        </span>
                      ) : null,
                    )}
                  </td>
                  <td className={clsx("tnum px-2 py-2 text-right", toneClass(r.change24hPct))}>
                    {pct(r.change24hPct, 1)}
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex flex-wrap gap-1">
                      {r.signals.map((s, i) => (
                        <Badge key={`${s.kind}-${s.tf}-${i}`} signal={s} />
                      ))}
                    </div>
                  </td>
                  <td className="tnum px-3.5 py-2 text-right text-[var(--muted)]">{usd(r.volUsd24h, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Counted separately from a quiet coin: one whose candles never arrived, or one
          that only turned cheap since the last scan, was never examined — and "none
          fired" over a list that was never fully read is a line firing on missing data. */}
      {data && missing > 0 && (
        <p className="mt-3 text-[10.5px] text-[var(--faint)]">
          {missing} of the {counts!.cheap} cheap coins {missing === 1 ? "was" : "were"} not checked in the last
          scan — either no Binance candles for {missing === 1 ? "it" : "them"}, or {missing === 1 ? "it" : "they"}{" "}
          only turned cheap since.
        </p>
      )}
    </Card>
  );
}
