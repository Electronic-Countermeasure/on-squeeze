import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { binanceArchiveCsv } from "@/lib/sources/exchanges";

/**
 * The volatility <-> liquidity feedback test, ported from the owner's
 * btc-vol-liquidity.md (a Python script) so it runs inside the dashboard. Same data,
 * same four tests, same thresholds. Three deliberate changes: the order book band is
 * fixed at +/-1% (the archive now also carries +/-0.2%, which the script's "tightest
 * band" rule would pick up), and the two rounding choices in `reduceDay` (decision
 * log, 2026-12-01). The verdict rules at the bottom are this dashboard's own, built
 * on the script's printed conclusions.
 *
 * Data: Binance's public archive. 1-minute BTCUSDT perp candles give returns,
 * volatility, volume and taker flow; bookDepth gives the dollars resting within 1%
 * of price, every ~30 seconds. Both are reduced to 5-minute bars per day, and each
 * finished day is kept in .data/vol-liquidity/ so it is downloaded once.
 */

export const RULES = {
  symbol: "BTCUSDT",
  band: 1, // % from price
  barMinutes: 5,
  days: 90,
  fSignificant: 2.1, // F(6, large n) at 5%
  lags: 6,
  maxLag: 12,
  tSignificant: 2,
  spikePct: 0.99,
  bigPct: 0.95,
  hysteresis: 1.5, // half-recovery this many times slower than the fall
  dipFloor: 0.95, // depth staying above this share of normal is "barely dips"
} as const;

const BAR = RULES.barMinutes * 60_000;
const DIR = join(process.cwd(), ".data", "vol-liquidity");
const FORMAT = 1;

/** One day's valid 5-minute bars, column by column. */
export type Day = {
  v: typeof FORMAT;
  day: string;
  t: number[];
  close: number[];
  ret: number[];
  rv: number[];
  vol: number[];
  flow: number[];
  depth: number[];
  bid: number[];
  ask: number[];
};

type Bar = { t: number; close: number; ret: number; rv: number; vol: number; flow: number; depth: number; bid: number; ask: number };

// ---------------------------------------------------------------- reduce a day

const parseTs = (s: string) => (/^\d+$/.test(s) ? Number(s) : Date.parse(s.includes("T") ? s : s.replace(" ", "T") + "Z"));

/**
 * Raw CSVs to 5-minute bars, keeping only bars with volatility, volume and depth
 * (the script drops the rest). Each minute's return is taken from the previous
 * close; the day's first minute uses its own open, where the script would use the
 * previous day's last close: one minute in 1,440, usually a tick apart.
 */
