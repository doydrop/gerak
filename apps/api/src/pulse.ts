// pnpm pulse — Daily Pulse card renderer.
// Milestone 1: STUB. Rendering the 1200x675 card (PNG) is not implemented
// yet — that is the day-7 plan. This tool creates NO PNG and posts NOTHING.
// What it prints below is the fixture top-5 list, so the content can still
// be checked.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const pulse = JSON.parse(
  readFileSync(resolve(process.cwd(), "fixtures/pulse-top5.json"), "utf-8"),
) as {
  dateWib: string;
  rows: { symbol: string; changePct: number; window: string; label: string; why: string }[];
};

console.log("GERAK pulse — STUB (milestone 1)");
console.log("Rendering the Daily Pulse 1200x675 card (PNG) is NOT implemented yet (day-7 plan).");
console.log("No PNG created, nothing posted.");
console.log("");
console.log(`Daily Pulse — ${pulse.dateWib} · example data, not a live run`);
for (const r of pulse.rows) {
  const sign = r.changePct > 0 ? "+" : "";
  console.log(`  ${r.symbol.padEnd(7)} ${sign}${r.changePct.toFixed(1)}% (${r.window}) — ${r.label} — ${r.why}`);
}
console.log("");
console.log("Caption + PNG coming on day 7. The data above is from fixtures/pulse-top5.json.");
