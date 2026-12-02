"use client";

import type { ReactNode } from "react";
import clsx from "clsx";
import { Check, CircleHelp, Minus, X } from "lucide-react";
import { Card, ErrorState, Skeleton } from "@/components/ui/Card";
import { LineSeries } from "@/components/ui/Charts";
import { Section } from "@/components/tabs/CryptoTab";
import { useApi } from "@/lib/useApi";
import type { Tone, Verdict, VolLiquidity as Data } from "@/lib/volLiquidity";

const TONE: Record<Tone, { icon: typeof Check; cls: string; bg: string; word: string }> = {
  yes: { icon: Check, cls: "text-[var(--accent)]", bg: "bg-[var(--accent-soft)]", word: "backs the theory" },
  partly: { icon: Minus, cls: "text-[var(--muted)]", bg: "bg-[var(--panel-alt)]", word: "backs it in part" },
  no: { icon: X, cls: "text-[var(--muted)]", bg: "bg-[var(--panel-alt)]", word: "does not back it" },
  na: { icon: CircleHelp, cls: "text-[var(--faint)]", bg: "bg-[var(--panel-alt)]", word: "could not run" },
};

function Chip({ tone, size = 13 }: { tone: Tone; size?: number }) {
  const t = TONE[tone];
  const Icon = t.icon;
  return (
    <span className={clsx("grid shrink-0 place-items-center rounded-md", size > 13 ? "h-7 w-7" : "h-6 w-6", t.bg, t.cls)}>
      <Icon size={size} strokeWidth={2.4} aria-hidden />
      <span className="sr-only">{t.word}</span>
    </span>
  );
}

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const signed = (v: number, digits = 2) => `${v > 0 ? "+" : ""}${v.toFixed(digits)}`;
const pctOf = (v: number, digits = 2) => `${signed(v * 100, digits)}%`;

/** One reading under a test: label and value, a plain note beneath. */
function Rows({ rows }: { rows: { label: string; value: string; note?: ReactNode }[] }) {
  return (
    <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
      {rows.map((r) => (
        <li key={r.label} className="py-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[11.5px] font-medium text-[var(--muted)]">{r.label}</span>
            <span className="tnum shrink-0 text-[13px] font-semibold text-[var(--accent)]">{r.value}</span>
          </div>
          {r.note && <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--faint)]">{r.note}</p>}
        </li>
      ))}
    </ul>
  );
}

function Test({ title, asks, verdict, info, children }: { title: string; asks: string; verdict: Verdict; info: ReactNode; children: ReactNode }) {
  return (
    <Card className="xl:col-span-6" title={title} subtitle={asks} info={info}>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Chip tone={verdict.tone} />
          <span className={clsx("font-mono text-[11px] font-semibold uppercase tracking-[0.14em]", TONE[verdict.tone].cls)}>{verdict.state}</span>
        </div>
        <p className="text-[12.5px] leading-relaxed text-[var(--text)]">{verdict.text}</p>
        {children}
      </div>
    </Card>
  );
}

export function VolLiquidity() {
  const { data, error, isLoading, refresh } = useApi<Data>("/api/crypto/vol-liquidity", 3_600_000);

  return (
    <>
      <Section note="does volatility drain the order book, and does a thin book make moves bigger?">Volatility ↔ liquidity</Section>
      {!data ? (
        <Card title="Does the volatility ↔ liquidity loop hold?" info={<p>Loads 90 days of Binance history; see this card again once it has loaded.</p>}>
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-48 w-full" />
              <p className="text-[11px] text-[var(--faint)]">
                The first load downloads about 55 MB of Binance history and can take a minute. After that the days are kept on this Mac and only new ones download.
              </p>
            </div>
          ) : (
            <ErrorState message={error ?? "Binance's history archive did not come back."} onRetry={refresh} />
          )}
        </Card>
      ) : (
        <Board d={data} />
      )}
    </>
  );
}

