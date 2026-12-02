"use client";

import { AlertTriangle, Minus, TrendingDown, TrendingUp } from "lucide-react";
import clsx from "clsx";
import { Card, ErrorState, Skeleton } from "@/components/ui/Card";
import { useApi } from "@/lib/useApi";
import { buildWrap, type Signal, type WrapInput } from "@/lib/wrap";

/**
 * The closing summary of the Crypto tab: everything above it, weighed into one call.
 *
 * While every widget sits at its default it fetches nothing new: each URL and refresh
 * interval below is character-for-character the one that widget already polls, so SWR
 * hands both hooks the same in-flight request and the same cached answer. Change a
 * widget's default URL and you must change its twin here, or the tab starts fetching
 * that route twice; the check is the network panel, where each route appears once.
 *
 * The moment a reader moves one of those controls the two part company, and that is a
 * real extra request: switching DVOL to 30d leaves the wrap polling 90d beside it, a
 * second cache key and a second Deribit fetch. Nine of the seventeen routes have such a
 * control. It is bounded — one extra key per control moved, all of it behind `cached()`
 * — but "this section costs nothing upstream" is only true of the untouched page.
 *
 * Following the reader's timeframe buttons instead was rejected: the wrap would then be a
 * summary of whatever combination of windows happened to be selected — a 5-minute flow
 * reading weighed against a yearly locked-value one — and no two people looking at the
 * same dashboard would see the same call. It reads each widget's default view and the
 * footer says so.
 */

// The words are the READ strip's own (ui/Card.tsx): one vocabulary across the tab, so a
// reading the wrap counts as "caution" is not called something else two inches above it.
const TONE = {
  bullish: { icon: TrendingUp, cls: "text-[var(--pos)]", bg: "bg-[var(--pos-soft)]", word: "leaning up" },
  bearish: { icon: TrendingDown, cls: "text-[var(--neg)]", bg: "bg-[var(--neg-soft)]", word: "leaning down" },
  warning: { icon: AlertTriangle, cls: "text-[var(--accent)]", bg: "bg-[var(--accent-soft)]", word: "caution" },
  neutral: { icon: Minus, cls: "text-[var(--muted)]", bg: "bg-[var(--panel-alt)]", word: "no lean" },
} as const;

const STANCE = { up: TONE.bullish, down: TONE.bearish, flat: TONE.neutral } as const;

/** The order of the strip, which is also the order of the legend: up, crowded, flat, down. */
const BANDS = ["bullish", "warning", "neutral", "bearish"] as const;

function Balance({ signals }: { signals: Signal[] }) {
  const total = signals.reduce((a, s) => a + s.weight, 0);
  if (!total) return null;
  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--panel-alt)]">
      {BANDS.map((tone) => {
        const w = signals.filter((s) => s.tone === tone).reduce((a, s) => a + s.weight, 0);
        if (!w) return null;
        return (
          <span
            key={tone}
            // Width is the WEIGHTED share, the same number the stance is computed from,
            // so the bar can never show a majority the sentence beside it contradicts.
            style={{ width: `${(w / total) * 100}%` }}
            className={clsx(
              tone === "bullish" && "bg-[var(--pos)]",
              tone === "bearish" && "bg-[var(--neg)]",
              tone === "warning" && "bg-[var(--accent)]",
              tone === "neutral" && "bg-[var(--border-strong)]",
            )}
          />
        );
      })}
    </div>
  );
}

/**
 * Slow line-work under the section, and nothing more: it carries no data, so it is
 * `aria-hidden` and drawn in the page's own hairline colours rather than in the gain
 * and loss ones, which would read as a chart. Two tiles of an identical wave in one
 * 2400-unit path, drifting exactly one tile: the loop is seamless because each wave
 * completes a whole number of cycles per tile.
 */
