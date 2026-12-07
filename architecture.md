# Architecture

The system map for On Squeeze. Read this before touching any API route, source module, or data flow. Every architecture change updates this file in the same task. Visual layer rules live in ui-ux.md.

## Shape

Next.js App Router, everything in `src/`. The browser never talks to an external API. Widgets poll internal `/api/*` routes via `useApi()` (SWR, default 60s refresh); routes call source modules through `cached()` so polling never hammers an upstream.

```
component --useApi/SWR--> /api/* route --cached(key, ttl)--> lib/sources/* --fetchJson--> upstream
```

- `src/lib/http.ts` — `fetchJson` (20s timeout, browser UA), `cached` (in-memory TTL map, serves stale value on loader failure, deduplicates in-flight loads), `ok`/`fail` (response envelope), `settled` (drop failed venues from aggregates).
- `src/lib/sources/` — one module per upstream family: `exchanges.ts` (Binance/Bybit/OKX, plus `binanceArchiveCsv` for Binance's public data archive), `deribit.ts`, `llama.ts` (DefiLlama), `coingecko.ts`, `markets.ts` (Nasdaq/CBOE/Treasury/ECB; Treasury from its yearly par-yield-curve archive CSVs; every ECB currency in one request per window via `ecbRates`, cached `ecb:<days>` 3600s), `macro.ts` (BLS; `blsPoints` drops unpublished months and takes every change against the month it names, by date — `scripts/bls-check.mts` is its self-check), `hyperliquid.ts` (live perp positions of the largest active traders, no key), `news.ts` (four crypto outlets' RSS feeds plus the market reaction to each story, no key), `fed.ts` (Fed rate odds per FOMC meeting from Kalshi's prediction market, plus today's target range from the New York Fed's rate report or the last meeting Kalshi settled, whichever is newer; no key — `scripts/fed-check.mts` is its self-check).
- `src/lib/liquidations.ts` — the liquidation heatmap model (not a fetcher).
- `src/lib/funding.ts` — the blended funding board (`fundingBoard()`), behind the one `funding:agg` cache key. Lifted out of `/api/crypto/funding` when the watchlist needed the same numbers: two implementations of "what this coin pays" would eventually let the watchlist call a coin cheap that the funding card calls crowded, and sharing the key means the scan costs no extra upstream call.
- `src/lib/watchlist.ts` — the watchlist's signal rules, pure functions over candles: a 12/25 EMA cross up and a 30-day high, each requiring volume. Measured, not modelled. `RULES` holds every threshold and the widget prints from it rather than restating the numbers in prose. `scripts/watchlist-check.mts` is its self-check.
- `src/lib/reads.ts` — the READ strip's rules: one pure function per Crypto-tab widget, the data the card already holds in, one `{ tone, text }` call out. Rule-based like `/api/brief`, no fetching, no state — so a read costs nothing upstream and is deterministic for a given set of numbers. `scripts/reads-check.mts` is its self-check (`node scripts/reads-check.mts`, no framework); `scripts/` is excluded from `tsconfig.json` because that script uses Node APIs newer than the pinned `@types/node`.
- `src/lib/sessionAtr.ts` — BTC's average true range per trading session (Asia 00–08, London 07–16, New York 13–21 UTC, overlapping), averaged over the last 90, 30 and 7 completed sessions, from hourly candles. Pure function, measured not modelled. `scripts/atr-check.mts` is its self-check.
- `src/lib/orderbook.ts` — summarises Binance's BTC spot order book snapshot: mid, spread, bid/ask dollars per distance band, a 120-point cumulative depth curve, and the three largest single orders per side. Every comparison stops at the shorter side's reach. `scripts/orderbook-check.mts` is its self-check.
- `src/lib/depthHistory.ts` — the order book's own depth history and the thin/healthy status built on it. One of two places the running dashboard writes (the other is `.data/vol-liquidity/`): `.data/orderbook-depth.jsonl` at the repo root (gitignored, outside `src/` so the Mac app's `build_stale` never sees it change). `scripts/depth-check.mts` is its self-check.
- `src/lib/wrap.ts` — the Crypto tab's closing summary. Takes the payloads the tab's widgets already hold, runs their own `reads.ts` rules, and weighs the resulting calls into one stance plus a list of levels to watch. Adds no judgement of its own: every directional call it counts was made by the read the widget above already prints, so the wrap cannot contradict the card it summarises. Full weight (1) for a reading that is measured rather than modelled AND directional on its own — open interest, the funding board, spot flow, locked value, protocol fees — and half for every reading its own read hedges. Below 10 of the 18 readings it declines to call anything. `scripts/wrap-check.mts` is its self-check (`node scripts/wrap-check.mts`), alongside `reads-check.mts` and excluded from `tsconfig.json` for the same reasons.
- `src/lib/volLiquidity.ts` — the volatility ↔ liquidity test on the Mechanics tab: the owner's btc-vol-liquidity Python script ported to TypeScript (lead-lag, asymmetry, recovery, nonlinearity), plus this dashboard's verdict rules over the script's printed conclusions. Reads Binance's public archive through exchanges `binanceArchiveCsv`, reduces each day to 5-minute bars, and keeps each finished day in `.data/vol-liquidity/BTCUSDT-YYYY-MM-DD.json` (written through a temp file and a rename), so a day downloads once. Measured, not modelled. `scripts/vol-liquidity-check.mts` is its self-check.
- `src/lib/mechanics.ts` — the Mechanics tab's rules: five forces over payloads the dashboard already fetches (order flow, order book, liquidations, dealer gamma, a rebalancing calendar computed from the clock) and the trade setup they add up to. Pure, every threshold in `RULES`, which the tab's info text prints from. Order flow leads; the book and the liquidation map only confirm or cancel. Also holds `correlation()` for the stocks-link route. `scripts/mechanics-check.mts` is its self-check.
- `src/data/` — hand-maintained JSON: `dat-companies.json` (corporate holdings, has `asOf` staleness).
- `scripts/launch.sh` + `scripts/make-app.sh` — the Mac app. `make-app.sh` builds `~/Applications/On Squeeze.app` (an AppleScript applet holding the repo path and the honeycomb icon from `scripts/app-icon.png`); `launch.sh` is what it runs: decide whether the build is older than the code (`build_stale` — no build yet, or any file under `src`/`public`, or `package.json`, `package-lock.json`, `next.config.ts`, `tsconfig.json`, `postcss.config.mjs`, `eslint.config.mjs`, newer than `.next/BUILD_ID`, ignoring `.DS_Store`), and answer it BEFORE reusing a server as well as before starting one — a stale server the app owns is stopped and replaced, one it does not own is reused with a note. Then `next start` on 127.0.0.1:3000, open a Chrome `--app` window on its own profile, and stop the server once that profile's processes are gone. Logs to `~/Library/Logs/OnSqueeze.log`.

