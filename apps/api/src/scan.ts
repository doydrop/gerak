// pnpm scan — one scan cycle, dry-run.
// Milestone 1: replays the recorded fixtures and shows which ones would
// fire as move events under the floor + size rules. This is EXAMPLE DATA,
// not a live CoinGecko call. --live refuses until the live scan lands.

import { resolve } from "node:path";
import {
  loadAllFixtures,
  passesLiquidityFloor,
  triggerWindow,
  computeCauseLabel,
  computeConfidence,
  renderBriefTemplate,
  formatWib,
  FLOORS,
  SIZE_RULES,
} from "@gerak/core";

const args = new Set(process.argv.slice(2));
if (args.has("--live")) {
  console.error(
    "GERAK scan: --live belum diimplementasi (milestone 1: fixture only).\n" +
      "Live scan butuh COINGECKO_API_KEY di .env dan datang di milestone berikutnya.",
  );
  process.exit(2);
}

const dir = resolve(process.cwd(), "fixtures");
const packs = loadAllFixtures(dir);

console.log("GERAK scan — DRY-RUN · CONTOH / FIXTURE REPLAY");
console.log("Bukan live CoinGecko call. Tidak ada transaksi, tidak ada signing.");
console.log(`Waktu: ${formatWib(new Date())}`);
console.log(`Floor: reserve >= $${FLOORS.reserveUsdMin}, 24h vol >= $${FLOORS.volumeUsdH24Min}`);
console.log(`Size: 1h >= ${SIZE_RULES["1h"]}% | 6h >= ${SIZE_RULES["6h"]}% | 24h >= ${SIZE_RULES["24h"]}%`);
console.log("");

let fired = 0;
for (const p of packs) {
  const floor = passesLiquidityFloor(p);
  const win = triggerWindow(p);
  const label = computeCauseLabel(p);
  const conf = computeConfidence(p);
  const brief = renderBriefTemplate(p);
  const ok = floor.pass && win !== null;
  if (ok) fired++;
  console.log(
    `${ok ? "FIRE " : "skip "} ${p.event.symbol.padEnd(6)} ${p.event.triggerChangePct > 0 ? "+" : ""}${p.event.triggerChangePct.toFixed(1)}% (${p.event.triggerWindow})  floor:${floor.pass ? "ok" : "FAIL (" + floor.reasons.join("; ") + ")"}  trigger:${win ?? "none"}  label:${label}  conf:${conf}`,
  );
  if (p.expected && (label !== p.expected.label || conf !== p.expected.confidence)) {
    console.log(
      `  !! fixture expects label=${p.expected.label} conf=${p.expected.confidence}, computed label=${label} conf=${conf} — cek aturan label di packages/core`,
    );
  }
  if (ok) {
    console.log(`  -> ${brief.headline}`);
    console.log(`     ${brief.priceLine}`);
  }
}
console.log("");
console.log(`${fired} dari ${packs.length} fixture lolos jadi move event (maks 5 per poll).`);
console.log("Contoh selesai. Untuk live scan, tunggu milestone berikutnya + isi COINGECKO_API_KEY di .env.");
