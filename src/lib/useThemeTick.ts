"use client";

import { useEffect, useState } from "react";

/**
 * Canvas widgets read their colours from CSS variables, which they cannot observe
 * reactively. This bumps a counter whenever the theme attribute flips so those
 * widgets can redraw.
 */
export function useThemeTick() {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const observer = new MutationObserver(() => setTick((t) => t + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  return tick;
}
