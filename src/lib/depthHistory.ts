import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The order book's own history, recorded by this dashboard, because no free source
 * keeps past order book depth. A sample is taken at most every five minutes while
 * the dashboard is open, so the history is "the moments it was open", with gaps
 * whenever the Mac is off. The card says so.
 *
 * One JSON object per line, added with appendFile: a short append is effectively
 * atomic, so the dev server and the Mac app writing at once can at worst add a
 * near-duplicate row, never a half-written file. A line that will not parse is
 * skipped, never a reason to start over.
 */

const DIR = join(process.cwd(), ".data");
const FILE = join(DIR, "orderbook-depth.jsonl");

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const KEEP = 30 * DAY;
const EVERY = 5 * MIN;

/** Dollars within 0.1 / 0.25 / 0.5% of mid, and the 0.5% figure without that side's largest single price level. */
export type DepthSample = { t: number; mid: number; b: number[]; a: number[]; bx: number; ax: number };

export const STATUS_RULES = { minSamples: 200, minDays: 5, windowHours: 3, windowMinSamples: 50 } as const;

export type DepthLabel = "very thin" | "thin" | "normal" | "healthy" | "deep";
export type DepthStatus =
  | { state: "learning"; days: number; samples: number }
  | { state: "ready"; bids: { label: DepthLabel; pct: number }; asks: { label: DepthLabel; pct: number }; byTimeOfDay: boolean; days: number };

const valid = (s: DepthSample) =>
  Number.isFinite(s?.t) && [s.mid, s.bx, s.ax, ...(s.b ?? []), ...(s.a ?? [])].every((v) => Number.isFinite(v) && v >= 0);

/**
 * Rows within the last 30 days, oldest first. Only a missing file means "no history":
 * any other read error throws, so a passing glitch can never look like an empty
 * history to the pruning below.
 */
export async function readSamples(now = Date.now()): Promise<DepthSample[]> {
  let raw = "";
  try {
    raw = await readFile(FILE, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  return parse(raw, now);
}

function parse(raw: string, now: number): DepthSample[] {
  const out: DepthSample[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const s = JSON.parse(line) as DepthSample;
      // A row from the future (the clock was once wrong) would block every new
      // reading until the clock caught up, so it is ignored, not kept.
      if (valid(s) && now - s.t <= KEEP && s.t <= now + EVERY) out.push(s);
    } catch {
      // a torn or hand-edited line costs that line only
    }
  }
  return out.sort((x, y) => x.t - y.t);
}

/**
 * Adds `sample` unless one was stored in the last five minutes. Decided from the
 * file rather than memory, because each server process (and each dev reload) has
 * its own memory. Once more than a day of rows has aged out, the file is rewritten
 * through a temp file and a rename, so a reader never sees it half-written. What it
 * keeps is decided from the file as just re-read, never from what the caller passed
 * in, so the rewrite can only ever drop rows that are old or unreadable.
 */
export async function recordSample(sample: DepthSample, history: DepthSample[]) {
  if (history.length && sample.t - history.at(-1)!.t < EVERY) return;
  await mkdir(DIR, { recursive: true });
  // Leading newline: if a crash ever left the last line unfinished, this reading
  // starts a fresh line instead of being glued onto it. Blank lines are skipped.
  await appendFile(FILE, `\n${JSON.stringify(sample)}\n`);

  const raw = await readFile(FILE, "utf8");
  const lines = raw.split("\n").filter((l) => l.trim());
  const kept = parse(raw, sample.t);
  // Rows dropped for age are the point of pruning. Rows dropped as unreadable are a
  // warning sign: a future change to `valid()` or the row format would reject every
  // old row, and pruning would then delete the month. So prune only when nearly
  // everything dropped is genuinely old.
  const aged = lines.filter((l) => {
    try {
      return sample.t - (JSON.parse(l) as DepthSample).t > KEEP;
    } catch {
      return false;
    }
  }).length;
  const unreadable = lines.length - kept.length - aged;
  // ponytail: past 10 unreadable rows pruning stops for good and the file only grows
  // (about 1MB a month). Fine for one Mac; add a repair step if it ever matters.
  if (kept.length > 0 && aged > 288 && unreadable <= 10) {
    const tmp = `${FILE}.${process.pid}.tmp`;
    await writeFile(tmp, kept.map((s) => JSON.stringify(s)).join("\n") + "\n");
    await rename(tmp, FILE);
  }
}

/** The Mac's own calendar day, so a 9am-1pm session in Sydney is one day, not two UTC days. */
const dayOf = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * MIN) / DAY);
const hourGap = (a: number, b: number) => {
  const d = Math.abs(((a % DAY) - (b % DAY)) / HOUR);
  return Math.min(d, 24 - d);
};

/**
 * Share of history below `value`, with every day weighted equally: one afternoon
 * with the dashboard open for ten hours must not outvote ten days of quick looks.
 */
function percentile(history: DepthSample[], pick: (s: DepthSample) => number, value: number) {
  const perDay = new Map<number, number>();
  for (const s of history) perDay.set(dayOf(s.t), (perDay.get(dayOf(s.t)) ?? 0) + 1);
  let below = 0;
  let total = 0;
  for (const s of history) {
    const w = 1 / perDay.get(dayOf(s.t))!;
    total += w;
    if (pick(s) < value) below += w;
    else if (pick(s) === value) below += w / 2;
  }
  return total > 0 ? (below / total) * 100 : 50;
}

const label = (p: number): DepthLabel => (p < 10 ? "very thin" : p < 25 ? "thin" : p <= 75 ? "normal" : p <= 90 ? "healthy" : "deep");

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Where the live book sits against this dashboard's own history, per side.
 *
 * Compared with samples taken within three hours of the same time of day once there
 * are enough of them, because BTC's book is reliably thinner overnight and a late
 * look should not read as an event. Weekends are not adjusted for. Inside that window
 * a day needs six readings to count, so one stray reading at the window's edge cannot
 * carry the same weight as a full session. The live figure is
 * the median of it and the two stored samples from the last fifteen minutes, so a
 * single order appearing or vanishing cannot flip the label minute to minute.
 */
export function depthStatus(history: DepthSample[], live: { t: number; bx: number; ax: number }): DepthStatus {
  const days = new Set(history.map((s) => dayOf(s.t))).size;
  if (history.length < STATUS_RULES.minSamples || days < STATUS_RULES.minDays) {
    return { state: "learning", days, samples: history.length };
  }

  const inWindow = history.filter((s) => hourGap(s.t, live.t) <= STATUS_RULES.windowHours);
  const perDay = new Map<number, number>();
  for (const s of inWindow) perDay.set(dayOf(s.t), (perDay.get(dayOf(s.t)) ?? 0) + 1);
  const near = inWindow.filter((s) => perDay.get(dayOf(s.t))! >= 6);
  const byTimeOfDay = near.length >= STATUS_RULES.windowMinSamples && new Set(near.map((s) => dayOf(s.t))).size >= 3;
  const basis = byTimeOfDay ? near : history;

  const recent = history.filter((s) => live.t - s.t <= 15 * MIN).slice(-2);
  const bx = median([live.bx, ...recent.map((s) => s.bx)]);
  const ax = median([live.ax, ...recent.map((s) => s.ax)]);
  const pb = percentile(basis, (s) => s.bx, bx);
  const pa = percentile(basis, (s) => s.ax, ax);

  return {
    state: "ready",
    bids: { label: label(pb), pct: pb },
    asks: { label: label(pa), pct: pa },
    byTimeOfDay,
    days,
  };
}
