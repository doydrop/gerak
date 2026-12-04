# GERAK — "Why did it move?"

GERAK itu agen riset yang mantau token Solana, nangkep kalau ada yang gerak tajem, terus nulis catatan pendek **kenapa dia gerak** — dan setiap angka di catatan itu ada sumbernya dari CoinGecko atau GeckoTerminal.

GERAK **nggak pernah trading, nggak pernah tanda tangan, nggak pernah belanja.** Dia cuma baca data dan nulis.

> Data provided by CoinGecko · On-chain data provided by GeckoTerminal

Ini proyek hackathon CoinGecko × Superteam **Long Tail**, track **AI Agents**. Deadline submit: **15 Desember 2026, 23:59 UTC (16 Des 2026, 06:59 WIB)**.

---

## Cara jalanin (buat yang nggak ngoding)

Kamu cuma butuh: Node 20 ke atas, pnpm, dan terminal. Nggak butuh API key buat nyoba.

1. Clone repo ini, masuk ke foldernya:
   ```bash
   git clone https://github.com/doydrop/gerak.git
   cd gerak
   ```
2. Install sekali aja:
   ```bash
   pnpm install
   ```
3. Jalanin demo (pakai data contoh, tanpa API key):
   ```bash
   pnpm demo
   ```
4. Buka browser ke **http://127.0.0.1:3000** — yang kebuka duluan itu **Landing**, bukan dashboard. Dari situ klik Live, Map, Arena, Pulse, Ask, atau About.

Berhentiin server: tekan `Ctrl+C` di terminal.

### Apa itu "dry-run"?

Dry-run itu mode aman: GERAK cuma **baca dan nampilin** data. Dia nggak ngirim transaksi, nggak nyambung ke dompet, nggak ngeluarin duit. Mode ini yang jalan secara default.

Kalau nanti ada `--live`, itu artinya GERAK boleh nelpon API CoinGecko beneran (dan, kalau kamu mau, kamu sendiri yang tanda tangan memo di dompet kamu). Di milestone ini `--live` belum ada — kalau kamu coba, dia nolak dengan jelas.

### Perintah lain

| Perintah | Buat apa |
| --- | --- |
| `pnpm demo` | Buka Landing + semua halaman pakai data contoh |
| `pnpm dev` | Sama kayak demo (server lokal, dry-run) |
| `pnpm scan` | Satu putaran scan — pakai data contoh, ditulis jujur kalau itu contoh |
| `pnpm pulse` | Stub dulu — render kartu PNG Daily Pulse belum jadi (rencana hari ke-7), tapi daftar top-5 contohnya udah bisa dilihat |

---

## Yang ada di dalam

- **Live** — feed token yang gerak tajem + brief bersumber. Contoh: PIXEL +18.4% (1h), label New pool.
- **Map (Peta Gerak)** — bubble map per kategori CoinGecko (mockup v7). Luas bubble = volume 24 jam, warna = % perubahan di window trigger; bubble di-pack di dalam pad kategorinya (tanpa tumpang tindih), logo di dalam bubble, hover = tooltip (harga, vol 24j, window, chip label), klik = buka brief Live.
- **Arena** — tebak kenapa token gerak, sebelum buktinya dibuka. Poin +10 kalau benar, 0 kalau salah. Poin cuma kesimpen di browser kamu. Nggak ada duit, nggak ada taruhan.
- **Pulse** — kartu Daily Pulse top-5 (1200×675). GERAK nggak pernah nge-post kartu ini. Kamu yang download/copy terus paste sendiri kalau mau.
- **Ask (Tanya GERAK)** — tanya "why did BONK drop?" dan dijawab dari evidence pack, pakai sitasi.
- **About** — kenapa ini agen riset, bukan bot trading.

Semua halaman baca **satu evidence pack yang sama**. Angka di brief, di Map, di Arena, dan di Pulse itu angka yang sama — bukan jalur data yang beda-beda.

### Label penyebab (dihitung pakai aturan, bukan ditebak AI)

Aturan dicek berurutan, yang pertama cocok yang menang:

