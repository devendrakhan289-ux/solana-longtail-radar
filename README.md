# Solana Long-Tail Radar

**The interesting part of Solana's market lives past rank #100. This radar scores it — openly.**

A static, CoinGecko-powered dashboard that surfaces Solana-ecosystem tokens ranked beyond #100 by market cap, scores each one with a fully transparent momentum model, and attaches plain-language risk flags with the exact rules that produced them. It also turns the same data into a short, computed "data story" — the kind of insight a reader can share.

Built for the **Long Tail hackathon** (CoinGecko API × Superteam), *Analytics, Data & Media* track. Everything here was built new in December 2026, during the hackathon build window (from 1 Dec onwards).

![Leaderboard screenshot](assets/screenshot-leaderboard.png)
![Data story screenshot](assets/screenshot-story.png)
![Token detail screenshot](assets/screenshot-detail.png)
<!-- Screenshots: capture the three views above from the running site and save them into assets/ with these filenames before submitting (see "Screenshots" below). -->

## What it does

- **Long-tail leaderboard** — Solana-ecosystem tokens with a global market-cap rank beyond #100, sortable by momentum, 24h/7d change, volume and market cap, with text filtering and a "hide flagged tokens" toggle.
- **Transparent momentum score (0–100)** — `100 × (0.45 × 24h momentum + 0.30 × 7d momentum + 0.25 × turnover)`, where 24h momentum maps −30%…+30% to 0…1, 7d momentum maps −50%…+50% to 0…1, and turnover is 24h volume ÷ market cap capped at 50%. Clicking any token shows its three components — no black box.
- **Risk flags with published rules** — Thin liquidity (24h volume < $50k), Low turnover (volume < 2% of market cap), Extreme 24h volatility (|24h move| ≥ 40%), Micro cap (market cap < $1M).
- **Trending & newcomers** — CoinGecko's trending searches, plus the highest-momentum long-tail names.
- **Category rotation** — 24h market-cap change across the narratives CoinGecko tracks (Solana meme coins, AI, DePIN, gaming, RWA, liquid staking, DeFi…).
- **Onchain Radar** — Solana's trending DEX pools from the **CoinGecko Onchain API**: pool name, base token, DEX, base-token price, 24h change, 24h volume and liquidity (reserve) — actual on-chain trading activity, not just listings data.
- **Data story** — a short narrative computed from the live dataset every load (the tail's share of ecosystem volume, median tail vs. top-100 moves, what share of the tail trips a risk rule, clean-momentum breakouts, the hottest/coldest narrative), with a category chart.

## How CoinGecko API is used

CoinGecko data is the product's only data source and drives every number on the page:

| Endpoint | Used for |
|---|---|
| `GET /coins/markets?category=solana-ecosystem&price_change_percentage=24h,7d` | The leaderboard dataset: price, market cap, global rank, volume, 24h/7d change for ~500 Solana-ecosystem tokens |
| `GET /search/trending` | The trending list |
| `GET /coins/categories` | Category rotation (market cap, 24h market-cap change, volume per category) |
| `GET /global` | The market-overview strip (total market cap, 24h change, BTC dominance) |
| `GET /onchain/networks/solana/trending_pools` (CoinGecko **Onchain** API) | The Onchain Radar section: Solana's trending DEX pools — pool, base token, DEX, base-token price, 24h change, 24h volume, liquidity (reserve) |

The browser calls the public API directly (no key needed), caches responses in `localStorage` for 10 minutes, and — if the API is unreachable or rate-limited — falls back to `data/snapshot.json`, a snapshot generated from the same endpoints by `scripts/fetch-snapshot.mjs` and labelled as snapshot data in the UI. The Onchain section works the same way: the browser tries the keyless public Onchain endpoint and otherwise renders the onchain section bundled in the snapshot. CoinGecko is attributed in the header status line, in every section, and in the footer, per CoinGecko's attribution guide.

The Onchain part of the snapshot is generated with an Analyst trial key (see `.env.example`): `scripts/fetch-snapshot.mjs` reads the key from the `COINGECKO_API_KEY` environment variable or from a gitignored `.key.local` file in the project root, and sends it to the public API host as the `x-cg-demo-api-key` header for the Onchain calls (the classic market endpoints are public and fetched anonymously). **No key is ever committed, and the browser never holds one** — the key is used only by the snapshot script, at generation time.

## How Solana is used

Solana is the product's entire subject and dataset: every token analysed is part of the **Solana ecosystem** as catalogued by CoinGecko (the `solana-ecosystem` category — tokens issued on or native to Solana), and the rotation view tracks Solana-centric categories (Solana meme coins, Solana ecosystem, plus the narratives Solana capital rotates through). The Onchain Radar section goes one level deeper: it shows **actual Solana on-chain data** — the network's trending DEX pools, with prices, volumes and liquidity as traded on-chain — served by the CoinGecko Onchain API for the `solana` network. The radar exists specifically to serve Solana traders and researchers who follow the chain's long tail, where most of Solana's speculative activity happens.

## Run it

No build step, no backend, no dependencies.

```bash
# Option A: just open it (snapshot fallback will render)
open index.html            # macOS; or double-click the file

# Option B: serve it locally (recommended — enables live API + snapshot fetch)
npx serve .                # or: python3 -m http.server 8000
# then visit http://localhost:3000 (serve) or http://localhost:8000
```

Deploy anywhere static: GitHub Pages, Netlify, Vercel, IPFS. For GitHub Pages: push the repo, enable Pages on the default branch root — done.

### Regenerate the offline snapshot

```bash
node scripts/fetch-snapshot.mjs                        # public API, no key (Onchain section stays empty)
COINGECKO_API_KEY=<your key> node scripts/fetch-snapshot.mjs   # with a key (or a gitignored .key.local file)
```

Writes `data/snapshot.json` (markets, categories, trending, global, and — with a key — the Onchain trending-pools section), keeping only the fields the dashboard uses.

## Project layout

```
index.html              The page (all sections)
css/style.css           Styling (dark, responsive, no framework)
js/scoring.js           Momentum score + risk flags — pure functions, shared by page and tests
js/app.js               Data loading (cache → live API → snapshot), rendering, data story
data/snapshot.json      Real CoinGecko snapshot (offline fallback), generated by the script
scripts/fetch-snapshot.mjs   Snapshot generator (Node 18+)
.env.example            Documents the optional COINGECKO_API_KEY (no real keys, ever)
REQUIREMENTS.md         The track's hard requirements, as verified from the listing
SUBMISSION.md           Draft copy for the Earn submission form
```

## Screenshots

Before submitting, capture 2–4 screenshots of the running site (leaderboard, data story, token detail) into `assets/` using the filenames referenced at the top of this README, and record a demo video of up to 3 minutes (walkthrough: leaderboard → token detail → data story → category rotation).

## Disclaimer

Market data is CoinGecko's; scores and flags are this project's own calculations and are shown with their formulas so anyone can disagree with them productively. Nothing here is financial advice — long-tail tokens are risky by definition, and the flags exist to show why.
