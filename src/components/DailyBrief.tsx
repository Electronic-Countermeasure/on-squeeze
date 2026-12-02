"use client";

import { useState, useSyncExternalStore } from "react";
import { AlertTriangle, ChevronDown, RefreshCw, TrendingDown, TrendingUp, Minus } from "lucide-react";
import clsx from "clsx";
import { useApi } from "@/lib/useApi";
import { since } from "@/lib/format";
import { Skeleton } from "@/components/ui/Card";

type Bullet = {
  category: "crypto" | "macro" | "derivatives" | "defi" | "equities";
  tone: "bullish" | "bearish" | "neutral" | "warning";
  headline: string;
  detail: string;
};

// The clock is external state, so it is read the way page.tsx reads the saved tab:
// blank on the server, the real date in the browser. Computing it during render
// baked the BUILD DAY's date into the prerendered HTML, so from the next day on
// React found the text it was handed did not match, threw the whole page away and
// redrew it — the flash that made the Mac app look like it needed a refresh on
// every open. Nothing to subscribe to: the label only has to be right on load.
const noSubscribe = () => () => {};
const todayLabel = () =>
  new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

const TONE = {
  warning: { icon: AlertTriangle, cls: "text-[var(--accent)]", bg: "bg-[var(--accent-soft)]" },
  bullish: { icon: TrendingUp, cls: "text-[var(--pos)]", bg: "bg-[var(--pos-soft)]" },
  bearish: { icon: TrendingDown, cls: "text-[var(--neg)]", bg: "bg-[var(--neg-soft)]" },
  neutral: { icon: Minus, cls: "text-[var(--muted)]", bg: "bg-[var(--panel-alt)]" },
} as const;

const CATEGORIES = ["all", "crypto", "derivatives", "defi", "macro", "equities"] as const;

export function DailyBrief() {
  const { data, error, isLoading, fetchedAt, refresh } = useApi<{ bullets: Bullet[]; coverage: number }>(
    "/api/brief",
    300_000,
  );
  const [filter, setFilter] = useState<(typeof CATEGORIES)[number]>("all");
  const [expanded, setExpanded] = useState<number | null>(0);
  const [showAll, setShowAll] = useState(false);

  const all = (data?.bullets ?? []).filter((b) => filter === "all" || b.category === filter);
  // Bullets are sorted by severity, so the first few are the ones that matter today.
  const COLLAPSED_COUNT = 6;
  const bullets = showAll ? all : all.slice(0, COLLAPSED_COUNT);
  const hidden = all.length - bullets.length;
  const today = useSyncExternalStore(noSubscribe, todayLabel, () => "");

  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--panel)]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
        <div>
          <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--text)]">Today&apos;s brief</h2>
          <p className="mt-0.5 text-[11px] text-[var(--muted)]">
            {/* Non-breaking space, not nothing: an empty paragraph collapses and the
                header jumps a line taller the moment the browser fills the date in. */}
            {today || "\u00A0"}
            {fetchedAt && ` · updated ${since(fetchedAt)}`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="bubble-track flex max-w-full items-center gap-0.5 overflow-x-auto p-0.5">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setFilter(c)}
                className={clsx(
                  "px-2.5 py-0.5 text-[10.5px] font-medium capitalize",
                  c === filter
                    ? "bubble-on"
                    : "text-[var(--muted)] hover:text-[var(--text)]",
                )}
              >
                {c}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={refresh}
            aria-label="Refresh brief"
            className="bubble grid h-7 w-7 place-items-center text-[var(--muted)] hover:text-[var(--text)]"
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </header>

      <div className="p-2">
        {isLoading && (
          <div className="space-y-2 p-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        )}

        {error && !data && (
          <p className="p-4 text-[12px] text-[var(--muted)]">
            Could not build the brief: {error}. The underlying feeds are public and rate-limited — try refreshing in a moment.
          </p>
        )}

        {!isLoading && bullets.length === 0 && !error && (
          <p className="p-4 text-[12px] text-[var(--muted)]">Nothing to report in this category right now.</p>
        )}

        <ul className="space-y-1">
          {bullets.map((b, i) => {
            const tone = TONE[b.tone];
            const Icon = tone.icon;
            const open = expanded === i;
            return (
              <li key={`${b.headline}-${i}`}>
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : i)}
                  aria-expanded={open}
                  className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-[var(--panel-alt)]"
                >
                  <span className={clsx("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md", tone.bg, tone.cls)}>
                    <Icon size={12} strokeWidth={2.4} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium leading-snug text-[var(--text)]">{b.headline}</span>
                    {open && (
                      <span className="mt-1.5 block text-[12px] leading-relaxed text-[var(--muted)]">{b.detail}</span>
                    )}
                  </span>
                  <span className="mt-0.5 flex shrink-0 items-center gap-2">
                    <span className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wider text-[var(--faint)]">
                      {b.category}
                    </span>
                    <ChevronDown
                      size={13}
                      className={clsx("text-[var(--faint)] transition-transform", open && "rotate-180")}
                    />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        {(hidden > 0 || showAll) && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-[11.5px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--panel-alt)] hover:text-[var(--text)]"
          >
            {showAll ? "Show less" : `Show ${hidden} more`}
            <ChevronDown size={12} className={clsx("transition-transform", showAll && "rotate-180")} />
          </button>
        )}
      </div>
    </section>
  );
}
