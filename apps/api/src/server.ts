// @gerak/api — server.
// Serves the app-v6 dashboard (apps/web, verbatim) + JSON.
// Default / --demo: FIXTURE ONLY (example data, 0 live calls).
// --live: one real scan at startup + POST /api/scan to re-run. Requires
// COINGECKO_API_KEY in .env (gitignored); fails closed without it.
// Signing is ALWAYS dry-run: the server never signs, the user signs the
// memo in their own wallet. The key never appears in logs or responses.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname, resolve, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAllFixtures,
  renderBriefTemplate,
  computeCauseLabel,
  computeConfidence,
  formatWib,
  CgClient,
  runLiveScan,
  type EvidencePack,
} from "@gerak/core";
import { loadEnvFile, coingeckoApiKey } from "./env.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const WEB_DIR = resolve(__dirname, "../../web");
const FIXTURES_DIR = resolve(__dirname, "../../../fixtures");
const ROOT_DIR = resolve(__dirname, "../../..");

const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.PORT ?? 3000);
const LIVE = args.has("--live");
const MODE = LIVE ? "live" : args.has("--demo") ? "demo" : "dry-run";

const fixturePacks = loadAllFixtures(FIXTURES_DIR);
const pulseFixture = JSON.parse(readFileSync(join(FIXTURES_DIR, "pulse-top5.json"), "utf-8"));
const mapFixture = JSON.parse(readFileSync(join(FIXTURES_DIR, "map.json"), "utf-8"));

// Live state (only used in --live mode).
let livePacks: EvidencePack[] = [];
let liveCalls = 0;
let lastScanAt: string | null = null;
let lastScanError: string | null = null;
let client: CgClient | null = null;

async function runScan(): Promise<void> {
  if (!client) return;
  try {
    const res = await runLiveScan(client, {
      packsDir: resolve(ROOT_DIR, "data/packs"),
      statePath: resolve(ROOT_DIR, "data/state.json"),
    });
    livePacks = res.packs;
    liveCalls = res.liveCalls;
    lastScanAt = new Date().toISOString();
    lastScanError = null;
    console.log(
      `GERAK live scan: ${res.briefs.length} brief baru (${res.discovered} kandidat, ${res.liveCalls} API calls, ${(res.durationMs / 1000).toFixed(1)}s).`,
    );
    for (const s of res.skipped) console.log(`  skip ${s.symbol}: ${s.reason}`);
  } catch (err) {
    // Key-free message (endpoint + status only). Keep serving the dashboard.
    lastScanError = err instanceof Error ? err.message : String(err);
    console.error(`GERAK live scan GAGAL: ${lastScanError}`);
  }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj, null, 2));
}

function currentPacks(): EvidencePack[] {
  return LIVE ? livePacks : fixturePacks;
}

function briefs() {
  return currentPacks().map((p) => {
    const b = renderBriefTemplate(p);
    return {
      mint: p.event.mint,
      symbol: p.event.symbol,
      pair: p.event.pair,
      dex: p.event.dex,
      priceUsd: p.event.priceUsd,
      changePct: p.event.triggerChangePct,
      window: p.event.triggerWindow,
      detectedAtWib: p.event.detectedAtWib,
      label: computeCauseLabel(p),
      confidence: computeConfidence(p),
      headline: b.headline,
      priceLine: b.priceLine,
      bullets: b.bullets,
      xDraft: b.xDraft,
      sources: b.sources,
    };
  });
}

function livePulse() {
  const rows = [...livePacks]
    .sort((a, b) => Math.abs(b.event.triggerChangePct) - Math.abs(a.event.triggerChangePct))
    .slice(0, 5)
    .map((p) => {
      const b = renderBriefTemplate(p);
      return {
        symbol: p.event.symbol,
        changePct: p.event.triggerChangePct,
        window: p.event.triggerWindow,
        label: b.label,
        why: `${b.label} · ${b.confidence} confidence`,
      };
    });
  return {
    dateWib: formatWib(new Date()),
    fixture: false,
    note: "Top 5 live Solana moves from the latest scan. Empty slots stay empty — they are not invented.",
    rows,
  };
}

function liveMap() {
  const groups = new Map<string, { name: string; sectorChange24h: number | null; tiles: { symbol: string; changePct: number; volumeUsdH24: number; window: string; logoUrl: string | null; priceUsd: number; label: string }[] }>();
  for (const p of livePacks) {
    const name = p.categoryCg?.name ?? "Onchain, unlisted";
    const g = groups.get(name) ?? { name, sectorChange24h: p.categoryCg?.marketCapChange24h ?? null, tiles: [] };
    g.tiles.push({
      symbol: p.event.symbol,
      changePct: p.event.triggerChangePct,
      volumeUsdH24: p.liquidity.volumeUsdH24,
      window: p.event.triggerWindow,
      logoUrl: p.logoUrl ?? null,
      priceUsd: p.event.priceUsd,
      label: computeCauseLabel(p),
    });
    groups.set(name, g);
  }
  return { fixture: false, groups: [...groups.values()] };
}

