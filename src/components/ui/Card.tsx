"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, Info, Minus, TrendingDown, TrendingUp, X } from "lucide-react";
import clsx from "clsx";
import type { Read } from "@/lib/reads";
import { Live } from "@/components/ui/Live";

export function InfoButton({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Claim this Escape so it doesn't also close whatever the popover sits inside
      // — a full-screen chart, for instance. One press, one thing closed.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={`What is ${title}?`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          "bubble grid h-5 w-5 place-items-center",
          open
            ? "bubble-on"
            : "text-[var(--faint)] hover:text-[var(--text)]",
        )}
      >
        <Info size={11} strokeWidth={2.4} />
      </button>

      {open && (
        <div
          id={id}
          role="dialog"
          className="absolute right-0 top-7 z-50 w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-[var(--border-strong)] bg-[var(--panel)] p-3.5 text-left shadow-[var(--shadow)]"
        >
          <div className="mb-1.5 flex items-start justify-between gap-3">
            <h4 className="text-[13px] font-semibold text-[var(--text)]">{title}</h4>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="text-[var(--faint)] hover:text-[var(--text)]"
            >
              <X size={13} />
            </button>
          </div>
          <div className="space-y-2 text-[12.5px] leading-relaxed text-[var(--muted)]">{children}</div>
        </div>
      )}
    </div>
  );
}

export function Timeframe<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="bubble-track flex items-center gap-0.5 p-0.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          className={clsx(
            "px-2 py-0.5 text-[10.5px] font-medium uppercase tracking-wide",
            o === value
              ? "bubble-on"
              : "text-[var(--muted)] hover:text-[var(--text)]",
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

/**
 * The READ strip. Every widget's footer carries one: a click opens a sentence or two
 * saying what its current numbers mean and which way they lean, written by the rules
 * in `lib/reads.ts`.
 *
 * Collapsed by default, because the page's job is still the numbers — but the tone
 * icon shows through while it is shut, so a glance down a column of cards reads the
 * direction without opening anything. The label is interface chrome, so it is mono
 * and wide-tracked like every other label here; the read itself is prose, so it is
 * sans, like the info popovers it sits below.
 */
const READ_TONE = {
  warning: { icon: AlertTriangle, cls: "text-[var(--accent)]", word: "caution" },
  bullish: { icon: TrendingUp, cls: "text-[var(--pos)]", word: "leaning up" },
  bearish: { icon: TrendingDown, cls: "text-[var(--neg)]", word: "leaning down" },
  neutral: { icon: Minus, cls: "text-[var(--muted)]", word: "no lean" },
} as const;

function ReadStrip({ read, primary, spaced }: { read: Read; primary: boolean; spaced: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const tone = READ_TONE[read.tone];
  const Icon = tone.icon;

  return (
    // A primary card has no side gutter and no note above the strip unless it set
    // one, so it supplies its own top gap the way its note footer does.
    <div className={clsx("border-t border-[var(--border)]", primary ? (spaced ? "px-0" : "mt-3 px-0") : "px-3.5")}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        className="group flex w-full items-center gap-2 py-2 text-left"
      >
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--faint)] transition-colors group-hover:text-[var(--accent)]">
          Read
        </span>
        <Icon size={12} strokeWidth={2.4} className={tone.cls} aria-hidden />
        {/* The tone is carried by colour and icon shape, so it is spelled out for
            anyone who gets neither. */}
        <span className="sr-only">{tone.word}</span>
        <span className="h-px min-w-3 flex-1 bg-[var(--border)]" />
        <ChevronDown
          size={12}
          className={clsx("shrink-0 text-[var(--faint)] transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open && (
        <p id={id} className="pb-2.5 text-[11.5px] leading-relaxed text-[var(--muted)]">
          {read.text}
        </p>
      )}
    </div>
  );
}

/**
 * Two weights, not one. `panel` is the default enclosure for the many small
 * readouts; `primary` strips the chrome entirely so the three widgets that carry
 * the page — the heat map, the news, the whale board — sit directly on it and read
 * as the point rather than as three more boxes in a grid.
 */
export function Card({
  title,
  subtitle,
  info,
  infoTitle,
  actions,
  children,
  className,
  bodyClassName,
  note,
  read,
  weight = "panel",
  hideTitle = false,
}: {
  title: string;
  subtitle?: ReactNode;
  info: ReactNode;
  infoTitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  note?: ReactNode;
  /** The widget's plain-English read on its own current numbers. Null while the data is still loading or failed. */
  read?: Read | null;
  weight?: "panel" | "primary";
  /** For a widget whose section rule already names it — the title stays for screen readers. */
  hideTitle?: boolean;
}) {
  const primary = weight === "primary";

  return (
    <section
      className={clsx(
        "flex min-w-0 flex-col",
        primary ? "bg-transparent" : "card-glow rounded-lg border border-[var(--border)] bg-[var(--panel)]",
        className,
      )}
    >
      <header
        className={clsx(
          "flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 border-b border-[var(--border)]",
          primary ? "px-0 pb-2.5" : "px-3.5 py-2.5",
        )}
      >
        <div className="min-w-0">
          {/* Titles are the instrument's own labelling: mono, spaced, quiet. */}
          <h3
            className={clsx(
              hideTitle
                ? "sr-only"
                : clsx(
                    // A rank below the section rule that names the group: same voice,
                    // quieter colour, so a heading never reads as a peer of its parent.
                    "truncate font-mono font-medium uppercase",
                    primary
                      ? "text-[12px] tracking-[0.16em] text-[var(--text)]"
                      : "text-[10.5px] tracking-[0.14em] text-[var(--muted)]",
                  ),
            )}
          >
            {title}
          </h3>
          {subtitle && (
            <div
              className={clsx(
                "text-[var(--muted)]",
                primary ? (hideTitle ? "text-[11.5px]" : "mt-1 text-[11.5px]") : "mt-0.5 text-[10.5px]",
              )}
            >
              {subtitle}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <InfoButton title={infoTitle ?? title}>{info}</InfoButton>
        </div>
      </header>
      <div className={clsx("min-w-0 flex-1", primary ? "pt-3" : "p-3.5", bodyClassName)}>{children}</div>
      {note && (
        <footer
          className={clsx(
            "border-t border-[var(--border)] text-[10.5px] leading-relaxed text-[var(--faint)]",
            // The note used to be the last thing in the card, so on a primary card it
            // carried no bottom padding. The READ strip now follows it and would sit
            // flush against it.
            primary ? "mt-3 px-0 py-2" : "px-3.5 py-2",
          )}
        >
          {note}
        </footer>
      )}
      {read && <ReadStrip read={read} primary={primary} spaced={note != null} />}
    </section>
  );
}

export function Stat({
  label,
  value,
  delta,
  hint,
}: {
  label: string;
  value: ReactNode;
  delta?: ReactNode;
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[10.5px] font-medium uppercase tracking-wider text-[var(--faint)]" title={hint}>
        {label}
      </div>
      <div className="tnum mt-1 truncate text-[17px] font-semibold text-[var(--text)]">
        {typeof value === "string" ? <Live text={value} /> : value}
      </div>
      {delta != null && <div className="tnum mt-0.5 text-[11.5px]">{delta}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("skeleton rounded-md", className)} />;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex h-full min-h-[8rem] flex-col items-center justify-center gap-2 text-center">
      <p className="max-w-xs text-[12px] leading-relaxed text-[var(--muted)]">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="bubble px-3 py-1 text-[11px] text-[var(--text)]"
        >
          Retry
        </button>
      )}
    </div>
  );
}
