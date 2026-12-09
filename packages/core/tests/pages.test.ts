// Page guards: Live/Map/Ask render from /api/briefs and /api/map, with no
// hardcoded fixture brief content left in the static HTML.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const live = readFileSync(resolve("apps/web/live.html"), "utf-8");
const map = readFileSync(resolve("apps/web/map.html"), "utf-8");
const ask = readFileSync(resolve("apps/web/ask.html"), "utf-8");
const arena = readFileSync(resolve("apps/web/arena.html"), "utf-8");
const pulse = readFileSync(resolve("apps/web/pulse.html"), "utf-8");
const index = readFileSync(resolve("apps/web/index.html"), "utf-8");
const about = readFileSync(resolve("apps/web/about.html"), "utf-8");
const styles = readFileSync(resolve("apps/web/styles.css"), "utf-8");
const server = readFileSync(resolve("apps/api/src/server.ts"), "utf-8");

describe("Live page", () => {
  it("live.html selects the brief named by ?mint= and Map bubbles link to live.html?mint=", () => {
    assert.ok(live.includes('new URLSearchParams(location.search).get("mint")'), "live.html reads ?mint=");
    assert.ok(live.includes("briefIndexForMint(feed"), "live.html picks the feed index for that mint");
    assert.ok(live.includes("renderBrief(feed[selected], live)"), "live.html renders the selected brief");
    assert.ok(map.includes('tile.mint ? "live.html?mint=" + encodeURIComponent(tile.mint)'), "Map bubbles link with the mint");
  });

  it("fetches /api/briefs and shows a LIVE badge in live mode", () => {
    assert.ok(live.includes('fetch("/api/briefs")'), "renders from the API");
    assert.ok(live.includes("LIVE"), "LIVE badge text exists");
    assert.ok(live.includes("pill live"), "live pill class exists");
  });

  it("Live page shows the empty state in live mode with no scan", () => {
    assert.ok(live.includes("No scan yet. Run pnpm scan --live."), "live empty state exists");
    assert.ok(live.includes("No sharp moves yet. The agent scans every 15 minutes."), "scan-ran-but-empty state exists");
    assert.ok(live.includes("See example data"), "empty state links to the demo");
    assert.ok(live.includes("https://demo-gerak.43-156-242-233.sslip.io/live.html"), "demo link URL is the live demo");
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
  it("shows the empty state in live mode with no scan", () => {
    assert.ok(map.includes("No scan yet. Run pnpm scan --live."), "live empty state exists");
    assert.ok(map.includes("No sharp moves yet. The agent scans every 15 minutes."), "scan-ran-but-empty state exists");
    assert.ok(map.includes("See example data"), "empty state links to the demo");
    assert.ok(map.includes("https://demo-gerak.43-156-242-233.sslip.io/live.html"), "demo link URL is the live demo");
  });

  it("uses layoutPads in live mode and the neutral legend text", () => {
    assert.ok(map.includes("layoutPads"), "live mode lays out pads dynamically");
    assert.ok(map.includes("placeTooltip"), "tooltip placement is wired");
    assert.ok(map.includes("Onchain, unlisted"), "neutral legend names the unlisted group");
    assert.ok(map.includes("Bubble <strong>size</strong>"), "legend explains bubble size");
    assert.ok(map.includes("live scan"), "live subtitle text exists");
  });

  it("Onchain pad caps at 8 bubbles with a +N more chip", () => {
    // The cap lives in visibleGroups (bubble.js) — the render uses it, then
    // shows the overflow as a chip in the pad header.
    assert.ok(map.includes("visibleGroups"), "render packs through visibleGroups, which caps the Onchain group");
    assert.ok(map.includes("`+${more} more`"), "overflow is a +N more chip in the pad header");
    assert.ok(map.includes('"chip low"'), "the chip uses the badge style");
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

  it("shows the empty state in live mode with no scan", () => {
    assert.ok(ask.includes("No scan yet. Run pnpm scan --live."), "live empty state replaces the hint when there are no briefs");
    assert.ok(ask.includes("No sharp moves yet. The agent scans every 15 minutes."), "scan-ran-but-empty state exists");
    assert.ok(ask.includes("See example data"), "empty state links to the demo");
    assert.ok(ask.includes("https://demo-gerak.43-156-242-233.sslip.io/live.html"), "demo link URL is the live demo");
  });

  it("starts with a hint, not a blank panel, and no hardcoded BONK answer", () => {
    assert.ok(ask.includes('id="threadHint"'), "empty-chat hint exists");
    assert.ok(ask.includes("Pick a question on the left or type a token symbol."), "hint text is the specified one");
    assert.ok(!ask.includes("16.2%"), "no hardcoded BONK move");
    assert.ok(!ask.includes("BONK is down"), "no canned BONK answer");
  });
});

describe("Arena page", () => {
  it("fetches /api/briefs and renders rounds from live packs in live mode", () => {
    assert.ok(arena.includes('fetch("/api/briefs")'), "rounds come from the API");
    assert.ok(arena.includes("No scan yet. Run pnpm scan --live."), "live empty state exists");
    assert.ok(arena.includes("pill live"), "LIVE pill replaces the example-data pill in live mode");
    assert.ok(arena.includes("gerak-arena-score"), "score stays in localStorage");
    assert.ok(arena.includes("Official label"), "reveal shows the official cause label");
    assert.ok(arena.includes("b.sources"), "reveal cites the brief's sources");
    assert.ok(arena.includes("[${s.n}] ${s.method} ${s.path}"), "each cited source shows its call number and path");
  });

  it("keeps the static fixture rounds as the demo", () => {
    assert.ok(arena.includes("fixture sample"), "demo rounds are labeled as a fixture sample");
    assert.ok(arena.includes("PIXEL"), "demo round is the PIXEL fixture");
  });
});

describe("Pulse page", () => {
  it("fetches /api/briefs and renders the top-5 card from live packs in live mode", () => {
    assert.ok(pulse.includes('fetch("/api/briefs")'), "rows come from the API");
    assert.ok(pulse.includes("No scan yet. Run pnpm scan --live."), "live empty state exists");
    assert.ok(pulse.includes("No sharp moves yet. The agent scans every 15 minutes."), "scan-ran-but-empty state exists");
    assert.ok(pulse.includes("See example data"), "empty state links to the demo");
    assert.ok(pulse.includes("https://demo-gerak.43-156-242-233.sslip.io/live.html"), "demo link URL is the live demo");
    assert.ok(pulse.includes("pill live"), "LIVE pill replaces the example-data pill in live mode");
    assert.ok(pulse.includes("Live data · latest scan"), "live date line replaces the example-data line");
  });

  it("keeps the static fixture card as the demo", () => {
    assert.ok(pulse.includes("fixture sample"), "demo card is labeled as a fixture sample");
    assert.ok(pulse.includes("ORBIT"), "demo card has the ORBIT fixture row");
  });
});

describe("Landing page", () => {
  it("fetches /api/health and /api/briefs for live stats", () => {
    assert.ok(index.includes('fetch("/api/health")'), "stats come from the health endpoint");
    assert.ok(index.includes('fetch("/api/briefs")'), "brief count comes from the feed");
    assert.ok(index.includes("Tokens scanned"), "tokens-scanned stat exists");
    assert.ok(index.includes("Sharp moves"), "triggers stat exists");
    assert.ok(index.includes("Last scan"), "last-scan stat exists");
    assert.ok(index.includes("No scan yet. Run pnpm scan --live."), "live empty state exists");
  });

  it("/api/health exposes lastScanStats for the Landing stats", () => {
    // The Landing fills its three stats from health.lastScanStats
    // (discovered, briefs, liveCalls) + health.lastScanAt.
    assert.ok(server.includes("lastScanStats = {"), "runScan records the latest scan's counts");
    assert.ok(server.includes("discovered: res.discovered"), "tokens scanned comes from the scan result");
    assert.ok(server.includes("briefs: res.briefs.length"), "triggers count comes from the scan result");
    assert.ok(server.includes("liveCalls: res.liveCalls"), "live API calls come from the scan result");
    assert.ok(server.includes("durationMs: res.durationMs"), "scan duration comes from the scan result");
    assert.ok(server.includes("lastScanStats,"), "the health response carries lastScanStats");
    assert.ok(server.includes("lastScanAt,"), "the health response carries lastScanAt");
  });

  it("Map card says bubble size is 24h volume, not tile size", () => {
    assert.ok(index.includes("Bubble size is 24h volume; color is the % change."), "Map card text is the specified one");
    assert.ok(!index.includes("Tile size is volume"), "old tile wording is gone");
  });
});

describe("About page", () => {
  it("has no EXAMPLE DATA badge and no mockup wording", () => {
    assert.ok(!about.includes("Example data"), "no EXAMPLE DATA badge");
    assert.ok(!about.includes("mockup"), "no mockup wording");
    assert.ok(about.includes("In <strong>--live</strong> mode"), "About explains live vs demo");
    assert.ok(about.includes("Token logos come from CoinGecko and GeckoTerminal"), "About states where token logos come from");
  });
});

describe("Footers", () => {
  it("every page footer reads GERAK · Long Tail · AI Agents, no mockup wording", () => {
    for (const [name, text] of [["live", live], ["map", map], ["ask", ask], ["arena", arena], ["pulse", pulse], ["index", index], ["about", about]]) {
      assert.ok(text.includes("GERAK · Long Tail · AI Agents"), `${name} footer has the new text`);
      assert.ok(!text.toLowerCase().includes("mockup"), `${name} footer has no mockup wording`);
    }
    assert.ok(!styles.includes("mockup"), "no mockup wording in the stylesheet");
  });

  it("no page still calls its heading TANYA GERAK", () => {
    for (const [name, text] of [["live", live], ["ask", ask]]) {
      assert.ok(!text.includes("Tanya GERAK"), `${name} heading is not TANYA GERAK`);
      assert.ok(text.includes("ASK GERAK"), `${name} heading is ASK GERAK`);
    }
  });
});

describe("Pixel headings (Silkscreen, self-hosted)", () => {
  it("the woff2 files and the OFL license live in apps/web/fonts", () => {
    for (const f of ["silkscreen-400.woff2", "silkscreen-700.woff2", "OFL.txt"]) {
      const p = resolve("apps/web/fonts", f);
      assert.ok(existsSync(p), `${f} is self-hosted`);
    }
    // WOFF2 magic bytes: "wOF2".
    for (const w of ["400", "700"]) {
      const buf = readFileSync(resolve(`apps/web/fonts/silkscreen-${w}.woff2`));
      assert.equal(buf.subarray(0, 4).toString("ascii"), "wOF2", `silkscreen-${w} is a real woff2`);
      assert.ok(buf.length > 1000, `silkscreen-${w} is not empty`);
    }
    assert.ok(readFileSync(resolve("apps/web/fonts/OFL.txt"), "utf-8").includes("SIL Open Font License"), "OFL license is bundled");
  });

  it("styles.css loads Silkscreen from local files, never a CDN", () => {
    assert.ok(styles.includes('@font-face{font-family:"Silkscreen"'), "@font-face for Silkscreen exists");
    assert.ok(styles.includes('url("fonts/silkscreen-400.woff2")'), "400 loads locally");
    assert.ok(styles.includes('url("fonts/silkscreen-700.woff2")'), "700 loads locally");
    for (const [name, text] of [["styles", styles], ["live", live], ["map", map], ["ask", ask], ["arena", arena], ["pulse", pulse], ["index", index], ["about", about]]) {
      assert.ok(!text.includes("fonts.googleapis.com"), `${name} never loads Google Fonts CSS`);
      assert.ok(!text.includes("fonts.gstatic.com"), `${name} never loads Google Fonts files`);
    }
  });

  it("logo, page titles, card headings, pills and badges use Silkscreen", () => {
    assert.ok(styles.includes(".brand,h1,h2,.hero h1,.pill,.chip,.credit,.pbrand,.ptitle"), "pixel rule covers logo, titles, headings, pills and badges");
    assert.ok(styles.includes('font-family:"Silkscreen"'), "pixel rule sets the Silkscreen family");
    assert.ok(styles.includes("text-transform:uppercase;letter-spacing:.04em"), "pixel rule is uppercase with 0.04em spacing");
    // Numbers inside a page title stay in the body font.
    assert.ok(styles.includes("h1 .up,h1 .dn{font-family:Inter,sans-serif}"), "title % numbers stay in Inter");
  });
});

describe("Vercel front (vercel-front branch)", () => {
  it("vercel.json serves apps/web as a static site and proxies /api to the VPS", () => {
    const cfg = JSON.parse(readFileSync(resolve("vercel.json"), "utf-8"));
    assert.equal(cfg.outputDirectory, "apps/web", "static output is apps/web");
    assert.equal(cfg.framework, null, "no framework");
    assert.equal(cfg.buildCommand, "", "no build step");
    assert.equal(cfg.installCommand, "echo skip", "no install step");
    assert.equal(cfg.cleanUrls, false, "cleanUrls stays off");
    assert.equal(cfg.rewrites.length, 1, "one rewrite");
    assert.equal(cfg.rewrites[0].source, "/api/:path*", "rewrite catches /api/*");
    assert.equal(
      cfg.rewrites[0].destination,
      "https://gerak.43-156-242-233.sslip.io/api/:path*",
      "rewrite points at the VPS API",
    );
  });

  it("no page calls an absolute localhost URL (relative /api only)", () => {
    for (const [name, text] of [["live", live], ["map", map], ["ask", ask], ["arena", arena], ["pulse", pulse], ["index", index], ["about", about]]) {
      assert.ok(!text.includes("http://localhost"), `${name} has no http://localhost URL`);
      assert.ok(!text.includes("http://127.0.0.1"), `${name} has no http://127.0.0.1 URL`);
      assert.ok(!text.includes("https://localhost"), `${name} has no https://localhost URL`);
    }
  });

  it("the About page states the real-wallet devnet test", () => {
    assert.ok(about.includes("Tested end to end with a real Phantom wallet on Solana devnet."), "About states the devnet test");
    assert.ok(!about.includes("Real-wallet acceptance has not been tested yet."), "stale untested sentence is gone");
  });
});
