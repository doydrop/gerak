// pnpm pulse — Daily Pulse card renderer.
// Milestone 1: STUB. Render kartu 1200x675 (PNG) belum diimplementasi —
// itu rencana hari ke-7. Tool ini TIDAK membuat PNG dan TIDAK posting
// apa pun. Yang ditampilkan di bawah adalah daftar top-5 dari fixture,
// supaya isinya tetap bisa dicek.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const pulse = JSON.parse(
  readFileSync(resolve(process.cwd(), "fixtures/pulse-top5.json"), "utf-8"),
) as {
  dateWib: string;
  rows: { symbol: string; changePct: number; window: string; label: string; why: string }[];
};

console.log("GERAK pulse — STUB (milestone 1)");
console.log("Render kartu Daily Pulse 1200x675 (PNG) BELUM diimplementasi (rencana hari ke-7).");
console.log("Tidak ada PNG yang dibuat, tidak ada yang di-posting.");
console.log("");
console.log(`Daily Pulse — ${pulse.dateWib} · contoh, bukan live run`);
for (const r of pulse.rows) {
  const sign = r.changePct > 0 ? "+" : "";
  console.log(`  ${r.symbol.padEnd(7)} ${sign}${r.changePct.toFixed(1)}% (${r.window}) — ${r.label} — ${r.why}`);
}
console.log("");
console.log("Caption + PNG menyusul di hari ke-7. Data di atas dari fixtures/pulse-top5.json.");
