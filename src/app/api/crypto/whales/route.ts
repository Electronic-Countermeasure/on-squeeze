import { cached, ok, fail } from "@/lib/http";
import { looksLikeMaker, makerProfile, whalePositions, type WhalePosition } from "@/lib/sources/hyperliquid";

export const dynamic = "force-dynamic";

/** Coins where the whales sampled hold the most, with the long/short split. */
function byCoin(positions: WhalePosition[]) {
  const coins = new Map<string, { coin: string; long: number; short: number; byTrader: Map<string, number> }>();

  for (const p of positions) {
    const e = coins.get(p.coin) ?? { coin: p.coin, long: 0, short: 0, byTrader: new Map<string, number>() };
    e[p.side] += p.notional;
    e.byTrader.set(p.address, (e.byTrader.get(p.address) ?? 0) + p.notional);
    coins.set(p.coin, e);
  }

  return [...coins.values()]
    .map((e) => {
      const total = e.long + e.short;
      // How much of this coin's whale money is just the two biggest books. A 90%
      // short lean spread over eighteen desks means something very different from
      // the same lean that is really two accounts, so the split ships with it.
      const largest = [...e.byTrader.values()].sort((a, b) => b - a);
      const topTwo = largest.slice(0, 2).reduce((sum, v) => sum + v, 0);

      return {
        coin: e.coin,
        long: e.long,
        short: e.short,
        total,
        // Positive means these traders lean long, negative short. Range -100..100.
        skew: total > 0 ? ((e.long - e.short) / total) * 100 : 0,
        traders: e.byTrader.size,
        topTwoShare: total > 0 ? (topTwo / total) * 100 : 0,
      };
    })
    .sort((a, b) => b.total - a.total);
}

export async function GET() {
  try {
    const data = await cached("crypto:whales", 300, async () => {
      const { positions, scanned, holding } = await whalePositions(40);
      const totalNotional = positions.reduce((sum, p) => sum + p.notional, 0);

      // Dollars, not row count: if the upstream ever renames positionValue every row
      // still arrives, sized zero, and a board of "$0.00" would read as a measured
      // reading rather than a broken feed. Throwing hands it to cached()'s stale path.
      if (positions.length === 0 || totalNotional <= 0) {
        throw new Error(`no open positions found across ${scanned} accounts`);
      }

      // The maker check costs ten times a position read, so it runs only for the
      // accounts that made the board. A failed lookup just leaves the tag off.
      const shown = positions.slice(0, 25);
      const addresses = [...new Set(shown.map((p) => p.address))];
      const profiles = new Map(
        await Promise.all(addresses.map(async (a) => [a, await makerProfile(a).catch(() => null)] as const)),
      );
      const board = shown.map((p) => (looksLikeMaker(profiles.get(p.address) ?? null) ? { ...p, tags: [...p.tags, "maker" as const] } : p));

      return {
        positions: board,
        coins: byCoin(positions).slice(0, 6),
        scanned,
        holding,
        totalNotional,
        positionCount: positions.length,
      };
    });

    return ok(data, 300);
  } catch (e) {
    return fail(e);
  }
}
