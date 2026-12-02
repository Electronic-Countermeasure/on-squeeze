"use client";

import { ChevronDown } from "lucide-react";
import { LiquidationHeatmap } from "@/components/crypto/LiquidationHeatmap";
import { DvolCard, GexCard, OiDominanceCard, OpenInterestCard, OrderBookCard, SessionAtrCard } from "@/components/crypto/Derivatives";
import { FundingExtremesCard, FundingHeatmapCard } from "@/components/crypto/Funding";
import { CvdPerpsCard, CvdSpotCard } from "@/components/crypto/Flows";
import { FeesCard, RisingRevenueCard, TvlCard } from "@/components/crypto/OnChain";
import { MarketVolumeCard, RatiosCard, SectorPerformanceCard } from "@/components/crypto/Market";
import { DatCard, EtfCard } from "@/components/crypto/Institutional";
import { WhalesCard } from "@/components/crypto/Whales";
import { NewsCard } from "@/components/crypto/News";
import { WatchlistCard } from "@/components/crypto/Watchlist";
import { WrapCard } from "@/components/crypto/Wrap";

/**
 * A section marks the spine and names what it measures. The tick is the only
 * decoration here and it earns its place: it is where this section attaches.
 *
 * Ranked deliberately above the card titles beneath it — heavier and wider-tracked —
 * so a group never reads as a peer of the widgets inside it.
 */
export function Section({ children, note }: { children: string; note?: string }) {
  return (
    // The spacing lives on the outer element so the tick, which centres itself in
    // its positioning box, lands on the rule rather than 24px of padding above it.
    <div className="pt-6">
      <div className="relative flex items-center gap-3">
        <span
          aria-hidden
          className="absolute -left-4 top-1/2 h-px w-2.5 -translate-y-1/2 bg-[var(--accent)] md:-left-6 md:w-4"
        />
        <h2 className="shrink-0 font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--text)]">
          {children}
        </h2>
        {/* Hidden rather than truncated on small screens: half a sentence helps nobody. */}
        {note && <span className="hidden truncate text-[10.5px] text-[var(--muted)] md:inline">{note}</span>}
        <span className="h-px min-w-4 flex-1 bg-[var(--border)]" />
      </div>
    </div>
  );
}

/** Every widget the jump menu can scroll to, grouped under its section. Ids match the wrappers below. */
const JUMPS: { section: string; items: [id: string, label: string][] }[] = [
  { section: "News", items: [["news", "Crypto news"]] },
  {
    section: "Derivatives positioning",
    items: [
      ["liquidation-map", "Liquidation heatmap"],
      ["session-ranges", "BTC session ranges"],
      ["open-interest", "Open interest"],
      ["oi-dominance", "Open interest dominance"],
      ["order-book", "Order book depth"],
      ["dvol", "DVOL (implied volatility)"],
      ["gex", "Gamma exposure (GEX)"],
    ],
  },
  { section: "Funding", items: [["funding-heatmap", "Funding heatmap"], ["funding-extremes", "Funding extremes"]] },
  { section: "Order flow", items: [["cvd", "Spot and perps CVD"]] },
  { section: "Whales", items: [["whales", "Whale positions"]] },
  {
    section: "Market structure",
    items: [["ratios", "Ratios vs OTHERS"], ["market-volume", "Market volume"], ["sectors", "Sector performance"]],
  },
  { section: "On-chain", items: [["tvl", "TVL"], ["fees", "Fees"], ["rising-revenue", "Rising revenue"]] },
  { section: "Institutional", items: [["institutional", "ETFs and treasuries"]] },
  { section: "Close", items: [["watchlist", "Watchlist"], ["wrap", "The wrap"]] },
];

/** A native select styled as a bubble: picking a widget scrolls straight to it, then resets. */
export function JumpMenu() {
  return (
    <label className="relative">
      <span className="sr-only">Jump to a section</span>
      <select
        value=""
        onChange={(e) => document.getElementById(`jump-${e.target.value}`)?.scrollIntoView({ behavior: "smooth" })}
        className="bubble w-48 cursor-pointer appearance-none py-1 pl-3.5 pr-8 font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--muted)] hover:text-[var(--text)]"
      >
        <option value="" disabled>
          Jump to…
        </option>
        {JUMPS.map((g) => (
          <optgroup key={g.section} label={g.section}>
            {g.items.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <ChevronDown size={12} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--faint)]" />
    </label>
  );
}

export function CryptoTab() {
  return (
    <div className="space-y-3">
      <Section note="cointelegraph · decrypt · the block · coindesk">News</Section>
      <div id="jump-news"><NewsCard /></div>

      <Section note="where leverage is trapped, and what it is riding on">Derivatives positioning</Section>
      <div id="jump-liquidation-map"><LiquidationHeatmap /></div>
      <div id="jump-session-ranges"><SessionAtrCard /></div>

      {/* Widths follow what each widget has to say: the open-interest series needs
          room to breathe, the venue split is a short ranked list. The wrapper is a
          one-cell grid so the card inside stretches on both axes: to the column's
          width at every breakpoint, and to the tallest card in its row. A flex
          wrapper stretches height but sizes width to content, which collapses the
          cards into a narrow column below the wide breakpoint. */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div id="jump-open-interest" className="grid xl:col-span-7">
          <OpenInterestCard />
        </div>
        <div id="jump-oi-dominance" className="grid xl:col-span-5">
          <OiDominanceCard />
        </div>
        <div id="jump-order-book" className="grid xl:col-span-12">
          <OrderBookCard />
        </div>
        <div id="jump-dvol" className="grid xl:col-span-5">
          <DvolCard />
        </div>
        <div id="jump-gex" className="grid xl:col-span-7">
          <GexCard />
        </div>
      </div>

      <Section note="what it costs to hold the crowded side">Funding</Section>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div id="jump-funding-heatmap" className="grid xl:col-span-8">
          <FundingHeatmapCard />
        </div>
        <div id="jump-funding-extremes" className="grid xl:col-span-4">
          <FundingExtremesCard />
        </div>
      </div>

      <Section note="who is actually buying">Order flow</Section>
      <div id="jump-cvd" className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <CvdSpotCard />
        <CvdPerpsCard />
      </div>

      <Section note="the largest live positions on Hyperliquid">Whale positioning</Section>
      <div id="jump-whales"><WhalesCard /></div>

      <Section note="what is leading, and on how much volume">Market structure</Section>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div id="jump-ratios" className="grid xl:col-span-5">
          <RatiosCard />
        </div>
        <div id="jump-market-volume" className="grid xl:col-span-7">
          <MarketVolumeCard />
        </div>
      </div>
      <div id="jump-sectors"><SectorPerformanceCard /></div>

      <Section note="money actually locked up, and what it earns">On-chain</Section>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div id="jump-tvl" className="grid xl:col-span-7">
          <TvlCard />
        </div>
        <div id="jump-fees" className="grid xl:col-span-5">
          <FeesCard />
        </div>
      </div>
      <div id="jump-rising-revenue"><RisingRevenueCard /></div>

      <Section note="funds and listed companies, not traders">Institutional flows</Section>
      <div id="jump-institutional" className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <EtfCard />
        <DatCard />
      </div>

      <Section note="cheap to be long, and something just moved">Watchlist</Section>
      <div id="jump-watchlist"><WatchlistCard /></div>

      <Section note="everything above, weighed into one call">The wrap</Section>
      <div id="jump-wrap"><WrapCard /></div>
    </div>
  );
}