const WAVES = [
  { amp: 13, freq: 2, phase: 0, y: 62, stroke: "var(--accent-line)", width: 1.1, seconds: 64 },
  { amp: 20, freq: 1, phase: 1.1, y: 70, stroke: "var(--spine)", width: 1, seconds: 96 },
  { amp: 9, freq: 3, phase: 2.4, y: 78, stroke: "var(--border-strong)", width: 1, seconds: 48 },
  { amp: 26, freq: 1, phase: 3.6, y: 66, stroke: "var(--border)", width: 1.4, seconds: 140 },
  { amp: 6, freq: 4, phase: 0.6, y: 86, stroke: "var(--accent-line)", width: 0.8, seconds: 112 },
];

const TILE = 1200;
const wavePath = ({ amp, freq, phase, y }: (typeof WAVES)[number]) => {
  let d = "";
  for (let x = 0; x <= TILE * 2; x += 15) {
    const py = y + Math.sin(((x / TILE) * Math.PI * 2 * freq) + phase) * amp;
    d += `${x ? "L" : "M"}${x} ${py.toFixed(2)} `;
  }
  return d.trim();
};
/** Built once at module load: the geometry is fixed, and seventeen polling hooks settle above it. */
const PATHS = WAVES.map((w) => ({ ...w, d: wavePath(w) }));

function Vectors() {
  return (
    <div
      aria-hidden
      // Faded top and bottom so the band emerges from the page and dissolves back into
      // it rather than sitting in a box of its own.
      className="pointer-events-none mt-4 select-none [mask-image:linear-gradient(to_bottom,transparent,black_40%,transparent)]"
    >
      <svg viewBox={`0 0 ${TILE} 140`} preserveAspectRatio="none" className="h-28 w-full md:h-36">
        {PATHS.map((w, i) => (
          <g key={i} className="wrap-drift" style={{ animationDuration: `${w.seconds}s` }}>
            <path d={w.d} fill="none" stroke={w.stroke} strokeWidth={w.width} vectorEffect="non-scaling-stroke" />
          </g>
        ))}
      </svg>
    </div>
  );
}