function Board({ d }: { d: Data }) {
  const R = d.rules;
  const mins = (bars: number) => bars * R.barMinutes;
  const dur = (bars: number | null) => {
    if (bars == null) return "not within 8 h";
    const m = mins(bars);
    return m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
  };
  const tests: { name: string; v: Verdict }[] = [
    { name: "Which moves first", v: d.verdicts.leadLag },
    { name: "Selloffs vs rallies", v: d.verdicts.asymmetry },
    { name: "How fast the book refills", v: d.verdicts.recovery },
    { name: "Do the effects multiply", v: d.verdicts.nonlinearity },
  ];
  const ll = d.leadLag;
  const a = d.asymmetry;
  const rec = d.recovery;
  const nl = d.nonlinearity;
  const sig = (t: number) => (Math.abs(t) > R.tSignificant ? "a clear signal" : "within the noise");

  return (
    <div className="space-y-3">
      <Card
        title="Does the volatility ↔ liquidity loop hold?"
        subtitle={`BTC perpetual on Binance · ${day(d.from)} – ${day(d.to)} · ${d.days} days · ${d.bars.toLocaleString("en-US")} five-minute bars${d.failed ? ` · ${d.failed} ${d.failed === 1 ? "day" : "days"} failed to download this time` : ""}`}
        infoTitle="Volatility ↔ liquidity"
        note="Statistics over measured Binance data, not a forecast and not a model. It re-reads once an hour and moves on by a day when Binance publishes one."
        info={
          <>
            <p>
              <strong className="text-[var(--text)]">The theory:</strong> when the market gets volatile, the people who keep buy and sell orders
              resting near price pull them. A thinner book means each market order moves price further, which brings more volatility, which
              thins the book again. If that loop is real, and stronger in some conditions than others, it makes moves bigger than whatever
              started them.
            </p>
            <p>
              Four tests check four parts of it. A test that fully backs the theory counts 1, one that backs it in part counts half. All four:
              yes. Three quarters of the score or more: mostly yes. Half or more: partly. Less: mostly no. If volatility and the book do not
              move against each other at all, the answer is no, because the loop has no starting point. Only the fourth test measures moves
              getting disproportionately bigger, so the line under the headline answers that on its own.
            </p>
            <p>
              <strong className="text-[var(--text)]">What it cannot say:</strong> what starts a move. It measures whether moves get amplified
              once they start. It sees one exchange (Binance futures), counts every resting order at face value even though some are pulled
              in a blink, and judges price impact from net market orders per five minutes, which is an approximation.
            </p>
            <p className="text-[var(--faint)]">
              Data: Binance&apos;s public archive (data.binance.vision): one-minute candles, and order book depth within {R.band}% of price
              about every 30 seconds. Measured, not modelled. The maths is ported from a Python version of this test; run on the same days, it
              matched that script to many decimal places, once the {R.band}% band and two small rounding choices were applied to both.
            </p>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-5">
            <div className="flex items-start gap-3">
              <Chip tone={d.overall.tone} size={15} />
              <div>
                <h3 className="text-[17px] font-semibold leading-snug tracking-tight text-[var(--text)]">{d.overall.headline}</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text)]">{d.overall.bottomLine}</p>
              </div>
            </div>
            <ul className="space-y-2">
              {tests.map((t) => (
                <li key={t.name} className="flex items-start gap-2.5">
                  <Chip tone={t.v.tone} />
                  <p className="text-[12.5px] leading-relaxed text-[var(--muted)]">
                    <span className="font-medium text-[var(--text)]">{t.name}:</span> {t.v.short}.
                  </p>
                </li>
              ))}
            </ul>
            <p className="text-[11.5px] leading-relaxed text-[var(--faint)]">
              Starting point: volatility and the book {d.contemp < 0 ? "move against each other" : "do not move against each other"} (correlation{" "}
              <span className="tnum">{signed(d.contemp)}</span> in the same five minutes, with the time-of-day pattern taken out). Negative means a
              busy market comes with a thinner book.
            </p>
          </div>
          <div className="xl:col-span-7">
            <LineSeries
              data={d.series}
              x="t"
              height={230}
              xFormat={(t) => new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })}
              labelFormat={(t) => `${new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`}
              lines={[
                { key: "rv", name: "Volatility", color: "var(--accent)", format: (v) => `${v.toFixed(0)} bp` },
                { key: "depth", name: "Book", color: "var(--cool)", format: (v) => `$${v.toFixed(0)}M`, right: true },
              ]}
            />
            <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--faint)]">
              Hourly averages. <span className="text-[var(--accent)]">Orange</span>: volatility, how much price swung per five minutes, in basis
              points (100 bp = 1%). <span className="text-[var(--cool)]">Blue</span>: dollars resting within {R.band}% of price, both sides.
              Gaps are hours Binance&apos;s archive has no order book data for.
            </p>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <Test
          title="1 · Which moves first"
          asks="does volatility thin the book, or does a thin book bring volatility?"
          verdict={d.verdicts.leadLag}
          info={
            <>
              <p>
                Asks whether knowing one helps predict the other a few minutes later. Each score asks: once you know where the second one has
                been, do the last {R.lags} readings of the first ({mins(R.lags)} minutes) help predict where it goes next? A score above{" "}
                {R.fSignificant} means they really do (a standard 5% test). Both above it means a loop; the bigger score is the stronger
                direction.
              </p>
              <p>
                With this many bars, even a weak link can clear {R.fSignificant}, so a score just over the line means little. The chart shows the
                plain correlation at each gap: to the right of 0, volatility now against the book later; to the left, the book now against
                volatility later.
              </p>
            </>
          }
        >
          <LineSeries
            data={ll.xc.map((c) => ({ x: c.lag, vol: c.lag >= 0 ? c.r : null, book: c.lag <= 0 ? c.r : null }))}
            height={140}
            dots
            refX={0}
            xFormat={(v) => signed(v, 0)}
            labelFormat={(v) => (v === 0 ? "Same five minutes" : `${Math.abs(v * R.barMinutes)} min apart`)}
            lines={[
              { key: "vol", name: "Volatility first", color: "var(--accent)", format: (v) => v.toFixed(3) },
              { key: "book", name: "Book first", color: "var(--muted)", format: (v) => v.toFixed(3) },
            ]}
          />
          <p className="text-[11px] leading-relaxed text-[var(--faint)]">
            Correlation at each gap, in five-minute steps. <span className="text-[var(--accent)]">Orange</span>: volatility now against the book
            later. Grey: the book now against volatility later. The scale is zoomed in to the range the values cover.
            {ll.xc.every((c) => c.r < 0) && " Every value is negative, so more volatility goes with a thinner book either way; whichever line sits lower is the stronger lead."}
          </p>
          <Rows
            rows={[
              {
                label: "Volatility predicting the book",
                value: ll.fVolToDepth.toFixed(2),
                note: ll.fVolToDepth > R.fSignificant ? `Above ${R.fSignificant}: it helps predict the book thinning.` : `Under ${R.fSignificant}: no real help.`,
              },
              {
                label: "The book predicting volatility",
                value: ll.fDepthToVol.toFixed(2),
                note: ll.fDepthToVol > R.fSignificant ? `Above ${R.fSignificant}: a thin book helps predict volatility.` : `Under ${R.fSignificant}: no real help.`,
              },
            ]}
          />
        </Test>

        <Test
          title="2 · Selloffs vs rallies"
          asks="does a falling market drain the book more than a rising one?"
          verdict={d.verdicts.asymmetry}
          info={
            <>
              <p>
                For every five minutes, how much the book changed against how volatile it was, split into bars where price rose and bars where
                it fell. The figure is the book&apos;s change for one step up in volatility (one standard deviation). A score past{" "}
                {R.tSignificant} either way, after allowing for volatile bars clustering together, counts as a clear signal.
              </p>
              <p>
                The theory expects selloffs to drain more: falling prices force leveraged longs out and market makers step back. If rallies
                drain more, it is a squeeze-type market. The last two rows show which side of the book changed in the most volatile{" "}
                {Math.round((1 - R.bigPct) * 100)}% of bars. Part of that is the {R.band}% window moving with price: in a drop, buy orders lower
                down come into range and sell orders above fall out of it, so read the sides with care.
              </p>
            </>
          }
        >
          <Rows
            rows={[
              { label: "Rising bars: book change per step of volatility", value: pctOf(a.up.b), note: `${sig(a.up.t)} (score ${a.up.t.toFixed(1)})` },
              { label: "Falling bars: book change per step of volatility", value: pctOf(a.down.b), note: `${sig(a.down.t)} (score ${a.down.t.toFixed(1)})` },
              {
                label: "Gap between the two",
                value: Math.abs(a.diffT) > R.tSignificant ? "real" : "too small to call",
                note: `Score ${Math.abs(a.diffT).toFixed(1)}; ${R.tSignificant} or more counts as a real difference.`,
              },
              {
                label: `Falling bars in the wildest ${Math.round((1 - R.bigPct) * 100)}%`,
                value: `bids ${pctOf(a.selloffs.bid, 1)} · asks ${pctOf(a.selloffs.ask, 1)}`,
                note: `${a.selloffs.n} bars, average change from the bar before.`,
              },
              {
                label: `Rising bars in the wildest ${Math.round((1 - R.bigPct) * 100)}%`,
                value: `bids ${pctOf(a.rallies.bid, 1)} · asks ${pctOf(a.rallies.ask, 1)}`,
                note: `${a.rallies.n} bars. Bids are buy orders below price, asks sell orders above.`,
              },
            ]}
          />
        </Test>

        <Test
          title="3 · How fast the book refills"
          asks="does liquidity leave fast and come back slowly?"
          verdict={d.verdicts.recovery}
          info={
            <>
              <p>
                Takes every volatility spike in the top {Math.round((1 - R.spikePct) * 100)}% of five-minute bars, at least four hours apart, and
                lines them up. The line is the typical (median) book around them, as a share of its level in the two hours before.
              </p>
              <p>
                It times the fall to the lowest point, then how long the book takes to win back half of what it lost. Refilling more than{" "}
                {R.hysteresis}x slower than it emptied counts as backing the theory: liquidity leaves by the elevator and comes back by the
                stairs. If the lowest point stays above {R.dipFloor * 100}% of normal, the book barely moved.
              </p>
              <p>
                When the dip is shallow, the halfway mark sits close to where the book hovers after a spike, so the refill time can jump a
                lot when a few days are added or dropped. Read it with the chart: a line that stays below 100% for hours is the real sign.
              </p>
            </>
          }
        >
          {rec && (
            <>
              <LineSeries
                data={rec.path.map((p) => ({ h: (p.x * R.barMinutes) / 60, v: p.v * 100 }))}
                x="h"
                height={150}
                refX={0}
                refY={100}
                xTicks={[-2, 0, 2, 4, 6, 8]}
                xFormat={(h) => `${signed(h, Number.isInteger(h) ? 0 : 1)}h`}
                lines={[{ key: "v", name: "Book", color: "var(--cool)", format: (v) => `${v.toFixed(0)}%`, tip: (v) => `${v.toFixed(0)}% of normal` }]}
              />
              <p className="text-[11px] leading-relaxed text-[var(--faint)]">
                Hours from the spike (dashed line at 0). 100% is the book&apos;s level before it.
              </p>
            </>
          )}
          {rec && (
            <Rows
              rows={[
                { label: "Spikes studied", value: String(rec.n), note: `Five-minute swings above ${rec.thresholdBp.toFixed(0)} bp.` },
                { label: "Lowest point", value: `${(rec.trough * 100).toFixed(0)}% of normal`, note: `${mins(rec.troughAt)} min after the spike.` },
                { label: "Time to fall there", value: dur(rec.fallBars) },
                {
                  label: "Time to win back half",
                  value: dur(rec.halfBars),
                  note: rec.trough > 0.9 ? "Shallow dip, so this timing is sensitive: the book hovers near the halfway mark. See the info button." : undefined,
                },
                {
                  label: "Time back to 95% of normal",
                  value: dur(rec.fullBars),
                  note:
                    rec.fullBars != null && rec.halfBars != null && rec.fullBars < rec.halfBars
                      ? "Sooner than the halfway mark because the dip is shallow: 95% sits below halfway, and the book wobbles around it."
                      : undefined,
                },
              ]}
            />
          )}
        </Test>

        <Test
          title="4 · Do the effects multiply"
          asks="when the market is stressed, does each dollar of net buying or selling move price disproportionately further?"
          verdict={d.verdicts.nonlinearity}
          info={
            <>
              <p>
                Stress is volatility divided by the book&apos;s depth: high when price is swinging and the book is thin. Price impact is how far
                price moved per $1M of net market orders (buys minus sells) in the same five minutes. The quietest fifth of bars by order
                flow is left out, because dividing by almost nothing gives wild numbers.
              </p>
              <p>
                Bars are sorted into ten equal groups by stress, and the chart plots each group&apos;s typical impact, stress on a log scale.
                The slope is measured on log scales for both, where it says how fast impact grows: slope 1: in step with stress. Above 1, or bending upward with the most
                stressed group at least 1.5x the middle: the effects multiply, which is the heart of the theory. Under 1: the market absorbs
                stress.
              </p>
            </>
          }
        >
          <LineSeries
            data={nl.deciles.map((r) => ({ s: r.stress, v: r.impactBp }))}
            x="s"
            height={150}
            logX
            dots
            xFormat={(v) => `${v.toFixed(v < 10 ? 1 : 0)}x`}
            labelFormat={(v) => `Stress ${v.toFixed(1)}x the calmest tenth`}
            lines={[{ key: "v", name: "Impact", color: "var(--accent)", format: (v) => `${v.toFixed(2)} bp`, tip: (v) => `${v.toFixed(2)} bp per $1M` }]}
          />
          <p className="text-[11px] leading-relaxed text-[var(--faint)]">
            Each dot is a tenth of the bars (the quietest fifth by order flow left out), calmest on the left. Across: stress against the calmest tenth. Up: price impact in bp per $1M.
          </p>
          <Rows
            rows={[
              { label: "Slope", value: nl.slope.toFixed(2), note: "1 = impact grows in step with stress. Above 1 = faster. Below 1 = slower." },
              { label: "Bend", value: signed(nl.curv), note: "Above 0 = curving upward at the stressed end." },
              { label: "Most stressed tenth against the middle", value: `${nl.topVsMid.toFixed(1)}x`, note: "How much more price moves per $1M when the market is most stressed." },
            ]}
          />
        </Test>
      </div>
    </div>
  );
}
