import { cached, fetchJson } from "@/lib/http";

/**
 * Hyperliquid is a perps exchange that runs on its own chain, so every trader's
 * positions are public: size, entry, leverage, unrealised PnL and the price that
 * would liquidate them. Nothing here is modelled — it is the exchange's own state.
 *
 * What it is NOT: the whole market. A desk trading on Binance or holding spot
 * on-chain is invisible here, and addresses are unlabelled — no free source says
 * which one is Wintermute.
 */

const API = "https://api.hyperliquid.xyz/info";
const LEADERBOARD = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard";

type Window = "day" | "week" | "month" | "allTime";

type LeaderboardRow = {
  ethAddress: string;
  accountValue: string;
  displayName: string | null;
  windowPerformances: [Window, { pnl: string; roi: string; vlm: string }][];
};

type RawPosition = {
  position: {
    coin: string;
    szi: string;
    entryPx: string | null;
    positionValue: string;
    unrealizedPnl: string;
    liquidationPx: string | null;
    marginUsed: string;
    leverage: { type: string; value: number };
    returnOnEquity: string;
  };
};

type ClearingHouse = {
  marginSummary: { accountValue: string; totalNtlPos: string };
  assetPositions?: RawPosition[];
};

/**
 * Educated guesses about what a position is, from the account's own public state.
 * None of them is an identity: no free source says who an address belongs to.
 *  - hedged:   a short perp while the same account holds at least half its size in
 *              that coin as spot on Hyperliquid, so the two largely cancel.
 *  - balanced: the account's perp longs and shorts are within a quarter of each
 *              other in dollars. Offset in dollars, not necessarily in risk.
 *  - maker:    most of the account's recent volume is resting orders, on volume only
 *              a firm runs. Set by the route, from `makerProfile`.
 */
export type WhaleTag = "hedged" | "balanced" | "maker";

export const TAG_RULES = {
  /** Spot held, as a share of the short it would offset. */
  hedgeCover: 0.5,
  /** Net exposure as a share of gross, at or under which a book counts as balanced. */
  balancedNet: 0.25,
  /** A balanced book this small is noise, not a strategy. */
  balancedMinGross: 1_000_000,
  /** Share of 14-day volume made with resting orders. */
  makerShare: 0.7,
  /** 14-day volume, in dollars. */
  makerVolume: 250_000_000,
} as const;

export type WhalePosition = {
  address: string;
  tags: WhaleTag[];
  /** Spot held on Hyperliquid against a short, as a share of the short. Null when not short or no spot. */
  hedgeRatio: number | null;
  coin: string;
  side: "long" | "short";
  notional: number;
  entry: number | null;
  leverage: number;
  pnl: number;
  roe: number;
  liquidation: number | null;
  /** How far price must move from here to liquidate them, as a percentage. */
  liquidationDistance: number | null;
};

type SpotState = { balances?: { coin: string; token: number; total: string }[] };

/**
 * Hyperliquid lists bridged majors on spot under a U prefix (UBTC, UETH, USOL) and
 * native tokens under their own name (HYPE). Names alone are not safe: old meme
 * tokens squat on real tickers (spot TRUMP trades at a thousandth of the TRUMP
 * perp), which is why spot is valued at its OWN pair's price before it gets here,
 * never at the perp's. A squatter then counts for the pennies it is worth.
 */
const spotCoins = (perp: string) => [perp, `U${perp}`];

/**
 * Tags that come from one account's own positions and spot balances.
 * `spotUsd` is each spot token's dollar value, priced on its own spot market.
 */
export function accountTags(
  positions: { coin: string; side: "long" | "short"; notional: number }[],
  spotUsd: Map<string, number>,
): { tags: WhaleTag[]; hedgeRatio: number | null }[] {
  const longs = positions.filter((p) => p.side === "long").reduce((a, p) => a + p.notional, 0);
  const shorts = positions.filter((p) => p.side === "short").reduce((a, p) => a + p.notional, 0);
  const gross = longs + shorts;
  const balanced = gross >= TAG_RULES.balancedMinGross && Math.abs(longs - shorts) <= TAG_RULES.balancedNet * gross;

  return positions.map((p) => {
    const tags: WhaleTag[] = [];
    let hedgeRatio: number | null = null;
    if (p.side === "short" && p.notional > 0) {
      const held = spotCoins(p.coin).reduce((a, c) => a + (spotUsd.get(c) ?? 0), 0);
      if (held > 0) {
        hedgeRatio = held / p.notional;
        if (hedgeRatio >= TAG_RULES.hedgeCover) tags.push("hedged");
      }
    }
    if (balanced) tags.push("balanced");
    return { tags, hedgeRatio };
  });
}

/** Each spot balance in dollars, priced on its own spot market (`pairs` maps token index to its allMids key). */
export function spotValues(
  balances: { coin: string; token: number; total: string }[],
  pairs: Map<number, string>,
  prices: Map<string, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of balances) {
    const pair = pairs.get(b.token);
    const px = pair ? prices.get(pair) : undefined;
    if (px) out.set(b.coin, n(b.total) * px);
  }
  return out;
}

/** True when an account's recent trading looks like a market-making firm's. */
export const looksLikeMaker = (m: { makerShare: number; volume: number } | null) =>
  m != null && m.makerShare >= TAG_RULES.makerShare && m.volume >= TAG_RULES.makerVolume;

