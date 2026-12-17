# Milestone 4 — Market ingestion and dashboard

## Demo

Start the API and web app as described in the README. Open [Markets](http://127.0.0.1:3000/#Markets). With default settings, every three seconds advances replay by one synthetic minute. Restarting the API resets the deterministic series. No external connection, account, or database is needed after installing dependencies.

Search by symbol or asset name. Select an asset, change the interval, switch between moving averages, and expand the OHLCV table. The stars control the Overview watchlist. Set an Above threshold of 1 USD for synthetic SOL to see an alert on the next update. The bell lists triggered alerts. Thresholds are inclusive and evaluated once per fresh update, with a maximum of ten alerts per tab. Reloading resets the watchlist and alerts. They are public-demo preferences held only in browser memory.

Stop the API to observe reconnection and stale data. Restart it to get a replacement snapshot. If using custom ports, set WEB_ORIGIN on the API, and STRATOVEX_API_ORIGIN plus NEXT_PUBLIC_MARKET_SOCKET on the web app before building. The default allowed origin is http://127.0.0.1:3000.

## External adapter

For a local evaluation where permitted, set MARKET_SOURCE=kraken in apps/api/.env and restart the API. MARKET_SYMBOLS is a comma-separated subset of SOL,BTC,ETH,JUP,RAY,LINK. All quotes are USD spot. The public endpoint needs no API credentials. The adapter was checked against all six pairs. The synthetic portfolio and activity stay independent of market quotes.

Kraken provides a rolling OHLC window. The final row can change while its interval is open. The adapter drops it and keeps up to 720 closed one-minute observations per symbol in process memory. Each successful fetch refreshes that window, including gaps that have since been filled. The scheduler starts at most one request per three seconds across symbols, with one in flight, a six-second timeout, at least 15 seconds between successful polls of the same symbol, and exponential failure delays capped at four minutes. [OHLC contract](https://docs.kraken.com/api-reference/market-data/get-ohlc-data) · [Rate limits](https://support.kraken.com/gb/articles/206548367-what-are-the-api-rate-limits-)

Public redistribution, commercial use and persistent archival rights remain unverified. Keep the external adapter local and disabled for shared deployments until those permissions are established. [Provider terms](https://www.kraken.com/legal)

## Data and protocol

GET /v1/markets/candles?symbol=SOL returns the current snapshot. The web app proxies this at /api/markets/candles. The browser subscribes directly to ws://127.0.0.1:4000/v1/markets/stream?symbol=SOL for the selected instrument and all public summaries.

Each snapshot includes source, sequence, symbol, bars and quotes. Candle time is UTC open time in epoch milliseconds. Volume is in base units. Quote metadata includes last bar, window ingestion time, freshness, gap flag, recent closes and the change against the close exactly one hour earlier. The canonical key is source, symbol, interval and open time. Duplicate rows collapse to one candle. The last valid occurrence wins. Invalid input rejects the entire refresh. Provider failure retains the previous window with a stale flag. A missing window is unavailable. A refresh older than 60 seconds or an observed candle opened more than three minutes ago is stale.

A connection begins with a full frame. A subsequent delta appends one replay bar or updates only quote metadata. Provider corrections, periodic snapshots and reconnects replace the window. The browser checks sequence continuity and replay timestamps, discards inconsistent deltas and reconnects with capped backoff. The server bounds connections, payloads and buffered writes. Only public, uncredentialed market data travels over this socket.

## Learning notes and limits

One-minute observations form complete UTC-aligned 5m and 15m buckets. A gap resets the 20-bar simple and exponential moving averages and Wilder's 14-period RSI. The EMA starts at the first 20-bar mean. Missing warm-up values and flat RSI are displayed as dashes. The chart shows the last 60 complete buckets available. The latest one-minute close can be newer than the last complete chart interval.

This is an in-memory rolling dashboard. There is no durable history, order book, background notification delivery, tenant storage for preferences or execution price service. Any later order simulator needs its own server-side validation and fixed-precision accounting.

Run npm run check and npx playwright test with ports 3000 and 4000 free. Tests cover normalization, gap handling, indicators, provider failure, replay, socket recovery, responsive interaction and alerts. Browser tests start both built apps in demo mode.
