// @gerak/api — server.
// Serves the app-v6 dashboard (apps/web, verbatim) + fixture-backed JSON.
// Milestone 1: FIXTURE ONLY. There is no live CoinGecko call here yet.
// Dry-run is the default; --live refuses loudly until the live scan lands.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname, resolve, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAllFixtures,
  loadPack,
  renderBriefTemplate,
  computeCauseLabel,
  computeConfidence,
  formatWib,
} from "@gerak/core";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const WEB_DIR = resolve(__dirname, "../../web");
const FIXTURES_DIR = resolve(__dirname, "../../../fixtures");

const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.PORT ?? 3000);

if (args.has("--live")) {
  console.error(
    "GERAK: --live belum diimplementasi (milestone 1: fixture only).\n" +
      "Jalankan tanpa --live, atau: pnpm demo\n" +
      "Live scan butuh COINGECKO_API_KEY di .env dan datang di milestone berikutnya.",
  );
  process.exit(2);
}

const MODE = args.has("--demo") ? "demo" : "dry-run";
const packs = loadAllFixtures(FIXTURES_DIR);
const pulse = JSON.parse(readFileSync(join(FIXTURES_DIR, "pulse-top5.json"), "utf-8"));
const map = JSON.parse(readFileSync(join(FIXTURES_DIR, "map.json"), "utf-8"));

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

function briefs() {
  return packs.map((p) => {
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
        source: "fixtures",
        exampleData: true,
        timeWib: formatWib(new Date()),
        timeUtc: new Date().toISOString(),
        liveCalls: 0,
        note: "Milestone 1: fixture only. No live CoinGecko calls, no signing, no spending.",
      });
    }
    if (path === "/api/briefs") {
      return sendJson(res, 200, { source: "fixtures", exampleData: true, briefs: briefs() });
    }
    if (path === "/api/packs") {
      return sendJson(res, 200, {
        source: "fixtures",
        exampleData: true,
        packs: packs.map((p) => ({ symbol: p.event.symbol, mint: p.event.mint })),
      });
    }
    const packMatch = path.match(/^\/api\/packs\/([A-Za-z0-9]+)$/);
    if (packMatch) {
      const key = packMatch[1].toLowerCase();
      const found = packs.find(
        (p) => p.event.symbol.toLowerCase() === key || p.event.mint.toLowerCase() === key,
      );
      if (!found) return sendJson(res, 404, { ok: false, error: `no fixture pack for ${packMatch[1]}` });
      return sendJson(res, 200, found);
    }
    if (path === "/api/pulse") {
      return sendJson(res, 200, { source: "fixtures", exampleData: true, ...pulse });
    }
    if (path === "/api/map") {
      return sendJson(res, 200, { source: "fixtures", exampleData: true, ...map });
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

const server = createServer(handler);
server.listen(PORT, "127.0.0.1", () => {
  console.log(`GERAK v0.1.0 — mode: ${MODE} (dry-run default)`);
  console.log(`Landing:  http://127.0.0.1:${PORT}/`);
  console.log(`Live:     http://127.0.0.1:${PORT}/live.html`);
  console.log(`API:      http://127.0.0.1:${PORT}/api/health`);
  console.log(`Source: fixtures only — contoh, bukan live run. 0 live CoinGecko calls.`);
  console.log(`Agent tidak pegang private key, tidak sign, tidak trade.`);
});