const post = <T,>(body: unknown) =>
  fetchJson<T>(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const n = (v: string | null | undefined) => {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Each spot token's own market against USDC, as the key `allMids` prices it under
 * ("@107" for HYPE, "PURR/USDC" for PURR). The listing changes rarely and weighs 20,
 * so it is held for an hour.
 */
const spotPairs = () =>
  cached("hl:spotPairs", 3600, async () => {
    const meta = await post<{ universe: { name: string; tokens: [number, number] }[] }>({ type: "spotMeta" });
    const pairs = new Map<number, string>();
    for (const u of meta.universe) if (u.tokens[1] === 0 && !pairs.has(u.tokens[0])) pairs.set(u.tokens[0], u.name);
    return pairs;
  });

/** Current mid price per coin, used to measure distance to liquidation. Also carries spot pairs, keyed "@N". */
async function mids(): Promise<Map<string, number>> {
  const raw = await post<Record<string, string>>({ type: "allMids" });
  return new Map(Object.entries(raw).map(([coin, px]) => [coin, Number(px)]));
}

/**
 * Traders worth scanning. The leaderboard is ranked by account value, but the very
 * top of it is vaults and bridge accounts that hold size without trading — measured:
 * the ten largest accounts had no open perp position at all. Requiring recent volume
 * as well as size is what separates a desk from a treasury.
 */
async function candidates(count: number): Promise<LeaderboardRow[]> {
  // The leaderboard is a 36MB download and who is near the top of it changes over
  // hours, not minutes — so it gets its own long TTL while the positions built from
  // it stay fresh. This is what keeps a cold load near two seconds instead of ten.
  const ranked = await cached("hl:leaderboard", 900, async () => {
    const raw = await fetchJson<{ leaderboardRows: LeaderboardRow[] }>(LEADERBOARD);
    const dayVolume = (r: LeaderboardRow) => n(r.windowPerformances.find(([w]) => w === "day")?.[1].vlm);

    return raw.leaderboardRows
      .filter((r) => n(r.accountValue) > 1_000_000 && dayVolume(r) > 1_000_000)
      .sort((a, b) => n(b.accountValue) - n(a.accountValue))
      .slice(0, 120);
  });

  return ranked.slice(0, count);
}

/**
 * Live positions held by the largest active traders, biggest first.
 * `scan` is how many accounts to open. Measured twice, twenty minutes apart: about
 * two thirds are holding something at any given moment, and one desk usually runs
 * several positions — so a scan of 40 comfortably fills a 25-row board.
 */
export async function whalePositions(scan = 40): Promise<{ positions: WhalePosition[]; scanned: number; holding: number }> {
  const [rows, prices, pairs] = await Promise.all([
    candidates(scan),
    mids().catch(() => new Map<string, number>()),
    // Without the pair list no spot can be priced, so the hedge tag is skipped, not guessed.
    spotPairs().catch(() => new Map<number, string>()),
  ]);

  const states = await Promise.all(
    rows.map(async (row) => {
      try {
        const [state, spot] = await Promise.all([
          post<ClearingHouse>({ type: "clearinghouseState", user: row.ethAddress }),
          // Spot is only needed for the hedge tag; losing it costs the tag, not the row.
          post<SpotState>({ type: "spotClearinghouseState", user: row.ethAddress }).catch(() => null),
        ]);
        return { row, state, spot };
      } catch {
        // One unreachable account must not cost the whole board.
        return null;
      }
    }),
  );

  const positions: WhalePosition[] = [];
  let holding = 0;

  for (const entry of states) {
    if (!entry) continue;
    const held = (entry.state.assetPositions ?? []).filter(({ position: p }) => n(p.szi) !== 0);
    if (held.length > 0) holding += 1;

    const spotUsd = spotValues(entry.spot?.balances ?? [], pairs, prices);
    const tagged = accountTags(
      held.map(({ position: p }) => ({ coin: p.coin, side: n(p.szi) > 0 ? "long" : "short", notional: n(p.positionValue) })),
      spotUsd,
    );

    for (const [i, { position: p }] of held.entries()) {
      const size = n(p.szi);
      const mark = prices.get(p.coin) ?? null;
      const liquidation = p.liquidationPx ? n(p.liquidationPx) : null;

      positions.push({
        address: entry.row.ethAddress,
        ...tagged[i],
        coin: p.coin,
        side: size > 0 ? "long" : "short",
        notional: n(p.positionValue),
        entry: p.entryPx ? n(p.entryPx) : null,
        leverage: p.leverage?.value ?? 0,
        pnl: n(p.unrealizedPnl),
        roe: n(p.returnOnEquity) * 100,
        liquidation,
        liquidationDistance: liquidation && mark ? ((liquidation - mark) / mark) * 100 : null,
      });
    }
  }

  positions.sort((a, b) => b.notional - a.notional);
  return { positions, scanned: rows.length, holding };
}

/**
 * How much of an account's last 14 days of volume was resting (maker) orders.
 * `userFees` weighs 20 against Hyperliquid's 1200-per-minute budget where a position
 * read weighs 2, and an account's style changes over weeks, so each one is cached
 * for an hour and only asked for accounts actually on the board.
 */
export function makerProfile(address: string): Promise<{ makerShare: number; volume: number }> {
  return cached(`hl:fees:${address}`, 3600, async () => {
    const raw = await post<{ dailyUserVlm?: { date: string; userAdd: string; userCross: string }[] }>({ type: "userFees", user: address });
    // The last entry is today, still in progress; fourteen full days come before it.
    const today = new Date().toISOString().slice(0, 10);
    const days = (raw.dailyUserVlm ?? []).filter((d) => d.date < today).slice(-14);
    const maker = days.reduce((a, d) => a + n(d.userAdd), 0);
    const taker = days.reduce((a, d) => a + n(d.userCross), 0);
    const volume = maker + taker;
    return { makerShare: volume > 0 ? maker / volume : 0, volume };
  });
}
