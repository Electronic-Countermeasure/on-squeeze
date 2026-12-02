import { cached, ok, fail, settled } from "@/lib/http";
import { binanceKlines, type Kline } from "@/lib/sources/exchanges";
import { fundingBoard } from "@/lib/funding";
import { RULES, enoughBars, signalsFor, type Signal, type WatchRow } from "@/lib/watchlist";

export const dynamic = "force-dynamic";

/** Enough closed bars for the slowest rule: a 30-day high measured against a 20-bar volume average. */
const BARS = 80;
/** Coins fetched at once. Two calls each, so this is the width of the burst Binance sees. */
const BATCH = 8;

/**
 * `baseOf` strips the 1000x prefix Binance puts on its cheapest contracts, so PEPE,
 * BONK and SHIB come off the funding board without it and get rejected here. Retried
 * ONLY on a 400, which is what Binance answers for a symbol it does not list: a rate
 * limit is a 418 or 429, and retrying that would double an already-refused burst into
 * the endpoint pushing back. `fetchJson` puts the status at the front of the message.
 */
const klines = (base: string, interval: string): Promise<Kline[]> =>
  binanceKlines(`${base}USDT`, interval, BARS).catch((e: unknown) => {
    if (!/^400\b/.test(e instanceof Error ? e.message : String(e))) throw e;
    return binanceKlines(`1000${base}USDT`, interval, BARS);
  });

type Scan = { signals: Record<string, Signal[]>; examined: string[]; at: number };

/**
 * The candles, and only the candles, behind the long cache. They are the expensive half
 * — two calls per coin — and they cannot change until a candle closes, so re-fetching
 * them every minute would buy nothing.
 *
 * Funding is deliberately NOT in here. It moves continuously, and a 15-minute-old rate
 * sitting under a note that says "cheap is under 5%" put this card at 4.1% on a coin the
 * Funding section two screens above was already showing at 5.5% — the two cards
 * contradicting each other on one page, which is what sharing `lib/funding` was meant
 * to prevent. The filter and every number in the row are re-read live below; the scan
 * contributes the signals alone.
 *
 * Which is why this scans all `RULES.scan` coins rather than only the cheap ones. The
 * cache key cannot depend on the base list without re-scanning every time one coin
 * drifts across the funding line, and a fixed key handed a VARYING list silently keeps
 * the first list it ever saw: measured, that served signals for 4 of the 13 coins that
 * were cheap at the time and reported the other 9 as unexamined. Scanning the whole top
 * 40 makes the cached set stable and the funding filter a pure read over it. The price
 * is the full 80 calls per refresh instead of ~26.
 */
function scanCandles(bases: string[]): Promise<Scan> {
  return cached("crypto:watchlist:signals", 900, async () => {
    const signals: Record<string, Signal[]> = {};
    const examined: string[] = [];

    // In batches rather than all at once. The scan is the heaviest thing on the
    // dashboard, and these upstreams are unauthenticated, so a rate-limit ban would
    // take every widget down, not just this one.
    for (let i = 0; i < bases.length; i += BATCH) {
      const done = await settled(
        bases.slice(i, i + BATCH).map(async (base) => {
          const [h12, d1] = await Promise.all([klines(base, "12h"), klines(base, "1d")]);
          return { base, h12, d1 };
        }),
      );
      for (const r of done) {
        // Too little history to run the rules is not the same as running them and
        // finding nothing, so it does not count as examined either.
        if (!enoughBars(r.h12, r.d1)) continue;
        examined.push(r.base);
        signals[r.base] = signalsFor(r.h12, r.d1);
      }
    }

    // Thrown, not returned empty. `settled` drops every rejection, so without this the
    // loader can never fail and `cached()`'s stale-on-error path can never engage: one
    // Binance rate limit would freeze a confident "nothing is happening" onto the card
    // for the full 15 minutes. Throwing serves the last good scan instead — the rule
    // architecture.md's 2026-08-24 entry sets for the whale board.
    if (examined.length === 0 && bases.length > 0) {
      throw new Error(`no usable candles for any of the ${bases.length} coins scanned`);
    }
    return { signals, examined, at: Date.now() };
  });
}

export async function GET() {
  try {
    // Live, on every request: the board is its own 60s cache and the Funding section
    // is already paying for it, so this costs nothing and cannot go stale against it.
    const board = await fundingBoard();
    const scanned = board.assets.slice(0, RULES.scan);
    const cheap = scanned.filter((a) => Number.isFinite(a.apr) && a.apr < RULES.maxApr);

    const scan = await scanCandles(scanned.map((a) => a.base));
    const examined = new Set(scan.examined);

    const rows: WatchRow[] = cheap
      .filter((a) => examined.has(a.base) && scan.signals[a.base]?.length)
      .map((a) => ({
        base: a.base,
        apr: a.apr,
        price: a.price,
        change24hPct: a.change24hPct,
        volUsd24h: a.volUsd24h,
        signals: scan.signals[a.base],
      }))
      .sort((x, y) => y.signals.length - x.signals.length || y.volUsd24h - x.volUsd24h);

    return ok(
      {
        rows,
        // `covered` counts the coins cheap RIGHT NOW that the last scan actually read.
        // A coin that only became cheap since is unexamined, not quiet — the same
        // distinction as one whose candles never arrived, and the card says so rather
        // than reporting silence it never checked for.
        counts: { scanned: scanned.length, cheap: cheap.length, covered: cheap.filter((a) => examined.has(a.base)).length },
        scannedAt: scan.at,
      },
      60,
    );
  } catch (e) {
    return fail(e);
  }
}
