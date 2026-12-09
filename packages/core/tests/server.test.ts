// Tests for the HTTP handler (apps/api/src/app.ts) and the poller
// (apps/api/src/poller.ts). The handler is called directly with mock
// req/res objects — no real server, no real CoinGecko calls, no real scan.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  createHandler,
  MEMO_PROGRAM_ID,
  MEMO_MAX_BYTES,
  type AppOptions,
} from "../../../apps/api/src/app.js";
import { readServerConfig } from "../../../apps/api/src/env.js";
import { startPoller } from "../../../apps/api/src/poller.js";
import { loadAllFixtures, computeCauseLabel } from "../src/index.js";

function mockReq(
  url: string,
  method = "GET",
  headers: Record<string, string> = {},
): IncomingMessage {
  return { url, method, headers } as unknown as IncomingMessage;
}

interface Captured {
  status: number;
  body: string;
}

function mockRes(): ServerResponse & { done: Promise<Captured> } {
  let resolveFn: (v: Captured) => void;
  const done = new Promise<Captured>((r) => {
    resolveFn = r;
  });
  const state: Captured = { status: 0, body: "" };
  const res = {
    writeHead(status: number) {
      state.status = status;
    },
    end(body?: string) {
      state.body = body ?? "";
      resolveFn(state);
    },
  } as unknown as ServerResponse & { done: Promise<Captured> };
  res.done = done;
  return res;
}

/** Call the handler and wait for the response (or time out). */
async function call(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  req: IncomingMessage,
  timeoutMs = 2000,
): Promise<Captured> {
  const res = mockRes();
  handler(req, res);
  return Promise.race([
    res.done,
    new Promise<Captured>((_, reject) =>
      setTimeout(() => reject(new Error("handler did not respond")), timeoutMs),
    ),
  ]);
}

function demoOpts(overrides: Partial<AppOptions> = {}): AppOptions {
  return {
    live: false,
    mode: "demo",
    webDir: resolve("apps/web"),
    packsDir: resolve("data/packs"),
    fixturePacks: loadAllFixtures(resolve("fixtures")),
    pulseFixture: JSON.parse(readFileSync(resolve("fixtures/pulse-top5.json"), "utf-8")),
    mapFixture: JSON.parse(readFileSync(resolve("fixtures/map.json"), "utf-8")),
    scanToken: null,
    solanaCluster: "mainnet-beta",
    getBlockhash: async () => ({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 1,
    }),
    runScan: async () => {},
    getLiveState: () => ({
      packs: [],
      liveCalls: 0,
      lastScanAt: null,
      lastScanError: null,
      lastScanStats: null,
      mapCandidates: [],
      categoryChanges: {},
    }),
    ...overrides,
  };
}

describe("malformed URL", () => {
  it("returns 400 and the handler keeps answering", async () => {
    const handler = createHandler(demoOpts());
    const bad = await call(handler, mockReq("/%E0%A4%A"));
    assert.equal(bad.status, 400);
    // The handler (and the server) is still alive: the next request answers.
    const health = await call(handler, mockReq("/api/health"));
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).ok, true);
  });

  it("a directory request is a 404, not a crash", async () => {
    const handler = createHandler(demoOpts());
    const res = await call(handler, mockReq("/fonts"));
    assert.equal(res.status, 404);
  });

  it("a path traversal is a 404", async () => {
    const handler = createHandler(demoOpts());
    const res = await call(handler, mockReq("/../server.ts"));
    assert.equal(res.status, 404);
  });
});

describe("POST /api/scan", () => {
  it("403 without token, 200 with token", async () => {
    let scans = 0;
    const handler = createHandler(
      demoOpts({
        live: true,
        mode: "live",
        scanToken: "test-token-123",
        runScan: async () => {
          scans += 1;
        },
      }),
    );
    // No token -> 403, and the scan does not run.
    const noToken = await call(handler, mockReq("/api/scan", "POST"));
    assert.equal(noToken.status, 403);
    assert.equal(scans, 0);
    // Wrong token -> 403.
    const wrong = await call(
      handler,
      mockReq("/api/scan", "POST", { "x-scan-token": "nope" }),
    );
    assert.equal(wrong.status, 403);
    assert.equal(scans, 0);
    // Right token -> 200, and the scan runs once.
    const ok = await call(
      handler,
      mockReq("/api/scan", "POST", { "x-scan-token": "test-token-123" }),
    );
    assert.equal(ok.status, 200);
    assert.equal(scans, 1);
  });

  it("403 when no token is set on the server at all", async () => {
    const handler = createHandler(
      demoOpts({ live: true, mode: "live", scanToken: null }),
    );
    const res = await call(
      handler,
      mockReq("/api/scan", "POST", { "x-scan-token": "anything" }),
    );
    assert.equal(res.status, 403);
  });
});

