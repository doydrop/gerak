// English-only guard (D9): no Indonesian words in user-facing files.
// Scans apps/api/src, apps/web, packages/core/src, README.md,
// docs/verification.md and .env.example. Never scans tests or fixtures.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BANNED = /\b(dan|yang|tidak|sudah|dulu|waktu|ditemukan)\b/i;

function filesIn(dir: string, exts: string[]): string[] {
  return readdirSync(dir)
    .filter((f) => exts.some((e) => f.endsWith(e)))
    .map((f) => join(dir, f));
}

describe("English only", () => {
  it("no Indonesian words in user-facing files", () => {
    const files = [
      ...filesIn(resolve("apps/api/src"), [".ts"]),
      ...filesIn(resolve("apps/web"), [".html", ".js"]),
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
});