export function reduceDay(day: string, klinesCsv: string, depthCsv: string, band: number = RULES.band): Day {
  const k = new Map<number, { from: number; close: number; ss: number; vol: number; flow: number }>();
  const rows = klinesCsv
    .split("\n")
    .map((l) => l.split(","))
    .filter((c) => c.length >= 11 && /^\d/.test(c[0]))
    .map((c) => ({ t: Number(c[0]), o: Number(c[1]), c: Number(c[4]), q: Number(c[7]), tb: Number(c[10]) }))
    .sort((a, b) => a.t - b.t);
  let prev = rows[0]?.o;
  for (const r of rows) {
    const r1 = Math.log(r.c / prev);
    const key = Math.floor(r.t / BAR) * BAR;
    const b = k.get(key) ?? { from: prev, close: 0, ss: 0, vol: 0, flow: 0 };
    prev = r.c;
    b.close = r.c;
    if (Number.isFinite(r1)) b.ss += r1 * r1;
    b.vol += r.q;
    b.flow += 2 * r.tb - r.q;
    k.set(key, b);
  }

  // Snapshot -> { bid, ask } at the chosen band, then per-bar means.
  const snaps = new Map<number, { bid?: number; ask?: number }>();
  for (const line of depthCsv.split("\n")) {
    const c = line.split(",");
    if (c.length < 4) continue;
    const p = Number(c[1]);
    if (!Number.isFinite(p) || Math.abs(Math.abs(p) - band) > 1e-9) continue;
    const t = parseTs(c[0].trim());
    if (!Number.isFinite(t)) continue;
    const s = snaps.get(t) ?? {};
    if (p < 0) s.bid = Number(c[3]);
    else s.ask = Number(c[3]);
    snaps.set(t, s);
  }
  const d = new Map<number, { bid: number[]; ask: number[]; both: number[] }>();
  for (const [t, s] of snaps) {
    const key = Math.floor(t / BAR) * BAR;
    const b = d.get(key) ?? { bid: [], ask: [], both: [] };
    if (s.bid != null) b.bid.push(s.bid);
    if (s.ask != null) b.ask.push(s.ask);
    if (s.bid != null && s.ask != null) b.both.push(s.bid + s.ask);
    d.set(key, b);
  }

  const out: Day = { v: FORMAT, day, t: [], close: [], ret: [], rv: [], vol: [], flow: [], depth: [], bid: [], ask: [] };
  for (const t of [...k.keys()].sort((a, b) => a - b)) {
    const kb = k.get(t)!;
    const db = d.get(t);
    if (!db || !db.both.length || !db.bid.length || !db.ask.length) continue;
    const rv = Math.sqrt(kb.ss);
    const depth = mean(db.both);
    if (!(rv > 0 && depth > 0 && kb.vol > 0)) continue;
    out.t.push(t);
    out.close.push(kb.close);
    // The bar's move from the close before it, not a sum of minute moves: the sum
    // leaves ~1e-17 of rounding on a bar that ended where it began, which made the
    // up/down split of flat bars a coin toss (two of them flipped against the script).
    out.ret.push(Math.log(kb.close / kb.from));
    out.rv.push(rv);
    out.vol.push(kb.vol);
    out.flow.push(kb.flow);
    out.depth.push(depth);
    out.bid.push(mean(db.bid));
    out.ask.push(mean(db.ask));
  }
  return out;
}

// ---------------------------------------------------------------- load days

/**
 * A finished day from disk, or downloaded, reduced and saved. Null when Binance has
 * not published it. Written through a temp file and a rename, so the dev server and
 * the Mac app reading the same folder never see half a file.
 */
async function loadDay(day: string): Promise<Day | null> {
  const s = RULES.symbol;
  const file = join(DIR, `${s}-${day}.json`);
  try {
    const saved = JSON.parse(await readFile(file, "utf8")) as Day;
    if (saved.v === FORMAT && saved.t?.length) return saved;
  } catch {
    // missing or unreadable: fetch it again
  }
  // The book first: a day Binance skipped (8 Oct 2026 has candles but no book) then
  // costs one small 404 an hour, not a candle download too.
  const b = await binanceArchiveCsv(`bookDepth/${s}/${s}-bookDepth-${day}.zip`);
  if (!b) return null;
  const k = await binanceArchiveCsv(`klines/${s}/1m/${s}-1m-${day}.zip`);
  if (!k) return null;
  const reduced = reduceDay(day, k, b);
  if (!reduced.t.length) return null;
  await mkdir(DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(reduced));
  await rename(tmp, file);
  return reduced;
}

/**
 * The newest `RULES.days` published days, oldest first. Yesterday is tried too:
 * Binance usually publishes a day within about 18 hours. A day that fails to
 * download is left out of this run and tried again next time, never saved.
 */
export async function loadWindow(now: number) {
  const today = Math.floor(now / 86_400_000) * 86_400_000;
  const wanted = Array.from({ length: RULES.days + 1 }, (_, i) => new Date(today - (i + 1) * 86_400_000).toISOString().slice(0, 10));
  const got: Day[] = [];
  let failed = 0;
  // ponytail: old day files are never pruned (~45 KB a day, ~16 MB a year); add a sweep if that ever matters.
  for (let i = 0; i < wanted.length; i += 6) {
    const batch = await Promise.allSettled(wanted.slice(i, i + 6).map(loadDay));
    for (const r of batch) {
      if (r.status === "fulfilled") {
        if (r.value) got.push(r.value);
      } else failed++;
    }
  }
  const days = got.sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, RULES.days).reverse();
  return { days, failed };
}

// ---------------------------------------------------------------- statistics

function mean(xs: number[]) {
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function std(xs: number[]) {
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) ** 2;
  return Math.sqrt(s / (xs.length - 1));
}

/** numpy/pandas default: linear interpolation between the two nearest ranks. */
export function quantile(xs: number[], q: number) {
  const s = [...xs].sort((a, b) => a - b);
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  return lo + 1 < s.length ? s[lo] + (pos - lo) * (s[lo + 1] - s[lo]) : s[lo];
}

