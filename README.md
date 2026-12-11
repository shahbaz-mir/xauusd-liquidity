# XAU Liquidity

A clean, standalone website with every kind of XAU/USD liquidity map in one place.

**Pages**
- **Overview**: liquidity ladder (untaken levels above and below price, merged where maps agree), draw on liquidity, every map at a glance, key levels on the chart.
- **Liquidity chart**: switch any of the 13 maps on and off. Nearby levels share one label and labels never overlap.
- **Confluence**: zones where two or more maps agree, with their chance of being hit.
- **13 map pages**: Session pools (ICT), swing and equal highs/lows, fair value gaps, opening gaps (NDOG/NWOG), volume profile, VWAP and bands, pivot points, round numbers, ADR/AWR range, liquidation clusters (estimate), order-flow delta, options levels (GLD), retail positioning.
- **Positioning**: Myfxbook retail outlook, GLD options walls, order flow and CFTC COT (managed money) history.
- **Footprint chart**: buy and sell market orders at every price inside each candle (1m to 30m), with delta, point of control, 3:1 imbalances, stacked imbalance zones and big orders. Real trades from the Binance XAUUSDT perpetual (not COMEX), moved onto the spot price. It also gives a buy / sell / neutral order-flow read on 1m, 5m and 15m with its reasons, and keeps a record in your browser of how price moved 3 candles after each read, against chance (a statistic, not financial advice).
- **Liquidity by hour**: average volume and range for each New York hour over the past year.

**Data**
- Candles: Binance PAXG/USDT public market data, shifted to XAU/USD spot (gold-api.com, or the Binance XAUUSDT index as a fallback). Live price from the Binance trade stream.
- `scripts/flows.cjs` runs hourly on weekdays (`.github/workflows/flows.yml`) and writes `data/flows.json`: CFTC COT for COMEX gold, the GLD option chain (CBOE, or Tradier if a `TRADIER_TOKEN` secret is set) and the Myfxbook community outlook (if `MYFXBOOK_EMAIL` and `MYFXBOOK_PASSWORD` secrets are set). If this repo's copy is older, the site reads the one from `xauusd-ny-session`. Visitors only see "not available right now" while a feed is missing; open the site with `?setup` (for example `/xauusd-liquidity/?setup#/positioning`) to see the setup hints.

**Odds.** "Hit in 1h / 4h" is measured on every hour of the past year: how often price travelled at least that many 1h ATRs in that direction within the next 1 or 4 hours, in the same session (Asia, London, New York AM, New York PM).

Static site, no build step: open `index.html` or publish with GitHub Pages (Settings → Pages → Deploy from branch → `main` / root).

Statistics and indicator levels only. Not financial advice.
