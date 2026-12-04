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
- **Map (Peta Gerak)** — treemap per kategori CoinGecko. Ukuran kotak = volume 24 jam, warna = % perubahan.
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

## How CoinGecko (buat juri yang mau ngecek cepat)

Semua data GERAK datang dari CoinGecko API dan GeckoTerminal (onchain). Base URL key Analyst/Pro: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`.

Yang dipakai (atau direncanakan) di pipeline:

- **Cari kandidat:** `/onchain/networks/solana/trending_pools`, `/onchain/networks/solana/new_pools`, `/coins/top_gainers_losers` (Analyst), lalu cek platform Solana lewat `/coins/{id}`.
- **Bangun evidence pack:** `/onchain/networks/solana/tokens/{address}`, `.../tokens/{address}/info`, `.../tokens/{address}/pools`, `/coins/categories`, `/coins/{id}`, `/insights` (Coin Insights, Analyst), `/news` (Analyst), `/onchain/simple/networks/solana/token_price/{addresses}`.
- **Tanya GERAK:** `/search` dan `/onchain/search/pools` buat nyari mint dari nama/ticker.

Aturan main: tiap angka di brief harus udah ada di pack. Kalau insights/news kosong, pack nulis "kosong" — penulis nggak boleh ngarang headline. Template writer itu default; kalau nanti ada LLM polish (cuma di `--live`), ada **number guard** yang ngecek tiap angka di draft ke pack — kalau ada yang nggak cocok, draft dibuang dan template yang tampil.

**Analyst key gratis buat hackathon:** 500k calls / 500 RPM, cuma buat proyek ini, berakhir 31 Des 2026. Kalau kamu belum klaim, klaim sebelum **12 Des 2026, 23:59 UTC (13 Des 2026, 06:59 WIB)** — form-nya tutup tanggal itu. Key-nya taruh di `.env` (lihat `.env.example`), **jangan pernah di-commit**.

---

## How Solana (buat juri yang mau ngecek cepat)

GERAK pakai Solana di dua lapis:

- **Lapis A (inti):** semua data universe, trigger, likuiditas, pool baru, dan safety flag datang dari endpoint onchain GeckoTerminal dengan `network=solana`. Kalau endpoint itu mati, GERAK nggak punya apa-apa buat dibilang.
- **Lapis B (demo):** tombol **Publish this brief on Solana** di tiap brief. Server cuma bikin transaksi **unsigned** berisi SPL Memo pendek, contoh:
  ```
  GERAK v1|PIXEL|1h|+18.4%|Medium|<hash pack>
  ```
  Kamu yang sambungin dompet (Phantom atau wallet adapter lain) dan kamu yang tanda tangan. Di dry-run, tombol ini cuma nunjukin isi memo-nya — nggak ada yang dikirim. Nggak ada SOL yang pindah ke siapa pun. Agen nggak pernah pegang private key.

Nggak ada swap, nggak ada Jupiter, nggak ada QRIS, nggak ada pembayaran di proyek ini.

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

Belum: live scan CoinGecko (`--live` masih nolak), render PNG Pulse (stub), publish memo via wallet (tombol di mockup masih statis), Arena/Map/Ask interaktif (halaman tampil dari mockup, belum nyambung ke API).

Atribusi: "Data provided by CoinGecko · On-chain data provided by GeckoTerminal". Nggak ada logo resmi di UI — cuma teks.