export function WrapCard() {
  // One hook per widget above, each matching that widget's default URL and interval exactly.
  const news = useApi<WrapInput["news"]>("/api/crypto/news", 300_000);
  const heatmap = useApi<WrapInput["heatmap"]>("/api/crypto/liquidations?base=BTC&interval=1h&limit=240", 120_000);
  const oi = useApi<WrapInput["oi"]>("/api/crypto/oi?base=BTC&period=1h&limit=168", 120_000);
  const oiDominance = useApi<WrapInput["oiDominance"]>("/api/crypto/oi-dominance", 180_000);
  const dvol = useApi<WrapInput["dvol"]>("/api/crypto/dvol?currency=BTC&range=90d", 300_000);
  const gex = useApi<WrapInput["gex"]>("/api/crypto/gex?currency=BTC&expiry=all", 300_000);
  const funding = useApi<WrapInput["funding"]>("/api/crypto/funding", 60_000);
  const cvdSpot = useApi<WrapInput["cvdSpot"]>("/api/crypto/cvd?base=BTC&period=1h&limit=200&market=spot", 90_000);
  const cvdPerp = useApi<WrapInput["cvdPerp"]>("/api/crypto/cvd?base=BTC&period=1h&limit=200&market=perp", 90_000);
  const whales = useApi<WrapInput["whales"]>("/api/crypto/whales", 300_000);
  const ratios = useApi<WrapInput["ratios"]>("/api/crypto/ratios?interval=4h&limit=180", 300_000);
  const volume = useApi<WrapInput["volume"]>("/api/crypto/volume", 180_000);
  const sectors = useApi<WrapInput["sectors"]>("/api/crypto/sectors", 300_000);
  const tvl = useApi<WrapInput["tvl"]>("/api/defi/tvl?range=1y", 600_000);
  const fees = useApi<WrapInput["fees"]>("/api/defi/fees?range=90d", 600_000);
  const etf = useApi<WrapInput["etf"]>("/api/crypto/etf", 900_000);
  const dat = useApi<WrapInput["dat"]>("/api/crypto/dat", 900_000);
  // The watchlist, for its level alone — it is not one of the readings. Same URL and
  // interval as the Watchlist card, so SWR serves both hooks one request.
  const watch = useApi<WrapInput["watch"]>("/api/crypto/watchlist", 900_000);

  // `watch` is deliberately absent: these decide whether the whole section can render at
  // all, and a live watchlist beside seventeen dead feeds would print "not enough
  // readings" where an ErrorState belongs.
  const feeds = [news, heatmap, oi, oiDominance, dvol, gex, funding, cvdSpot, cvdPerp, whales, ratios, volume, sectors, tvl, fees, etf, dat];
  // Skeleton only while NOTHING has arrived AND nothing has failed. After that the wrap
  // renders on what it has and says how much that was — waiting for all seventeen would
  // leave the section blank whenever one of them is down.
  //
  // `useApi` returns undefined data for a failure as well as for a pending load, so the
  // two have to be told apart here: without the error arm, a total outage shimmered for
  // ever with no message and no Retry, where every other widget on the tab shows an
  // ErrorState (CLAUDE.md, fail-soft contract).
  const dead = feeds.every((f) => f.data === undefined && f.error);
  const cold = !dead && feeds.every((f) => f.data === undefined);

  const wrap = buildWrap({
    news: news.data,
    heatmap: heatmap.data,
    oi: oi.data,
    oiDominance: oiDominance.data,
    dvol: dvol.data,
    gex: gex.data,
    funding: funding.data,
    cvdSpot: cvdSpot.data,
    cvdPerp: cvdPerp.data,
    whales: whales.data,
    ratios: ratios.data,
    volume: volume.data,
    sectors: sectors.data,
    tvl: tvl.data,
    fees: fees.data,
    etf: etf.data,
    dat: dat.data,
    watch: watch.data,
  });

  const stance = STANCE[wrap.stance];
  const StanceIcon = wrap.stretched ? TONE.warning.icon : stance.icon;
  const stanceCls = wrap.stretched ? TONE.warning.cls : stance.cls;
  const stanceBg = wrap.stretched ? TONE.warning.bg : stance.bg;

  return (
    <>
      <Card
        title="Where this leaves the market"
        // No stance in the header when the wrap declined to make one — it read
        // "4 of 18 readings · no lean" above a headline saying it could not call it.
        subtitle={
          cold || dead
            ? "weighing the page"
            : `${wrap.loaded} of ${wrap.total} readings${wrap.called ? ` · ${stance.word}` : ""}`
        }
        infoTitle="The wrap-up"
        note={
          cold || dead
            ? undefined
            : `Built from the ${wrap.loaded} widget readings on this page that loaded, each read in its default view — changing a timeframe button above does not change this. Written by rules with fixed thresholds, not by an AI — the same numbers always produce the same call. Includes modelled figures (liquidation map, dealer gamma, ETF demand), each named as modelled where it is used.`
        }
        info={
          <>
            <p>
              This is the whole Crypto tab weighed into one call. It takes the plain-English READ that each
              widget above already prints, counts which way they lean, and says what the balance of them adds
              up to — plus the levels that would change it.
            </p>
            <p>
              <strong className="text-[var(--text)]">How the weighing works:</strong> a reading counts full
              weight when it is measured rather than estimated and points a direction on its own — open
              interest, the funding board, spot flow, locked value and protocol fees. Every other reading
              counts half, because its own explanation hedges it: estimated figures, one-venue views, a single
              day of sector movement, and readings that say where money is moving inside crypto rather than
              where crypto is going.
            </p>
            <p>
              <strong className="text-[var(--text)]">&quot;Fragile&quot; in the headline</strong> means
              something underneath the direction is brittle. Six of the readings can flag that — leverage
              chasing a move, a funding board crowded to one side, volatility compressed, leverage rotated
              into the riskier coins, turnover draining, and option dealers positioned to amplify moves
              rather than damp them. When at least half of those that loaded are flagging, the headline says
              so and the paragraph below names which ones.
            </p>
            <p>
              <strong className="text-[var(--text)]">What it cannot do:</strong> it is a weight of evidence,
              not a forecast, and it can only weigh what came back — if fewer than ten readings load it says so
              instead of calling a direction. It reads each widget in its default view, so changing a
              timeframe button above does not change this.
            </p>
            <p className="text-[var(--faint)]">
              No extra data is fetched for this section; it re-reads what the widgets above already hold.
            </p>
          </>
        }
      >
        {cold && (
          <div className="space-y-3">
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-1.5 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}

        {dead && (
          <ErrorState
            message="None of the readings on this page came back, so there is nothing to weigh. These feeds are free and rate-limited, so this usually clears on its own."
            onRetry={() => feeds.forEach((f) => f.refresh())}
          />
        )}

        {!cold && !dead && (
          <div className="space-y-5">
            <div>
              <div className="flex items-start gap-3">
                <span className={clsx("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md", stanceBg, stanceCls)}>
                  <StanceIcon size={15} strokeWidth={2.4} aria-hidden />
                </span>
                {/* Prose, so sans — the instrument labels itself in mono, it does not talk in it. */}
                <h3 className="text-[17px] font-semibold leading-snug tracking-tight text-[var(--text)]">
                  {wrap.headline}
                </h3>
              </div>
              {/* No bar when the wrap declined to call anything: splitting four readings
                  into a direction is the same claim the headline just refused to make. */}
              {wrap.called && (
              <div className="mt-3">
                <Balance signals={wrap.signals} />
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[var(--faint)]">
                  {BANDS.map((tone) => {
                    const n = wrap.signals.filter((s) => s.tone === tone).length;
                    if (!n) return null;
                    return (
                      <span key={tone} className="flex items-center gap-1.5">
                        <span
                          className={clsx(
                            "h-1.5 w-1.5 rounded-full",
                            tone === "bullish" && "bg-[var(--pos)]",
                            tone === "bearish" && "bg-[var(--neg)]",
                            tone === "warning" && "bg-[var(--accent)]",
                            tone === "neutral" && "bg-[var(--border-strong)]",
                          )}
                        />
                        {n} {TONE[tone].word}
                      </span>
                    );
                  })}
                  {/* The counts and the bar measure different things and sit two pixels
                      apart: six half-weight readings can outnumber five full-weight ones
                      while taking less of the bar. Said, rather than left to be noticed. */}
                  <span className="basis-full text-[var(--faint)] sm:basis-auto">
                    · bar is weighted, the counts are not
                  </span>
                </div>
              </div>
              )}
            </div>

            <p className="max-w-[70ch] text-[12.5px] leading-relaxed text-[var(--muted)]">{wrap.thesis}</p>

            {wrap.watch.length > 0 && (
              <div>
                <h4 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--faint)]">
                  What to watch next
                </h4>
                <ul className="mt-2 divide-y divide-[var(--border)] border-t border-[var(--border)]">
                  {wrap.watch.map((w) => (
                    // Three columns rather than two, so the levels line up in a column of
                    // their own: with the name and the level sharing a cell, every row
                    // started its number at a different x and the list read as a paragraph.
                    // Below the breakpoint they sit on one line, name left, level right.
                    <li key={w.what} className="grid gap-x-5 gap-y-1 py-2.5 md:grid-cols-[11rem_9rem_1fr]">
                      <span className="flex items-baseline justify-between gap-3 text-[12px] font-medium text-[var(--text)] md:contents">
                        <span className="md:truncate">{w.what}</span>
                        <span className="tnum text-[13px] font-semibold text-[var(--accent)]">{w.level}</span>
                      </span>
                      <p className="max-w-[70ch] text-[11.5px] leading-relaxed text-[var(--muted)]">{w.why}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Card>
      <Vectors />
    </>
  );
}
