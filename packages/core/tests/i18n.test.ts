// English-only guard (D9/D12): no Indonesian words in user-facing files.
// Case-insensitive (/i): "TANYA", "Tanya" and "tanya" all fail. Scans
// apps/web (*.html, *.js, styles.css), apps/api/src/scan.ts + server.ts
// (the terminal output), plus packages/core/src, README.md,
// docs/verification.md and .env.example. Never scans tests or fixtures.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BANNED =
  /\b(yang|dari|dan|belum|peta|sumber|batas|percobaan|tidak|sudah|tanya|cari|lihat|buka|harga|waktu|terakhir|semua|kosong|baru|naik|turun)\b/i;

function filesIn(dir: string, exts: string[]): string[] {
  return readdirSync(dir)
    .filter((f) => exts.some((e) => f.endsWith(e)))
    .map((f) => join(dir, f));
}

describe("English only", () => {
  it("no Indonesian words in user-facing files (case-insensitive)", () => {
    const files = [
      ...filesIn(resolve("apps/web"), [".html", ".js"]),
      resolve("apps/web/styles.css"),
      resolve("apps/api/src/scan.ts"),
      resolve("apps/api/src/server.ts"),
      ...filesIn(resolve("packages/core/src"), [".ts"]),
      resolve("README.md"),
      resolve("docs/verification.md"),
      resolve(".env.example"),
    ];
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf-8");
      const m = text.match(BANNED);
      if (m) bad.push(`${f}: ${m[0]}`);
    }
    assert.deepEqual(bad, []);
  });

  it("dates use en-US, never en-GB", () => {
    for (const f of filesIn(resolve("apps/web"), [".html"])) {
      const text = readFileSync(f, "utf-8");
      assert.ok(!text.includes("en-GB"), `${f} still formats dates as en-GB`);
    }
  });
});
