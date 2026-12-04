# GERAK — "Why did it move?"

GERAK is a research agent that watches Solana tokens, catches sharp moves, and writes a short note on **why it moved** — and every number in that note is sourced from CoinGecko or GeckoTerminal.

GERAK **never trades, never signs, never spends.** It only reads data and writes.

> Data provided by CoinGecko · On-chain data provided by GeckoTerminal

This is a CoinGecko × Superteam **Long Tail** hackathon project, **AI Agents** track. Submission deadline: **15 December 2026, 23:59 UTC (16 Dec 2026, 06:59 WIB)**.

---

## How to run it (no coding needed)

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
2. **Sector rotation** — the coin's CoinGecko category moved the same way by at least 2% (24h).
3. **New pool** — a new pool for that token in the last 48 hours.
4. **Whale-thin liquidity** — no news, sector, or new pool, but the pool is thin (reserve under $80k, top-10 holders ≥45%, or 1h volume over 2× reserve with one-sided flow).
5. **Unknown** — thin data. This is a valid answer, not a failure.

> Honest note: the original spec wrote a 3% category threshold, but the approved v6 design labels BONK "Sector rotation" even though its category only moved −2.1%. So the working default is 2%, changeable in one place (`CAUSE_THRESHOLDS` in `packages/core/src/index.ts`).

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
- **Ask GERAK:** `/search` and `/onchain/search/pools` to resolve a mint from a name or ticker.

Ground rule: every number in a brief must already be in the evidence pack. If insights or news come back empty, the pack says "empty" and the writer may not invent a headline. The template writer is the default. If an optional LLM polish is enabled (`--live` only), a **number guard** checks every number in the draft against the pack; if any number doesn't match, the draft is discarded and the template version is shown instead.

**Free Analyst key for the hackathon:** 500k calls / 500 RPM, for this project only, valid until 31 Dec 2026. Put the key in `.env` (see `.env.example`) and **never commit it**.

> Claim the Analyst key before **12 Dec 2026, 23:59 UTC (13 Dec 2026, 06:59 WIB)** — the form closes on that date.

---


## How Solana is used

GERAK uses Solana on two layers:

- **Layer A (core):** the whole token universe, move triggers, liquidity, new pools and safety flags come from GeckoTerminal onchain endpoints with `network=solana`. Without them, GERAK has nothing to explain.
- **Layer B (demo):** every brief has a **Publish this brief on Solana** button. The server only builds an **unsigned** transaction containing a short SPL Memo, for example:
  ```
  GERAK v1|PIXEL|1h|+18.4%|Medium|<pack hash>
  ```
  The user connects their own wallet (Phantom or any wallet adapter) and signs it themselves. In dry-run, the button only shows the memo content; nothing is sent. No SOL moves to anyone, and the agent never holds a private key.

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

Not yet: Pulse PNG rendering (stub), memo publish via wallet (the button is still static). Live, Map, Ask, Arena and Pulse already render from the API (`/api/briefs`, `/api/map`). First live run 4 Dec 13:39 WIB SUCCEEDED from the laptop (Ping OK, 71 candidates, 2 real briefs: Jesus +2402.2% and QEPE −26.8%; 151 calls, 67.2s).

Afternoon fixes, 4 Dec (after the first live run): (1) insights/news always called — without `coin_id` for unlisted tokens (general 48h feed, filtered by symbol/name mentions), so every citation [n] in a brief always exists in Sources; (2) number formatting: score 1 decimal, USD `$3.95k`/`$2.1M`, prices 4 significant digits, raw values stay in the pack JSON; (3) price cross-check differing by > 2% → confidence Low + "Price check" bullet in the brief; (4) the scan summary explains why only N packs were built (5-brief cap, 10-attempt limit, floor filter, safety skips, errors). 48/48 unit tests (`pnpm test`).

Map logos (4 Dec afternoon): every pack JSON stores `logoUrl` — CoinGecko `image.small` for listed coins (taken from data already fetched during the scan, no new calls), GeckoTerminal token-info `image_url` for unlisted ones. Bubble map v7 (4 Dec afternoon, replaces the treemap): bubbles packed per category pad with a deterministic dependency-free packer (`apps/web/bubble.js`, d ∝ √24h volume, no overlap, auto scale-down when a pad is full); logo inside the bubble (28–78px, following bubble size; letter fallback when the logo is missing or broken — magenta circle in the v6 palette, never a broken image); bubbles under 60px show only the logo + a symbol/% caption below; hover = ring + tooltip (price 4 significant digits, 24h vol, window, label chip); click = open the Live brief. The fixture map already carries `priceUsd` + `label` per tile (PIXEL $0.00412 New pool, BONK $0.000018 Sector rotation — same as their packs; AIXY/xSTOCK are fictional, their prices are examples); live `/api/map` sends both too. 70/70 unit tests (16 new for the packer + pages).