function handler(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const path = url.pathname;

  if (path.startsWith("/api/")) {
    if (path === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "gerak-api",
        version: "0.1.0",
        mode: MODE,
        source: LIVE ? "live" : "fixtures",
        exampleData: !LIVE,
        timeWib: formatWib(new Date()),
        timeUtc: new Date().toISOString(),
        liveCalls,
        lastScanAt,
        lastScanError,
        keyPresent: LIVE,
        signing: "dry-run — server never signs; the user signs the memo in their wallet",
        note: LIVE
          ? "Live CoinGecko + GeckoTerminal (network: solana). No signing, no spending."
          : "Milestone 1: fixture only. No live CoinGecko calls, no signing, no spending.",
      });
    }
    if (path === "/api/scan" && req.method === "POST") {
      if (!LIVE) return sendJson(res, 400, { ok: false, error: "scan hanya jalan di mode --live (pnpm dev --live)" });
      void runScan().then(() =>
        sendJson(res, 200, { ok: true, briefs: livePacks.length, liveCalls, lastScanAt, lastScanError }),
      );
      return;
    }
    if (path === "/api/briefs") {
      return sendJson(res, 200, { source: LIVE ? "live" : "fixtures", exampleData: !LIVE, briefs: briefs() });
    }
    if (path === "/api/packs") {
      return sendJson(res, 200, {
        source: LIVE ? "live" : "fixtures",
        exampleData: !LIVE,
        packs: currentPacks().map((p) => ({ symbol: p.event.symbol, mint: p.event.mint })),
      });
    }
    const packMatch = path.match(/^\/api\/packs\/([A-Za-z0-9]+)$/);
    if (packMatch) {
      const key = packMatch[1].toLowerCase();
      const found = currentPacks().find(
        (p) => p.event.symbol.toLowerCase() === key || p.event.mint.toLowerCase() === key,
      );
      if (!found) return sendJson(res, 404, { ok: false, error: `no ${LIVE ? "live" : "fixture"} pack for ${packMatch[1]}` });
      return sendJson(res, 200, found);
    }
    if (path === "/api/pulse") {
      return sendJson(res, 200, LIVE ? livePulse() : { source: "fixtures", exampleData: true, ...pulseFixture });
    }
    if (path === "/api/map") {
      return sendJson(res, 200, LIVE ? liveMap() : { source: "fixtures", exampleData: true, ...mapFixture });
    }
    return sendJson(res, 404, { ok: false, error: "unknown api route" });
  }

  // Static: apps/web verbatim. "/" -> index.html (Landing first).
  const rel = path === "/" ? "index.html" : decodeURIComponent(path.slice(1));
  const file = normalize(join(WEB_DIR, rel));
  if (!file.startsWith(WEB_DIR) || !existsSync(file) || !file.includes(".")) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("404 — not found. Start at / (Landing).");
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}

async function main(): Promise<void> {
  if (LIVE) {
    loadEnvFile(ROOT_DIR);
    const apiKey = coingeckoApiKey();
    if (!apiKey) {
      console.error(
        "GERAK server --live: COINGECKO_API_KEY tidak ditemukan.\n" +
          "Isi di .env (lihat .env.example) — JANGAN paste key di chat.\n" +
          "Lalu jalankan lagi: pnpm dev --live",
      );
      process.exit(2);
    }
    client = new CgClient({ apiKey });
    console.log("GERAK v0.1.0 — mode: live (dry-run default untuk signing)");
    console.log("Menjalankan satu live scan dulu (CoinGecko + GeckoTerminal, network: solana)...");
    await runScan();
  } else {
    console.log(`GERAK v0.1.0 — mode: ${MODE} (dry-run default)`);
    console.log("Source: fixtures only — contoh, bukan live run. 0 live CoinGecko calls.");
  }

  const server = createServer(handler);
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Landing:  http://127.0.0.1:${PORT}/`);
    console.log(`Live:     http://127.0.0.1:${PORT}/live.html`);
    console.log(`API:      http://127.0.0.1:${PORT}/api/health`);
    if (LIVE) console.log(`Live calls sejauh ini: ${liveCalls}. Signing tetap dry-run (user yang sign).`);
    console.log("Agent tidak pegang private key, tidak sign, tidak trade.");
  });
}

main().catch((err: unknown) => {
  console.error(`GERAK server: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
