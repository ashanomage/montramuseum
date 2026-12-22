# The Montra Museum

**Walk through the top 50 tokens on Montra. Fill a trolley. Launch a composite. Every number is live.**

[Live site](https://montramuseum.fun/) &nbsp;·&nbsp; [Source](https://github.com/ashanomage/montramuseum)

![The Montra Museum rotunda](docs/screens/02-rotunda.jpg)

## What it is

The Montra Museum is a walkable 3D museum in the browser showing the top 50 tokens on Montra. Every exhibit has its own wall with live market cap, chart, holders, trades and story. Visitors walk around with a trolley, take tokens off the exhibits, get a score for their basket, and can launch it as a real Montra composite from their own wallet. They can also buy and sell any token at its exhibit.

The museum never holds funds or keys. Every transaction is built in the browser and signed in the visitor's own wallet.

## Release: "Now Open for Shopping" (Composites update)

Built 19 to 23 December 2026. Latest work shipped 22 and 23 December 2026.

### New domain

- The museum moved to its own domain: [https://montramuseum.fun](https://montramuseum.fun). The `www` address redirects to it.
- It runs on its own server with HTTPS. The old address, [https://montramuseum.pages.dev](https://montramuseum.pages.dev), stays online with the same version.
- Added a share image, canonical link and social card tags.

### One-signature launch

- Launching a basket now takes one click and one signature. An 8-token basket used to need about 13 (1 to buy, 11 approvals including reward tokens, 1 to create).
- HYPE in, composite out: a single transaction buys every token, creates the composite, sends the creator their share and returns the HYPE that was not needed.
- All or nothing. If any step fails, the whole transaction is undone and only the network fee is spent.
- How it works: one call to Multicall3, the standard public contract. The Universal Router buys exact amounts, the composite factory is approved for exactly those amounts and creates the composite, the share is transferred to the visitor, and a final balance check reverts everything if the share did not arrive.
- Wallets that support atomic batching (EIP-5792) send the same steps themselves in one signature.
- Known behaviour: through Multicall3, the on-chain "maker" is the Multicall3 contract rather than the visitor. Montra's documentation says the maker has no power over a composite. With a batching wallet the visitor is the maker.

### Trading inside the museum

- Buy and Sell on every exhibit. Shortcut while shopping: `T`.
- Live quotes from Montra's own pools, price impact, minimum received, and a 1%, 3% or 5% slippage limit.
- Buying is always one signature.
- Selling is one signature, except the first sale of each token in an ordinary wallet, which needs 1 or 2 extra approvals. Montra's tokens have no signed-permit function, so this cannot be avoided. The panel says so before you sign.

### New character

- The visitor is now a realistic man in a navy suit, replacing the bronze figure. Both hands hold the trolley.
- Model: Microsoft Rocketbox "Business_Male_02", MIT licence. The licence notice is in `public/shop/LICENSE-rocketbox.txt` and must stay in the repository.
- The walk, idle and pick-up animations were transferred with `scripts/build-shopper.py` (Blender).

### Gameplay and interface

- The game starts with the character already holding the trolley.
- "Exit shop" puts away only the trolley. The character stays.
- Walking is slightly faster.
- Redesigned checkout: allocation bar, weight steppers, basket score with a breakdown, notes, order summary.
- Connect wallet is in the top-right corner and next to the Launch button, and disappears there once connected.
- A new token must be at least 20% bigger than the token it replaces to enter the top 50.
- Phones: the wing name no longer overlaps the controls hint, and the launch result scrolls into view.

### Shipped earlier in the same update (19 to 21 December 2026)

- Every wing is a live index (`$VAULT`, `$FLOOR`, `$AIWING`, `$MEMES`, `$BUILD`, `$HOUSE`), plus `$MUSEUM`, a composite of composites. Values, charts and rebalance marks are shown on boards in the building. These indexes are calculated by the museum. They are not launched tokens; a visitor can launch one.
- Shopping mode: third-person walking, a trolley, grabbing tokens off exhibits, a bottom cart bar.
- Basket score and written advice based on spread, liquidity, wallet clusters, holder rewards, age, correlation and single-token weight. History is shown with its method. Nothing promises a return.
- Reward-paying tokens are flagged automatically, so a composite can collect their rewards.
- The museum re-ranks itself every 30 minutes. Tokens keep their places and the indexes carry on unbroken.
- Wallets: browser wallets, WalletConnect by QR code, and links that open the site in phone wallet apps.
- Performance work: merged trolley geometry, no physics engine, wall textures drawn one at a time.

## The experience

| The doors | The rotunda | The Trading Floor |
| --- | --- | --- |
| ![The doors](docs/screens/01-intro.jpg) | ![The rotunda](docs/screens/02-rotunda.jpg) | ![The Trading Floor](docs/screens/03-trading-floor.jpg) |

| Checkout | Trade at an exhibit | A wing index |
| --- | --- | --- |
| ![Checkout](docs/screens/04-checkout.jpg) | ![Trade panel](docs/screens/05-trade.jpg) | ![Wing index](docs/screens/06-index.jpg) |

| The map | Phone: shopping | Phone: checkout |
| --- | --- | --- |
| ![The map](docs/screens/07-map.jpg) | <img src="docs/screens/08-phone.jpg" width="230" alt="Shopping on a phone"> | <img src="docs/screens/09-phone-checkout.jpg" width="230" alt="Checkout on a phone"> |

All screenshots are live captures from [montramuseum.fun](https://montramuseum.fun).

## Launch film

<p align="center"><img src="docs/screens/preview.gif" width="480" alt="The Montra Museum launch film preview"></p>

<p align="center"><a href="https://github.com/ashanomage/montramuseum/releases/download/v1.0.0/montra-museum-now-open-for-shopping-1080p.mp4">Watch the 65 second launch film, 1080p, MP4 (29 MB)</a></p>

A 65 second launch film was made for X from real captures of the museum. The film files and film source live outside the application folder and are not committed to this repository; the finished film is attached to the GitHub release as a video asset. `scripts/film-shots.mjs` and `scripts/capture-*.mjs` are the tools that filmed the museum.

A full bitrate copy (103 MB) is also attached to the release: [montra-museum-now-open-for-shopping-1080p-full.mp4](https://github.com/ashanomage/montramuseum/releases/download/v1.0.0/montra-museum-now-open-for-shopping-1080p-full.mp4).

## How it works

```
Montra API -----> server/vps.mjs -----> /api/idx/*  (indexes, ranking, advisor data)
                        |
                        +-----> SQLite (index history, rebalances)

Visitor browser -----> static site (React + three.js)
      |
      +-----> Montra API and Elysium RPC (tokens, pools, quotes)
      |
      +-----> visitor's wallet (signs every transaction)
```

1. **Snapshot the catalogue.** `scripts/snapshot.mjs` and `server/vps.mjs` write the top 50 with full details to `public/museum/snapshot.json`, so the doors open instantly even when the API is slow. The page then refreshes market caps and charts from Montra's public API on its own.
2. **Build the building.** `blender/build.py` models the museum and bakes Cycles lightmaps, one per room. It exports `museum.glb`, `layout.json`, `lightmaps.json` and the lightmaps.
3. **Build the shopper.** `scripts/build-shopper.py` builds the visitor from Microsoft Rocketbox "Business_Male_02" and transfers the walk, idle and pick-up animations into `public/shop/gentleman.glb` and `public/shop/moves.glb`.
4. **Run the house server.** `server/vps.mjs` is a small Node server that provides the wing indexes, the 30 minute re-rank, the basket advisor data and the image proxy. Index values are kept in SQLite with rebalance marks. The museum re-ranks itself every 30 minutes: tokens keep their places and the indexes carry on unbroken.
5. **Render it.** React 19, TypeScript and three.js with React Three Fiber draw the building with baked light and a polished floor. Motion drives the interface.
6. **Fill the trolley.** Shopping mode is a third-person walk with a trolley. Tokens are grabbed off exhibits, added to a bottom cart bar and weighed in the checkout, where the basket gets a score and written advice.
7. **Trade and launch.** `src/chain/trade.ts` quotes buys and sells from Montra's own pools. `src/chain/onetap.ts` builds the one-signature launch as one call to Multicall3. Every transaction is built in the browser and signed in the visitor's own wallet.

## Stack

- React 19, TypeScript and Vite
- three.js with React Three Fiber, drei and postprocessing
- Motion
- viem and WalletConnect
- lightweight-charts for the exhibit charts
- Blender for the building, baked lighting and shopper animations
- Node 24 with the built-in `node:sqlite` module for the indexes, ranking and image proxy
- Cloudflare Pages configuration for static hosting (`wrangler.jsonc` and `functions/api/img.ts`)

## Run it locally

```bash
npm install
npm run dev        # http://127.0.0.1:5190
npm run build      # static output in dist
npm run preview    # http://127.0.0.1:5191
```

Refresh the catalogue before a deploy:

```bash
node scripts/snapshot.mjs
```

### Indexes and basket data locally

The live indexes, ranking and basket data come from `server/vps.mjs`. Without it running locally, those parts stay empty. In dev, the browser looks for the house server at `http://127.0.0.1:8799`:

```bash
MUSEUM_WEB=./public MUSEUM_DB=./idx.db PORT=8799 node server/vps.mjs
```

On Windows PowerShell, set the same values with `$env:PORT=8799`, `$env:MUSEUM_WEB="./public"` and `$env:MUSEUM_DB="./idx.db"` before `node server/vps.mjs`. Set `VITE_IDX` to use another address.

### WalletConnect

Copy `public/museum/config.example.json` to `public/museum/config.json` and add your own WalletConnect project ID. You can also set `VITE_WC` at build time. The site still builds without it; the WalletConnect option simply does not appear.

## Deploy

```bash
npm run build
npx wrangler pages deploy dist --project-name montramuseum
```

The repository includes `wrangler.jsonc` and `functions/api/img.ts` for Cloudflare Pages. The live site at [montramuseum.fun](https://montramuseum.fun) runs on its own server with HTTPS, with the Node server (`server/vps.mjs`) behind a reverse proxy for `/api/idx/*` and `/api/img`. The old Cloudflare Pages address, [montramuseum.pages.dev](https://montramuseum.pages.dev), stays online with the same version.

The repository ships the WebP lightmaps, not the large PNGs. `public/museum/config.json` is not committed; provide your own when you build.

## Testing

Tested:

- Launch, buy and sell through the real interface on a fork of the chain, with an ordinary wallet, a batching wallet and a phone-size layout. No page errors.
- Baskets of 11 and 15 tokens (reward tokens included) launched in one transaction, with nothing left behind.
- Launch and buy simulated read-only against the live chain.
- Both live addresses load without console errors.

Not tested yet:

- A launch or trade with real HYPE.

The test and capture tools are included: `scripts/e2e-onesig.mjs`, `scripts/fork-onetap.mjs`, `scripts/fork-trade.mjs`, `scripts/fork-launch.mjs`, `scripts/live-dryrun.mjs`, `scripts/rerank-test.mjs`, `scripts/wc-wallet-test.mjs`, `scripts/film-shots.mjs` and `scripts/capture-*.mjs`.

### Contract addresses used (all public)

| Contract | Address |
| --- | --- |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |
| Universal Router | `0xA13f7611115752DEB2B13813BDDE16A5073e4b45` |
| Composite factory | `0x8263E6DA770ee872c48A57E934Fc633f519205ab` |
| CompositeZapV3 | `0x8D92c4691A737840C7555Fc00FbbB84df5190490` |
| Montra LaunchRouter | `0xc6E9a8E1a99023B67067B8A3605403b8d7B3A157` |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |

## Project structure

```
index.html                page shell and social meta
src/
  App.tsx                 app shell, intro and museum, film capture hooks
  data.ts                 Montra API types and fetches
  store.ts                snapshot, live refresh and state
  cart/                   basket, recipe and the advisor
  chain/                  wallet, one-signature launch, trading and routes
  idx/idx.ts              wing indexes in the browser
  scene/                  building, exhibits, info walls, index boards, player, atmosphere
  shop/ShopMode.tsx       the shopper and trolley
  ui/                     HUD, checkout, launch, trade, map, directory, index panel, wallet, tip
server/
  vps.mjs                 snapshot, re-rank, indexes, advisor data and image proxy
  collection.mjs          wing and museum index math
public/
  museum/                 museum.glb, layout, lightmaps, snapshot
  shop/                   gentleman.glb, moves.glb and the Rocketbox licence
  draco/  fonts/  tex/    glTF decoder, fonts and textures
  share.jpg               social share image
functions/api/img.ts      the Cloudflare Pages logo proxy
blender/build.py          the building and the lightmap bake
blender/tex/              source textures (Poly Haven, CC0)
scripts/                  snapshot, shopper build, film capture and tests
docs/DATA.md              data and privacy
docs/screens/             screenshots and the film preview
NOTICE                    third-party assets and licences
```

## Data and privacy

**No account, no email and no analytics. The museum reads public data from Montra's API and the chain. A wallet is only needed to trade or launch, and it is connected in the visitor's own browser.**

- Token data, pool routes and quotes come from `https://api.montramarkets.xyz`, and chain reads go to Elysium's public RPC at `https://rpc.montramarkets.xyz`.
- The house server (`server/vps.mjs`) keeps the wing indexes, the 30 minute re-rank and the basket advisor data. Its SQLite database holds index values, rebalances and cached token data, not people.
- `public/museum/snapshot.json` is a public catalogue snapshot committed to the repo so the doors open instantly. It holds token names, descriptions, market caps, burns and links, not wallets.
- The snapshot intentionally includes every top 50 token, including NSFW and spam tickers. Hiding them is a product decision, not a filter in the code.
- The logo proxy fetches a public image URL, checks that it is an image under 3 MB, and returns it with CORS open. It caches for a day and stores nothing.
- In the browser, the basket, the last wallet provider, launched composites and Donate wishes are kept in `localStorage` or `sessionStorage` on the visitor's device.
- No API key is needed or included. A WalletConnect project ID is optional and read from `public/museum/config.json`, which is not committed.

Read the full note in [docs/DATA.md](docs/DATA.md).

## Credits

- The building, materials and lightmaps: made for this project with Blender and three.js.
- The visitor character: Microsoft Rocketbox "Business_Male_02", MIT licence, Copyright (c) 2020 Microsoft. The licence notice is in `public/shop/LICENSE-rocketbox.txt`. Walk, idle and pick-up animations were transferred with `scripts/build-shopper.py`.
- The launch film is a release asset for this project.
- Montra branding, token names, logos and descriptions belong to Montra and their owners.
- Fonts: Instrument Serif, Inter and JetBrains Mono, under the SIL OFL.
- Source textures in `blender/tex` are from Poly Haven, CC0. Site textures are included under their original licences.

The code is MIT licensed. The brand assets, textures and token artwork are not; see [NOTICE](NOTICE).

<img src="docs/author.jpg" width="56" height="56" alt="@ash_anomage">

Built by [@ash_anomage](https://x.com/ash_anomage) for Montra.

The Montra Museum is an independent community project and is not an official Montra product unless Montra says so.
