import { cached, ok, fail } from "@/lib/http";
import { aggregateFunding, openInterestHistory } from "@/lib/sources/exchanges";
import { dvol, gex } from "@/lib/sources/deribit";
import { historicalTvl, feesOverview } from "@/lib/sources/llama";
import { categories, global } from "@/lib/sources/coingecko";
import { blsSeries } from "@/lib/sources/macro";
import { fedOdds } from "@/lib/sources/fed";
import { cboeIndex, dollarIndex, tenorSeries, treasuryCurve, usdPair } from "@/lib/sources/markets";
import { ordinal } from "@/lib/format";

export const dynamic = "force-dynamic";

export type Bullet = {
  category: "crypto" | "macro" | "derivatives" | "defi" | "equities";
  tone: "bullish" | "bearish" | "neutral" | "warning";
  headline: string;
  detail: string;
};

const pct = (n: number, d = 1) => `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`;
const usd = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return `$${n.toFixed(0)}`;
};

/**
 * Rule-based rather than model-generated: thresholds are explicit, the output is
 * deterministic, and a bullet only appears when its underlying fetch succeeded.
 */
export async function GET() {
  try {
    const data = await cached("brief", 300, async () => {
      const [tvl, fees, funding, oi, vol, gexData, sectors, glob, jpy, dxy, curve, vix, spx, cpi, fed] =
        await Promise.all([
          historicalTvl().catch(() => null),
          feesOverview().catch(() => null),
          aggregateFunding().catch(() => null),
          openInterestHistory("BTC", "1h", 168).catch(() => null),
          dvol("BTC", 24 * 30, "43200").catch(() => null),
          gex("BTC", "all").catch(() => null),
          categories().catch(() => null),
          global().catch(() => null),
          usdPair("JPY", 40).catch(() => null),
          dollarIndex(40).catch(() => null),
          treasuryCurve(2).catch(() => []),
          cboeIndex("VIX", 40).catch(() => null),
          cboeIndex("SPX", 40).catch(() => null),
          blsSeries("cpi").catch(() => null),
          fedOdds(1).catch(() => null),
        ]);

      const bullets: Bullet[] = [];

      if (tvl && tvl.length > 30) {
        const now = tvl.at(-1)!.v;
        const d7 = tvl.at(-8)?.v ?? now;
        const d30 = tvl.at(-31)?.v ?? now;
        const c7 = ((now - d7) / d7) * 100;
        const c30 = ((now - d30) / d30) * 100;
        bullets.push({
          category: "defi",
          tone: c7 > 3 ? "bullish" : c7 < -3 ? "bearish" : "neutral",
          headline: `On-chain TVL ${c7 >= 0 ? "grew" : "fell"} ${pct(Math.abs(c7)).replace("+", "")} this week to ${usd(now)}`,
          detail: `30-day change ${pct(c30)}. TVL is the dollar value locked in DeFi protocols — rising TVL means capital is flowing on-chain.`,
        });
      }

      if (fees) {
        bullets.push({
          category: "defi",
          tone: fees.change1d > 10 ? "bullish" : fees.change1d < -10 ? "bearish" : "neutral",
          headline: `Protocols earned ${usd(fees.total24h)} in fees over 24h (${pct(fees.change1d)})`,
          detail: `Top earner: ${fees.top[0]?.name ?? "n/a"} at ${usd(fees.top[0]?.value ?? 0)}. Fees are real revenue paid by users — the cleanest read on actual demand.`,
        });
      }

      if (funding) {
        const majors = funding.filter((f) => ["BTC", "ETH", "SOL"].includes(f.base));
        const avgApr = majors.length ? majors.reduce((a, b) => a + b.apr, 0) / majors.length : 0;
        const extreme = funding.filter((f) => f.volUsd24h > 20e6 && Math.abs(f.apr) > 50);
        bullets.push({
          category: "derivatives",
          tone: avgApr > 25 ? "warning" : avgApr < -5 ? "bullish" : "neutral",
          headline: `Majors funding averaging ${avgApr.toFixed(1)}% APR${avgApr > 25 ? " — leverage is crowded long" : avgApr < 0 ? " — shorts are paying" : ""}`,
          detail: extreme.length
            ? `${extreme.length} liquid pairs above ±50% APR, led by ${extreme.sort((a, b) => Math.abs(b.apr) - Math.abs(a.apr))[0].base}. Persistently high funding often precedes long squeezes.`
            : "Funding is the periodic payment between longs and shorts. Positive means longs pay shorts.",
        });
      }

      if (oi?.length) {
        const total = oi.flatMap((v) => v.series);
        const axis = [...new Set(total.map((p) => p.t))].sort((a, b) => a - b);
        // Venues reach back different distances, so a timestamp one of them missed used
        // to contribute zero to that timestamp's sum — comparing one venue at the old end
        // against three at the new one, which reads as a build that never happened. The
        // comparison is made only across timestamps every venue actually reported
        // (CLAUDE.md: no brief line may fire on missing or defaulted data).
        // Positive, not merely present: OKX publishes a literal 0 for bars it has not
        // finished computing, and a 0 that counts as "reported" is defaulted data
        // reaching a brief line, which this file may never do.
        //
        // Timestamps are matched exactly here, where /api/crypto/oi snaps them to the
        // nearest bar. This reads 1h only, where all three venues stamp on the hour —
        // it is OKX's DAILY points that sit at 16:00 UTC. If its hourly stamps ever
        // drifted, `full` would empty and this bullet would disappear rather than
        // report a wrong figure, which is the failure this file should have.
        const has = (v: (typeof oi)[number], t: number) => (v.series.find((p) => p.t === t)?.v ?? 0) > 0;
        const full = axis.filter((t) => oi.every((v) => has(v, t)));
        if (full.length > 2) {
          const sumAt = (t: number) => oi.reduce((a, v) => a + v.series.find((p) => p.t === t)!.v, 0);
          const first = sumAt(full[0]);
          const last = sumAt(full.at(-1)!);
          const change = first ? ((last - first) / first) * 100 : 0;
          // "this week" was hardcoded over a 168-hour request. The filter above can
          // shorten the span — a venue that only reaches back two days shortens it for
          // all of them — so the line names the span it actually measured.
          const hours = Math.round((full.at(-1)! - full[0]) / 3_600_000);
          const span = hours >= 44 ? `over ${Math.round(hours / 24)} days` : `over ${hours} hours`;
          bullets.push({
            category: "derivatives",
            tone: Math.abs(change) < 3 ? "neutral" : change > 0 ? "warning" : "bullish",
            headline: `BTC aggregate open interest ${change >= 0 ? "up" : "down"} ${Math.abs(change).toFixed(1)}% ${span} to ${usd(last)}`,
            detail: "Open interest is the total value of live futures positions. Rising OI with rising price means new leveraged longs; falling OI means positions are closing.",
          });
        }
      }

      if (vol?.length) {
        const values = vol.map((c) => c.c);
        const current = values.at(-1)!;
        const sorted = [...values].sort((a, b) => a - b);
        const percentile = (sorted.findIndex((v) => v >= current) / sorted.length) * 100;
        bullets.push({
          category: "derivatives",
          tone: percentile < 20 ? "warning" : percentile > 80 ? "warning" : "neutral",
          headline: `BTC DVOL at ${current.toFixed(1)} — ${ordinal(percentile)} percentile of the last 30 days`,
          detail:
            percentile < 20
              ? "Implied volatility is compressed. Cheap options, and vol this low often resolves with a sharp move."
              : percentile > 80
                ? "Implied volatility is elevated — options are expensive and the market is pricing large moves."
                : "DVOL is Deribit's 30-day implied volatility index for BTC — the market's expectation of future movement.",
        });
      }

      if (gexData && gexData.strikes.length) {
        const positive = gexData.totalGex > 0;
        bullets.push({
          category: "derivatives",
          tone: positive ? "neutral" : "warning",
          headline: `BTC GEX is ${positive ? "positive" : "negative"} at ${usd(gexData.totalGex)} per 1% move`,
          detail: positive
            ? `Dealers are long gamma, which damps moves — expect price to be pinned and ranges to hold. Gamma flip near $${gexData.gammaFlip?.toLocaleString() ?? "n/a"}.`
            : `Dealers are short gamma, which amplifies moves — hedging chases price, so breakouts extend. Gamma flip near $${gexData.gammaFlip?.toLocaleString() ?? "n/a"}.`,
        });
      }

      // CoinGecko reports category market-cap change, which jumps wildly when a
      // category gains or loses a constituent. Implausible moves are composition
      // artefacts rather than price action, so they are excluded from the headline.
      const plausible = (sectors ?? []).filter((s) => Math.abs(s.change24h) < 35);
      if (plausible.length) {
        const best = [...plausible].sort((a, b) => b.change24h - a.change24h)[0];
        const worst = [...plausible].sort((a, b) => a.change24h - b.change24h)[0];
        bullets.push({
          category: "crypto",
          tone: best.change24h > 0 ? "bullish" : "bearish",
          headline: `${best.name} leads sectors at ${pct(best.change24h)}; ${worst.name} lags at ${pct(worst.change24h)}`,
          detail: `Sector rotation shows where capital is moving today. ${glob ? `Total market cap ${usd(glob.totalMcap)} (${pct(glob.mcapChange24h)}), BTC dominance ${glob.dominance.btc?.toFixed(1)}%.` : ""}`,
        });
      }

      if (jpy) {
        const monthAgo = jpy.candles[0]?.c ?? jpy.price;
        const monthChange = monthAgo ? ((jpy.price - monthAgo) / monthAgo) * 100 : 0;
        const sharp = Math.abs(jpy.changePct) > 0.8;
        bullets.push({
          category: "macro",
          tone: sharp && jpy.changePct < 0 ? "warning" : "neutral",
          headline: `USD/JPY at ${jpy.price.toFixed(2)}, ${pct(jpy.changePct, 2)} today (${pct(monthChange)} on the month)`,
          detail:
            jpy.changePct < -0.8
              ? "A sharp yen rally pressures the carry trade: investors who borrowed cheap yen to buy risk assets get squeezed, which historically drags crypto and tech down with it."
              : "The yen carry trade funds a large share of global risk positioning. Rapid yen strength forces unwinds; a weak yen is risk-supportive.",
        });
      }

      if (dxy) {
        bullets.push({
          category: "macro",
          tone: dxy.changePct > 0.4 ? "bearish" : dxy.changePct < -0.4 ? "bullish" : "neutral",
          headline: `Dollar index ${pct(dxy.changePct, 2)} to ${dxy.price.toFixed(2)}`,
          detail: "A stronger dollar tightens global liquidity and typically weighs on crypto; a weaker dollar does the opposite.",
        });
      }

      if (vix && spx) {
        bullets.push({
          category: "equities",
          tone: vix.price > 25 ? "warning" : spx.changePct > 0 ? "bullish" : "bearish",
          headline: `S&P 500 ${pct(spx.changePct, 2)}, VIX at ${vix.price.toFixed(1)}`,
          detail:
            vix.price > 25
              ? "VIX above 25 signals genuine equity stress — crypto correlations to equities tend to spike in these regimes."
              : "VIX is the equity market's 30-day implied volatility. Below 20 is calm; sustained calm supports risk assets.",
        });
      }

      const tenYear = tenorSeries(curve, "10 Yr");
      if (tenYear.length > 1) {
        const last = tenYear.at(-1)!.c;
        const prev = tenYear.at(-2)!.c;
        const bpMove = (last - prev) * 100;
        bullets.push({
          category: "macro",
          tone: bpMove > 8 ? "bearish" : "neutral",
          headline: `US 10-year yield at ${last.toFixed(2)}% (${bpMove >= 0 ? "+" : ""}${bpMove.toFixed(0)}bp)`,
          detail:
            "Rising long-end yields raise the discount rate on every risk asset and tighten financial conditions. Source: US Treasury daily par yield curve.",
        });
      }

      if (cpi?.length) {
        const latest = cpi.at(-1)!;
        const prev = cpi.at(-2);
        if (latest.yoy != null) {
          const accelerating = prev?.yoy != null && latest.yoy > prev.yoy;
          bullets.push({
            category: "macro",
            tone: latest.yoy > 3.5 ? "warning" : accelerating ? "warning" : "neutral",
            headline: `US CPI ${latest.yoy.toFixed(1)}% year-over-year as of ${latest.label}${accelerating ? " — and accelerating" : ""}`,
            detail: `Month-over-month ${latest.mom != null ? pct(latest.mom, 2) : "n/a"}. Hot inflation keeps the Fed restrictive, which drains liquidity from risk assets. Source: BLS.`,
          });
        }
      }

      const next = fed?.meetings[0];
      // No line when the next meeting is too thinly traded to read (`best` null).
      if (fed && next?.best) {
        const top = next.best;
        const today = fed.today;
        const day = new Date(next.date).toLocaleDateString("en-GB", {
          weekday: "short",
          day: "numeric",
          month: "short",
          timeZone: "America/New_York",
        });
        // A move size only when the likeliest outcome is one exact range and today's range is known.
        const single = Math.abs(top.to! - top.from! - 0.25) < 1e-6;
        const move = today && single ? Math.round((top.to! - today.upper) * 100) / 100 : null;
        const what =
          move == null
            ? `the rate landing in ${top.label}`
            : move === 0
              ? `no change, at ${top.label}`
              : `a ${Math.abs(move).toFixed(2)}-point ${move > 0 ? "hike" : "cut"}, to ${top.label}`;
        bullets.push({
          category: "macro",
          tone: top.p < 0.6 ? "warning" : move == null || move === 0 ? "neutral" : move > 0 ? "bearish" : "bullish",
          headline: `Fed decides ${day}: ${(top.p * 100).toFixed(0)}% odds of ${what}`,
          detail: `${top.prev != null ? `Yesterday ${(top.prev * 100).toFixed(0)}%. ` : ""}${today ? `Today's range ${today.lower.toFixed(2)}–${today.upper.toFixed(2)}%. ` : ""}A hike tightens money and usually weighs on crypto, a cut does the opposite; a move the market already expects matters less than a surprise. Odds from Kalshi, a real-money prediction market, not CME FedWatch.`,
        });
      }

      const order = { warning: 0, bearish: 1, bullish: 2, neutral: 3 } as const;
      bullets.sort((a, b) => order[a.tone] - order[b.tone]);

      return {
        bullets,
        generatedAt: Date.now(),
        coverage: bullets.length,
      };
    });

    return ok(data, 300);
  } catch (e) {
    return fail(e);
  }
}