const median = (xs: number[]) => quantile(xs, 0.5);

export function corr(a: number[], b: number[]) {
  const ma = mean(a);
  const mb = mean(b);
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb);
}

function invert(m: number[][]) {
  const n = m.length;
  const a = m.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let j = 0; j < 2 * n; j++) a[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r][c];
      if (f) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j];
    }
  }
  return a.map((r) => r.slice(n));
}

/**
 * Least squares with an intercept (first coefficient). With `hac`, Newey-West
 * standard errors and covariance, lag floor(4 (n/100)^(2/9)), as in the script.
 */
export function ols(y: number[], X: number[][], hac = false) {
  const n = y.length;
  const Z = X.map((r) => [1, ...r]);
  const p = Z[0].length;
  const xtx = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const xty = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    const z = Z[i];
    for (let a = 0; a < p; a++) {
      xty[a] += z[a] * y[i];
      for (let b = 0; b < p; b++) xtx[a][b] += z[a] * z[b];
    }
  }
  const inv = invert(xtx);
  const beta = inv.map((r) => r.reduce((s, v, j) => s + v * xty[j], 0));
  const resid = y.map((v, i) => v - Z[i].reduce((s, z, j) => s + z * beta[j], 0));
  const ssr = resid.reduce((s, e) => s + e * e, 0);
  if (!hac) return { beta, ssr, n, p, se: [] as number[], cov: [] as number[][] };

  const L = Math.floor(4 * (n / 100) ** (2 / 9));
  const xe = Z.map((z, i) => z.map((v) => v * resid[i]));
  const S = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let i = 0; i < n; i++) for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) S[a][b] += xe[i][a] * xe[i][b];
  for (let l = 1; l <= L; l++) {
    const w = 1 - l / (L + 1);
    for (let i = l; i < n; i++)
      for (let a = 0; a < p; a++)
        for (let b = 0; b < p; b++) {
          const g = xe[i][a] * xe[i - l][b];
          S[a][b] += w * g;
          S[b][a] += w * g;
        }
  }
  const mul = (A: number[][], B: number[][]) => A.map((r) => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
  const cov = mul(mul(inv, S), inv);
  return { beta, ssr, n, p, se: cov.map((r, i) => Math.sqrt(r[i])), cov };
}

/** F statistic: do the last `lags` values of x help predict y beyond y's own? */
export function grangerF(y: number[], x: number[], lags: number) {
  const yv: number[] = [];
  const Xr: number[][] = [];
  const Xu: number[][] = [];
  for (let t = lags; t < y.length; t++) {
    const own = Array.from({ length: lags }, (_, l) => y[t - l - 1]);
    yv.push(y[t]);
    Xr.push(own);
    Xu.push([...own, ...Array.from({ length: lags }, (_, l) => x[t - l - 1])]);
  }
  const r = ols(yv, Xr);
  const u = ols(yv, Xu);
  return (r.ssr - u.ssr) / lags / (u.ssr / (u.n - u.p));
}

/** Least-squares polynomial, highest power first (numpy's polyfit order). */
function polyfit(x: number[], y: number[], deg: 1 | 2) {
  const { beta } = ols(
    y,
    x.map((v) => (deg === 1 ? [v] : [v, v * v])),
  );
  return [...beta].reverse();
}

// ---------------------------------------------------------------- the four tests

type Bars = ReturnType<typeof buildBars>;

