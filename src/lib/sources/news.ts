import { UA } from "@/lib/http";
import { decodeEntities } from "@/lib/format";
import { binanceKlines } from "@/lib/sources/exchanges";

/**
 * Crypto headlines from the outlets' own RSS feeds — free, no key, no scraping.
 * Stories are then measured against the market: each one is matched to the coin it
 * names, and we read what that coin's price did in the half hour after it published.
 *
 * That is correlation and nothing more. A story landing two minutes before a move
 * did not necessarily cause it, and the UI must not imply that it did.
 */

const FEEDS = [
  { source: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { source: "Decrypt", url: "https://decrypt.co/feed" },
  { source: "The Block", url: "https://www.theblock.co/rss.xml" },
  { source: "CoinDesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss" },
];

/**
 * Coins a headline can be matched to. Deliberately a short hand-list of majors that
 * trade as USDT perps: a full coin universe turns every mention of "aave" or "sui"
 * inside an unrelated word into a false match, and most listed coins have no liquid
 * market to measure a reaction against anyway.
 */
const COINS: { symbol: string; pair: string; names: string[]; tickers: string[]; notWhen?: string[] }[] = [
  { symbol: "BTC", pair: "BTCUSDT", names: ["bitcoin"], tickers: ["BTC"], notWhen: ["bitcoin cash", "bitcoin sv"] },
  { symbol: "ETH", pair: "ETHUSDT", names: ["ethereum", "ether"], tickers: ["ETH"], notWhen: ["ethereum classic"] },
  { symbol: "SOL", pair: "SOLUSDT", names: ["solana"], tickers: ["SOL"] },
  { symbol: "XRP", pair: "XRPUSDT", names: ["ripple"], tickers: ["XRP"] },
  { symbol: "DOGE", pair: "DOGEUSDT", names: ["dogecoin"], tickers: ["DOGE"] },
  { symbol: "ADA", pair: "ADAUSDT", names: ["cardano"], tickers: ["ADA"] },
  { symbol: "BNB", pair: "BNBUSDT", names: ["binance coin"], tickers: ["BNB"] },
  { symbol: "AVAX", pair: "AVAXUSDT", names: ["avalanche"], tickers: ["AVAX"] },
  { symbol: "LINK", pair: "LINKUSDT", names: ["chainlink"], tickers: ["LINK"] },
  { symbol: "DOT", pair: "DOTUSDT", names: ["polkadot"], tickers: ["DOT"] },
  { symbol: "MATIC", pair: "MATICUSDT", names: ["polygon"], tickers: ["MATIC"] },
  { symbol: "LTC", pair: "LTCUSDT", names: ["litecoin"], tickers: ["LTC"] },
  { symbol: "SHIB", pair: "1000SHIBUSDT", names: ["shiba inu"], tickers: ["SHIB"] },
  { symbol: "TRX", pair: "TRXUSDT", names: ["tron"], tickers: ["TRX"] },
  { symbol: "UNI", pair: "UNIUSDT", names: ["uniswap"], tickers: ["UNI"] },
  { symbol: "AAVE", pair: "AAVEUSDT", names: ["aave"], tickers: ["AAVE"] },
  { symbol: "SUI", pair: "SUIUSDT", names: [], tickers: ["SUI"] },
  { symbol: "HYPE", pair: "HYPEUSDT", names: ["hyperliquid"], tickers: ["HYPE"] },
  { symbol: "ZEC", pair: "ZECUSDT", names: ["zcash"], tickers: ["ZEC"] },
  { symbol: "PEPE", pair: "1000PEPEUSDT", names: ["pepe"], tickers: ["PEPE"] },
];

export type Story = {
  id: string;
  title: string;
  /** First line of the outlet's own summary. Carried for lead stories only. */
  summary: string | null;
  url: string;
  source: string;
  /** Other outlets that ran the same story, if any. */
  alsoIn: string[];
  publishedAt: number;
  coin: string | null;
  /** Percentage move in the coin over the half hour after publication. */
  move: number | null;
  /** That move against the coin's own typical half-hour move today. */
  unusualness: number | null;
  /** Price around publication, for the sparkline. Only carried for lead stories. */
  series: number[] | null;
  /** Index into `series` where the story landed. */
  publishedIndex: number | null;
  score: number;
  /**
   * Why there is no reaction figure, so the card can say the true reason: the coin
   * was never named, the market data could not be read, the window has not closed
   * yet, or the story predates the candles we hold.
   */
  reactionState: "measured" | "tooEarly" | "outOfRange" | "noCoin" | "noPrices";
};

/** A move smaller than this multiple of the coin's usual drift is noise, not news. */
export const NOISE_FLOOR = 1.2;

const REACTION_MS = 30 * 60_000;
/** Minute candles: the reaction to a headline lives in the first few minutes of it. */
const CANDLE_MS = 60_000;
const CANDLES = 1000;
const WINDOW_CANDLES = REACTION_MS / CANDLE_MS;

async function feed(url: string, source: string): Promise<Omit<Story, "coin" | "move" | "unusualness" | "series" | "publishedIndex" | "score" | "reactionState" | "alsoIn">[]> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml" },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  const xml = await res.text();

  // ponytail: regex over RSS rather than an XML parser. Feeds are machine-generated
  // and the three fields we need are flat. Swap in a parser if a feed nests them.
  const field = (block: string, tag: string) => {
    const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
    if (!m) return "";
    return decodeEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]*>/g, "")).trim();
  };

  return xml
    .split(/<item[\s>]/)
    .slice(1)
    .map((block) => {
      const title = field(block, "title");
      const link = field(block, "link");
      const published = Date.parse(field(block, "pubDate") || field(block, "published"));
      const blurb = field(block, "description") || field(block, "summary");
      // One sentence is a standfirst; a whole article body pasted into the feed is not.
      const summary = blurb.length > 220 ? `${blurb.slice(0, 217).replace(/\s+\S*$/, "")}…` : blurb;
      return {
        id: link || title,
        title,
        summary: summary && summary !== title ? summary : null,
        url: link,
        source,
        publishedAt: Number.isNaN(published) ? 0 : published,
      };
    })
    .filter((s) => s.title && s.url && s.publishedAt > 0);
}

