"use client";

import { useState, type CSSProperties } from "react";

// The On Squeeze mark: seven hexes in a ring. Redrawn as clean geometry from the
// owner's traced file (Dasboard project (Old)/public/logo/on-squeeze-v1.svg) so it
// stays crisp at header size, in --accent so it follows the theme.
// Hovering bursts the six outer hexes outward from the centre and springs them back
// (globals.css .logo-hex); each carries its own direction and spin in CSS variables.
const R = 182;
const HEX = [0, 1, 2, 3, 4, 5]
  .map((i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(R * Math.cos(a)).toFixed(1)},${(R * Math.sin(a)).toFixed(1)}`;
  })
  .join(" ");

// Centres from the original file, relative to its middle.
const CELLS: [x: number, y: number, spin: number][] = [
  [0, 0, 0],
  [-187, -320, -40],
  [187, -320, 35],
  [-373, 0, -25],
  [373, 0, 30],
  [-187, 320, 45],
  [187, 320, -35],
];

export function Logo({ size = 30 }: { size?: number }) {
  // Started by hover but finished regardless, so a quick pass plays the whole burst
  // instead of snapping back the moment the pointer leaves.
  const [burst, setBurst] = useState(false);
  return (
    <svg
      viewBox="-670 -670 1340 1340"
      width={size}
      height={size}
      className={`overflow-visible ${burst ? "logo-burst" : ""}`}
      onMouseEnter={() => setBurst(!matchMedia("(prefers-reduced-motion: reduce)").matches)}
      onAnimationEnd={() => setBurst(false)}
      aria-hidden
    >
      <circle r={635} fill="none" stroke="var(--accent)" strokeWidth={55} className="logo-ring" />
      {CELLS.map(([x, y, spin]) => (
        <g key={`${x},${y}`} transform={`translate(${x} ${y})`}>
          <polygon
            points={HEX}
            fill="var(--accent)"
            stroke="var(--accent)"
            strokeWidth={16}
            strokeLinejoin="round"
            className="logo-hex"
            style={
              {
                "--dx": `${x * 1.7}px`,
                "--dy": `${y * 1.7}px`,
                "--spin": `${spin}deg`,
                // The centre hex has nowhere to fly, so it swells instead.
                "--scale": x || y ? 0.9 : 1.25,
              } as CSSProperties
            }
          />
        </g>
      ))}
    </svg>
  );
}