/** Derived columns as in the script, seasonality removed by 5-minute slot of the day. */
export function buildBars(days: Day[]) {
  const raw: Bar[] = days.flatMap((d) =>
    d.t.map((t, i) => ({ t, close: d.close[i], ret: d.ret[i], rv: d.rv[i], vol: d.vol[i], flow: d.flow[i], depth: d.depth[i], bid: d.bid[i], ask: d.ask[i] })),
  );
  raw.sort((a, b) => a.t - b.t);
  const rows = raw.map((b, i) => {
    const logRv = Math.log(b.rv);
    const logDepth = Math.log(b.depth);
    const prev = raw[i - 1];
    return {
      ...b,
      logRv,
      logDepth,
      dLogDepth: prev ? logDepth - Math.log(prev.depth) : NaN,
      dLogRv: prev ? logRv - Math.log(prev.rv) : NaN,
      stress: b.rv / b.depth,
      impact: Math.abs(b.ret) / (Math.abs(b.flow) / 1e6),
      slot: Math.floor((b.t % 86_400_000) / BAR),
      logRvDs: 0,
      logDepthDs: 0,
    };
  });
  const slots = new Map<number, { rv: number; d: number; n: number }>();
  for (const r of rows) {
    const s = slots.get(r.slot) ?? { rv: 0, d: 0, n: 0 };
    s.rv += r.logRv;
    s.d += r.logDepth;
    s.n++;
    slots.set(r.slot, s);
  }
  for (const r of rows) {
    const s = slots.get(r.slot)!;
    r.logRvDs = r.logRv - s.rv / s.n;
    r.logDepthDs = r.logDepth - s.d / s.n;
  }
  // The script's final dropna: the first bar (no change yet) and bars with no net flow.
  return rows.filter((r) => Number.isFinite(r.dLogDepth) && Number.isFinite(r.dLogRv) && Number.isFinite(r.impact));
}

function shiftCorr(v: number[], d: number[], lag: number) {
  const a: number[] = [];
  const b: number[] = [];
  for (let t = 0; t < v.length; t++) {
    if (t + lag < 0 || t + lag >= d.length) continue;
    a.push(v[t]);
    b.push(d[t + lag]);
  }
  return corr(a, b);
}

export function leadLag(bars: Bars) {
  const v = bars.map((b) => b.logRvDs);
  const d = bars.map((b) => b.logDepthDs);
  const xc = Array.from({ length: 2 * RULES.maxLag + 1 }, (_, i) => i - RULES.maxLag).map((lag) => ({ lag, r: shiftCorr(v, d, lag) }));
  const at = (lag: number) => xc.find((x) => x.lag === lag)!.r;
  const six = [1, 2, 3, 4, 5, 6];
  return {
    contemp: at(0),
    xc,
    volLeads: mean(six.map((l) => at(l))),
    depthLeads: mean(six.map((l) => at(-l))),
    fVolToDepth: grangerF(
      bars.map((b) => b.dLogDepth),
      v,
      RULES.lags,
    ),
    fDepthToVol: grangerF(
      bars.map((b) => b.dLogRv),
      d,
      RULES.lags,
    ),
  };
}

export function asymmetry(bars: Bars) {
  const rvs = bars.map((b) => b.rv);
  const m = mean(rvs);
  const sd = std(rvs);
  const y: number[] = [];
  const X: number[][] = [];
  const kept: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const z = (bars[i].rv - m) / sd;
    y.push(bars[i].dLogDepth);
    X.push([bars[i].ret > 0 ? z : 0, bars[i].ret <= 0 ? z : 0, bars[i - 1].dLogDepth]);
    kept.push(i);
  }
  const { beta, se, cov } = ols(y, X, true);
  // Is the down-bar drain different from the up-bar drain? (Not in the script.)
  const diffT = (beta[2] - beta[1]) / Math.sqrt(cov[1][1] + cov[2][2] - 2 * cov[1][2]);

  const big = quantile(
    kept.map((i) => bars[i].rv),
    RULES.bigPct,
  );
  const side = (want: (r: number) => boolean) => {
    const idx = kept.filter((i) => bars[i].rv > big && want(bars[i].ret));
    return {
      n: idx.length,
      bid: mean(idx.map((i) => Math.log(bars[i].bid / bars[i - 1].bid))),
      ask: mean(idx.map((i) => Math.log(bars[i].ask / bars[i - 1].ask))),
    };
  };
  return {
    up: { b: beta[1], t: beta[1] / se[1] },
    down: { b: beta[2], t: beta[2] / se[2] },
    diffT,
    selloffs: side((r) => r < 0),
    rallies: side((r) => r > 0),
  };
}