describe("GET /api/memo in live mode reads packs on disk", () => {
  // Two packs with the same symbol ("Jesus") and different mints, written
  // to a temp packs dir: an older pack (-26.8%) and a newer pack
  // (+2402.2%). The detection times are relative to now (2h and 1h ago)
  // so the test does not rot: both are inside the last 24h, which the
  // Pulse test below relies on. getLiveState().packs holds only the
  // newest pack — the latest scan's new packs. That is the bug: /api/memo
  // used to search only that in-memory list, so a brief from an older
  // pack on disk (listed in the Live feed, which reads the disk) could
  // not be published ("Could not load the memo.").
  function makePacksDir(): { dir: string; mintOld: string; mintNew: string } {
    const dir = mkdtempSync(join(tmpdir(), "gerak-packs-"));
    const base = loadAllFixtures(resolve("fixtures"))[0];
    const mintOld = "7xKXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const mintNew = "9mQwbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const oldPack = structuredClone(base);
    oldPack.event.mint = mintOld;
    oldPack.event.symbol = "Jesus";
    oldPack.event.triggerChangePct = -26.8;
    oldPack.event.triggerWindow = "1h";
    oldPack.event.detectedAtUtc = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    oldPack.event.detectedAtWib = "2h ago";
    const newPack = structuredClone(base);
    newPack.event.mint = mintNew;
    newPack.event.symbol = "Jesus";
    newPack.event.triggerChangePct = 2402.2;
    newPack.event.triggerWindow = "1h";
    newPack.event.detectedAtUtc = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString();
    newPack.event.detectedAtWib = "1h ago";
    writeFileSync(join(dir, "jesus-old.json"), JSON.stringify(oldPack));
    writeFileSync(join(dir, "jesus-new.json"), JSON.stringify(newPack));
    return { dir, mintOld, mintNew };
  }

  function liveOptsWithOnlyNewest(dir: string, newest: unknown): AppOptions {
    return demoOpts({
      live: true,
      mode: "live",
      packsDir: dir,
      getLiveState: () => ({
        packs: [newest as never],
        liveCalls: 0,
        lastScanAt: "2026-12-09T01:00:00Z",
        lastScanError: null,
        lastScanStats: null,
        mapCandidates: [],
        categoryChanges: {},
      }),
    });
  }

  it("a brief from an older pack on disk returns 200 from /api/memo/<mint>", async () => {
    const { dir, mintOld, mintNew } = makePacksDir();
    try {
      const newest = JSON.parse(readFileSync(join(dir, "jesus-new.json"), "utf-8"));
      const handler = createHandler(liveOptsWithOnlyNewest(dir, newest));
      // The older pack is NOT in getLiveState().packs — only on disk.
      const res = await call(handler, mockReq(`/api/memo/${mintOld}`));
      assert.equal(res.status, 200, "the older brief's memo is findable on disk");
      const body = JSON.parse(res.body);
      assert.ok(body.memo.includes("Jesus"), "the memo is for Jesus");
      assert.ok(body.memo.includes("-26.8%"), "the memo is the OLD pack's (-26.8%), not the new one's");
      // The newer pack still works too.
      const resNew = await call(handler, mockReq(`/api/memo/${mintNew}`));
      assert.equal(resNew.status, 200);
      assert.ok(JSON.parse(resNew.body).memo.includes("+2402.2%"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("two packs with the same symbol and different mints return the right memo for each mint", async () => {
    const { dir, mintOld, mintNew } = makePacksDir();
    try {
      const newest = JSON.parse(readFileSync(join(dir, "jesus-new.json"), "utf-8"));
      const handler = createHandler(liveOptsWithOnlyNewest(dir, newest));
      const oldRes = await call(handler, mockReq(`/api/memo/${mintOld}`));
      const newRes = await call(handler, mockReq(`/api/memo/${mintNew}`));
      assert.equal(oldRes.status, 200);
      assert.equal(newRes.status, 200);
      const oldMemo = JSON.parse(oldRes.body).memo as string;
      const newMemo = JSON.parse(newRes.body).memo as string;
      assert.notEqual(oldMemo, newMemo, "the two mints have different memos");
      assert.ok(oldMemo.includes("-26.8%"), "mint A gets mint A's memo");
      assert.ok(newMemo.includes("+2402.2%"), "mint B gets mint B's memo");
      // A symbol lookup still works as a fallback (newest Jesus first).
      const symRes = await call(handler, mockReq("/api/memo/Jesus"));
      assert.equal(symRes.status, 200);
      assert.ok(JSON.parse(symRes.body).memo.includes("+2402.2%"), "symbol fallback finds the newest pack");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("/api/map: a tile whose mint has a pack on disk (latest scan built none) is hasPack with the pack's label", async () => {
    const { dir, mintOld } = makePacksDir();
    try {
      const onDisk = JSON.parse(readFileSync(join(dir, "jesus-old.json"), "utf-8"));
      const cand = {
        mint: mintOld,
        symbol: "Jesus",
        changePct: -26.8,
        window: "1h",
        priceUsd: 0.01,
        volumeUsdH24: 100_000,
        logoUrl: null,
        categoryName: "Onchain, unlisted",
        label: "Unknown",
        hasPack: false,
      };
      // Latest scan built 0 new packs (s.packs empty), candidates carry hasPack false.
      const handler = createHandler(
        demoOpts({
          live: true,
          mode: "live",
          packsDir: dir,
          getLiveState: () => ({
            packs: [],
            liveCalls: 0,
            lastScanAt: "2026-12-09T05:22:19Z",
            lastScanError: null,
            lastScanStats: null,
            mapCandidates: [cand as never, { ...cand, mint: "NoPackMintCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC", symbol: "NOPACK" } as never],
            categoryChanges: {},
          }),
        }),
      );
      const res = await call(handler, mockReq("/api/map"));
      assert.equal(res.status, 200);
      const tiles = JSON.parse(res.body).groups.flatMap((g: { tiles: unknown[] }) => g.tiles) as {
        mint: string;
        hasPack: boolean;
        label: string;
      }[];
      const jesus = tiles.find((t) => t.mint === mintOld)!;
      assert.equal(jesus.hasPack, true, "a brief on disk makes the tile linkable");
      assert.equal(jesus.label, computeCauseLabel(onDisk));
      const nope = tiles.find((t) => t.mint.startsWith("NoPackMint"))!;
      assert.equal(nope.hasPack, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a restart does not empty Pulse: /api/pulse uses the last 24h on disk", async () => {
    const { dir } = makePacksDir();
    try {
      // getLiveState().packs is EMPTY (a restart: no scan has run yet),
      // but the packs on disk are from the last 24h.
      const handler = createHandler(
        demoOpts({
          live: true,
          mode: "live",
          packsDir: dir,
          getLiveState: () => ({
            packs: [],
            liveCalls: 0,
            lastScanAt: null,
            lastScanError: null,
            lastScanStats: null,
            mapCandidates: [],
            categoryChanges: {},
          }),
        }),
      );
      const res = await call(handler, mockReq("/api/pulse"));
      assert.equal(res.status, 200);
      const body = JSON.parse(res.body);
      assert.ok(Array.isArray(body.rows), "Pulse returns rows");
      assert.ok(body.rows.length > 0, "Pulse is not empty after a restart");
      // The rows are from the packs on disk (Jesus, the newest pack).
      assert.ok(body.rows.some((r: { symbol: string }) => r.symbol.startsWith("Jesus")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("readServerConfig + /api/solana/blockhash", () => {
  // The bug: SOLANA_CLUSTER (and PORT, HOST, GERAK_POLL_MS,
  // GERAK_SCAN_TOKEN, SOLANA_RPC_URL) were read at module top in
  // server.ts, but loadEnvFile ran later inside main() — so .env values
  // were ignored. A devnet test got a mainnet blockhash and Phantom
  // blocked the memo tx. readServerConfig loads .env FIRST, before any
  // env read, so the .env cluster reaches the blockhash endpoint.
  const ENV_KEYS = ["SOLANA_CLUSTER", "SOLANA_RPC_URL", "PORT", "HOST", "GERAK_POLL_MS", "GERAK_SCAN_TOKEN"];

  function withCleanEnv<T>(fn: () => T): T {
    const saved = new Map<string, string | undefined>();
    for (const k of ENV_KEYS) {
      saved.set(k, process.env[k]);
      delete process.env[k];
    }
    try {
      return fn();
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }

  it("SOLANA_CLUSTER from .env reaches /api/solana/blockhash", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-env-"));
    try {
      writeFileSync(
        join(dir, ".env"),
        "SOLANA_CLUSTER=devnet\nSOLANA_RPC_URL=https://api.devnet.solana.com\n",
      );
      const cfg = withCleanEnv(() => readServerConfig(dir));
      assert.equal(cfg.solanaCluster, "devnet", ".env cluster is read");
      assert.equal(cfg.solanaRpcUrl, "https://api.devnet.solana.com", ".env RPC URL is read");
      // The cluster flows to the blockhash endpoint, which is what the
      // browser uses to build the memo transaction.
      const handler = createHandler(
        demoOpts({
          solanaCluster: cfg.solanaCluster,
          getBlockhash: async () => ({
            blockhash: "11111111111111111111111111111111",
            lastValidBlockHeight: 1,
          }),
        }),
      );
      const res = await call(handler, mockReq("/api/solana/blockhash"));
      assert.equal(res.status, 200);
      const body = JSON.parse(res.body);
      assert.equal(body.cluster, "devnet", "the endpoint reports the .env cluster, not mainnet-beta");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("without .env the defaults stay mainnet-beta", () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-env-"));
    try {
      const cfg = withCleanEnv(() => readServerConfig(dir));
      assert.equal(cfg.solanaCluster, "mainnet-beta");
      assert.equal(cfg.solanaRpcUrl, "https://api.mainnet-beta.solana.com");
      assert.equal(cfg.port, 3000);
      assert.equal(cfg.host, "127.0.0.1");
      assert.equal(cfg.pollMs, 300000);
      assert.equal(cfg.scanToken, null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a real env var wins over .env", () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-env-"));
    try {
      writeFileSync(join(dir, ".env"), "SOLANA_CLUSTER=devnet\n");
      const saved = process.env.SOLANA_CLUSTER;
      process.env.SOLANA_CLUSTER = "mainnet-beta";
      try {
        const cfg = readServerConfig(dir);
        assert.equal(cfg.solanaCluster, "mainnet-beta", "the real env var is not overwritten by .env");
      } finally {
        if (saved === undefined) delete process.env.SOLANA_CLUSTER;
        else process.env.SOLANA_CLUSTER = saved;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("GET /api/memo", () => {
  it("returns 404 for an unknown symbol", async () => {
    const handler = createHandler(demoOpts());
    const res = await call(handler, mockReq("/api/memo/NOSUCHTOKEN"));
    assert.equal(res.status, 404);
    assert.equal(JSON.parse(res.body).ok, false);
  });

  it("returns the memo, program and byte count for a known symbol", async () => {
    const handler = createHandler(demoOpts());
    const res = await call(handler, mockReq("/api/memo/PIXEL"));
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.program, MEMO_PROGRAM_ID);
    assert.equal(typeof body.memo, "string");
    assert.equal(body.bytes, Buffer.byteLength(body.memo, "utf8"));
    assert.ok(body.bytes <= MEMO_MAX_BYTES);
  });
});

describe("startPoller", () => {
  it("does not start a second scan while one runs", async () => {
    let calls = 0;
    let running = 0;
    let maxRunning = 0;
    const scan = async () => {
      calls += 1;
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 50));
      running -= 1;
    };
    const poller = startPoller(10, scan);
    assert.ok(poller);
    await new Promise((r) => setTimeout(r, 250));
    poller!.stop();
    assert.ok(calls >= 2, `expected repeated ticks, got ${calls}`);
    assert.equal(maxRunning, 1);
  });

  it("returns null when the interval is 0 or negative (poller off)", () => {
    assert.equal(startPoller(0, async () => {}), null);
    assert.equal(startPoller(-5, async () => {}), null);
  });
});
