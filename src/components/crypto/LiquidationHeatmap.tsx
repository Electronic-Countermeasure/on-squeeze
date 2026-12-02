"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { Card, ErrorState, Skeleton, Timeframe } from "@/components/ui/Card";
import { useApi } from "@/lib/useApi";
import { readHeatmap } from "@/lib/reads";
import { compactDate, price, timeLabel, usd } from "@/lib/format";

type Heatmap = {
  priceBins: number[];
  times: number[];
  grid: number[][];
  max: number;
  candles: { t: number; o: number; h: number; l: number; c: number }[];
  levels: { price: number; value: number; side: "long" | "short" }[];
};

const INTERVALS = ["15m", "1h", "4h", "1d"] as const;
const ASSETS = ["BTC", "ETH", "SOL"] as const;
const OVERLAYS = ["candles", "line"] as const;

/**
 * The plot's ink: the two intensity ramps plus the chrome drawn over it.
 *
 * The map paints on a fixed dark ground in BOTH themes. The ramps only read on
 * black, and a washed-out light variant would make the same cluster look like two
 * different sizes depending on the theme. So nothing here is a theme token — the
 * plot is its own surface, and the page around it still switches day/night.
 *
 * Colours are blended between stops rather than snapped to the nearest one. Two
 * reasons: the faintest clusters have to fade in from nothing instead of vanishing,
 * and CSS gradients blend, so a stepped canvas would not match the legend built
 * from these same stops.
 */
export const PLOT = {
  bg: "#050a0c",
  line: "rgba(255,255,255,0.92)",
  last: "rgba(255,255,255,0.38)",
  crosshair: "rgba(255,255,255,0.45)",
  // Brighter and cooler than the theme's --pos/--neg: the candles now sit ON the
  // haze rather than on bare black, so a mid green would sink into the teal below
  // price and a mid red into the red above it.
  up: "#8ff0dc",
  down: "#ff5a63",
};

export type Stop = { at: number; c: [number, number, number, number] };

/**
 * Two ramps, one per side, because a cluster's colour now says WHICH leverage is
 * trapped as well as how much: red above price is trapped shorts, teal below is
 * trapped longs. Brightness is still size, and only size.
 *
 * The model stores one figure per level, not a side — but a level is deleted the
 * moment price trades through it, so a level still pending in a column is always on
 * one known side of THAT column's close. Read it against the latest price instead
 * and older columns come out on the wrong side, which is what the hover label used
 * to do. Inferred from position rather than measured, hence "likely" everywhere.
 *
 * The stop POSITIONS are shared and must stay where they are: they were tuned with
 * the 1.4 exponent below against a live BTC grid. Only the colours changed.
 */
export const SHORT_STOPS: Stop[] = [
  { at: 0.0, c: [26, 6, 10, 0] },
  { at: 0.12, c: [72, 14, 20, 0.55] },
  { at: 0.3, c: [116, 20, 26, 0.85] },
  { at: 0.5, c: [160, 26, 32, 0.95] },
  { at: 0.7, c: [205, 40, 46, 1] },
  { at: 0.88, c: [240, 88, 82, 1] },
  { at: 1.0, c: [255, 116, 96, 1] },
];

export const LONG_STOPS: Stop[] = [
  { at: 0.0, c: [6, 24, 26, 0] },
  { at: 0.12, c: [18, 56, 58, 0.55] },
  { at: 0.3, c: [26, 84, 84, 0.85] },
  { at: 0.5, c: [34, 118, 114, 0.95] },
  { at: 0.7, c: [58, 170, 155, 1] },
  { at: 0.88, c: [120, 224, 200, 1] },
  { at: 1.0, c: [160, 255, 232, 1] },
];

const css = (c: [number, number, number, number]) => `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`;

export function rampAt(stops: Stop[], a: number): string {
  const hi = stops.findIndex((s) => a <= s.at);
  if (hi <= 0) return css(stops[Math.max(hi, 0)].c);
  const lo = stops[hi - 1];
  const t = (a - lo.at) / (stops[hi].at - lo.at);
  const from = lo.c;
  const to = stops[hi].c;
  return css([
    Math.round(from[0] + (to[0] - from[0]) * t),
    Math.round(from[1] + (to[1] - from[1]) * t),
    Math.round(from[2] + (to[2] - from[2]) * t),
    from[3] + (to[3] - from[3]) * t,
  ]);
}

