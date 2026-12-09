# GERAK — "Why did it move?"

GERAK is a research agent that watches Solana tokens, catches sharp moves, and writes a short note on **why it moved** — and every number in that note is sourced from CoinGecko or GeckoTerminal.

GERAK **never trades, never signs, never spends.** It only reads data and writes.

> Data provided by CoinGecko · On-chain data provided by GeckoTerminal

This is a CoinGecko × Superteam **Long Tail** hackathon project, **AI Agents** track. Submission deadline: **15 December 2026, 23:59 UTC (16 Dec 2026, 06:59 WIB)**.

- **Demo video (2:47):** https://youtu.be/eFoR_WN5_sQ
- **Live app:** https://gerak-pocong.vercel.app (the live server scans every 15 minutes)
- **Example-data demo (secondary):** https://demo-gerak.43-156-242-233.sslip.io
- **Devnet proof, SPL Memo signed in Phantom:** [Solscan transaction](https://solscan.io/tx/3QnGtycGiv4C4qQLS8VvYKmfzqtx1v4Eoz5gMcH4BMRMTutw8K7WQz335oj1WxHzexXYW8x8DYmVp5ps1858mQdL?cluster=devnet)
- **Second proof, from the live deployed app** (https://gerak-pocong.vercel.app, Phantom on devnet, 9 Dec 2026 11:57 WIB, SUCCESS, finalized): [Solscan transaction](https://solscan.io/tx/4ADvEr1CMgtwp4VZSHUoZsJ18zJDLJm71FwBeyrzUgywqNGtAPEex9fCHXpwbmaULiD3BxMkwjXcVBVHPDTPGoCa?cluster=devnet). Instructions: Compute Budget + Memo Program v2. Memo: `GERAK v1|LIANG|1h|+12.5%|Medium|dc987cd4c248` (44 bytes).

The live app is a static front on Vercel (`vercel.json`). It serves `apps/web` and forwards `/api/*` to the backend on a Tencent VPS (systemd + Caddy, automatic TLS). The CoinGecko key lives only on the VPS.

---

## Run locally (no coding needed)

You only need: Node 20 or newer, pnpm, and a terminal. No API key needed to try it.

1. Clone the repo and enter the folder:
   ```bash
   git clone https://github.com/doydrop/gerak.git
   cd gerak
   ```
2. Install once:
   ```bash
   pnpm install
   ```
3. Run the demo (example data, no API key):
   ```bash
   pnpm demo
   ```
4. Open your browser at **http://127.0.0.1:3000** — the **Landing** opens first, not the dashboard. From there click Live, Map, Arena, Pulse, Ask, or About.

To stop the server: press `Ctrl+C` in the terminal.

### What is "dry-run"?

Dry-run is the safe mode: GERAK only **reads and shows** data. It sends no transactions, connects to no wallet, spends no money. This mode runs by default.

`--live` means GERAK may call the real CoinGecko API (and, if you want, you sign a memo in your own wallet yourself). In milestone 1 `--live` did not exist yet — if you tried it, it refused clearly.

### Other commands

| Command | What it does |
| --- | --- |
| `pnpm demo` | Open Landing + all pages with example data |
| `pnpm dev` | Same as demo (local server, dry-run) |
| `pnpm scan` | One scan cycle — example data, honestly labeled as example |
| `pnpm pulse` | Stub for now — rendering the Daily Pulse PNG card is not done (day-7 plan), but the example top-5 list is already viewable |

---

## What's inside

- **Live** — feed of sharply moving tokens + sourced briefs. Example: PIXEL +18.4% (1h), label New pool. In live mode the feed loads briefs from `data/packs/` (newest first); without `--live` it shows the fixtures, clearly labeled as example data.
- **Map (GERAK Map)** — bubble map by CoinGecko category. Bubble area = 24h volume, color = % change in the trigger window; bubbles are packed inside their category pad (no overlap, 10px minimum gap), logo inside the bubble, hover = tooltip (price, 24h vol, window, label chip), click = open the Live brief. In live mode the map is built from the latest scan's candidates, grouped by CoinGecko category (the rest under "Onchain, unlisted"); empty pads are hidden and the rest fill the space.
- **Arena** — guess why a token moved, before the evidence is revealed. +10 points if right, 0 if wrong. Points are only stored in your browser. No money, no betting. In live mode the rounds come from the latest scan's briefs (movers, cause labels, sector %, cited sources); in demo mode it shows the fixture rounds.
- **Pulse** — Daily Pulse top-5 card (1200×675). GERAK never posts this card. You download/copy and paste it yourself if you want. In live mode the five rows come from the latest scan's briefs; in demo mode it shows the fixture card.
- **Ask** — ask "why did BONK drop?" and get an answer from the evidence pack, with citations. In live mode it answers from the live packs, or says so when no live brief exists for that token.
- **Landing** — live stats from `/api/health` (tokens scanned, triggers, last scan time). In demo mode it shows the fixture counts, honestly labeled.
- **About** — why this is a research agent, not a trading bot.

Every page reads **the same evidence pack**. The numbers in the brief, the Map, the Arena, and the Pulse are the same numbers — not different data paths.

### Cause labels (computed by rules, not guessed by AI)

The rules are checked in order; the first match wins:

1. **News** — a Coin Insight or news item for that coin in the last 48 hours.
2. **Sector rotation** — the coin's CoinGecko category moved the same way by at least 3% (24h).
3. **New pool** — a new pool for that token in the last 48 hours.
4. **Whale-thin liquidity** — no news, sector, or new pool, but the pool is thin (reserve under $80k, top-10 holders ≥45%, or 1h volume over 2× reserve with one-sided flow).
5. **Unknown** — thin data. This is a valid answer, not a failure.

> Spec §7 sets the category threshold at 3%. BONK's category (Solana Meme, −2.1%) is below it, so BONK is Unknown. Changeable in one place (`CAUSE_THRESHOLDS` in `packages/core/src/index.ts`).

### Confidence (also computed, not guessed)

- **High** — news/insight in 48h AND (category same direction ≥ threshold OR a new pool ≥ $30k).
- **Medium** — only onchain data (volume + buy/sell flow, or a same-direction category, or a new pool).
- **Low** — only price + liquidity. The brief opens with "Limited supporting data."

---

## How CoinGecko is used

All GERAK data comes from the CoinGecko API and GeckoTerminal (onchain). Analyst/Pro base URL: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`.

Endpoints used (or planned) in the pipeline:

- **Find candidates:** `/onchain/networks/solana/trending_pools`, `/onchain/networks/solana/new_pools`, `/coins/top_gainers_losers` (Analyst), then confirm the Solana platform via `/coins/{id}`.
- **Build the evidence pack:** `/onchain/networks/solana/tokens/{address}`, `.../tokens/{address}/info`, `.../tokens/{address}/pools`, `/coins/categories`, `/coins/{id}`, `/insights` (Coin Insights, Analyst), `/news` (Analyst), `/onchain/simple/networks/solana/token_price/{addresses}`.
- **Ask GERAK:** no search endpoint is called. Ask answers from the live packs via `/api/briefs` (or the fixtures in demo mode) — it matches a symbol or a mint against the packs that already exist.

Ground rule: every number in a brief must already be in the evidence pack. If insights or news come back empty, the pack says "empty" and the writer may not invent a headline. Briefs come only from the English template writer — there is no LLM polish step. A **number guard** (`numberGuard` in `@gerak/core`, covered by tests) checks every number in a draft against the pack, so an invented figure is caught.

**Free Analyst key for the hackathon:** 500k calls / 500 RPM, for this project only, valid until 31 Dec 2026. Put the key in `.env` (see `.env.example`) and **never commit it**.

> Claim the Analyst key before **12 Dec 2026, 23:59 UTC (13 Dec 2026, 06:59 WIB)** — the form closes on that date.

---


## How Solana is used

GERAK uses Solana on two layers:

- **Layer A (core):** the whole token universe, move triggers, liquidity, new pools and safety flags come from GeckoTerminal onchain endpoints with `network=solana`. Without them, GERAK has nothing to explain.
- **Layer B (publish):** every brief has a **Publish this brief on Solana** button. It works like this, and only like this:
  1. The browser asks `GET /api/memo/:symbol` for the memo — `memoFingerprint(pack)`, capped at 120 UTF-8 bytes by dropping whole fields. Example:
     ```
     GERAK v1|PIXEL|1h|+18.4%|Medium|<pack hash>
     ```
  2. The browser shows a preview panel with the exact memo text and the line "GERAK builds one instruction, an SPL Memo. Phantom may add its own Compute Budget fee instruction. No transfer, no token approval."
  3. In live mode the panel offers "Connect wallet & sign". The browser fetches a fresh blockhash from `GET /api/solana/blockhash` (the server proxies the RPC — the browser never calls it directly), then builds a legacy Transaction in the browser with one instruction, an SPL Memo (the Memo program, the wallet as the only signer, `isSigner: true, isWritable: false`, the memo as UTF-8 data). Phantom may add its own Compute Budget fee instruction. The user signs it in their own wallet (Phantom, or any wallet at `window.solana`). The signature and a Solscan link are shown.
  4. In demo mode the button reads "Preview memo" and only shows the preview panel — it never connects a wallet.
  The server never signs and holds no key. No SOL moves to anyone. Tested end to end with a real Phantom wallet on Solana devnet. [Devnet proof on Solscan](https://solscan.io/tx/3QnGtycGiv4C4qQLS8VvYKmfzqtx1v4Eoz5gMcH4BMRMTutw8K7WQz335oj1WxHzexXYW8x8DYmVp5ps1858mQdL?cluster=devnet). A second run through the live deployed app (https://gerak-pocong.vercel.app, Phantom on devnet, 9 Dec 2026 11:57 WIB) was SUCCESS and finalized: [Solscan transaction](https://solscan.io/tx/4ADvEr1CMgtwp4VZSHUoZsJ18zJDLJm71FwBeyrzUgywqNGtAPEex9fCHXpwbmaULiD3BxMkwjXcVBVHPDTPGoCa?cluster=devnet).

No swaps, no Jupiter, no payments of any kind in this project.

---

## Repo structure

```
gerak/
  README.md
  .env.example            # example only, no real values
  .gitignore              # .env, data/, node_modules, dist
  apps/
    api/                  # Node server: serves the dashboard + /api/*
      src/server.ts       #   static apps/web + /api/health, /api/briefs, /api/packs, /api/pulse, /api/map
      src/scan.ts         #   pnpm scan (dry-run, fixture)
      src/pulse.ts        #   pnpm pulse (stub, day 7)
      src/packs.ts        #   live briefs from data/packs/
    web/                  # dashboard app-v6, copied verbatim (HTML/CSS/font)
  packages/
    core/                 # EvidencePack types, labels, confidence, template writer, number guard
      src/index.ts
      src/live.ts         #   live scanner + pack builder
      src/livemap.ts      #   live map groups (pure)
  fixtures/               # example packs: pixel, bonk, orbit + pulse-top5 + map
```

## Demo 2:30 (for the judges)

`pnpm demo` → open http://127.0.0.1:3000 → Landing → Live (open the PIXEL brief: trigger, new pool, category not moving, empty insights, citations) → Ask ("why did BONK drop?") → Map + Pulse (download/copy, GERAK never posts) → Arena (lock your guess first, then the evidence opens) → Publish button (unsigned memo, dry-run).

---

## Milestone 1 status (4 Dec 2026)

Done: repo scaffold, dashboard app-v6 verbatim, server + fixture API, core (label/confidence/template writer/number guard), fixtures PIXEL/BONK/ORBIT + Pulse top-5 + Map, `pnpm demo`/`scan` work, this README.

## Milestone 2 status (4 Dec 2026)

Done: CoinGecko client (`packages/core/src/coingecko.ts` — header `x-cg-pro-api-key`, 15s timeout, 429 retry honoring `Retry-After`, key never in logs/errors) + live scanner (`packages/core/src/live.ts` — trending pools 1h/6h/24h, new pools, top gainers/losers + Solana check via `/coins/{id}`; floors reserve ≥ $30k / vol h24 ≥ $20k, skip honeypot/NSFW, dedup 60 min unless it moves again ≥ 20%, max 5 briefs/poll, priority |1h| → |6h| → |24h|) + evidence pack 2a–2i (`data/packs/{mint}-{iso}.json`, `sources[]` records every HTTP call, empty insights/news recorded as "empty", never invented) + server `--live` mode (one scan at startup, `POST /api/scan` to re-run; if the scan fails, the live feed is empty — never falls back to fixtures) + 32 unit tests (`pnpm test`).

How to go live (needs the Analyst key in the laptop's `.env`, `COINGECKO_API_KEY`, `.env` already in `.gitignore` — never commit it, never paste it in chat):

```bash
pnpm scan --live            # one live scan cycle, briefs printed + packs saved to data/packs/
pnpm scan --live --mint <mint-address>   # "Explain this mint" — size rules skipped, honeypots still skipped
pnpm dev --live             # dashboard + API serve live briefs (not fixtures)
```

Without `--live`, everything stays dry-run fixture like milestone 1. Without a key, `--live` fails closed (exit 2, clear message). Signing stays dry-run — the server never signs; the user signs the memo in their own wallet (day 6).

Env vars (see `.env.example`): `GERAK_POLL_MS` (re-scan interval in ms, default 300000, 0 = off; the public server sets 900000, every 15 minutes), `GERAK_SCAN_TOKEN` (required in the `x-scan-token` header for `POST /api/scan`; unset = closed), `HOST` (bind address, default 127.0.0.1), `SOLANA_RPC_URL` (default `https://api.mainnet-beta.solana.com`), `SOLANA_CLUSTER` (`mainnet-beta` or `devnet`).

Not yet: nothing on the pages is a stub any more. Live, Map, Ask, Arena and Pulse already render from the API (`/api/briefs`, `/api/map`). First live run 4 Dec 13:39 WIB SUCCEEDED from the laptop (Ping OK, 71 candidates, 2 real briefs: Jesus +2402.2% and QEPE −26.8%; 151 calls, 67.2s).

Afternoon fixes, 4 Dec (after the first live run): (1) insights/news always called — without `coin_id` for unlisted tokens (general 48h feed, filtered by symbol/name mentions), so every citation [n] in a brief always exists in Sources; (2) number formatting: score 1 decimal, USD `$3.95k`/`$2.1M`, prices 4 significant digits, raw values stay in the pack JSON; (3) price cross-check differing by > 2% → confidence Low + "Price check" bullet in the brief; (4) the scan summary explains why only N packs were built (5-brief cap, 10-attempt limit, floor filter, safety skips, errors). 48/48 unit tests (`pnpm test`).

Map logos (4 Dec afternoon): every pack JSON stores `logoUrl` — CoinGecko `image.small` for listed coins (taken from data already fetched during the scan, no new calls), GeckoTerminal token-info `image_url` for unlisted ones. Bubble map v7 (4 Dec afternoon, replaces the treemap): bubbles packed per category pad with a deterministic dependency-free packer (`apps/web/bubble.js`, d ∝ √24h volume, no overlap, auto scale-down when a pad is full); logo inside the bubble (28–78px, following bubble size; letter fallback when the logo is missing or broken — magenta circle in the v6 palette, never a broken image); bubbles under 60px show only the logo + a symbol/% caption below; hover = ring + tooltip (price 4 significant digits, 24h vol, window, label chip); click = open the Live brief. The fixture map already carries `priceUsd` + `label` per tile (PIXEL $0.00412 New pool, BONK $0.000018 Unknown — its category is below the 3% sector bar; AIXY/xSTOCK are fictional, their prices are examples); live `/api/map` sends both too. 70/70 unit tests (16 new for the packer + pages).

Fixes batch (4 Dec evening): (1) bubble layout — minimum 10px gap between all bubbles, cluster centered in its pad, collision resolution until no overlap; tooltip placed on the side with free space (right/left/top/bottom), never over another bubble's logo or label; (2) Live page loads briefs from `data/packs/` (newest first, LIVE badge + scan time) and the Map is built from the latest scan's candidates grouped by CoinGecko category — fixtures only without `--live` or when no packs exist; (3) Ask answers from live packs or says no live brief exists for that token; (4) writer wording — holder concentration is no longer called thin liquidity ("Holder concentration: top-10 holders 87.1%", "Thin liquidity" only for low reserve or one-sided flow); (5) re-brief rule — a token briefed in the last 60 min is briefed again only if it moved another 20% or more; (6) all terminal output, comments and docs in English. 93/93 unit tests (`pnpm test`).

Live Map fix (4 Dec evening, after the first live Map screenshot): two pads rendered empty and the SINGULARITY caption hung past its pad's edge. Causes: a $20M-volume token was wider than its 261px live pad at every packer scale, a missing volume made `diameterFor` return NaN, and the packer never reserved the caption's width. Fixes: diameters are capped to the pad (and shrink with the scale loop), a missing/invalid volume renders at the minimum diameter, the packer reserves the caption's half-width on the sides, and the page packs first — a group that cannot pack is dropped and the layout reflows without it, so no empty pad is ever drawn. A synthetic live payload (8 groups, 34 tiles) also exposed a second crash: the tooltip's `fmtUsd` threw on a null volume and blanked the whole map — the formatters now return "$0" for a missing value. 100/100 unit tests (`pnpm test`).

Final polish (4 Dec evening): (1) Map — pads are inset 12px so the largest bubble always clears the pad edge (the AI pad's ALCH no longer crowds SINGULARITY and TAI), the heading is "GERAK MAP", a pad header shows "sector n/a" when CoinGecko has no value (never a bare "COINGECKO CATEGORY"), and the tooltip is scored on its clamped position so it never covers the hovered token's own logo — PIXEL's tooltip moved from "left" (which clamped back over its own logo/label) to "top"; (2) Ask in live mode with no briefs suggests nothing instead of falling back to the fixture symbols; (3) all seven pages fully English, dates/numbers en-US (including the static clock and Pulse card date), and the no-Indonesian test now uses an expanded word list over apps/web + scan/server output. 104/104 unit tests (`pnpm test`). No LLM polish step exists — briefs come only from the English template writer.

Round 3 (4 Dec evening, branch `polish-r3`): (1) Arena and Pulse are wired to `/api/briefs` in live mode — Arena rounds come from the latest scan's briefs (movers, cause labels, sector %, cited sources; score in localStorage), Pulse renders the top-5 card from the same briefs; (2) the Landing shows live stats from `/api/health` (tokens scanned, triggers, last scan time) and the About page has no "EXAMPLE DATA" badge; (3) live mode never serves fixtures on any page — with no scan yet every page shows the empty state "No scan yet. Run pnpm scan --live."; (4) the Ask card heading is now "ASK GERAK", the footers now read "GERAK · Long Tail · AI Agents" on every page, the Landing Map card says "Bubble size is 24h volume; color is the % change.", and Ask shows a hint when the chat is empty. The no-Indonesian test is case-insensitive, covers styles.css too, and uses a longer word list. C.7 ("Holder concentration" vs "Thin liquidity") and C.8 (60-min / +20% re-brief) are covered by the existing tests in `live.test.ts` (see "dedup / rebrief" and the top-10 / low-reserve writer tests).

Onchain cap (4 Dec evening, branch `polish-r3`): the "Onchain, unlisted" pad shows only its top 8 tiles by 24h volume; the rest become a "+N more" chip in the pad header. The packer now checks footprints (bubble disk + the caption below it), so a caption can never land on the bubble underneath it — a dense group that cannot fit all its bubbles with readable captions renders its top 8 instead of dropping the pad. 127/127 unit tests (`pnpm test`), typecheck clean.

Pixel headings (4 Dec evening, same batch): the GERAK logo, page titles, card headings, nav pills and badges use **Silkscreen** (Google Fonts, OFL license), self-hosted as `apps/web/fonts/silkscreen-400.woff2` + `silkscreen-700.woff2` with `fonts/OFL.txt` — no external font CDN. Uppercase, letter-spacing 0.04em. Body text, briefs, numbers and citations stay in Archivo/Inter (a % change inside a page title also stays in Inter). Note: the two `.woff2` files are binary, so a snapshot push cannot carry them — they go up through the GitHub web upload, like the Archivo/Inter fonts in milestone 1.

Pre-submission fixes + memo publish (9 Dec, branch `polish-r3`): (1) the Sector rotation threshold is now 3% (spec §7) — BONK's category (−2.1%) is below it, so BONK is Unknown in its fixture, its Map tile, its Pulse row and the tests; (2) the server: a malformed URL is a 400 (the server keeps running), a path traversal or a directory request is a 404, the `--live` server listens first and scans in the background (so `/api/health` answers immediately), a poller re-scans on a timer (`GERAK_POLL_MS`, default 300000, 0 = off, never overlapping; the public server runs every 15 minutes), `POST /api/scan` needs `GERAK_SCAN_TOKEN` in the `x-scan-token` header (403 without it), and the bind address comes from `HOST` (default 127.0.0.1); (3) the HTTP handler is extracted to `apps/api/src/app.ts` so tests can call it directly; (4) Pulse's Download PNG / Copy image / Copy caption now work — the 1200×675 card is drawn on a canvas from the page's own rows, with a plain-English error if the clipboard is blocked; (5) Arena in demo mode plays the same rounds from the fixture briefs (labeled "fixture sample") and shows the real local score — the fake POCONG / Guest / Demo leaderboard is gone; (6) the footers link CoinGecko (`coingecko.com/en/api?utm_source=gerak`) and GeckoTerminal (`geckoterminal.com/?utm_source=gerak`); (7) the Map tooltip chip never wraps (`.tip .chip { white-space: nowrap }`); (8) every page has an inline SVG data-URI favicon (no more `/favicon.ico` 404); (9) the demo clock and the Pulse card date show the current WIB time, not a frozen date; (10) SPL Memo publish is real: `GET /api/memo/:symbol` returns the memo (`memoFingerprint(pack)`, capped at 120 UTF-8 bytes by dropping whole fields) + the Memo program id + the byte count, `GET /api/solana/blockhash` proxies `getLatestBlockhash` (cluster from `SOLANA_CLUSTER`), and the Live page builds a legacy Transaction in the browser (vendored `@solana/web3.js` 1.98.4 in `apps/web/vendor/`, one instruction, an SPL Memo, the wallet as the only signer; Phantom may add its own Compute Budget fee instruction) and the user signs it in their own wallet — demo mode only previews the memo and never connects a wallet. Tested end to end with a real Phantom wallet on Solana devnet. 141/141 unit tests (`pnpm test`), typecheck clean.