1. **News** — ada Coin Insight atau berita buat koin itu dalam 48 jam terakhir.
2. **Sector rotation** — kategori CoinGecko-nya gerak searah minimal 2% (24 jam).
3. **New pool** — ada pool baru buat token itu dalam 48 jam terakhir.
4. **Whale-thin liquidity** — nggak ada berita, sektor, atau pool baru, tapi pool-nya tipis (reserve di bawah $80k, top-10 holder ≥45%, atau volume 1 jam lebih dari 2× reserve dengan arus satu arah).
5. **Unknown** — datanya tipis. Ini jawaban yang valid, bukan gagal.

> Catatan jujur: spek awal nulis ambang kategori 3%, tapi mockup v6 yang udah disetujui ngasih label Sector rotation ke BONK padahal kategorinya cuma −2.1%. Jadi default yang dipakai sekarang 2%, dan bisa diubah di satu tempat (`CAUSE_THRESHOLDS` di `packages/core/src/index.ts`).

### Confidence (juga dihitung, bukan ditebak)

- **High** — ada berita/insight dalam 48 jam DAN (kategori searah ≥ ambang ATAU ada pool baru ≥ $30k).
- **Medium** — cuma ada data onchain (volume + arus beli/jual, atau kategori searah, atau pool baru).
- **Low** — cuma harga + likuiditas. Brief-nya dibuka dengan "Limited supporting data."

---

## How CoinGecko is used

All GERAK data comes from the CoinGecko API and GeckoTerminal (onchain). Analyst/Pro base URL: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`.

Endpoints used (or planned) in the pipeline:

- **Find candidates:** `/onchain/networks/solana/trending_pools`, `/onchain/networks/solana/new_pools`, `/coins/top_gainers_losers` (Analyst), then confirm the Solana platform via `/coins/{id}`.
- **Build the evidence pack:** `/onchain/networks/solana/tokens/{address}`, `.../tokens/{address}/info`, `.../tokens/{address}/pools`, `/coins/categories`, `/coins/{id}`, `/insights` (Coin Insights, Analyst), `/news` (Analyst), `/onchain/simple/networks/solana/token_price/{addresses}`.
- **Ask GERAK:** `/search` and `/onchain/search/pools` to resolve a mint from a name or ticker.

Ground rule: every number in a brief must already be in the evidence pack. If insights or news come back empty, the pack says "empty" and the writer may not invent a headline. The template writer is the default. If an optional LLM polish is enabled (`--live` only), a **number guard** checks every number in the draft against the pack; if any number doesn't match, the draft is discarded and the template version is shown instead.

**Free Analyst key for the hackathon:** 500k calls / 500 RPM, for this project only, valid until 31 Dec 2026. Put the key in `.env` (see `.env.example`) and **never commit it**.

> Klaim Analyst key sebelum **12 Des 2026, 23:59 UTC (13 Des 2026, 06:59 WIB)** — form-nya tutup tanggal itu.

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

## Struktur repo

```
gerak/
  README.md
  .env.example            # contoh doang, tanpa nilai asli
  .gitignore              # .env, data/, node_modules, dist
  apps/
    api/                  # server Node: serve dashboard + /api/*
      src/server.ts       #   static apps/web + /api/health, /api/briefs, /api/packs, /api/pulse, /api/map
      src/scan.ts         #   pnpm scan (dry-run, fixture)
      src/pulse.ts        #   pnpm pulse (stub, hari ke-7)
    web/                  # dashboard app-v6, disalin verbatim (HTML/CSS/font)
  packages/
    core/                 # tipe EvidencePack, label, confidence, template writer, number guard
      src/index.ts
  fixtures/               # pack contoh: pixel, bonk, orbit + pulse-top5 + map