/** Words that carry no meaning when deciding whether two headlines are the same story. */
const STOP = new Set([
  "the", "a", "an", "of", "to", "in", "for", "on", "at", "by", "with", "as", "is", "are", "was", "were",
  "and", "or", "but", "from", "after", "over", "into", "its", "it", "this", "that", "will", "says", "said",
  "new", "more", "than", "amid", "up", "down", "how", "why", "what",
]);

const keywords = (title: string) =>
  new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9\s$]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );

/**
 * Words that flip a headline's meaning. Two headlines can share almost every word and
 * report opposite events — "SEC approves Solana ETF" against "SEC rejects Solana ETF"
 * overlap by three quarters — and merging those hides one of them completely.
 */
const OPPOSITES: [string, string][] = [
  ["approve", "reject"], ["approves", "rejects"], ["approved", "rejected"],
  ["rise", "fall"], ["rises", "falls"], ["rising", "falling"],
  ["gain", "loss"], ["gains", "losses"], ["surge", "plunge"], ["surges", "plunges"],
  ["jump", "drop"], ["jumps", "drops"], ["climb", "slide"], ["climbs", "slides"],
  ["above", "below"], ["inflow", "outflow"], ["inflows", "outflows"],
  ["buy", "sell"], ["buys", "sells"], ["bought", "sold"], ["adds", "cuts"],
  ["win", "lose"], ["wins", "loses"], ["up", "down"], ["bullish", "bearish"],
  ["bull", "bear"], ["long", "short"], ["launch", "halt"], ["opens", "closes"],
];

/** True when the two headlines take opposite sides of any of those pairs. */
function contradicts(a: Set<string>, b: Set<string>) {
  return OPPOSITES.some(([x, y]) => (a.has(x) && b.has(y)) || (a.has(y) && b.has(x)));
}

/**
 * Group headlines that are plainly the same story so the outlets that ran it can be
 * listed together rather than filling the page four times.
 *
 * The threshold is deliberately loose (0.45 of the shorter headline): outlets rewrite
 * the same story heavily, and at 0.6 two thirds of genuine duplicates slipped through.
 * The polarity guard above is what makes a loose threshold safe.
 *
 * The group's lead is the outlet that published FIRST — both because that is who broke
 * it, and because the market reaction has to be measured from when the news actually
 * landed, not from a rewrite six hours later.
 *
 * ponytail: O(n^2) overlap over ~110 headlines is 6k comparisons and runs in under a
 * millisecond. Reach for shingling or embeddings only if the feed list grows a lot.
 */
