// Tests for the HTTP handler (apps/api/src/app.ts) and the poller
// (apps/api/src/poller.ts). The handler is called directly with mock
// req/res objects — no real server, no real CoinGecko calls, no real scan.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  createHandler,
  MEMO_PROGRAM_ID,
  MEMO_MAX_BYTES,
  type AppOptions,
} from "../../../apps/api/src/app.js";
import { startPoller } from "../../../apps/api/src/poller.js";
import { loadAllFixtures } from "../src/index.js";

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
