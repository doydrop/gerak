# Endpoint verification — GERAK milestone 2

Checked against the official CoinGecko API reference
(https://docs.coingecko.com/reference/endpoint-overview and the per-endpoint
pages) on **4 Dec 2026**. Anything marked "not rendered" below means the
docs page's fetched text did not include its Query Parameters section — the
parameter is used per the project spec / GeckoTerminal convention, and the
first live run is the real proof (a 400 surfaces in the scan log with the
endpoint name only, never the key).

## Verified — use as coded

| # | Item | Finding |
|---|---|---|
| 1 | `GET /onchain/simple/networks/{network}/token_price/{addresses}` `include_*` | Only six flags exist: `include_market_cap`, `mcap_fdv_fallback`, `include_24hr_vol`, `include_24hr_price_change`, `include_total_reserve_in_usd`, `include_inactive_source`. **No other `include_*` flags.** Code uses only `include_24hr_price_change=true`. Response includes `last_trade_timestamp` keyed by address. |
| 2 | `last_trade_timestamp` units | **Unix seconds** (10-digit). Token-data example: `"1790730160"`; token-price example: `"1779882383"`. Code treats it as seconds. |
| 3 | `GET /insights` (Coin Insights) | **Only endpoint** — no separate "AI insights" endpoint exists. Params: `page` (1–20), `per_page` (1–20, default 10), `coin_id`, `from`/`to` (`YYYY-MM-DD`). Fields: `title`, `description`, `related_coin_ids`, `posted_at`. Code uses `coin_id` + `per_page=20` + 48h `from`/`to` when the token has a coin id, and filters by `posted_at` in code; for unlisted tokens it calls the general 48h feed without `coin_id` and filters by a symbol/name mention in the title (see row 18). |
| 4 | `GET /news` | Params: `page`, `per_page` (1–20), `coin_id`, `language` (`en` default; `id` available), `type` (`all`/`news`/`guides`; `guides` only with `coin_id`). Fields: `title`, `url`, `source_name`, `posted_at`, `related_coin_ids`. Code uses `coin_id` + `type=news` + `per_page=20` + `language=en` when the token has a coin id, otherwise the general feed without `coin_id`, filtered by a symbol/name mention in the title (see row 18). |
| 5 | `GET /search` | **Single query param: `query` (required).** No platform/chain filter. Response groups: `coins` (id, name, api_symbol, symbol, market_cap_rank), `rwas`, `exchanges`, `icos`, `categories`, `nfts`. **Not called by the current build** — the scanner gets mints from the trending pools / new pools / top-gainers responses and confirms the Solana platform by calling `/coins/{id}` and checking `platforms`, never trusting a look-alike ticker. Kept on record for a future mint-resolution path. |
| 6 | `GET /coins/top_gainers_losers` | Params: `vs_currency` (required), `duration` (`1h`/`24h`/`7d`/`14d`/`30d`/`60d`/`1y`, default `24h`), `price_change_percentage` (valid: `1h`, `24h`, `7d`, `14d`, `30d`, `60d`, `200d`, `1y` — **no `6h`**), `top_coins` (`300`/`500`/`1000`/`all`, default `1000`). Only coins with 24h volume ≥ $50,000; top 30 gainers + top 30 losers. Response fields: `usd`, `usd_24h_vol`, `usd_24h_change`, `usd_1h_change`, `usd_7d_change`, … Consequence: a **6h trigger can never come from a top-gainers candidate** (only `1h`/`24h` changes exist) — code handles a missing `h6`. |
| 7 | `GET /coins/categories` | Param `order` (default `market_cap_desc`; includes `market_cap_change_24h_desc`). Response: `id`, `name`, `market_cap`, `market_cap_change_24h`, … Docs note: **CoinGecko categories are different from GeckoTerminal categories** — code never merges them. The live scanner fetches this endpoint **once per scan** (in try/catch — a failure just means no sector % values) to fill the map's sector % (name → `market_cap_change_24h`). |
| 8 | `GET /coins/{id}` | `platforms` object (platform id → contract address) and `detail_platforms` (with `contract_address`) confirmed; `categories` array confirmed. Code keeps a coin only if `platforms`/`detail_platforms` contains `solana` (or id is `solana`). Minimal call uses `localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`. |
| 9 | Token data `GET /onchain/networks/solana/tokens/{address}` | Response fields confirmed: `price_usd`, `fdv_usd`, `total_reserve_in_usd`, `volume_usd.h24`, `market_cap_usd`, `coingecko_coin_id`, `launchpad_details`, `last_trade_timestamp`, `relationships.top_pools`. With `include=top_pools`, the `included` pools carry `price_change_percentage` (`m5`/`m15`/`m30`/`h1`/`h6`/`h24`), `transactions` (buys/sells per window), `volume_usd`, `reserve_in_usd`, `pool_created_at`, `address`, `name`. Code uses `include=top_pools`. |
| 10 | Token info `GET /onchain/networks/solana/tokens/{address}/info` | Fields confirmed: `gt_score` (number), `gt_verified`, `categories`, `gt_category_ids`, holder `count` + `distribution_percentage` with **Solana keys `top_10`/`11_20`/`21_40`/`rest`** (strings), `mint_authority`, `freeze_authority`, `is_honeypot` (**boolean or `'unknown'`** — skip only when `true`), `is_nsfw` (boolean), `developer_holding_percentage` (string %). `mint_authority` shows `"no"` when revoked; code treats `"no"`/null as revoked and any other non-empty value as live. Holders data is Beta. |
| 11 | Trending pools response shape | Example confirms pool fields: `price_change_percentage` (`m5`/`m15`/`m30`/`h1`/`h6`/`h24`), `transactions`, `volume_usd`, `reserve_in_usd`, `pool_created_at`, `fdv_usd`, `market_cap_usd`; relationships `base_token`/`quote_token`/`dex`; `included` tokens carry `coingecko_coin_id`. |
| 12 | SPL Memo publish (as built, 9 Dec) | The memo is `memoFingerprint(pack)` — `GERAK v1\|SYMBOL\|WINDOW\|PCT\|CONFIDENCE\|HASH` (~45 bytes) — served by `GET /api/memo/:symbol` with the Memo program id and the byte count. A hard cap of **120 UTF-8 bytes** is enforced by `capMemo` (drop whole fields, never cut mid-field). The browser fetches a fresh blockhash from `GET /api/solana/blockhash`, which proxies `getLatestBlockhash` to `SOLANA_RPC_URL` (cluster from `SOLANA_CLUSTER`); the browser never calls the RPC directly. The browser builds a legacy Transaction with **exactly one instruction** (SPL Memo program `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, the wallet as the only signer, `isWritable: false`, the memo as UTF-8 data) using a vendored ESM build of `@solana/web3.js` 1.98.4, and the user signs it in their own wallet (`window.phantom?.solana`, fallback `window.solana`). The server never signs and holds no key. The transaction shape is verified by a test that parses the serialized message back with `@solana/web3.js` (1 instruction, Memo program, no System/Token program, data round-trips). The Memo program itself imposes **no length limit**; the binding constraint is the **1,232-byte transaction packet** (Solana docs, "Transactions"). **Memo-only wallet acceptance is NOT proven live yet** — POCONG will test it with a separate empty wallet. |

## Not rendered in fetched docs text — used per spec, first live run confirms

| # | Item | Status |
|---|---|---|
| 13 | Trending pools `duration` (`5m`/`1h`/`6h`/`24h`) + `include=base_token,quote_token,dex` | Docs page text did not render its Query Parameters section. Used per spec §6 step 1a. A bad value returns 400 and surfaces in the scan log as endpoint + status only. |
| 14 | `GET /onchain/search/pools` query param | Docs page text did not render its Query Parameters section. Not called by the current build — Ask answers from the live packs via `/api/briefs` (or the fixtures in demo mode), so no search endpoint is used. Kept on record for a future mint-resolution path. |
| 18 | `GET /insights` + `GET /news` WITHOUT `coin_id` (general 48h feed, unlisted tokens) | Docs list `coin_id` as a param but do not mark it required. Since 4 Dec 2026 the pack calls both endpoints without `coin_id` for unlisted tokens and filters by a word-boundary symbol/name mention in the title. **PROVEN live 4 Dec 2026 14:07 WIB** (Jesus pack, 2nd live run of the day): `GET /insights?per_page=20&from=2026-12-02&to=2026-12-04` and `GET /news?type=news&per_page=20&language=en` both returned 200 and appear as Sources [4][5]; confirmed again 14:20 WIB (Jesus + QRL packs). Coin-scoped calls also work (`coin_id=pois`, empty in range, Sources [5][6] on the Pois pack). |

## Deliberately NOT used in milestone 2

| # | Item | Reason |
|---|---|---|
| 15 | `/onchain/pools/megafilter` + `/coins/megafilter` | Filter parameter names were **not verified** from the docs. Skipped on purpose — trending pools + new pools + top gainers cover the MVP universe. Revisit only after reading https://docs.coingecko.com/reference/pool-megafilter. |
| 16 | `asset_platform_id` for `/coins/megafilter` | Not needed while megafilter is unused. For reference, `solana` is confirmed as the network id in the token-info supported-networks table and as the key in `platforms`. |
| 17 | Top-gainers Solana share | Cannot be verified without a live call. The scanner logs `top_gainers_losers: X/Y solana` on every live run and leans on trending pools as the primary source. |

## Auth

Base URL (Analyst/Pro key): `https://pro-api.coingecko.com/api/v3`,
header `x-cg-pro-api-key`. The key is read from `COINGECKO_API_KEY` in the
environment (`.env`, gitignored) and **never appears in logs, errors, or
committed files** — error messages carry only method + path + HTTP status.
