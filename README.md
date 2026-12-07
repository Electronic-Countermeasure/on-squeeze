# On Squeeze — crypto, equities & macro dashboard

A local dashboard for a daily market routine: open it, read the brief, drill into whatever moved.
Four tabs (Crypto, Mechanics, Stocks, Macro), day/night themes, and an info button on every widget
explaining what it is in plain English.

> Not financial advice. Some figures are estimates (see "Things that are modelled, not measured"
> below), and the trade setups are rule-based and untested against history.

## Getting it running

**With Claude Code** — paste this into Claude Code:

> Download https://github.com/Electronic-Countermeasure/on-squeeze, install it and start it for me

**By hand** — you need [Node.js](https://nodejs.org) 20.9 or newer, then:

```bash
git clone https://github.com/Electronic-Countermeasure/on-squeeze.git
cd on-squeeze
npm install
npm run dev     # http://localhost:3000
```

Or as a Mac app (needs Google Chrome) — `bash scripts/make-app.sh` builds `~/Applications/On Squeeze.app`, which you can
drag to the Dock. Double-clicking it starts the server, opens the dashboard in its own window, and
shuts the server down when you close that window. Re-run `make-app.sh` only if the project folder
moves or the icon changes; code changes rebuild themselves on the next launch.

Optional keys go in `.env.local` (see `.env.local.example`). Every tab works with no keys at all.

## What's in it

**Today's brief** — a rule-based readout generated from every feed below: TVL moves, funding
regime, OI shifts, DVOL percentile, GEX sign, sector leaders, USD/JPY and the carry trade, the
dollar, 10-year yields, and the latest CPI print. Thresholds are explicit and deterministic, and a
line only appears when its underlying data actually loaded. Filter by category, click any line to
expand the explanation.

**Crypto** — liquidation heatmap, aggregated open interest by venue, OI dominance, BTC/ETH DVOL,
gamma exposure with gamma-flip level, funding APR heatmap across three venues, funding extremes,
spot and perp CVD with divergence detection, BTC/OTHERS and ETH/OTHERS ratios, sector performance,
market volume, on-chain TVL and stablecoin supply, protocol fees, the BTC spot ETF complex, and
digital asset treasury companies with mNAV.

**Stocks** — index ETFs, VIX, the eleven S&P sectors, and crypto-linked equities (exchanges,
miners, treasury companies).

**Mechanics** — BTC read through five forces that move price mechanically: order flow, the order
book, forced liquidations, option dealers' hedging and dated rebalancing. Each gets a one-line
verdict and its key levels, and when order flow leads and the others back it, a rule-based trade
setup (entry, stop, target) appears. The rules are untested against history; liquidation levels and
dealer hedging are estimates. Below it, a volatility ↔ liquidity test runs four statistical checks
over the last 90 days of Binance futures history (which moves first, selloffs vs rallies, how fast
the book refills, whether the effects multiply), gives a verdict on whether that loop holds, and
says separately whether it makes moves disproportionately bigger.

**Macro** — USD/JPY and the yen carry trade, a reconstructed dollar index, the US Treasury curve,
VIX, S&P 500, credit and commodity proxies, CPI, core CPI and unemployment from the BLS, and
FedWatch-style odds for the Fed's target rate at the next six meetings, from Kalshi's prediction market.

## Where the data comes from

All public, unauthenticated endpoints, cached server-side so the widgets can poll without hammering
anything:

| Source | Used for |
| --- | --- |
| Binance, Bybit, OKX | funding, open interest, klines, CVD, volume |
| Deribit | DVOL implied volatility, options chain for GEX |
| DefiLlama | TVL, stablecoin supply, protocol fees, DEX volume |
| CoinGecko | sectors, dominance, spot prices, coin universe |
| Hyperliquid | whale positions |
| Binance data archive | order book and price history for the volatility ↔ liquidity test |
| CoinDesk, The Block, Decrypt, Cointelegraph | news headlines (RSS) |
| Nasdaq | US stocks and ETFs |
| CBOE | VIX and S&P 500 index history |
| US Treasury | daily par yield curve |
| ECB | FX reference rates (USD/JPY, EUR/USD, dollar index) |
| US BLS | CPI, core CPI, unemployment |
| Kalshi | Fed rate odds per meeting (prediction market prices, not CME FedWatch) |
| New York Fed | today's Fed target range |

## Things that are modelled, not measured

Four parts of the dashboard cannot be sourced directly for free. Each says so in its info button; repeating it
here so it isn't a surprise:

- **Liquidation heatmap** — no exchange publishes liquidation data for free. This reconstructs where
  leverage likely sits from traded volume at each price across the standard 10x/25x/50x/100x tiers,
  with levels decaying over time and clearing once price trades through them. It models positioning,
  not observed liquidations.
- **BTC ETF flows** — real creation/redemption flow is paywalled (Farside, Coinglass). The widget
  shows real traded turnover and each fund's return relative to spot BTC, which is a demand proxy.
- **GEX** — Deribit publishes open interest and implied vol but not greeks in bulk, so gamma is
  computed per contract with Black-Scholes, assuming dealers are long calls and short puts.
- **Mechanics tab** — its trade setup's target is a modelled liquidation cluster, its liquidation
  and options-hedging forces are the two models above, and its rebalancing force is a calendar, not
  measured flows. The setup rules are untested against history.

## Files you maintain by hand

- **`src/data/dat-companies.json`** — corporate crypto holdings. No free API publishes these, so
  update `coinAmount` and `asOf` after each filing; the dashboard supplies live share prices and
  computes mNAV against your figures. The UI flags how stale the oldest entry is. The seeded numbers
  are approximate and **will** need updating.

## Licence

MIT — see `LICENSE`.
