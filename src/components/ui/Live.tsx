"use client";

import { useEffect, useState } from "react";

// The first number in an already-formatted string: "$83,450.00", "+0.6%", "$2.81T".
const NUM = /\d[\d,]*(?:\.\d+)?/;

function split(text: string) {
  const m = NUM.exec(text);
  if (!m) return null;
  return {
    n: Number(m[0].replace(/,/g, "")),
    decimals: m[0].split(".")[1]?.length ?? 0,
    commas: m[0].includes(","),
    shell: text.slice(0, m.index) + "#" + text.slice(m.index + m[0].length),
  };
}

function fill(text: string, n: number) {
  const p = split(text);
  if (!p) return text;
  const s = n.toLocaleString("en-US", {
    minimumFractionDigits: p.decimals,
    maximumFractionDigits: p.decimals,
    useGrouping: p.commas,
  });
  return p.shell.replace("#", s);
}

/**
 * A formatted number that rolls to its new value instead of jumping, and with
 * `flash` briefly tints green or red as it moves. Only rolls when the text around
 * the number is unchanged, so a sign flip or a unit change ($999K → $1.0M) jumps
 * straight there rather than rolling through nonsense.
 */
export function Live({ text, flash = false }: { text: string; flash?: boolean }) {
  const [prev, setPrev] = useState(text);
  const [move, setMove] = useState<{ from: number; dir: 1 | -1; id: number; roll: boolean } | null>(null);
  // Tagged with the move that wrote it, so a frame left over from a cancelled roll is ignored.
  const [frame, setFrame] = useState<{ id: number; v: number } | null>(null);
  const shown = move?.roll && frame?.id === move.id ? frame.v : null;

  // Adjusting state while rendering when the prop changes (React's documented pattern).
  if (text !== prev) {
    const a = split(prev);
    const b = split(text);
    setPrev(text);
    if (a && b && a.shell === b.shell && a.n !== b.n) {
      // Roll from what is on screen, so a tick landing mid-roll carries on smoothly.
      const from = shown ?? a.n;
      // ponytail: a jump over 10% is treated as a different thing being shown (SPY →
      // NVDA, BTC → ETH), not a tick, so it lands at once. Pass an identity if this misfires.
      const roll = Math.abs(b.n - from) <= Math.abs(from) * 0.1;
      setMove({ from, dir: b.n > a.n ? 1 : -1, id: (move?.id ?? 0) + 1, roll });
    } else if (move?.roll) {
      setMove({ ...move, roll: false });
    }
  }

  useEffect(() => {
    const to = split(text)?.n;
    if (!move?.roll || to == null || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(Math.max((now - start) / 600, 0), 1);
      setFrame(k < 1 ? { id: move.id, v: move.from + (to - move.from) * (1 - (1 - k) ** 3) } : null);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // Runs once per move and stops when a change cancels the roll; `text` is the move's target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [move?.id, move?.roll]);

  return (
    <span key={move?.id} className={flash && move ? (move.dir > 0 ? "flash-up" : "flash-down") : undefined}>
      {shown != null ? fill(text, shown) : text}
    </span>
  );
}