export function recovery(bars: Bars) {
  const pre = Math.max(6, Math.floor(120 / RULES.barMinutes));
  const post = Math.max(24, Math.floor(480 / RULES.barMinutes));
  const gap = Math.max(12, Math.floor(240 / RULES.barMinutes));
  const thr = quantile(
    bars.map((b) => b.rv),
    RULES.spikePct,
  );
  const events: number[] = [];
  let last = -1e9;
  bars.forEach((b, i) => {
    if (b.rv > thr && i - last >= gap && i - pre >= 0 && i + post < bars.length) {
      events.push(i);
      last = i;
    }
  });
  if (!events.length) return null;
  const paths = events.map((i) => {
    const seg = bars.slice(i - pre, i + post + 1).map((b) => b.depth);
    const base = median(seg.slice(0, pre - 2));
    return seg.map((v) => v / base);
  });
  const avg = paths[0].map((_, j) => median(paths.map((p) => p[j])));
  let troughI = pre;
  for (let j = pre; j <= pre + Math.floor(post / 2); j++) if (avg[j] < avg[troughI]) troughI = j;
  const trough = avg[troughI];
  let dropStart = 0;
  for (let j = 0; j <= pre; j++) if (avg[j] >= 0.97) dropStart = j;
  const firstFrom = (level: number) => {
    const k = avg.slice(troughI).findIndex((v) => v >= level);
    return k < 0 ? null : k;
  };
  return {
    n: events.length,
    thresholdBp: thr * 1e4,
    trough,
    troughAt: troughI - pre,
    fallBars: troughI - dropStart,
    halfBars: firstFrom(trough + 0.5 * (1 - trough)),
    fullBars: firstFrom(0.95),
    path: avg.map((v, j) => ({ x: j - pre, v })),
  };
}

export function nonlinearity(bars: Bars) {
  const floor = quantile(
    bars.map((b) => Math.abs(b.flow)),
    0.2,
  );
  const df = bars.filter((b) => Math.abs(b.flow) > floor);
  const s = df.map((b) => b.stress);
  const edges = [...new Set(Array.from({ length: 11 }, (_, k) => quantile(s, k / 10)))];
  // pandas qcut: right-closed bins, the lowest edge included in the first.
  const bins = Array.from({ length: edges.length - 1 }, () => [] as typeof df);
  for (const b of df) {
    let i = edges.findIndex((e, j) => j > 0 && b.stress <= e) - 1;
    if (i < 0) i = 0;
    bins[i].push(b);
  }
  const tab = bins
    .filter((g) => g.length)
    .map((g) => ({ stress: median(g.map((b) => b.stress)), impact: median(g.map((b) => b.impact)), n: g.length }));
  const x = tab.map((r) => Math.log(r.stress));
  const y = tab.map((r) => Math.log(r.impact));
  return {
    deciles: tab.map((r) => ({ stress: r.stress / tab[0].stress, impactBp: r.impact * 1e4 })),
    slope: polyfit(x, y, 1)[0],
    curv: polyfit(x, y, 2)[0],
    topVsMid: tab.at(-1)!.impact / tab[Math.floor(tab.length / 2)].impact,
  };
}

// ---------------------------------------------------------------- verdicts

/** yes = backs the theory, partly = half of it, no = does not, na = could not run. */
export type Tone = "yes" | "partly" | "no" | "na";
export type Verdict = { tone: Tone; state: string; text: string; short: string };

export function judgeLeadLag(ll: ReturnType<typeof leadLag>): Verdict {
  const F = RULES.fSignificant;
  const vd = ll.fVolToDepth > F;
  const dv = ll.fDepthToVol > F;
  if (vd && dv) {
    const volFirst = ll.fVolToDepth > ll.fDepthToVol;
    return {
      tone: "yes",
      state: "two-way loop",
      short: `it runs both ways, ${volFirst ? "volatility draining the book" : "a thin book feeding volatility"} being the stronger leg`,
      text: `Each one helps predict the other, so it is a loop: volatility thins the book and a thin book brings more volatility. The stronger direction is ${volFirst ? "volatility draining the book" : "a thin book coming first"}.`,
    };
  }
  if (vd)
    return {
      tone: "partly",
      state: "one-way",
      short: "volatility drains the book, but a thin book does not feed back",
      text: "Volatility predicts the book thinning, but not the other way round: one-way, not a loop.",
    };
  if (dv)
    return {
      tone: "partly",
      state: "one-way, reversed",
      short: "a thin book comes first and volatility follows, not the other way",
      text: "A thin book predicts volatility, but volatility does not predict the book thinning: one-way, and the opposite way to the theory's opening claim.",
    };
  return {
    tone: "no",
    state: "no lead",
    short: "neither one leads the other",
    text: "Neither helps predict the other at this bar size.",
  };
}

