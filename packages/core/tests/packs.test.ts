// Tests for the live packs loader (apps/api/src/packs.ts).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadLivePackBriefs, buildBriefsResponse } from "../../../apps/api/src/packs.js";

function writePack(dir: string, fixture: string, detectedAtUtc: string) {
  const pack = JSON.parse(readFileSync(resolve("fixtures", `${fixture}.json`), "utf-8"));
  pack.event.detectedAtUtc = detectedAtUtc;
  writeFileSync(join(dir, `${fixture}.json`), JSON.stringify(pack));
}

describe("loadLivePackBriefs", () => {
  it("returns briefs newest first with the right symbols/labels", () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-packs-"));
    writePack(dir, "pixel", "2026-12-04T12:00:00Z");
    writePack(dir, "bonk", "2026-12-04T10:00:00Z");
    const briefs = loadLivePackBriefs(dir);
    assert.equal(briefs.length, 2);
    assert.equal(briefs[0].symbol, "PIXEL");
    assert.equal(briefs[0].label, "New pool");
    assert.equal(briefs[1].symbol, "BONK");
    assert.equal(briefs[1].label, "Unknown"); // category -2.1% is below the 3% sector bar
    // The brief shape carries what Live/Map/Ask need.
    assert.equal(briefs[0].detectedAtUtc, "2026-12-04T12:00:00Z");
    assert.equal(typeof briefs[0].liquidity.reserveUsd, "number");
    assert.equal(typeof briefs[0].liquidity.volumeUsdH24, "number");
    assert.equal(typeof briefs[0].changesPct.h1, "number");
    assert.ok(briefs[0].bullets.length > 0);
    assert.ok(briefs[0].sources.length > 0);
  });

  it("an empty dir returns []", () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-packs-empty-"));
    assert.deepEqual(loadLivePackBriefs(dir), []);
  });

  it("a missing dir returns []", () => {
    assert.deepEqual(loadLivePackBriefs(join(tmpdir(), "gerak-packs-nope-404")), []);
  });
});

describe("buildBriefsResponse — live mode never serves fixtures", () => {
  it("live + empty packs dir -> empty live feed, not fixtures", () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-packs-live-empty-"));
    const res = buildBriefsResponse({
      live: true,
      packsDir: dir,
      fixtureBriefs: () => loadLivePackBriefs(dir),
      scanTime: null,
    });
    assert.equal(res.source, "live");
    assert.equal(res.exampleData, false);
    assert.deepEqual(res.briefs, []);
    assert.equal(res.scanTime, null);
  });

  it("live + packs on disk -> live briefs", () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-packs-live-"));
    writePack(dir, "pixel", "2026-12-04T12:00:00Z");
    const res = buildBriefsResponse({
      live: true,
      packsDir: dir,
      fixtureBriefs: () => loadLivePackBriefs(dir),
      scanTime: "2026-12-04T12:00:00Z",
    });
    assert.equal(res.source, "live");
    assert.equal(res.exampleData, false);
    assert.equal(res.briefs.length, 1);
    assert.equal(res.briefs[0].symbol, "PIXEL");
  });

  it("demo -> fixtures, honestly labeled as example data", () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-packs-demo-"));
    writePack(dir, "bonk", "2026-12-04T10:00:00Z");
    const res = buildBriefsResponse({
      live: false,
      packsDir: dir,
      fixtureBriefs: () => loadLivePackBriefs(dir),
      scanTime: null,
    });
    assert.equal(res.source, "fixtures");
    assert.equal(res.exampleData, true);
    assert.equal(res.briefs.length, 1);
    assert.equal(res.briefs[0].symbol, "BONK");
  });
});
