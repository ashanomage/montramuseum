# Data and privacy

The museum has no account, no email and no analytics. It reads public token data from Montra's API and the chain, keeps a public catalogue snapshot so the doors open instantly, and keeps the wing indexes on its own server. A wallet is only needed to trade or launch, and it is connected in the visitor's own browser.

## What the site reads

| Source | Used for |
| --- | --- |
| `https://api.montramarkets.xyz` | the top 50 exhibits, token details, stats, candles, buyback data, pool routes and the HYPE price |
| `https://rpc.montramarkets.xyz` | Elysium RPC: balances, pool quotes, transaction simulation and receipts |
| `/api/idx/now`, `/api/idx/series`, `/api/idx/collection`, `/api/idx/intel` | wing index values, chart history, the current placement of exhibits and basket advisor data |
| `/api/img` | the logo proxy for images whose hosts block cross-origin reads |
| `https://api.coingecko.com` | USD prices shown in the optional Wishing Well (Donate) panel |
| `https://rpc.hyperliquid.xyz/evm`, `https://mainnet.base.org` | public RPCs used only by the Donate panel to check the visitor's balance |

All requests are reads. No API key is needed and none is included.

## What is stored

| Place | What | Public |
| --- | --- | --- |
| Browser localStorage | `museum.cart` (basket addresses and weights), `museum.wallet` (the id of the last wallet provider), `museum.launched` (composites launched from this browser: address, name, symbol, time), `museum-wishes` (number of Donate wishes made from this device) | No, stays on the device |
| Browser sessionStorage | `museum.cart` and `museum.shop.hint` for the current visit | No, stays on the device |
| Repository | `public/museum/snapshot.json`: a catalogue of the top 50 with names, descriptions, market caps, burns and links. | Yes |
| House server | `idx.db` (SQLite): index values over time, rebalances, index membership and cached token intel. `public/museum/collection.json`: which token stands in which slot. | No personal data |
| Logo proxy | Nothing on disk. Images are cached in memory for a day. | No |

The snapshot is a convenience so the first visit does not wait for the API. It contains token data only, no wallet addresses and no personal data. It intentionally includes every top 50 token, including NSFW and spam tickers, because the museum shows all of them.

## Wallet, trading and launching

- The museum never holds funds or keys.
- Every transaction is built in the browser and signed in the visitor's own wallet. The museum's server never receives the wallet address or the signature.
- WalletConnect is optional. When it is enabled, the WalletConnect relay is used to pair the visitor's phone wallet. A WalletConnect project ID is a public client-side identifier, read from `public/museum/config.json` (not committed) or `VITE_WC` at build time.
- The Donate (Wishing Well) panel shows public wallet addresses and opens wallet links. The museum does not process the payment and does not see the visitor's balance.

## What is not stored

- No wallet, trade or holding data on the museum's server.
- No account, email or name.
- No IP address or device fingerprint in the app.
- No analytics or tracking script.
- No API key.

The hosting providers may keep standard request logs under their own policies. The app does not write any.

## The logo proxy

`functions/api/img.ts` and `server/vps.mjs` fetch a public image URL, check that it is an image under 3 MB, and return it with CORS open. Some token logos live on hosts that block cross-origin reads, which would leave the walls blank. The proxy caches for a day and stores nothing. It does not include a secret.

## If Montra asks where the data is stored

> The Montra Museum is a static site with a small Node server for its wing indexes, ranking and logo proxy. It reads Montra's public API and Elysium RPC for the top 50 tokens, their details, candles, pools and quotes. There is no account and no analytics. The repository stores a public catalogue snapshot so the doors open instantly; it holds token names, descriptions and market caps, not wallets or user data. The server database holds index values, rebalances and cached token data only. Wallet connections and transactions happen in the visitor's own browser. There are no API keys.
