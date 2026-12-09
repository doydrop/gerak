// Minimal .env loader — no dependency, no values ever logged.
// Reads KEY=VALUE lines (ignores comments / blank lines / `export ` prefix),
// sets process.env only when the key is not already set. Quoted values are
// unquoted. The file itself stays gitignored; nothing here prints a value.

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

export function loadEnvFile(dir: string = process.cwd()): string | null {
  const file = resolve(dir, ".env");
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf-8");
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const body = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = body.indexOf("=");
    if (eq <= 0) continue;
    const key = body.slice(0, eq).trim();
    let val = body.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) process.env[key] = val;
  }
  return file;
}

/** Returns the CoinGecko key or null. The value is never printed. */
export function coingeckoApiKey(): string | null {
  const v = process.env.COINGECKO_API_KEY;
  return v && v.trim() !== "" ? v : null;
}

// Server config, read AFTER the .env file is loaded: the values in .env
// (SOLANA_RPC_URL, SOLANA_CLUSTER, PORT, HOST, GERAK_POLL_MS,
// GERAK_SCAN_TOKEN) must reach the server. Reading them before
// loadEnvFile runs meant .env was silently ignored — a devnet test got a
// mainnet blockhash and Phantom blocked the memo tx. loadEnvFile only
// sets keys not already in the real environment, so a real env var still
// wins over .env.
export function readServerConfig(envDir: string): {
  port: number;
  host: string;
  pollMs: number;
  scanToken: string | null;
  solanaRpcUrl: string;
  solanaCluster: string;
} {
  loadEnvFile(envDir);
  return {
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? "127.0.0.1",
    // Poll interval in ms (default 5 minutes). 0 = no polling, scan once.
    pollMs: Number(process.env.GERAK_POLL_MS ?? 300000),
    // Scan token: POST /api/scan needs this value in the x-scan-token
    // header. Unset (or empty) = the endpoint stays closed.
    scanToken: process.env.GERAK_SCAN_TOKEN?.trim()
      ? process.env.GERAK_SCAN_TOKEN
      : null,
    solanaRpcUrl: process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com",
    solanaCluster: process.env.SOLANA_CLUSTER ?? "mainnet-beta",
  };
}