```

## Demo 2:30 (buat juri)

`pnpm demo` → buka http://127.0.0.1:3000 → Landing → Live (buka brief PIXEL: trigger, pool baru, kategori nggak ikut gerak, insights kosong, sitasi) → Ask ("why did BONK drop?") → Map + Pulse (download/copy, GERAK nggak nge-post) → Arena (kunci tebakan dulu, baru bukti dibuka) → tombol Publish (memo unsigned, dry-run).

---

## Status milestone 1 (4 Des 2026)

Selesai: repo scaffold, dashboard app-v6 verbatim, server + API fixture, core (label/confidence/template/number guard), fixture PIXEL/BONK/ORBIT + Pulse top-5 + Map, `pnpm demo`/`scan` jalan, README ini.

## Status milestone 2 (4 Des 2026)

Selesai: client CoinGecko (`packages/core/src/coingecko.ts` — header `x-cg-pro-api-key`, timeout 15 dtk, retry 429 hormat `Retry-After`, key tidak pernah masuk log/error) + scanner live (`packages/core/src/live.ts` — trending pools 1h/6h/24h, new pools, top gainers/losers + cek Solana via `/coins/{id}`; floor reserve ≥ $30k / vol h24 ≥ $20k, skip honeypot/NSFW, dedup 120 mnt kecuali gerak lagi ≥ 10%, maks 5 brief/poll, prioritas |1h| → |6h| → |24h|) + evidence pack 2a–2i (`data/packs/{mint}-{iso}.json`, `sources[]` catat tiap HTTP call, insights/news kosong dicatat "empty", bukan dikarang) + server mode `--live` (satu scan saat startup, `POST /api/scan` buat ulang; kalau scan gagal, feed live kosong — tidak pernah fallback ke fixture) + 32 unit test (`pnpm test`).

Cara live (butuh Analyst key di `.env` laptop, `COINGECKO_API_KEY`, file `.env` sudah di `.gitignore` — jangan commit, jangan paste di chat):

```bash
pnpm scan --live            # satu putaran scan live, brief dicetak + pack disimpan di data/packs/
pnpm scan --live --mint <alamat-mint>   # "Explain this mint" — size rule dilewati, honeypot tetap di-skip
pnpm dev --live             # dashboard + API sajikan brief live (bukan fixture)
```

Tanpa `--live`, semuanya tetap dry-run fixture seperti milestone 1. Tanpa key, `--live` gagal tertutup (exit 2, pesan jelas). Signing tetap dry-run — server tidak pernah sign; memo di-sign user di wallet-nya sendiri (hari ke-6).

Belum: render PNG Pulse (stub), publish memo via wallet (tombol di mockup masih statis), Arena/Ask interaktif (halaman tampil dari mockup, belum nyambung ke API). Map sudah nyambung ke `/api/map` (bubble map v7, dirender dari data). Live run pertama 4 Des 13:39 WIB BERHASIL dari laptop (Ping OK, 71 kandidat, 2 brief asli: Jesus +2402,2% dan QEPE −26,8%; 151 call, 67,2 dtk).

Perbaikan 4 Des sore (setelah live run pertama): (1) insights/news selalu dipanggil — tanpa `coin_id` untuk token unlisted (feed umum 48 jam, difilter sebutan simbol/nama), jadi tiap sitasi [n] di brief selalu ada di Sources; (2) format angka: skor 1 desimal, USD `$3.95k`/`$2.1M`, harga 4 digit signifikan, nilai mentah tetap di pack JSON; (3) cross-check harga selisih > 2% → confidence Low + bullet "Price check" di brief; (4) ringkasan scan menjelaskan kenapa cuma N pack yang dibangun (cap 5 brief, batas 10 percobaan, gugur di floor, safety skip, error). 48/48 unit test (`pnpm test`).

Logo di Map (4 Des sore): tiap pack JSON menyimpan `logoUrl` — CoinGecko `image.small` untuk coin listed (diambil dari data yang sudah di-fetch saat scan, tanpa call baru), GeckoTerminal token-info `image_url` untuk unlisted. Bubble map v7 (4 Des sore, ganti treemap): bubble di-pack per pad kategori dengan packer deterministik tanpa dependensi (`apps/web/bubble.js`, d ∝ √volume 24j, tanpa overlap, skala turun otomatis kalau pad penuh); logo di dalam bubble (28–78px ikut ukuran bubble, huruf fallback kalau logo kosong/rusak — lingkaran magenta palet v6, tidak pernah broken image); bubble < 60px cuma tampil logo + caption simbol/% di bawahnya; hover = ring + tooltip (harga 4 digit signifikan, vol 24j, window, chip label); klik = buka brief Live. Fixture map sudah bawa `priceUsd` + `label` per tile (PIXEL $0.00412 New pool, BONK $0.000018 Sector rotation — sama dengan pack-nya; AIXY/xSTOCK fiktif, harganya contoh); `/api/map` live juga kirim keduanya. 70/70 unit test (16 baru buat packer + halaman).

Atribusi: "Data provided by CoinGecko · On-chain data provided by GeckoTerminal". Nggak ada logo resmi di UI — cuma teks.
