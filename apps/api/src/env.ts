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