function corroborate<T extends { title: string; source: string; publishedAt: number }>(stories: T[]) {
  const words = stories.map((s) => keywords(s.title));
  const claimed = new Array<boolean>(stories.length).fill(false);
  const groups: { lead: number; alsoIn: string[] }[] = [];

  for (let i = 0; i < stories.length; i++) {
    if (claimed[i]) continue;
    claimed[i] = true;
    const members = [i];

    for (let j = i + 1; j < stories.length; j++) {
      if (claimed[j]) continue;
      // Same story means the same day as well as the same words.
      if (Math.abs(stories[i].publishedAt - stories[j].publishedAt) > 12 * 3600_000) continue;

      const smaller = Math.min(words[i].size, words[j].size);
      if (smaller < 3) continue;
      if (contradicts(words[i], words[j])) continue;

      let shared = 0;
      for (const w of words[j]) if (words[i].has(w)) shared += 1;

      if (shared / smaller >= 0.45) {
        claimed[j] = true;
        members.push(j);
      }
    }

    const lead = members.reduce((first, m) => (stories[m].publishedAt < stories[first].publishedAt ? m : first));
    const alsoIn = [
      ...new Set(members.filter((m) => m !== lead && stories[m].source !== stories[lead].source).map((m) => stories[m].source)),
    ];
    groups.push({ lead, alsoIn });
  }

  return groups;
}

/**
 * The coin a headline is about is the one it leads with, not the one that happens to
 * sit earliest in our list: "Bitmine buys $81M of Ethereum as ETH outperforms Bitcoin"
 * is an ETH story even though Bitcoin appears in it.
 *
 * Bare tickers are matched CASE-SENSITIVELY, because half of them are ordinary English
 * words. "The link between Fed policy and Bitcoin" is not a Chainlink story, "Hype
 * builds ahead of the halving" is not a Hyperliquid story, and "Dot-com era veterans"
 * is not Polkadot — but LINK, HYPE and DOT in caps are exactly what they look like.
 */
const matchCoin = (title: string): string | null => {
  const lower = ` ${title.toLowerCase().replace(/[^a-z0-9$\s]/g, " ").replace(/\s+/g, " ")} `;
  const cased = ` ${title.replace(/[^A-Za-z0-9$\s]/g, " ").replace(/\s+/g, " ")} `;
  let best: { symbol: string; at: number } | null = null;

  for (const coin of COINS) {
    // A longer name that contains this one means a different asset entirely.
    if (coin.notWhen?.some((phrase) => lower.includes(` ${phrase} `))) continue;

    const positions: number[] = [];
    for (const name of coin.names) {
      const at = lower.indexOf(` ${name} `);
      if (at >= 0) positions.push(at);
    }
    for (const ticker of coin.tickers) {
      const plain = cased.indexOf(` ${ticker} `);
      if (plain >= 0) positions.push(plain);
      const cashtag = lower.indexOf(` $${ticker.toLowerCase()} `);
      if (cashtag >= 0) positions.push(cashtag);
    }

    if (positions.length === 0) continue;
    const at = Math.min(...positions);
    if (at < (best?.at ?? Number.POSITIVE_INFINITY)) best = { symbol: coin.symbol, at };
  }

  return best ? best.symbol : null;
};

/**
 * Minute candles per coin, one request each. `t` is the candle's OPEN time and `o`
 * its opening price, so the price "at" a moment is the open of the candle containing
 * it — accurate to within a minute. Reading closes instead would have measured from
 * the end of the candle, missing the first minutes of any reaction.
 */
async function priceSeries(symbols: string[]): Promise<Map<string, { t: number; o: number }[]>> {
  const out = new Map<string, { t: number; o: number }[]>();

  await Promise.all(
    symbols.map(async (symbol) => {
      const pair = COINS.find((c) => c.symbol === symbol)?.pair;
      if (!pair) return;
      try {
        const rows = await binanceKlines(pair, "1m", CANDLES);
        out.set(
          symbol,
          rows.map((r) => ({ t: r.t, o: r.o })),
        );
      } catch {
        // A coin without a readable market simply gets no reaction figure.
      }
    }),
  );

  return out;
}

/**
 * What the coin did over the half hour after the story landed, and whether that is
 * large for this coin today.
 *
 * Both ends of the window are read the same way — the open of the candle containing
 * that moment — so the span is a true 30 minutes to within a minute at each end.
 */
type Reaction =
  | { state: "measured"; move: number; unusualness: number; slice: number[]; publishedIndex: number }
  | { state: "tooEarly" }
  | { state: "outOfRange" };

