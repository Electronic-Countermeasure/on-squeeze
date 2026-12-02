import { cached, ok, fail } from "@/lib/http";
import { binanceKlines, openInterestHistory } from "@/lib/sources/exchanges";

export const dynamic = "force-dynamic";

/** Bar length per period, used to snap each venue's points onto one shared grid. */
const PERIOD_MS: Record<string, number> = {
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const base = (searchParams.get("base") ?? "BTC").toUpperCase();
  const period = searchParams.get("period") ?? "1h";
  const limit = Math.min(Number(searchParams.get("limit") ?? 168), 500);

  try {
    const data = await cached(`oi:${base}:${period}:${limit}`, 120, async () => {
      // Open interest alone is size, not direction — it takes the price move over the
      // SAME window to say whether the leverage being added is long or short. Same
      // venue, same interval, same bar count, so the two changes are comparable.
      const [venues, klines] = await Promise.all([
        openInterestHistory(base, period, limit),
        binanceKlines(`${base}USDT`, period, limit).catch(() => []),
      ]);

      // Align venues on a shared time axis before summing; each publishes its own grid.
      //
      // Snapped to the NEAREST bar boundary, not matched to the second. Venues stamp
      // the same bar differently — OKX stamps its daily points at 16:00 UTC, which is
      // midnight in UTC+8, where Binance and Bybit use 00:00 — so a 60-second match put
      // every venue on its own row and the stacked chart drew nothing at all at 1d.
      // Rounding rather than flooring moves OKX's daily point 8 hours to the next
      // midnight instead of 16 back to the previous one; at every intraday period all
      // three already sit on the boundary and this changes nothing.
      const step = PERIOD_MS[period] ?? 3_600_000;
      const snap = (t: number) => Math.round(t / step) * step;
      const gridded = venues.map((v) => ({
        venue: v.venue,
        // Non-positive points are dropped, not stored. OKX publishes a literal 0 for
        // bars it has not finished computing — six of its last 720 hourly points, four
        // of them in the last few hours — and a stored 0 is indistinguishable from a
        // real reading to the completeness filter below, so those bars sailed through
        // with OKX contributing nothing and the total 19% light. Dropping the point
        // here makes the bar fail completeness like any other absence, which is what
        // an exchange that has not reported yet actually is.
        //
        // A later point wins its bucket, so the row carries each venue's freshest
        // reading for that bar rather than whichever the upstream happened to list first.
        points: new Map(
          [...v.series]
            .filter((p) => p.v > 0 && Number.isFinite(p.v))
            .sort((a, b) => a.t - b.t)
            .map((p) => [snap(p.t), p.v] as const),
        ),
      }));

      const axis = [...new Set(gridded.flatMap((v) => [...v.points.keys()]))]
        .sort((a, b) => a - b)
        .slice(-limit);

      const combined = axis.map((t) => {
        const row: Record<string, number> = { t };
        let total = 0;
        for (const v of gridded) {
          const hit = v.points.get(t);
          if (hit != null) {
            row[v.venue] = hit;
            total += hit;
          }
        }
        row.total = total;
        return row;
      });

      const withTotal = combined.filter((r) => r.total > 0);

      // A row counts only when EVERY venue in this response reported it, which is the
      // same rule /api/brief uses. Two different failures need it. Venues reach back
      // different distances — Binance keeps about a month of DAILY open-interest
      // history where Bybit and OKX return half a year — so summing the raw axis draws
      // a ~25% step up on the day Binance's history begins, which reads as leverage
      // exploding and is nothing of the kind. And a venue whose newest bar lags by one
      // (OKX regularly does) made the freshest total silently drop that venue: at 1d
      // the card was showing $12.55B for an aggregate that is $15.56B. Every point here
      // is now the same set of exchanges, so the line means one thing end to end, at
      // the cost of ending at the last bar they all reported rather than the newest
      // any of them did. Anchoring on the newest row instead of on completeness is
      // what NOT to do: one lagging venue then trims the whole history to a single bar.
      const complete = (r: Record<string, number>) => venues.every((v) => r[v.venue] != null);
      const series = withTotal.filter(complete);

      // Two different absences, and they mean different things to a reader. Bars cut
      // off the START shorten the window — Binance keeps a month of daily history where
      // the others keep half a year. Bars punched out of the MIDDLE leave the window
      // intact and put a hole in it, which is what OKX's unfinished bars do. Reporting
      // one number for both had the card claiming a shortened window over a series
      // still spanning 6.96 of its 7 days.
      const leading = withTotal.findIndex(complete);
      const trimmedBars = leading < 0 ? withTotal.length : leading;
      const gapBars = withTotal.length - series.length - trimmedBars;

      const first = series[0]?.total ?? 0;
      const last = series.at(-1)?.total ?? 0;

      // Price is trimmed to the same span the series covers: Binance returns a full
      // `limit` bars regardless, and pairing a week of price with a month of open
      // interest would be a false comparison.
      // Infinity, not 0: an empty series must yield no price bars either. With 0 every
      // kline matched, so the response carried a price change over Binance's whole
      // history while claiming to cover a window with nothing in it.
      const from = series[0]?.t ?? Infinity;
      const bars = klines.filter((k) => k.t >= from);
      const firstPx = bars[0]?.o ?? 0;
      const lastPx = bars.at(-1)?.c ?? 0;

      return {
        series,
        price: lastPx || null,
        priceChange: firstPx && lastPx ? ((lastPx - firstPx) / firstPx) * 100 : null,
        venues: venues.map((v) => v.venue),
        change: series.length > 1 && first ? ((last - first) / first) * 100 : null,
        trimmedBars,
        gapBars,
        current: last,
      };
    });
    return ok(data, 120);
  } catch (e) {
    return fail(e);
  }
}
