"use client";

import type { ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { timeLabel } from "@/lib/format";

const AXIS = {
  stroke: "var(--faint)",
  fontSize: 10,
  tickLine: false,
  axisLine: false,
} as const;

export function ChartTooltip({
  active,
  payload,
  label,
  formatter,
  labelFormatter,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number | string; color?: string; dataKey?: string | number }[];
  label?: string | number;
  formatter?: (value: number, name: string) => string;
  labelFormatter?: (label: string | number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--panel)] px-2.5 py-2 shadow-[var(--shadow)]">
      {label != null && (
        <div className="mb-1 text-[10.5px] font-medium text-[var(--muted)]">
          {labelFormatter ? labelFormatter(label) : String(label)}
        </div>
      )}
      <div className="space-y-0.5">
        {payload.map((p, i) => (
          <div key={i} className="flex items-center gap-2 text-[11.5px]">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: p.color ?? "var(--accent)" }} />
            <span className="text-[var(--muted)] capitalize">{p.name ?? p.dataKey}</span>
            <span className="tnum ml-auto font-medium text-[var(--text)]">
              {formatter && typeof p.value === "number" ? formatter(p.value, String(p.name ?? "")) : String(p.value)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AreaSeries({
  data,
  dataKey = "v",
  xKey = "t",
  height = 200,
  intraday = false,
  format,
  color = "var(--accent)",
  yDomain,
  referenceY,
}: {
  data: Record<string, number | null>[];
  dataKey?: string;
  xKey?: string;
  height?: number;
  intraday?: boolean;
  format?: (v: number) => string;
  color?: string;
  yDomain?: [number | "auto" | "dataMin", number | "auto" | "dataMax"];
  referenceY?: number;
}) {
  const id = `grad-${dataKey}-${color.replace(/[^a-z]/gi, "")}`;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <XAxis
          dataKey={xKey}
          {...AXIS}
          minTickGap={44}
          tickFormatter={(t: number) => timeLabel(t, intraday)}
        />
        <YAxis
          {...AXIS}
          width={52}
          domain={yDomain ?? ["auto", "auto"]}
          tickFormatter={(v: number) => (format ? format(v) : String(v))}
        />
        {referenceY != null && <ReferenceLine y={referenceY} stroke="var(--border-strong)" strokeDasharray="3 3" />}
        <Tooltip
          content={
            <ChartTooltip
              formatter={(v) => (format ? format(v) : v.toFixed(2))}
              labelFormatter={(l) => timeLabel(Number(l), intraday)}
            />
          }
        />
        <Area
          type="monotone"
          dataKey={dataKey}
          stroke={color}
          strokeWidth={1.6}
          fill={`url(#${id})`}
          isAnimationActive={false}
          connectNulls
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/**
 * Candles. Pass `ohlc` when the upstream publishes real open/high/low/close bars
 * (DVOL): they draw with wicks. Without it the series is one reading per bar (open
 * interest), so each body runs from the previous bar's value to this one's, with no
 * wicks because no intra-bar high or low exists. The first bar then has no previous
 * value, so it is dropped rather than drawn from an invented open.
 */
type Ohlc = { t: number; o: number; h: number; l: number; c: number };

function CandleShape(props: { x?: number; y?: number; width?: number; height?: number; payload?: Ohlc }) {
  const { x = 0, y = 0, width = 0, height = 0, payload: d } = props;
  if (!d) return null;
  const colour = d.c >= d.o ? "var(--pos)" : "var(--neg)";
  const ppu = d.h > d.l ? height / (d.h - d.l) : 0;
  const top = y + (d.h - Math.max(d.o, d.c)) * ppu;
  const bodyH = Math.max(Math.abs(d.c - d.o) * ppu, 1);
  const mid = Math.round(x + width / 2) + 0.5;
  return (
    <g>
      {d.h > Math.max(d.o, d.c) || d.l < Math.min(d.o, d.c) ? (
        <line x1={mid} x2={mid} y1={y} y2={y + height} stroke={colour} strokeWidth={1} />
      ) : null}
      <rect x={x} y={top} width={width} height={bodyH} fill={colour} />
    </g>
  );
}

export function CandleSeries({
  data,
  dataKey,
  height = 200,
  intraday = false,
  format,
  ohlc = false,
}: {
  data: Record<string, number>[];
  dataKey?: string;
  height?: number;
  intraday?: boolean;
  format?: (v: number) => string;
  ohlc?: boolean;
}) {
  const fmt = (v: number) => (format ? format(v) : v.toFixed(2));
  const candles: Ohlc[] = ohlc
    ? (data as unknown as Ohlc[])
    : data.slice(1).map((d, i) => {
        const o = data[i][dataKey!];
        const c = d[dataKey!];
        return { t: d.t, o, c, h: Math.max(o, c), l: Math.min(o, c) };
      });
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={candles} margin={{ top: 4, right: 0, bottom: 0, left: 4 }} barCategoryGap="20%">
        <XAxis dataKey="t" {...AXIS} minTickGap={44} tickFormatter={(t: number) => timeLabel(t, intraday)} />
        <YAxis {...AXIS} orientation="right" width={52} domain={["auto", "auto"]} tickFormatter={fmt} />
        <Tooltip
          cursor={{ fill: "var(--grid)" }}
          content={({ active, payload }) => {
            const p = payload?.[0]?.payload as Ohlc | undefined;
            if (!active || !p) return null;
            const chg = p.o ? ((p.c - p.o) / p.o) * 100 : 0;
            return (
              <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--panel)] px-2.5 py-2 text-[11.5px] shadow-[var(--shadow)]">
                <div className="mb-1 text-[10.5px] font-medium text-[var(--muted)]">{timeLabel(p.t, intraday)}</div>
                <div className="tnum text-[var(--muted)]">
                  {fmt(p.o)} → <span className="font-medium text-[var(--text)]">{fmt(p.c)}</span>{" "}
                  <span className={chg >= 0 ? "text-[var(--pos)]" : "text-[var(--neg)]"}>
                    {chg >= 0 ? "+" : ""}
                    {chg.toFixed(2)}%
                  </span>
                </div>
                {ohlc && (
                  <div className="tnum mt-0.5 text-[10.5px] text-[var(--faint)]">
                    H {fmt(p.h)} · L {fmt(p.l)}
                  </div>
                )}
              </div>
            );
          }}
        />
        {/* The bar spans low→high; the shape draws the wick across it and the body
            inside it, scaled by the bar's own pixels-per-unit. */}
        <Bar dataKey={(d: Ohlc) => [d.l, d.h]} shape={CandleShape} minPointSize={1} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Cumulative line over a signed per-bar delta histogram — the standard CVD read. */
export function CvdChart({
  data,
  height = 240,
  intraday = true,
  format,
  showPrice = true,
}: {
  data: { t: number; delta: number; cvd: number; close: number }[];
  height?: number;
  intraday?: boolean;
  format?: (v: number) => string;
  showPrice?: boolean;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <XAxis dataKey="t" {...AXIS} minTickGap={44} tickFormatter={(t: number) => timeLabel(t, intraday)} />
        <YAxis
          yAxisId="cvd"
          {...AXIS}
          width={54}
          tickFormatter={(v: number) => (format ? format(v) : String(v))}
        />
        {showPrice && (
          <YAxis yAxisId="price" orientation="right" {...AXIS} width={54} domain={["auto", "auto"]} />
        )}
        <ReferenceLine yAxisId="cvd" y={0} stroke="var(--border-strong)" />
        <Tooltip
          content={
            <ChartTooltip
              formatter={(v, name) =>
                name.toLowerCase().includes("price") ? v.toFixed(2) : format ? format(v) : v.toFixed(2)
              }
              labelFormatter={(l) => timeLabel(Number(l), intraday)}
            />
          }
        />
        <Bar yAxisId="cvd" dataKey="delta" name="Bar delta" isAnimationActive={false}>
          {data.map((d, i) => (
            <Cell key={i} fill={d.delta >= 0 ? "var(--pos-soft)" : "var(--neg-soft)"} />
          ))}
        </Bar>
        <Line
          yAxisId="cvd"
          type="monotone"
          dataKey="cvd"
          name="CVD"
          stroke="var(--accent)"
          strokeWidth={1.8}
          dot={false}
          isAnimationActive={false}
        />
        {showPrice && (
          <Line
            yAxisId="price"
            type="monotone"
            dataKey="close"
            name="Price"
            stroke="var(--muted)"
            strokeWidth={1}
            strokeDasharray="3 3"
            dot={false}
            isAnimationActive={false}
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function SignedBars({
  data,
  xKey,
  dataKey,
  height = 220,
  format,
  horizontal = false,
  color,
}: {
  data: Record<string, string | number>[];
  xKey: string;
  dataKey: string;
  height?: number;
  format?: (v: number) => string;
  horizontal?: boolean;
  /** Set for magnitude-only series (volume), where green/red would imply direction. */
  color?: string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={data}
        layout={horizontal ? "vertical" : "horizontal"}
        margin={{ top: 4, right: 8, bottom: 0, left: horizontal ? 8 : 0 }}
      >
        {horizontal ? (
          <>
            <XAxis type="number" {...AXIS} tickFormatter={(v: number) => (format ? format(v) : String(v))} />
            <YAxis type="category" dataKey={xKey} {...AXIS} width={78} />
          </>
        ) : (
          <>
            <XAxis dataKey={xKey} {...AXIS} interval="preserveStartEnd" />
            <YAxis {...AXIS} width={54} tickFormatter={(v: number) => (format ? format(v) : String(v))} />
          </>
        )}
        <ReferenceLine {...(horizontal ? { x: 0 } : { y: 0 })} stroke="var(--border-strong)" />
        <Tooltip
          cursor={{ fill: "var(--grid)" }}
          content={<ChartTooltip formatter={(v) => (format ? format(v) : v.toFixed(2))} />}
        />
        <Bar dataKey={dataKey} isAnimationActive={false} radius={2}>
          {data.map((d, i) => (
            <Cell key={i} fill={color ?? (Number(d[dataKey]) >= 0 ? "var(--pos)" : "var(--neg)")} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Order book depth: cumulative resting dollars on each side of the mid, bids rising
 * to the left in --pos and asks to the right in --neg. Each row carries one side or
 * the other, so the two areas meet at the mid without overlapping.
 */
export function DepthChart({
  data,
  mid,
  height = 200,
}: {
  data: { price: number; bids: number | null; asks: number | null }[];
  mid: number;
  height?: number;
}) {
  const priceLabel = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
  const money = (v: number) => (v === 0 ? "$0" : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${(v / 1e3).toFixed(0)}K`);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <XAxis
          dataKey="price"
          type="number"
          domain={["dataMin", "dataMax"]}
          {...AXIS}
          minTickGap={48}
          tickFormatter={priceLabel}
        />
        <YAxis {...AXIS} width={52} tickFormatter={money} />
        <ReferenceLine x={mid} stroke="var(--border-strong)" strokeDasharray="3 3" />
        <Tooltip content={<ChartTooltip formatter={(v) => money(v)} labelFormatter={(l) => priceLabel(Number(l))} />} />
        {(["bids", "asks"] as const).map((side) => (
          <Area
            key={side}
            // Each side holds the nearer total across a slice, so neither is overstated.
            type={side === "bids" ? "stepBefore" : "stepAfter"}
            dataKey={side}
            stroke={side === "bids" ? "var(--pos)" : "var(--neg)"}
            fill={side === "bids" ? "var(--pos-soft)" : "var(--neg-soft)"}
            fillOpacity={1}
            strokeWidth={1.4}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

/**
 * Lines over a numeric x (a time, a lag, a ratio), each with its own formatter; a
 * line marked `right` gets a second axis on the right. A log x for ratios spanning
 * a wide range, reference lines for "the event" and "normal". A null leaves a gap, so
 * two lines can split one series by colour.
 */
export function LineSeries({
  data,
  x = "x",
  lines,
  height = 200,
  xFormat = String,
  labelFormat,
  xTicks,
  logX = false,
  refX,
  refY,
  dots = false,
}: {
  data: Record<string, number | null>[];
  x?: string;
  /** `format` labels the axis, so keep it short; `tip` adds the unit in the tooltip. */
  lines: { key: string; name: string; color: string; format: (v: number) => string; tip?: (v: number) => string; right?: boolean }[];
  height?: number;
  xFormat?: (v: number) => string;
  /** The tooltip's heading, when it needs more than the tick does. */
  labelFormat?: (v: number) => string;
  xTicks?: number[];
  logX?: boolean;
  refX?: number;
  refY?: number;
  dots?: boolean;
}) {
  const fmt = new Map(lines.map((l) => [l.name, l.tip ?? l.format]));
  const left = lines.find((l) => !l.right);
  const right = lines.find((l) => l.right);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 6, right: right ? 0 : 8, bottom: 0, left: 0 }}>
        <XAxis dataKey={x} type="number" scale={logX ? "log" : "auto"} domain={["dataMin", "dataMax"]} ticks={xTicks} {...AXIS} minTickGap={36} tickFormatter={xFormat} />
        <YAxis yAxisId="l" {...AXIS} width={52} domain={["auto", "auto"]} tickFormatter={left?.format} />
        {right && <YAxis yAxisId="r" orientation="right" {...AXIS} width={52} domain={["auto", "auto"]} tickFormatter={right.format} />}
        {refX != null && <ReferenceLine yAxisId="l" x={refX} stroke="var(--border-strong)" strokeDasharray="3 3" />}
        {refY != null && <ReferenceLine yAxisId="l" y={refY} stroke="var(--border-strong)" strokeDasharray="3 3" />}
        <Tooltip
          content={
            <ChartTooltip formatter={(v, name) => fmt.get(name)?.(v) ?? String(v)} labelFormatter={(l) => (labelFormat ?? xFormat)(Number(l))} />
          }
        />
        {lines.map((l) => (
          <Line
            key={l.key}
            yAxisId={l.right ? "r" : "l"}
            type="monotone"
            dataKey={l.key}
            name={l.name}
            stroke={l.color}
            strokeWidth={dots ? 1.6 : 1.1}
            dot={dots ? { r: 2.5, fill: l.color, strokeWidth: 0 } : false}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function Sparkline({ data, color, height = 28 }: { data: number[]; color?: string; height?: number }) {
  if (data.length < 2) return <div style={{ height }} />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const stroke = color ?? (data.at(-1)! >= data[0] ? "var(--pos)" : "var(--neg)");
  const points = data
    .map((v, i) => `${(i / (data.length - 1)) * 100},${100 - ((v - min) / span) * 100}`)
    .join(" ");

  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ height }} className="w-full" aria-hidden>
      <polyline points={points} fill="none" stroke={stroke} strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function ChartShell({ height, children }: { height: number; children: ReactNode }) {
  return <div style={{ height }}>{children}</div>;
}
