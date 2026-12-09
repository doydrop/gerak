// Every fixture's label must match the cause-label rule (packages/core/src/index.ts).
// "Sector rotation" needs a matched CoinGecko category moving >= 3% in the same
// direction as the token. POPCAT was labeled "Sector rotation" while its category
// (Solana Meme, -2.1%) was below the bar — this test catches that class of slip.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { computeCauseLabel, loadPack, CAUSE_THRESHOLDS } from "../src/index.js";

const SECTOR_BAR = CAUSE_THRESHOLDS.categoryMovePct; // 3

type FixtureRow = { symbol: string; changePct: number; label: string; why?: string };

function readJson(rel: string): unknown {
  return JSON.parse(readFileSync(resolve("fixtures", rel), "utf-8"));
}

describe("fixture labels match the cause-label rule", () => {
  it("every pack fixture's expected label is what computeCauseLabel returns", () => {
    for (const name of ["bonk", "orbit", "pixel"]) {
      const pack = loadPack(resolve("fixtures", `${name}.json`));
      assert.ok(pack.expected, `${name}: the fixture must carry an expected label`);
      assert.equal(
        computeCauseLabel(pack),
        pack.expected.label,
        `${name}: expected ${pack.expected.label}, the rule gives ${computeCauseLabel(pack)}`,
      );
    }
  });

  it("no Map tile or Pulse row claims Sector rotation without a >= 3% same-direction sector move", () => {
    // Symbol -> the CoinGecko category move behind it, from the Map fixture.
    const map = readJson("map.json") as {
      groups: { name: string; sectorChange24h: number | null; tiles: FixtureRow[] }[];
    };
    const sectorBySymbol = new Map<string, { group: string; sectorChange24h: number | null }>();
    for (const g of map.groups) {
      for (const t of g.tiles) sectorBySymbol.set(t.symbol, { group: g.name, sectorChange24h: g.sectorChange24h });
    }
    const pulse = readJson("pulse-top5.json") as { rows: FixtureRow[] };
    const rows: { where: string; row: FixtureRow }[] = [
      ...map.groups.flatMap((g) => g.tiles.map((t) => ({ where: `Map ${g.name}`, row: t }))),
      ...pulse.rows.map((r) => ({ where: "Pulse top 5", row: r })),
    ];
    assert.ok(rows.length > 0);
    for (const { where, row } of rows) {
      if (row.label !== "Sector rotation") continue;
      const s = sectorBySymbol.get(row.symbol);
      assert.ok(s, `${where} ${row.symbol}: Sector rotation needs a matched category`);
      assert.notEqual(s.sectorChange24h, null, `${where} ${row.symbol}: the category move is unknown`);
      assert.equal(
        Math.sign(s.sectorChange24h as number),
        Math.sign(row.changePct),
        `${where} ${row.symbol}: the category (${s.sectorChange24h}%) moves the other way`,
      );
      assert.ok(
        Math.abs(s.sectorChange24h as number) >= SECTOR_BAR,
        `${where} ${row.symbol}: the category only moved ${s.sectorChange24h}%, below the ${SECTOR_BAR}% bar`,
      );
    }
  });

  it("POPCAT is Unknown: its category (Solana Meme, -2.1%) is below the 3% bar", () => {
    const pulse = readJson("pulse-top5.json") as { rows: FixtureRow[] };
    const popcat = pulse.rows.find((r) => r.symbol === "POPCAT");
    assert.ok(popcat, "the Pulse fixture must still carry POPCAT");
    assert.equal(popcat.label, "Unknown");
    // The caption names the category and its %, it does not hide behind "softer".
    assert.match(popcat.why ?? "", /Solana Meme/);
    assert.match(popcat.why ?? "", /[−-]2\.1%/);
    const map = readJson("map.json") as {
      groups: { name: string; sectorChange24h: number | null; tiles: FixtureRow[] }[];
    };
    const tile = map.groups
      .flatMap((g) => g.tiles)
      .find((t) => t.symbol === "POPCAT");
    assert.ok(tile, "the Map fixture must still carry POPCAT");
    assert.equal(tile.label, "Unknown");
    const meme = map.groups.find((g) => g.name === "Solana Meme");
    assert.equal(meme?.sectorChange24h, -2.1);
    assert.ok(Math.abs(meme?.sectorChange24h ?? 0) < SECTOR_BAR);
  });
});