export function judgeAsymmetry(a: ReturnType<typeof asymmetry>): Verdict {
  const T = RULES.tSignificant;
  const drainsUp = a.up.b < 0 && a.up.t < -T;
  const drainsDown = a.down.b < 0 && a.down.t < -T;
  const downBigger = a.down.b < a.up.b; // more negative drains more
  const bigger = downBigger ? drainsDown : drainsUp;
  if (!drainsUp && !drainsDown)
    return { tone: "no", state: "no drain", short: "volatility does not measurably drain the book", text: "Higher volatility does not come with a measurable drop in depth in rallies or in selloffs." };
  const ratio = Math.abs(a.down.b) / Math.abs(a.up.b);
  const how =
    drainsUp && drainsDown
      ? `${downBigger ? "selloff" : "rally"} volatility drains ${(downBigger ? ratio : 1 / ratio).toFixed(1)}x as much depth as ${downBigger ? "rally" : "selloff"} volatility`
      : `only ${drainsDown ? "selloffs" : "rallies"} drain the book; in ${drainsDown ? "rallies" : "selloffs"} it holds`;
  if (Math.abs(a.diffT) > T && bigger)
    return {
      tone: "yes",
      state: downBigger ? "selloffs drain more" : "rallies drain more",
      short: how,
      text: `Not equal: ${how}.${downBigger ? " That is the leverage story: falling prices force longs out and market makers step back." : " That is a squeeze-type market: rising prices force shorts out."}`,
    };
  if (drainsUp && drainsDown)
    return {
      tone: "partly",
      state: "about equal",
      short: "volatility drains the book about equally in rallies and selloffs",
      text: "Volatility drains the book, but the gap between rallies and selloffs is too small to call: no clear asymmetry.",
    };
  return {
    tone: "partly",
    state: "unclear gap",
    short: `${how}, but the gap is too small to call`,
    text: `It looks like ${how}, but the gap between rallies and selloffs is too small to call.`,
  };
}

export function judgeRecovery(r: ReturnType<typeof recovery>): Verdict {
  if (!r) return { tone: "na", state: "too few spikes", short: "too few spikes to measure", text: "Not enough volatility spikes in this window to measure a recovery." };
  if (r.trough > RULES.dipFloor)
    return { tone: "no", state: "barely dips", short: "the book barely dips around spikes", text: "Depth barely dips around volatility spikes: little sign of liquidity leaving." };
  if (r.halfBars == null)
    return {
      tone: "yes",
      state: "slow to refill",
      short: "the book had not refilled even halfway eight hours after a spike",
      text: "Liquidity leaves fast and had not come back even halfway eight hours later: out by the elevator, back by the stairs.",
    };
  const ratio = (r.halfBars + 0.5) / (r.fallBars + 0.5);
  if (ratio > RULES.hysteresis)
    return {
      tone: "yes",
      state: "slow to refill",
      short: `the book takes about ${Math.round(ratio)}x longer to refill than to empty`,
      text: `Liquidity leaves by the elevator and comes back by the stairs: refilling half the gap takes about ${Math.round(ratio)}x as long as the drop did.`,
    };
  return {
    tone: "partly",
    state: "quick to refill",
    short: "the book empties around spikes but refills about as fast",
    text: "Depth drops around spikes but comes back about as fast as it left: no lasting damage.",
  };
}

export function judgeNonlinearity(n: ReturnType<typeof nonlinearity>): Verdict {
  if (n.topVsMid < 1.2 && n.slope < 0.3)
    return {
      tone: "no",
      state: "levels off",
      short: `the most stressed bars move price ${n.topVsMid < 1 ? "no more" : "barely more"} per dollar than middling ones`,
      text: `The most stressed bars move price only ${n.topVsMid.toFixed(1)}x as far per dollar as middling ones: impact stops growing as stress builds. No compounding.`,
    };
  if (n.slope > 1.05 || (n.curv > 0.05 && n.topVsMid > 1.5))
    return {
      tone: "yes",
      state: "multiplies",
      short: "price impact grows faster than stress, so the effects multiply",
      text: "Price impact grows faster than stress: high volatility and a thin book multiply rather than add, which is how small pushes become big moves.",
    };
  if (n.slope > 0.6)
    return {
      tone: "partly",
      state: "adds up",
      short: "price impact grows in step with stress, adding rather than multiplying",
      text: "Price impact grows roughly in step with stress: the effects add up, but do not multiply.",
    };
  return {
    tone: "no",
    state: "absorbed",
    short: "price impact grows slower than stress, so the market absorbs it",
    text: "Price impact grows slower than stress: the market absorbs stress better than the theory fears.",
  };
}

