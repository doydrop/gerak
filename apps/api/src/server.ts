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
  formatWib,
  CgClient,
  runLiveScan,
  buildMapGroups,
  type EvidencePack,
  type MapCandidate,
} from "@gerak/core";
import { loadEnvFile, coingeckoApiKey } from "./env.js";
import { loadLivePacks, packToBrief, buildBriefsResponse } from "./packs.js";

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
// The latest scan's counts — the Landing stats ("tokens scanned",
// "triggers", "last scan time") read these from /api/health.
let lastScanStats: { discovered: number; briefs: number; liveCalls: number; durationMs: number } | null = null;
let client: CgClient | null = null;
// The latest scan's map data (candidates + sector %) — the live Map is
// built from the scan, not from the packs alone.
let liveMapCandidates: MapCandidate[] = [];
let liveCategoryChanges: Record<string, number | null> = {};
const PACKS_DIR = resolve(ROOT_DIR, "data/packs");

async function runScan(): Promise<void> {
  if (!client) return;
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
      `GERAK live scan: ${res.briefs.length} new briefs (${res.discovered} candidates, ${res.liveCalls} API calls, ${(res.durationMs / 1000).toFixed(1)}s).`,
    );
    for (const s of res.skipped) console.log(`  skip ${s.symbol}: ${s.reason}`);
  } catch (err) {
    // Key-free message (endpoint + status only). Keep serving the dashboard.
    lastScanError = err instanceof Error ? err.message : String(err);
    console.error(`GERAK live scan FAILED: ${lastScanError}`);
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
  // Newest first, same order as the live loader (loadLivePackBriefs).
  return [...currentPacks()]
    .sort((a, b) => Date.parse(b.event.detectedAtUtc) - Date.parse(a.event.detectedAtUtc))
    .map(packToBrief);
}

function liveMap() {
  return {
    mode: "live",
    scanTime: lastScanAt,
    groups: buildMapGroups(liveMapCandidates, livePacks, liveCategoryChanges),
  };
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
        lastScanStats,
        keyPresent: LIVE,
        signing: "dry-run — server never signs; the user signs the memo in their wallet",
        note: LIVE
          ? "Live CoinGecko + GeckoTerminal (network: solana). No signing, no spending."
          : "Milestone 1: fixture only. No live CoinGecko calls, no signing, no spending.",
      });
    }
    if (path === "/api/scan" && req.method === "POST") {
      if (!LIVE) return sendJson(res, 400, { ok: false, error: "scan only runs in --live mode (pnpm dev --live)" });
      void runScan().then(() =>
        sendJson(res, 200, { ok: true, briefs: livePacks.length, liveCalls, lastScanAt, lastScanError }),
      );
      return;
    }
    if (path === "/api/briefs") {
      // Live: briefs from the packs on disk (newest first). No packs yet
      // -> an empty live feed, never fixtures. The pages show the empty
      // state ("No scan yet. Run pnpm scan --live.") instead.
      return sendJson(
        res,
        200,
        buildBriefsResponse({
          live: LIVE,
          packsDir: PACKS_DIR,
          fixtureBriefs: briefs,
          scanTime: lastScanAt,
        }),
      );
    }
    if (path === "/api/packs") {
      // Live: every pack on disk (all scans), not just the latest scan.
      const packs = LIVE ? loadLivePacks(PACKS_DIR) : fixturePacks;
      return sendJson(res, 200, {
        source: LIVE ? "live" : "fixtures",
        exampleData: !LIVE,
        packs: packs.map((p) => ({ symbol: p.event.symbol, mint: p.event.mint })),
      });
    }
    const packMatch = path.match(/^\/api\/packs\/([A-Za-z0-9]+)$/);
    if (packMatch) {
      const key = packMatch[1].toLowerCase();
      const pool = LIVE ? loadLivePacks(PACKS_DIR) : fixturePacks;
      const found = pool.find(
        (p) => p.event.symbol.toLowerCase() === key || p.event.mint.toLowerCase() === key,
      );
      if (!found) return sendJson(res, 404, { ok: false, error: `no ${LIVE ? "live" : "fixture"} pack for ${packMatch[1]}` });
      return sendJson(res, 200, found);
    }
    if (path === "/api/pulse") {
      return sendJson(res, 200, LIVE ? livePulse() : { source: "fixtures", exampleData: true, ...pulseFixture });
    }
    if (path === "/api/map") {
      return sendJson(res, 200, LIVE ? liveMap() : { mode: "demo", ...mapFixture });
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
        "GERAK server --live: COINGECKO_API_KEY not found.\n" +
          "Put it in .env (see .env.example) — NEVER paste a key in chat.\n" +
          "Then run again: pnpm dev --live",
      );
      process.exit(2);
    }
    client = new CgClient({ apiKey });
    console.log("GERAK v0.1.0 — mode: live (signing stays dry-run by default)");
    console.log("Running one live scan first (CoinGecko + GeckoTerminal, network: solana)...");
    await runScan();
  } else {
    console.log(`GERAK v0.1.0 — mode: ${MODE} (dry-run default)`);
    console.log("Source: fixtures only — example data, not a live run. 0 live CoinGecko calls.");
  }

  const server = createServer(handler);
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Landing:  http://127.0.0.1:${PORT}/`);
    console.log(`Live:     http://127.0.0.1:${PORT}/live.html`);
    console.log(`API:      http://127.0.0.1:${PORT}/api/health`);
    if (LIVE) console.log(`Live calls so far: ${liveCalls}. Signing stays dry-run (you sign).`);
    console.log("The agent holds no private key, signs nothing, trades nothing.");
  });
}

main().catch((err: unknown) => {
  console.error(`GERAK server: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