Fixes batch (4 Dec evening): (1) bubble layout — minimum 10px gap between all bubbles, cluster centered in its pad, collision resolution until no overlap; tooltip placed on the side with free space (right/left/top/bottom), never over another bubble's logo or label; (2) Live page loads briefs from `data/packs/` (newest first, LIVE badge + scan time) and the Map is built from the latest scan's candidates grouped by CoinGecko category — fixtures only without `--live` or when no packs exist; (3) Ask answers from live packs or says no live brief exists for that token; (4) writer wording — holder concentration is no longer called thin liquidity ("Holder concentration: top-10 holders 87.1%", "Thin liquidity" only for low reserve or one-sided flow); (5) re-brief rule — a token briefed in the last 60 min is briefed again only if it moved another 20% or more; (6) all terminal output, comments and docs in English. 93/93 unit tests (`pnpm test`).

Live Map fix (4 Dec evening, after the first live Map screenshot): two pads rendered empty and the SINGULARITY caption hung past its pad's edge. Causes: a $20M-volume token was wider than its 261px live pad at every packer scale, a missing volume made `diameterFor` return NaN, and the packer never reserved the caption's width. Fixes: diameters are capped to the pad (and shrink with the scale loop), a missing/invalid volume renders at the minimum diameter, the packer reserves the caption's half-width on the sides, and the page packs first — a group that cannot pack is dropped and the layout reflows without it, so no empty pad is ever drawn. A synthetic live payload (8 groups, 34 tiles) also exposed a second crash: the tooltip's `fmtUsd` threw on a null volume and blanked the whole map — the formatters now return "$0" for a missing value. 100/100 unit tests (`pnpm test`).

Final polish (4 Dec evening, not yet pushed — POCONG reviews first): (1) Map — pads are inset 12px so the largest bubble always clears the pad edge (the AI pad's ALCH no longer crowds SINGULARITY and TAI), the heading is "GERAK MAP", a pad header shows "sector n/a" when CoinGecko has no value (never a bare "COINGECKO CATEGORY"), and the tooltip is scored on its clamped position so it never covers the hovered token's own logo — PIXEL's tooltip moved from "left" (which clamped back over its own logo/label) to "top"; (2) Ask in live mode with no briefs suggests nothing instead of falling back to the fixture symbols; (3) all seven pages fully English, dates/numbers en-US (including the static clock and Pulse card date), and the no-Indonesian test now uses an expanded word list over apps/web + scan/server output. 104/104 unit tests (`pnpm test`). No LLM polish step exists yet — briefs come only from the English template writer.

Round 3 (4 Dec evening, branch `polish-r3`): (1) Arena and Pulse are wired to `/api/briefs` in live mode — Arena rounds come from the latest scan's briefs (movers, cause labels, sector %, cited sources; score in localStorage), Pulse renders the top-5 card from the same briefs; (2) the Landing shows live stats from `/api/health` (tokens scanned, triggers, last scan time) and the About page has no "EXAMPLE DATA" badge; (3) live mode never serves fixtures on any page — with no scan yet every page shows the empty state "No scan yet. Run pnpm scan --live."; (4) the Ask card heading is now "ASK GERAK", the footers now read "GERAK · Long Tail · AI Agents" on every page, the Landing Map card says "Bubble size is 24h volume; color is the % change.", and Ask shows a hint when the chat is empty. The no-Indonesian test is case-insensitive, covers styles.css too, and uses a longer word list. C.7 ("Holder concentration" vs "Thin liquidity") and C.8 (60-min / +20% re-brief) are covered by the existing tests in `live.test.ts` (see "dedup / rebrief" and the top-10 / low-reserve writer tests).

Onchain cap (4 Dec evening, branch `polish-r3`): the "Onchain, unlisted" pad shows only its top 8 tiles by 24h volume; the rest become a "+N more" chip in the pad header. The packer now checks footprints (bubble disk + the caption below it), so a caption can never land on the bubble underneath it — a dense group that cannot fit all its bubbles with readable captions renders its top 8 instead of dropping the pad. 127/127 unit tests (`pnpm test`), typecheck clean.

Pixel headings (4 Dec evening, same unpushed batch): the GERAK logo, page titles, card headings, nav pills and badges use **Silkscreen** (Google Fonts, OFL license), self-hosted as `apps/web/fonts/silkscreen-400.woff2` + `silkscreen-700.woff2` with `fonts/OFL.txt` — no external font CDN. Uppercase, letter-spacing 0.04em. Body text, briefs, numbers and citations stay in Archivo/Inter (a % change inside a page title also stays in Inter). Note: the two `.woff2` files are binary, so a snapshot push cannot carry them — they go up through the GitHub web upload, like the Archivo/Inter fonts in milestone 1.
