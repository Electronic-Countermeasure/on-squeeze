/**
 * Decode the HTML entities that arrive in scraped markup and RSS titles. Not a
 * general-purpose unescaper — it covers what real feeds emit. `&amp;` goes last
 * so "&amp;lt;" survives as literal text rather than becoming a tag.
 */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&(?:#39|apos|rsquo|lsquo);/g, "'")
    .replace(/&(?:nbsp|ensp|emsp);/g, " ")
    .replace(/&(?:ldquo|rdquo);/g, '"')
    .replace(/&(?:ndash|mdash);/g, "-")
    .replace(/&hellip;/g, "…")
    .replace(/&amp;/g, "&");
}

export function usd(n: number | null | undefined, digits?: number): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(digits ?? 2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(digits ?? 2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(digits ?? 1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(digits ?? 1)}K`;
  return `${sign}$${abs.toFixed(digits ?? 2)}`;
}

export function num(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(digits)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(digits)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(digits)}K`;
  return n.toFixed(digits);
}

export function price(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 5 : 8;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function pct(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

export function compactDate(t: number): string {
  return new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export function timeLabel(t: number, intraday: boolean): string {
  const d = new Date(t);
  return intraday
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export function since(t: number): string {
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function countdown(target: number | null): string {
  if (!target) return "—";
  const ms = target - Date.now();
  if (ms <= 0) return "now";
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function ordinal(n: number): string {
  const v = Math.round(n);
  const mod100 = v % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${v}th`;
  return `${v}${["th", "st", "nd", "rd"][v % 10] ?? "th"}`;
}

export const toneClass = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) ? "text-[var(--muted)]" : n > 0 ? "text-[var(--pos)]" : n < 0 ? "text-[var(--neg)]" : "text-[var(--muted)]";