export const gradient = (stops: Stop[]) =>
  `linear-gradient(90deg, ${stops.map((s) => `${css(s.c)} ${s.at * 100}%`).join(", ")})`;

/**
 * Axis labels keep enough resolution to stay distinct: "77.6k" is fine across a
 * $20k BTC range but would print ETH's $2,462 as a wrong-by-$50 "2.5k".
 */
const axisPrice = (v: number) =>
  v >= 10_000 ? `${(v / 1000).toFixed(1)}k` : v >= 1000 ? v.toFixed(0) : v.toFixed(2);

/** Where the cursor is, in data terms — null when it is off the plot. */
type Cursor = { col: number; row: number; x: number; y: number; width: number };

export function LiquidationHeatmap() {
  const [interval, setInterval] = useState<(typeof INTERVALS)[number]>("1h");
  const [base, setBase] = useState<(typeof ASSETS)[number]>("BTC");
  const [overlay, setOverlay] = useState<(typeof OVERLAYS)[number]>("candles");
  const [expanded, setExpanded] = useState(false);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);

  const { data, error, isLoading, refresh } = useApi<Heatmap>(
    `/api/crypto/liquidations?base=${base}&interval=${interval}&limit=240`,
    120_000,
  );

  // A real <dialog> rather than a styled div: the browser then handles Escape,
  // moving focus in and back out, and making the page behind unreachable by
  // keyboard — none of which a plain overlay gets for free.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (expanded && !dialog.open) dialog.showModal();
    if (!expanded && dialog.open) dialog.close();
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    // showModal blocks interaction but not scrolling of the page behind it.
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [expanded]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data?.grid?.length) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const cols = data.grid.length;
    const rows = data.priceBins.length;
    const cw = width / cols;
    const ch = height / rows;

    // priceBins hold bin CENTRES while the cells are painted edge to edge, so the
    // axis is widened by half a bin at each end. Without this the price line floats
    // up to half a bin away from the clusters it is meant to be read against.
    const half = rows > 1 ? (data.priceBins[1] - data.priceBins[0]) / 2 : 0;
    const minPrice = data.priceBins[0] - half;
    const maxPrice = data.priceBins[rows - 1] + half;
    const yOf = (p: number) => height - ((p - minPrice) / (maxPrice - minPrice)) * height;

    ctx.fillStyle = PLOT.bg;
    ctx.fillRect(0, 0, width, height);

    // Exponent tuned against a live BTC grid rather than picked by eye: at 1.4 the
    // median non-empty cell lands at 0.10 — barely there — the top tenth reaches the
    // mid tones and only the top few per cent go bright. A gentler curve (0.55 was
    // the old value) put the MEDIAN cell at 0.40 and lit the whole map, which reads
    // as "everything is a heavy cluster".
    const scale = (v: number) => (v <= 0 ? 0 : Math.min(1, Math.pow(v / data.max, 1.4)));

    for (let x = 0; x < cols; x++) {
      const col = data.grid[x];
      // Where price closed in this column, in row terms — everything above it is
      // trapped shorts, everything below trapped longs. The model emits one candle
      // per grid column, so this is always present; if it ever is not, skip the
      // column rather than paint every cell one side and call it a reading.
      const close = data.candles[x]?.c;
      if (close == null) continue;
      const closeRow = ((close - minPrice) / (maxPrice - minPrice)) * rows;
      for (let y = 0; y < rows; y++) {
        const a = scale(col[y]);
        // Skips cells the eye cannot see anyway: at 0.02 the ramp is alpha 0.09 over
        // a near-black ground. The steeper curve pushed that gate from the bottom
        // 0.08% of the scale to the bottom 6%, which is 15% of non-empty cells on a
        // live BTC grid — measured as no visible cliff, but it is not free any more,
        // so lower it before adding anything that has to show at the very bottom.
        if (a < 0.02) continue;
        ctx.fillStyle = rampAt(y + 0.5 > closeRow ? SHORT_STOPS : LONG_STOPS, a);
        ctx.fillRect(x * cw, height - (y + 1) * ch, Math.max(cw, 1), Math.max(ch, 1));
      }
    }

    // Price overlay so clusters can be read against where price actually is.
    const candles = data.candles;
    if (candles.length) {
      if (overlay === "line") {
        ctx.beginPath();
        candles.forEach((c, i) => {
          const x = (i + 0.5) * cw;
          const y = yOf(c.c);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = PLOT.line;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else {
        // At 240 bars the columns are only a few pixels wide, so the wick is snapped
        // to a half-pixel to stay a crisp hairline and the body never falls under 1px.
        const bodyW = Math.max(cw * 0.62, 1);
        ctx.lineWidth = 1;
        candles.forEach((c, i) => {
          const x = Math.round((i + 0.5) * cw) + 0.5;
          const colour = c.c >= c.o ? PLOT.up : PLOT.down;
          ctx.strokeStyle = colour;
          ctx.fillStyle = colour;
          ctx.beginPath();
          ctx.moveTo(x, yOf(c.h));
          ctx.lineTo(x, yOf(c.l));
          ctx.stroke();
          const yo = yOf(c.o);
          const yc = yOf(c.c);
          ctx.fillRect(x - bodyW / 2, Math.min(yo, yc), bodyW, Math.max(Math.abs(yc - yo), 1));
        });
      }

      const last = candles.at(-1)!;
      const ly = yOf(last.c);
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(width, ly);
      ctx.strokeStyle = PLOT.last;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [data, overlay]);

  // Redraw on data and any resize — the canvas is sized in viewport units, so a
  // window resize changes its pixel dimensions. No theme tick: nothing inside the
  // plot comes from a CSS variable any more.
  useEffect(() => {
    draw();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [draw, expanded]);

  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !data?.grid?.length) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const col = Math.min(data.grid.length - 1, Math.max(0, Math.floor((x / rect.width) * data.grid.length)));
    const row = Math.min(
      data.priceBins.length - 1,
      Math.max(0, Math.floor(((rect.height - y) / rect.height) * data.priceBins.length)),
    );
    setCursor({ col, row, x, y, width: rect.width });
  };

  const bins = data?.priceBins ?? [];
  const lastPrice = data?.candles?.at(-1)?.c ?? null;
  // Dated off the span the data actually covers, not the bar size. The shortest
  // window is 15m x 240 = 60 hours, so a bare "09:00" is never unambiguous — short
  // spans get the day as well, long ones drop the clock.
  const span = data?.times?.length ? data.times[data.times.length - 1] - data.times[0] : 0;
  const withTime = span > 0 && span <= 96 * 3600_000;
  const stamp = (t: number) => (withTime ? `${compactDate(t)} ${timeLabel(t, true)}` : compactDate(t));

  // Axis ticks are positioned by percentage against the same box the canvas fills,
  // so a label always lines up with the row or column it names.
  // Same half-bin widening as the canvas, so the badge sits exactly on the line.
  const halfBin = bins.length > 1 ? (bins[1] - bins[0]) / 2 : 0;
  const livePct =
    lastPrice != null && bins.length > 1
      ? (lastPrice - (bins[0] - halfBin)) / (bins[bins.length - 1] + halfBin - (bins[0] - halfBin))
      : null;
  const priceTicks = (bins.length ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [])
    .map((f) => ({ pct: f, value: bins[Math.round(f * (bins.length - 1))] }))
    // The live-price badge wins any collision; a tick hiding under it is unreadable.
    .filter((t) => livePct == null || Math.abs(t.pct - livePct) > 0.04);
  const timeTicks = data?.times?.length
    ? [0, 0.25, 0.5, 0.75, 1].map((f) => ({
        pct: f,
        value: data.times[Math.round(f * (data.times.length - 1))],
      }))
    : [];

  const hovered =
    cursor && data
      ? {
          value: data.grid[cursor.col]?.[cursor.row] ?? 0,
          level: data.priceBins[cursor.row],
          time: data.times[cursor.col],
          // Against THIS column's close, which is what the canvas colours the cell
          // against. Reading it off the latest price instead put the label on the
          // opposite side of its own colour on any older column — up to 43% of cells
          // on a BTC 4h grid, because price has moved a long way since.
          close: data.candles[cursor.col]?.c ?? null,
        }
      : null;

  const chart = (
    <>
      {isLoading && <Skeleton className="h-[62vh] max-h-[760px] min-h-[420px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <canvas
                ref={canvasRef}
                onMouseMove={onMove}
                onMouseLeave={() => setCursor(null)}
                className={
                  expanded
                    ? "h-[calc(100vh-15rem)] w-full rounded-md"
                    : "h-[62vh] max-h-[760px] min-h-[420px] w-full rounded-md"
                }
              />

              {/* Crosshair is DOM rather than canvas so moving the mouse never
                  triggers a repaint of the heatmap underneath. */}
              {cursor && (
                <>
                  {/* Plot ink, not theme ink: the ground under these is always dark,
                      so a themed border went nearly invisible in night mode. */}
                  <div
                    className="pointer-events-none absolute left-0 right-0 border-t border-dashed"
                    style={{ top: cursor.y, borderColor: PLOT.crosshair }}
                  />
                  <div
                    className="pointer-events-none absolute bottom-0 top-0 border-l border-dashed"
                    style={{ left: cursor.x, borderColor: PLOT.crosshair }}
                  />
                </>
              )}

              {hovered && cursor && (
                <div
                  className="pointer-events-none absolute z-10 rounded-md border border-[var(--border)] bg-[var(--panel)] px-2 py-1.5 text-[10.5px] leading-relaxed shadow-[var(--shadow)]"
                  style={{
                    // Flip to the left of the cursor near the right edge rather than
                    // letting the tooltip hang off the plot.
                    left: cursor.x > cursor.width - 140 ? Math.max(4, cursor.x - 132) : cursor.x + 12,
                    top: Math.max(4, cursor.y - 60),
                  }}
                >
                  <div className="tnum font-semibold text-[var(--text)]">{price(hovered.level)}</div>
                  <div className="tnum text-[var(--muted)]">
                    {hovered.value > 0 ? usd(hovered.value) : "no cluster"}
                    {hovered.close != null && hovered.value > 0 && (
                      <span className={hovered.level > hovered.close ? " text-[var(--neg)]" : " text-[var(--pos)]"}>
                        {hovered.level > hovered.close ? " likely shorts" : " likely longs"}
                      </span>
                    )}
                  </div>
                  <div className="tnum text-[var(--faint)]">
                    {compactDate(hovered.time)} {timeLabel(hovered.time, true)}
                  </div>
                </div>
              )}
            </div>

            {/* Price axis, ticks pinned to their exact rows. */}
            <div className="relative w-16 shrink-0">
              {priceTicks.map((t) => (
                <span
                  key={t.pct}
                  className="tnum absolute right-0 -translate-y-1/2 text-[10px] text-[var(--faint)]"
                  style={{ top: `${(1 - t.pct) * 100}%` }}
                >
                  {axisPrice(t.value)}
                </span>
              ))}
              {lastPrice != null && livePct != null && (
                <span
                  className="tnum absolute right-0 -translate-y-1/2 rounded border border-[var(--accent-line)] bg-[var(--accent-soft)] px-1 py-0.5 text-[10px] font-semibold text-[var(--accent)]"
                  style={{ top: `${(1 - livePct) * 100}%` }}
                >
                  {axisPrice(lastPrice)}
                </span>
              )}
            </div>
          </div>

          {/* Time axis under the plot, offset by the price-axis gutter. */}
          <div className="flex gap-2">
            <div className="relative h-5 min-w-0 flex-1">
              {timeTicks.map((t) => (
                <span
                  key={t.pct}
                  className="tnum absolute whitespace-nowrap text-[10px] text-[var(--faint)]"
                  style={{
                    left: `${t.pct * 100}%`,
                    transform: t.pct === 0 ? "none" : t.pct === 1 ? "translateX(-100%)" : "translateX(-50%)",
                  }}
                >
                  {stamp(t.value)}
                </span>
              ))}
            </div>
            <div className="w-16 shrink-0" />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[10px] text-[var(--faint)]">
            {/* One bar per side, because the colour now carries the side as well as
                the size. Both sit on the plot's own ground, so each swatch shows the
                ramp exactly as the canvas paints it in either theme. */}
            <span>thin &rarr; heavy:</span>
            {[
              { label: "longs below", stops: LONG_STOPS },
              { label: "shorts above", stops: SHORT_STOPS },
            ].map((r) => (
              <span key={r.label} className="flex items-center gap-1.5">
                <span>{r.label}</span>
                <span
                  className="inline-block h-2 w-20 rounded-sm border border-[var(--border)]"
                  style={{ backgroundColor: PLOT.bg, backgroundImage: gradient(r.stops) }}
                />
              </span>
            ))}
            {/* On the plot's ground too, so the sample is the colour actually drawn —
                the price line is white, which would be invisible on a light page. */}
            <span
              className="ml-2 flex items-center gap-1 rounded-sm px-1 py-0.5"
              style={{ backgroundColor: PLOT.bg }}
            >
              {overlay === "candles" ? (
                <>
                  <span className="inline-block h-2.5 w-1 rounded-[1px]" style={{ background: PLOT.up }} />
                  <span className="inline-block h-2.5 w-1 rounded-[1px]" style={{ background: PLOT.down }} />
                </>
              ) : (
                <span className="inline-block h-px w-4" style={{ background: PLOT.line }} />
              )}
              <span style={{ color: "rgba(255,255,255,0.65)" }}>price</span>
            </span>
            <span className="ml-auto">Hover the map for the size of a cluster.</span>
          </div>
        </div>
      )}
    </>
  );

  const card = (
    <Card
      read={data ? readHeatmap(data) : null}
      weight="primary"
      className={expanded ? "h-full" : undefined}
      title="Aggregated liquidation heatmap"
      subtitle={`${base} perpetuals · modelled leverage clusters`}
      actions={
        <div className="flex items-center gap-1.5">
          <Timeframe value={base} options={ASSETS} onChange={setBase} />
          <Timeframe value={interval} options={INTERVALS} onChange={setInterval} />
          <Timeframe value={overlay} options={OVERLAYS} onChange={setOverlay} />
          <button
            ref={expandRef}
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Exit full screen" : "Expand to full screen"}
            className="bubble p-1.5 text-[var(--muted)] hover:text-[var(--text)]"
          >
            {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
        </div>
      }
      info={
        <>
          <p>
            Bright bands mark price levels where a lot of leveraged positions would get force-closed. The
            colour says which side is trapped: teal is trapped longs, red is trapped shorts. Each column is
            coloured against where price closed in that column, so the split follows the candles across the
            map rather than sitting at today&apos;s price. Brightness says how much — near-black is a thin
            cluster, mid tones heavier, bright mint and bright red the heaviest. Price is drawn over the top as candles — the CANDLES/LINE button swaps
            them for a plain line — and it tends to get pulled toward the brightest bands, because
            liquidations there create a burst of forced buying or selling.
          </p>
          <p>
            <strong className="text-[var(--text)]">How to read it:</strong> what matters now is the bands
            nearest the right-hand edge, where price is today: a thick bright red band above it is fuel for a
            squeeze up, a thick teal band below it fuel for a flush down. Bands vanish
            once price passes through them — that leverage has been cleared out.
          </p>
          <p>
            Hover anywhere on the map to read the exact price level and how much leverage the model puts there.
            Long or short is labelled &quot;likely&quot; because the model stores one figure per level, not a
            side: a level sitting above the price of its own column is almost always trapped shorts, and one
            below almost always trapped longs, but that is read off where the level sits rather than
            measured. The colours are drawn the same way, so they carry the same &quot;likely&quot;. The button beside the timeframes
            fills the screen with the map; Escape closes it again.
          </p>
          <p className="text-[var(--faint)]">
            No exchange publishes real liquidation data for free. This reconstructs where leverage most likely
            sits, from traded volume at each price and the standard 10x/25x/50x/100x tiers. It is a model of
            positioning, not a record of actual liquidations.
          </p>
        </>
      }
      note={
        data?.levels?.length ? (
          <span>
            Heaviest clusters:{" "}
            {data.levels.slice(0, 3).map((l, i) => (
              <span key={l.price}>
                {i > 0 && " · "}
                <span className={l.side === "long" ? "text-[var(--pos)]" : "text-[var(--neg)]"}>
                  {price(l.price)}
                </span>{" "}
                ({usd(l.value)} {l.side}s)
              </span>
            ))}
          </span>
        ) : null
      }
    >
      {chart}
    </Card>
  );

  return (
    <>
      {expanded ? (
        // Placeholder keeps the tab from collapsing while the card is lifted out.
        // Canvas height plus the card's own chrome, so the page does not shift.
        <div className="h-[calc(62vh+11rem)] min-h-[560px] rounded-xl border border-dashed border-[var(--border)]" />
      ) : (
        card
      )}

      <dialog
        ref={dialogRef}
        aria-label="Aggregated liquidation heatmap, full screen"
        onClose={() => {
          setExpanded(false);
          // The button lives inside the card, which moves into the dialog while
          // expanded, so the browser has nothing to hand focus back to on its own.
          requestAnimationFrame(() => expandRef.current?.focus());
        }}
        className="m-0 h-full max-h-none w-full max-w-none bg-[var(--bg)] p-4 backdrop:bg-black/60 backdrop:backdrop-blur-sm"
      >
        {expanded && card}
      </dialog>
    </>
  );
}