/** Only test 4 measures moves getting bigger; the score counts parts of the loop. */
const amplifies = (n: Verdict) =>
  n.tone === "yes"
    ? "Price impact grows faster than stress, which is how the loop would make moves disproportionately bigger."
    : n.tone === "partly"
      ? "Price impact grows in step with stress: moves get bigger as stress builds, but not disproportionately."
      : n.state === "absorbed"
        ? "Price impact grows slower than stress, so there is no sign the loop makes moves disproportionately bigger."
        : "Price impact stops growing as stress builds, so there is no sign the loop makes moves disproportionately bigger.";

export function overall(contemp: number, tests: Verdict[], multiply: Verdict) {
  const ran = tests.filter((t) => t.tone !== "na");
  const yes = ran.filter((t) => t.tone === "yes").length;
  const partly = ran.filter((t) => t.tone === "partly").length;
  if (!(contemp < 0))
    return {
      tone: "no" as Tone,
      headline: "No. In this window, high volatility did not come with a thinner book, so the loop's starting point is missing.",
      bottomLine: amplifies(multiply),
      yes,
      ran: ran.length,
    };
  const score = yes + partly / 2;
  const [tone, word]: [Tone, string] =
    yes === ran.length ? ["yes", "Yes"] : score >= ran.length * 0.75 ? ["yes", "Mostly yes"] : score >= ran.length / 2 ? ["partly", "Partly"] : ["no", "Mostly no"];
  return {
    tone,
    headline: `${word}. ${yes} of ${ran.length} tests fully back it${partly ? `, ${partly} in part` : ""}.`,
    bottomLine: amplifies(multiply),
    yes,
    ran: ran.length,
  };
}

/** Every hour from first to last, with nulls where none loaded, so a missing day shows as a gap, not a straight line. */
function hourlySeries(hourly: Map<number, { rv: number; d: number; n: number }>) {
  const hs = [...hourly.keys()];
  const out: { t: number; rv: number | null; depth: number | null }[] = [];
  for (let t = Math.min(...hs); t <= Math.max(...hs); t += 3_600_000) {
    const s = hourly.get(t);
    out.push({ t, rv: s ? (s.rv / s.n) * 1e4 : null, depth: s ? s.d / s.n / 1e6 : null });
  }
  return out;
}

/** Everything the section shows, from a window of days. */
export function analyse(days: Day[]) {
  const bars = buildBars(days);
  const ll = leadLag(bars);
  const asym = asymmetry(bars);
  const rec = recovery(bars);
  const nl = nonlinearity(bars);
  const verdicts = { leadLag: judgeLeadLag(ll), asymmetry: judgeAsymmetry(asym), recovery: judgeRecovery(rec), nonlinearity: judgeNonlinearity(nl) };

  // Hourly means for the over-time chart, as the script plots them.
  const hourly = new Map<number, { rv: number; d: number; n: number }>();
  for (const b of bars) {
    const h = Math.floor(b.t / 3_600_000) * 3_600_000;
    const s = hourly.get(h) ?? { rv: 0, d: 0, n: 0 };
    s.rv += b.rv;
    s.d += b.depth;
    s.n++;
    hourly.set(h, s);
  }

  return {
    from: days[0].day,
    to: days.at(-1)!.day,
    days: days.length,
    bars: bars.length,
    contemp: ll.contemp,
    series: hourlySeries(hourly),
    leadLag: ll,
    asymmetry: asym,
    recovery: rec,
    nonlinearity: nl,
    verdicts,
    overall: overall(ll.contemp, Object.values(verdicts), verdicts.nonlinearity),
  };
}

export type VolLiquidity = ReturnType<typeof analyse> & { rules: typeof RULES; failed: number };
