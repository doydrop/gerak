// Page guards: Live/Map/Ask render from /api/briefs and /api/map, with no
// hardcoded fixture brief content left in the static HTML.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const live = readFileSync(resolve("apps/web/live.html"), "utf-8");
const map = readFileSync(resolve("apps/web/map.html"), "utf-8");
const ask = readFileSync(resolve("apps/web/ask.html"), "utf-8");

describe("Live page", () => {
  it("fetches /api/briefs and shows a LIVE badge in live mode", () => {
    assert.ok(live.includes('fetch("/api/briefs")'), "renders from the API");
    assert.ok(live.includes("LIVE"), "LIVE badge text exists");
    assert.ok(live.includes("pill live"), "live pill class exists");
  });

  it("contains no hardcoded fixture brief content", () => {
    assert.ok(!live.includes("$0.00412"), "no hardcoded PIXEL price");
    assert.ok(!live.includes("PIXEL +18.4%"), "no hardcoded PIXEL headline");
    assert.ok(!live.includes("BONK is down"), "no canned BONK answer");
    // "New pool" still appears once — in the evidence-timeline highlight
    // comparison (label === "New pool"), which reads the label from the
    // API; it is logic, not a hardcoded brief.
    assert.equal(live.split("New pool").length - 1, 1);
  });
});

describe("Map page", () => {
  it("uses layoutPads in live mode and the neutral legend text", () => {
    assert.ok(map.includes("layoutPads"), "live mode lays out pads dynamically");
    assert.ok(map.includes("placeTooltip"), "tooltip placement is wired");
    assert.ok(map.includes("Onchain, unlisted"), "neutral legend names the unlisted group");
    assert.ok(map.includes("Bubble <strong>size</strong>"), "legend explains bubble size");
    assert.ok(map.includes("live scan"), "live subtitle text exists");
  });

  it("tooltip side classes never collide with inner element classes", () => {
    // Regression: the side class "tip-top" once doubled as the inner
    // header class, whose display:flex overrode .tip{display:none} and
    // left BONK's tooltip visible without hovering.
    assert.ok(!map.includes(".tip-top{display"), "no .tip-top display rule for the inner header");
    assert.ok(map.includes("tip-head"), "inner tooltip header uses its own class");
  });
});

describe("Ask page", () => {
  it("fetches /api/briefs and answers from live packs", () => {
    assert.ok(ask.includes('fetch("/api/briefs")'), "looks up the brief feed");
    assert.ok(ask.includes("No live brief exists for"), "live not-found text exists");
    assert.ok(ask.includes("No fixture brief exists for"), "demo not-found text exists");
  });

  it("starts with an empty thread, no hardcoded BONK answer", () => {
    assert.ok(ask.includes('<div id="thread"></div>'), "thread starts empty");
    assert.ok(!ask.includes("16.2%"), "no hardcoded BONK move");
    assert.ok(!ask.includes("BONK is down"), "no canned BONK answer");
  });
});