### Contracts every route and widget honours

- Response envelope: `{ ok: true, data, fetchedAt }` or `{ ok: false, error, fetchedAt }` — errors return HTTP 200 so SWR keeps polling instead of backing off.
- Failure is soft at every layer: `cached()` serves the last good value, `settled()` drops a dead venue, widgets render `ErrorState` inside their Card. Nothing throws to the page.
- All caching is in-memory per server process. A dev-server restart clears it; that's fine for a localhost tool. If deployment ever happens, this is the first thing that breaks.
- The browser keeps no copy: `useApi` fetches with `cache: "no-store"`, because `ok()`'s `s-maxage` / `stale-while-revalidate` header made Chromium answer from its own copy, one response behind (a Retry after an outage showed the old error). The server cache alone protects the upstreams.

## Route map

Every API route, what feeds it, and who renders it. Add a row when you add a route; delete the row when you delete one.

| Route | Sources | Rendered by |
| --- | --- | --- |
| `/api/brief` | exchanges, deribit, llama, coingecko, macro, markets, fed (cached `brief` 300s; `blsSeries` under `bls:cpi` 6h; `fedOdds` under `kalshi:fed` 300s and `nyfed:range` 3600s; ECB under `ecb:40` 3600s) | `DailyBrief` |
| `/api/crypto/cvd` | exchanges `cvdSeries` | `crypto/Flows` |
| `/api/crypto/dat` | markets + `data/dat-companies.json` (cached `dat` 900s) | `crypto/Institutional` |
| `/api/crypto/dvol` | deribit `dvol` | `crypto/Derivatives` |
| `/api/crypto/etf` | markets `nasdaqBatch`/`cryptoSpot`, exchanges `binanceKlines` (BTC daily, for `relativeToBtc` over the funds' own trading day) | `crypto/Institutional` |
| `/api/crypto/funding` | `lib/funding` `fundingBoard` — exchanges `aggregateFunding` + coingecko symbols (cached `funding:agg` 60s) | `crypto/Funding`, `shell/TickerStrip` |
| `/api/crypto/gex` | deribit `gex` | `crypto/Derivatives` |
| `/api/crypto/liquidations` | exchanges `binanceKlines` → `lib/liquidations` model | `crypto/LiquidationHeatmap` |
| `/api/crypto/news` | news `cryptoNews` (RSS x4 + exchanges `binanceKlines` for the reaction, cached `crypto:news` 300s) | `crypto/News` |
| `/api/crypto/session-atr` | `sessionAtr` over exchanges `binanceKlines` (BTCUSDT perp 1h, two pages of 1500 via `endTime`, cached `crypto:session-atr` 600s) | `crypto/Derivatives` (`SessionAtrCard`) |
| `/api/crypto/orderbook` | `summariseBook` over exchanges `binanceDepth` (BTCUSDT spot, 5000 levels = 250 request weight, cached `crypto:orderbook` 60s) + `depthStatus` over `.data/orderbook-depth.jsonl`, which the loader appends to at most every 5 minutes | `crypto/Derivatives` (`OrderBookCard`) |
| `/api/crypto/stocks-link` | exchanges `binanceKlines` (BTCUSDT spot 1d) + markets `nasdaqChart` QQQ → `lib/mechanics` `correlation` over the last 30 shared trading days (cached `crypto:stocks-link` 900s) | `tabs/MechanicsTab` |
| `/api/crypto/vol-liquidity` | `lib/volLiquidity` over exchanges `binanceArchiveCsv` (data.binance.vision, BTCUSDT perp 1m klines + bookDepth, newest 90 published days, each day saved to `.data/vol-liquidity/` and never downloaded again; cached `crypto:vol-liquidity` 3600s) | `crypto/VolLiquidity` (on `tabs/MechanicsTab`) |
| | First load downloads ~55 MB (about 20s); after that only the newest day. The archive is static files, outside Binance's request-weight budget | |
| `/api/crypto/oi` | exchanges `openInterestHistory` + `binanceKlines` (price over the same window, for the READ strip) | `crypto/Derivatives` |
| | Points snapped to the nearest bar and dropped unless positive; a row counts only when every venue reported it, so `series` may be shorter than `limit` — `trimmedBars` counts bars cut off the start, `gapBars` bars missing from the middle | |
| `/api/crypto/oi-dominance` | exchanges + coingecko symbols (cached `oi:dominance` 180s) | `crypto/Derivatives` |
| `/api/crypto/ratios` | exchanges `binanceKlines` | `crypto/Market` |
| `/api/crypto/sectors` | coingecko `categories`/`global` (cached `sectors` 300s) | `crypto/Market`, `shell/TickerStrip` |
| `/api/crypto/watchlist` | `lib/funding` `fundingBoard` (live, 60s) + exchanges `binanceKlines` 12h and 1d → `lib/watchlist` rules (candles cached `crypto:watchlist:signals` 900s) | `crypto/Watchlist` |
| | The heaviest scan on the dashboard: two kline calls for each of the top 40 coins by volume, batched 8 at a time. Only the candles are cached; the funding board is re-read on every request and the filter applied over it, so the row's rate can never disagree with the Funding section. A coin the last scan did not read is counted apart from one examined and found quiet | |
| `/api/crypto/volume` | exchanges + llama `dexOverview` + coingecko (cached `volume:market` 180s) | `crypto/Market` |
| `/api/crypto/whales` | hyperliquid `whalePositions` (positions + spot balances per account, cached `crypto:whales` 300s over `hl:leaderboard` 900s) + `makerProfile` for accounts on the board (cached `hl:fees:<address>` 3600s) | `crypto/Whales` |
| `/api/defi/fees` | llama `feesOverview` | `crypto/OnChain` |
| `/api/defi/revenue-growth` | llama `revenueGrowth` — `?kind=revenue\|holders`, one DefiLlama request per kind (cached `revenue-growth:{kind}` 600s) | `crypto/OnChain` `RisingRevenueCard` |
| `/api/defi/tvl` | llama `historicalTvl`/`chainTvl`/`stablecoinSupply` | `crypto/OnChain` |
| `/api/macro/cpi` | macro `blsSeries` (BLS; cached `macro:cpi` 6h over `bls:<kind>` 6h) | `tabs/MacroTab` |
| `/api/macro/fed-odds` | fed `fedOdds` — Kalshi KXFED events with nested markets, back 75 days so the last decided meeting comes too (one request, cached `kalshi:fed` 300s) + New York Fed EFFR report (cached `nyfed:range` 3600s, optional) | `tabs/MacroTab` (`FedOddsCard`) |
| `/api/macro/overview` | markets (Treasury curve, CBOE, Nasdaq, cached `macro:overview:<range>` 900s; ECB FX read outside that cache from `ecb:<days>` 3600s) | `tabs/MacroTab` |
| `/api/stocks/overview` | markets `cboeIndex`/`nasdaqBatch`/`nasdaqChart` | `tabs/StocksTab` |

`crypto/Wrap` has no row of its own: it renders no route and adds no request. It calls `useApi` on eighteen of the rows above using character-for-character the same URL and refresh interval as the widget's DEFAULT view — seventeen for the readings it weighs, plus `/api/crypto/watchlist` for its level alone, which is not a reading and never reaches `collect()`, so SWR hands both hooks one request and one cached answer — verified in the network panel, where each route still appears once per render pass. Change a widget's default URL without changing its twin in `crypto/Wrap` and the tab starts fetching that route twice.

`tabs/MechanicsTab` renders `lib/mechanics` and owns one route (`stocks-link`). Its other seven hooks use the same URLs and intervals as the Crypto tab's cards (order book, spot and perp CVD, liquidations, GEX, ETF, session ranges), so the server cache answers both tabs and no upstream sees extra load. Its clock is the newest `fetchedAt`, never `Date.now()` in render. `crypto/VolLiquidity` sits below the forces with its own route (`vol-liquidity`) and renders even when the forces' feeds are down.

Tab shells: `tabs/CryptoTab` composes the `crypto/*` widgets and fetches nothing itself; it also exports `Section` (reused by the Mechanics tab) and `JumpMenu`, whose list (`JUMPS`) must match the `jump-*` ids on its widget wrappers. `page.tsx` composes header (Logo, TickerStrip, ThemeToggle, and JumpMenu on the Crypto tab), DailyBrief, and the active tab. `ui/Live` rolls and flashes an already-formatted number on the client; it fetches nothing.

## Modelled, not measured

These widgets show estimates where no free source exists. Their info buttons and the page footer say so — keep it that way (CLAUDE.md, Data honesty).

- **Liquidation heatmap** — reconstructs likely leverage from traded volume at 10x/25x/50x/100x tiers, decays levels over time, clears them when price trades through. Models positioning, not observed liquidations.
- **BTC ETF flows** — real creation/redemption data is paywalled. Shows traded turnover and each fund's return vs spot BTC as a demand proxy.
- **Mechanics tab** — its trade setup's target is a modelled liquidation cluster, its liquidation and options-hedging forces are the two models above, and its rebalancing force is a calendar, not measured flows. The setup rules are untested against history; the card, its info button and the page footer say so.
- **GEX** — Deribit doesn't publish bulk greeks, so gamma is computed per contract with Black-Scholes, assuming dealers are long calls, short puts.

## Deliberate non-features

Decided against, don't re-add without a new decision: auth (single local user), a database (one hand-kept JSON file, one append-only history file and a folder of saved archive days suffice), WebSocket feeds (SWR polling + server cache is enough at 60s granularity), paid data APIs for the modelled widgets.
