// pnpm scan — one scan cycle.
// Default (no flag): DRY-RUN fixture replay — example data, no live calls.
// --live: real CoinGecko + GeckoTerminal calls. Requires COINGECKO_API_KEY
// in .env (gitignored). Fails closed (exit 2) when the key is missing.
// --mint <address>: manual "Explain this mint" — bypasses the size rules,
// still skips honeypots and still builds a full evidence pack.
// The key is NEVER printed, logged, or committed.

import { resolve } from "node:path";
import {
  loadAllFixtures,
  passesLiquidityFloor,
  triggerWindow,
  computeCauseLabel,
  computeConfidence,
  renderBriefTemplate,
  formatWib,
  fmtUsd,
  FLOORS,
  SIZE_RULES,
  MAX_BRIEFS_PER_POLL,
  CgClient,
  runLiveScan,
} from "@gerak/core";
import { loadEnvFile, coingeckoApiKey } from "./env.js";

const argv = process.argv.slice(2);
const args = new Set(argv);
const live = args.has("--live");
const mintIdx = argv.indexOf("--mint");
const manualMint = mintIdx >= 0 ? argv[mintIdx + 1] : undefined;

if (manualMint && !live) {
  console.error("GERAK scan: --mint only works with --live (pnpm scan --live --mint <address>).");
  process.exit(2);
}
if (manualMint && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(manualMint)) {
  console.error(`GERAK scan: "${manualMint}" is not a valid Solana mint address (base58, 32-44 characters).`);
  process.exit(2);
}

function printBrief(i: number, b: ReturnType<typeof renderBriefTemplate>): void {
  console.log(`\n--- Brief ${i + 1}: ${b.headline} ---`);
  console.log(`Mint: ${b.mint}`);
  console.log(`Label: ${b.label} · Confidence: ${b.confidence}`);
  console.log(b.priceLine);
  for (const line of b.bullets) console.log(`  • ${line}`);
  console.log("Sources:");
  for (const s of b.sources) console.log(`  [${s.n}] GET ${s.path} · ${s.fetchedAtWib}${s.note ? ` · ${s.note}` : ""}`);
  console.log(`X draft (${b.xDraft.length} chars): ${b.xDraft}`);
}

async function main(): Promise<void> {
  if (!live) {
    // ---- dry-run: fixture replay (unchanged from milestone 1) ----
    const dir = resolve(process.cwd(), "fixtures");
    const packs = loadAllFixtures(dir);
    console.log("GERAK scan — DRY-RUN · FIXTURE REPLAY");
    console.log("Not a live CoinGecko call. No transactions, no signing.");
    console.log(`Time: ${formatWib(new Date())}`);
    console.log(`Floor: reserve >= ${fmtUsd(FLOORS.reserveUsdMin)}, 24h vol >= ${fmtUsd(FLOORS.volumeUsdH24Min)}`);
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
          `  !! fixture expects label=${p.expected.label} conf=${p.expected.confidence}, computed label=${label} conf=${conf} — check the label rules in packages/core`,
        );
      }
      if (ok) {
        console.log(`  -> ${brief.headline}`);
        console.log(`     ${brief.priceLine}`);
      }
    }
    console.log("");
    console.log(`${fired} of ${packs.length} fixtures fired as move events (max 5 per poll).`);
    console.log("Fixture replay done. For a live scan: put COINGECKO_API_KEY in .env, then: pnpm scan --live");
    return;
  }

  // ---- live: fail closed without a key ----
  loadEnvFile();
  const apiKey = coingeckoApiKey();
  if (!apiKey) {
    console.error(
      "GERAK scan --live: COINGECKO_API_KEY not found.\n" +
        "Put it in .env (see .env.example) — NEVER paste a key in chat or terminal history.\n" +
        "Then run again: pnpm scan --live",
    );
    process.exit(2);
  }

  const root = resolve(process.cwd());
  const client = new CgClient({ apiKey });
  console.log("GERAK scan — LIVE · CoinGecko + GeckoTerminal (network: solana)");
  console.log(`Time: ${formatWib(new Date())}`);
  if (manualMint) console.log(`Manual explain: ${manualMint} (size rules skipped, honeypots still skipped)`);
  console.log("");

  let result;
  try {
    result = await runLiveScan(client, {
      packsDir: resolve(root, "data/packs"),
      statePath: resolve(root, "data/state.json"),
      manualMint,
    });
  } catch (err) {
    // Key-free error: message carries endpoint + status only (see CgError).
    console.error(`GERAK scan --live FAILED: ${err instanceof Error ? err.message : String(err)}`);
    console.error("Check: is the Analyst key still valid? Is /ping OK from the laptop? (Never paste the key anywhere.)");
    process.exit(1);
  }

  console.log(`Ping CoinGecko: ${result.pingOk ? "OK" : "FAIL"}`);
  if (result.keyInfo && typeof result.keyInfo === "object") {
    const k = result.keyInfo as Record<string, unknown>;
    const usage = (k["usage"] ?? k["plan"] ?? k["rate_limit"]) as Record<string, unknown> | undefined;
    if (usage) console.log(`Key usage: ${JSON.stringify(usage)}`);
  }
  console.log(`Candidates found: ${result.discovered} (top_gainers_losers: ${result.gainersSolana.checked} checked, ${result.gainersSolana.solana} Solana)`);
  console.log(`Passed size rule: ${result.sizePassed} · passed dedup: ${result.dedupPassed} · packs built: ${result.packsBuilt}`);
  // Why only N packs: cap, attempt budget, or filter — never just the number.
  console.log(
    `Packs built: ${result.packsBuilt} of ${result.attempted} attempted; ${result.notAttempted} candidates not attempted (10 attempts/poll limit).`,
  );
  console.log(
    `  Filtered by floor: ${result.floorFail.total} (reserve < ${fmtUsd(FLOORS.reserveUsdMin)}: ${result.floorFail.reserve}, 24h volume < ${fmtUsd(FLOORS.volumeUsdH24Min)}: ${result.floorFail.volume}) · safety skips (honeypot/NSFW): ${result.safetySkipped} · build errors: ${result.buildErrors} · cap ${MAX_BRIEFS_PER_POLL} briefs/poll: ${result.capHit ? "reached — remaining candidates not attempted" : "not reached"}.`,
  );
  console.log(`Live API calls: ${result.liveCalls} · duration: ${(result.durationMs / 1000).toFixed(1)}s`);
  for (const s of result.skipped) console.log(`  skip ${s.symbol}: ${s.reason}`);
  console.log("");
  result.briefs.forEach((b, i) => printBrief(i, b));
  console.log("");
  console.log(`Pack JSON saved to data/packs/ (${result.files.length} files).`);
  const n = result.briefs.length;
  console.log(`${n} new brief${n === 1 ? "" : "s"}. No transactions, no signing.`);
}

main().catch((err: unknown) => {
  console.error(`GERAK scan: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
