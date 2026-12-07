"use client";

import { useSyncExternalStore } from "react";
import clsx from "clsx";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { TickerStrip } from "@/components/shell/TickerStrip";
import { Logo } from "@/components/shell/Logo";
import { DailyBrief } from "@/components/DailyBrief";
import { CryptoTab, JumpMenu } from "@/components/tabs/CryptoTab";
import { MechanicsTab } from "@/components/tabs/MechanicsTab";
import { StocksTab } from "@/components/tabs/StocksTab";
import { MacroTab } from "@/components/tabs/MacroTab";

const TABS = [
  { id: "crypto", label: "Crypto" },
  { id: "mechanics", label: "Mechanics" },
  { id: "stocks", label: "Stocks" },
  { id: "macro", label: "Macro" },
] as const;

type TabId = (typeof TABS)[number]["id"];

const TAB_EVENT = "terminal:tab";

// Reopening the dashboard should land on the tab you were last using. Keeping the
// selection in localStorage makes it external state, which useSyncExternalStore
// can hydrate without a mismatch.
function subscribeTab(onChange: () => void) {
  window.addEventListener(TAB_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(TAB_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function getTabSnapshot(): TabId {
  try {
    const saved = localStorage.getItem("tab");
    if (TABS.some((t) => t.id === saved)) return saved as TabId;
  } catch {
    // Private browsing: fall through to the default.
  }
  return "crypto";
}

export default function Home() {
  const tab = useSyncExternalStore<TabId>(subscribeTab, getTabSnapshot, () => "crypto");

  const select = (id: TabId) => {
    try {
      localStorage.setItem("tab", id);
    } catch {
      // Non-fatal: the tab simply will not persist.
    }
    window.dispatchEvent(new Event(TAB_EVENT));
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5">
          {/* The mark replaces the old wordmark; the name stays for screen readers. */}
          <h1 className="shrink-0">
            <span className="sr-only">On Squeeze</span>
            <Logo />
          </h1>
          <div className="order-3 min-w-0 flex-1 basis-full lg:order-none lg:basis-0">
            <TickerStrip />
          </div>
          <ThemeToggle />
        </div>

        <nav className="mx-auto flex max-w-[1800px] items-center gap-3 px-4 pb-2.5">
          <div className="bubble-track flex gap-0.5 p-0.5">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => select(t.id)}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "px-3.5 py-1 font-mono text-[11px] uppercase tracking-[0.16em]",
                  active ? "bubble-on" : "text-[var(--muted)] hover:text-[var(--text)]",
                )}
              >
                {t.label}
              </button>
            );
          })}
          </div>
          {tab === "crypto" && <JumpMenu />}
        </nav>
      </header>

      {/* The spine. The heat map reads price against a vertical axis; the page reads
          its sections against this one. Sections mark it with a tick of their own. */}
      <main className="mx-auto max-w-[1800px] px-4 py-4">
        <div className="space-y-3 border-l border-[var(--spine)] pl-4 md:pl-6">
          <DailyBrief />
          {tab === "crypto" && <CryptoTab />}
          {tab === "mechanics" && <MechanicsTab />}
          {tab === "stocks" && <StocksTab />}
          {tab === "macro" && <MacroTab />}
        </div>
      </main>

      <footer className="mx-auto max-w-[1800px] px-4 pb-8 pt-2 text-[10.5px] leading-relaxed text-[var(--muted)]">
        <div className="border-l border-[var(--spine)] pl-4 md:pl-6">
        Data: Binance · Bybit · OKX · Deribit · DefiLlama · CoinGecko · Nasdaq · CBOE · US Treasury · ECB · US BLS · NY Fed · Kalshi. Public endpoints,
        cached server-side. Liquidation clusters, dealer hedging and ETF flows are modelled estimates, not exchange-reported
          figures — see each card&apos;s info button. Trade setups on the Mechanics tab are fixed rules that have not been
          tested against history. Not investment advice.
        </div>
      </footer>
    </div>
  );
}