function reaction(series: { t: number; o: number }[], publishedAt: number): Reaction {
  if (series.length < WINDOW_CANDLES * 2) return { state: "outOfRange" };

  const at = (moment: number) => {
    for (let i = series.length - 1; i >= 0; i--) if (series[i].t <= moment) return i;
    return -1;
  };

  const start = at(publishedAt);
  if (start < 0) return { state: "outOfRange" }; // older than the candles we hold

  const end = at(publishedAt + REACTION_MS);
  // The final candle is still open, so its price is "now" rather than a close of the
  // window. A story whose window ends inside it has not finished being measured.
  if (end >= series.length - 1) return { state: "tooEarly" };

  const move = ((series[end].o - series[start].o) / series[start].o) * 100;

  // Typical half-hour move for this coin today, so a 1% BTC jump is not buried
  // beneath a memecoin's ordinary noise.
  const moves: number[] = [];
  for (let i = WINDOW_CANDLES; i < series.length; i++) {
    moves.push(Math.abs((series[i].o - series[i - WINDOW_CANDLES].o) / series[i - WINDOW_CANDLES].o) * 100);
  }
  const typical = moves.length ? moves.reduce((a, b) => a + b, 0) / moves.length : 0;

  // Half an hour either side of publication, for the sparkline.
  const from = Math.max(0, start - WINDOW_CANDLES);
  return {
    state: "measured",
    move,
    unusualness: typical > 0 ? Math.abs(move) / typical : 0,
    slice: series.slice(from, Math.min(series.length, start + WINDOW_CANDLES + 1)).map((p) => p.o),
    publishedIndex: start - from,
  };
}

export async function cryptoNews(): Promise<{ stories: Story[]; sources: string[]; missed: string[] }> {
  const settled = await Promise.all(
    FEEDS.map(async (f) => {
      try {
        return { source: f.source, items: await feed(f.url, f.source) };
      } catch {
        return { source: f.source, items: null };
      }
    }),
  );

  // A feed that answers 200 but yields nothing usable — a changed shape, an empty
  // channel — is as absent as one that timed out, and has to be reported as such.
  const missed = settled.filter((s) => !s.items || s.items.length === 0).map((s) => s.source);
  const raw = settled
    .flatMap((s) => s.items ?? [])
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, 160);

  if (raw.length === 0) throw new Error("no headlines from any outlet");

  const groups = corroborate(raw);
  const leads = groups.map((g) => ({ ...raw[g.lead], alsoIn: g.alsoIn }));

  const coins = new Map<string, string | null>();
  for (const s of leads) coins.set(s.id, matchCoin(s.title));
  const wanted = [...new Set([...coins.values()].filter((c): c is string => c !== null))];
  const series = await priceSeries(wanted).catch(() => new Map<string, { t: number; o: number }[]>());

  const now = Date.now();

  const stories: Story[] = leads.map((s) => {
    const coin = coins.get(s.id) ?? null;
    const points = coin ? series.get(coin) : undefined;
    const read = points ? reaction(points, s.publishedAt) : null;

    const measured = read?.state === "measured" ? read : null;
    const reactionState: Story["reactionState"] = !coin
      ? "noCoin"
      : !points
        ? "noPrices"
        : read!.state;

    // Six-hour half-life: a big reaction this morning should not outrank a big one
    // twenty minutes ago, but it should still beat a quiet story from ten minutes ago.
    const ageHours = (now - s.publishedAt) / 3600_000;
    const recency = Math.pow(0.5, ageHours / 6);
    const unusualness = measured ? measured.unusualness : null;
    // Below its own typical half-hour drift, a "reaction" is just noise: the story
    // still shows its move, but it ranks on recency like an unmatched one.
    const reacted = unusualness != null && unusualness >= NOISE_FLOOR ? unusualness : 0;

    return {
      ...s,
      coin,
      move: measured ? measured.move : null,
      unusualness,
      series: measured ? measured.slice : null,
      publishedIndex: measured ? measured.publishedIndex : null,
      reactionState,
      // Corroboration is a mild tiebreaker, not the ranking: a story every outlet
      // ran that moved nothing still sits below one that actually moved a market.
      score: reacted * recency * (1 + s.alsoIn.length * 0.15),
    };
  });

  stories.sort((a, b) => b.score - a.score || b.publishedAt - a.publishedAt);
  return { stories, sources: FEEDS.map((f) => f.source), missed };
}
