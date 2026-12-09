// @gerak/api — server (entry point).
// Serves the app-v6 dashboard (apps/web, verbatim) + JSON.
// Default / --demo: FIXTURE ONLY (example data, 0 live calls).
// --live: a real scan at startup, then every GERAK_POLL_MS (default
// 5 minutes, 0 = off), plus POST /api/scan (needs GERAK_SCAN_TOKEN).
// Requires COINGECKO_API_KEY in .env (gitignored); fails closed without it.
// Signing is ALWAYS dry-run: the server never signs, the user signs the
// memo in their own wallet. The key never appears in logs or responses.
// The HTTP handler lives in app.ts (testable); this file owns the live
// state, the scanner, the poller and the listen socket.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAllFixtures,
  CgClient,
  runLiveScan,
  type EvidencePack,
  type MapCandidate,
} from "@gerak/core";
import { loadEnvFile, coingeckoApiKey } from "./env.js";
import { createHandler, fetchBlockhash } from "./app.js";
import { startPoller } from "./poller.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const WEB_DIR = resolve(__dirname, "../../web");
const FIXTURES_DIR = resolve(__dirname, "../../../fixtures");
const ROOT_DIR = resolve(__dirname, "../../..");

const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";
const LIVE = args.has("--live");
const MODE = LIVE ? "live" : args.has("--demo") ? "demo" : "dry-run";
// Poll interval in ms (default 5 minutes). 0 = no polling, scan once.
const POLL_MS = Number(process.env.GERAK_POLL_MS ?? 300000);
// Scan token: POST /api/scan needs this value in the x-scan-token header.
// Unset (or empty) = the endpoint stays closed.
const SCAN_TOKEN = process.env.GERAK_SCAN_TOKEN?.trim()
  ? process.env.GERAK_SCAN_TOKEN
  : null;
const SOLANA_RPC_URL = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const SOLANA_CLUSTER = process.env.SOLANA_CLUSTER ?? "mainnet-beta";

const fixturePacks = loadAllFixtures(FIXTURES_DIR);
const pulseFixture = JSON.parse(readFileSync(join(FIXTURES_DIR, "pulse-top5.json"), "utf-8"));
const mapFixture = JSON.parse(readFileSync(join(FIXTURES_DIR, "map.json"), "utf-8"));

// Live state (only used in --live mode).
let livePacks: EvidencePack[] = [];
let liveCalls = 0;
let lastScanAt: string | null = null;
let lastScanError: string | null = null;
// The latest scan's counts — the Landing stats ("tokens scanned",
// "triggers", "last scan time") read these from /api/health.
let lastScanStats: { discovered: number; briefs: number; liveCalls: number; durationMs: number } | null = null;
let client: CgClient | null = null;
// The latest scan's map data (candidates + sector %) — the live Map is
// built from the scan, not from the packs alone.
let liveMapCandidates: MapCandidate[] = [];
let liveCategoryChanges: Record<string, number | null> = {};
const PACKS_DIR = resolve(ROOT_DIR, "data/packs");

// A scan takes ~67 s. Never run two at once — a poll tick or a manual
// POST /api/scan while one is running is skipped, not queued.
let scanRunning = false;

async function runScan(): Promise<void> {
  if (!client || scanRunning) return;
  scanRunning = true;
  try {
    const res = await runLiveScan(client, {
      packsDir: PACKS_DIR,
      statePath: resolve(ROOT_DIR, "data/state.json"),
    });
    livePacks = res.packs;
    liveCalls = res.liveCalls;
    lastScanAt = new Date().toISOString();
    lastScanError = null;
    lastScanStats = {
      discovered: res.discovered,
      briefs: res.briefs.length,
      liveCalls: res.liveCalls,
      durationMs: res.durationMs,
    };
    liveMapCandidates = res.mapCandidates;
    liveCategoryChanges = res.categoryChanges;
    console.log(
      `GERAK live scan: ${res.briefs.length} new brief${res.briefs.length === 1 ? "" : "s"} (${res.discovered} candidates, ${res.liveCalls} API calls, ${(res.durationMs / 1000).toFixed(1)}s).`,
    );
    for (const s of res.skipped) console.log(`  skip ${s.symbol}: ${s.reason}`);
  } catch (err) {
    // Key-free message (endpoint + status only). Keep serving the dashboard.
    lastScanError = err instanceof Error ? err.message : String(err);
    console.error(`GERAK live scan FAILED: ${lastScanError}`);
  } finally {
    scanRunning = false;
  }
}

async function main(): Promise<void> {
  if (LIVE) {
    loadEnvFile(ROOT_DIR);
    const apiKey = coingeckoApiKey();
    if (!apiKey) {
      console.error(
        "GERAK server --live: COINGECKO_API_KEY not found.\n" +
          "Put it in .env (see .env.example) — NEVER paste a key in chat.\n" +
          "Then run again: pnpm dev --live",
      );
      process.exit(2);
    }
    client = new CgClient({ apiKey });
    console.log("GERAK v0.1.0 — mode: live (signing stays dry-run by default)");
  } else {
    console.log(`GERAK v0.1.0 — mode: ${MODE} (dry-run default)`);
    console.log("Source: fixtures only — example data, not a live run. 0 live CoinGecko calls.");
  }

  const handler = createHandler({
    live: LIVE,
    mode: MODE,
    webDir: WEB_DIR,
    packsDir: PACKS_DIR,
    fixturePacks,
    pulseFixture,
    mapFixture,
    scanToken: SCAN_TOKEN,
    solanaCluster: SOLANA_CLUSTER,
    getBlockhash: () => fetchBlockhash(SOLANA_RPC_URL),
    runScan,
    getLiveState: () => ({
      packs: livePacks,
      liveCalls,
      lastScanAt,
      lastScanError,
      lastScanStats,
      mapCandidates: liveMapCandidates,
      categoryChanges: liveCategoryChanges,
    }),
  });

  // Listen FIRST, then scan in the background: /api/health must answer
  // immediately, even while the first live scan is still running (~67 s).
  const server = createServer(handler);
  server.listen(PORT, HOST, () => {
    console.log(`Landing:  http://${HOST}:${PORT}/`);
    console.log(`Live:     http://${HOST}:${PORT}/live.html`);
    console.log(`API:      http://${HOST}:${PORT}/api/health`);
    if (LIVE) console.log(`Live calls so far: ${liveCalls}. Signing stays dry-run (you sign).`);
    console.log("The agent holds no private key, signs nothing, trades nothing.");
  });

  if (LIVE) {
    console.log("Running the first live scan in the background (CoinGecko + GeckoTerminal, network: solana)...");
    void runScan();
    const poller = startPoller(POLL_MS, runScan);
    if (poller) {
      console.log(`Live poller: a scan every ${POLL_MS / 1000}s (GERAK_POLL_MS).`);
    } else {
      console.log("Live poller: off (GERAK_POLL_MS=0). One scan only.");
    }
  }
}

main().catch((err: unknown) => {
  console.error(`GERAK server: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
