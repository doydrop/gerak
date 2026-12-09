// Tests for the SPL Memo publish path: memoFingerprint + capMemo
// (packages/core/src/index.ts) and the transaction the browser builds
// (the same shape as apps/web/live.html, cross-checked with
// @solana/web3.js by parsing the serialized message back).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  Transaction,
  TransactionInstruction,
  PublicKey,
  Message,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  loadAllFixtures,
  memoFingerprint,
  capMemo,
} from "../src/index.js";

const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MEMO_MAX_BYTES = 120;

/** Build the exact transaction the Live page builds (live.html). */
function buildPublishTx(
  wallet: PublicKey,
  blockhash: string,
  memo: string,
): Transaction {
  const tx = new Transaction();
  tx.feePayer = wallet;
  tx.recentBlockhash = blockhash;
  tx.add(
    new TransactionInstruction({
      programId: new PublicKey(MEMO_PROGRAM_ID),
      keys: [{ pubkey: wallet, isSigner: true, isWritable: false }],
      data: Buffer.from(memo, "utf8"),
    }),
  );
  return tx;
}

describe("memoFingerprint + capMemo", () => {
  it("the memo is <= 120 bytes for every fixture", () => {
    const packs = loadAllFixtures(resolve("fixtures"));
    assert.ok(packs.length > 0);
    for (const p of packs) {
      const memo = capMemo(memoFingerprint(p), MEMO_MAX_BYTES);
      const bytes = Buffer.byteLength(memo, "utf8");
      assert.ok(bytes <= MEMO_MAX_BYTES, `${p.event.symbol}: ${bytes} bytes`);
      assert.equal(memo.split("|")[0], "GERAK v1");
      assert.ok(memo.includes(p.event.symbol));
      assert.ok(memo.endsWith(memoFingerprint(p).split("|").at(-1)!));
    }
  });

  it("capMemo drops whole fields, never cuts mid-field", () => {
    // A very long symbol pushes the memo past 120 bytes. Every field is
    // dropped whole (confidence, pct, window, symbol) until it fits;
    // the version and the pack hash are always kept.
    const long = "A".repeat(150);
    const memo = `GERAK v1|${long}|1h|+18.4%|Medium|abcdef123456`;
    assert.ok(Buffer.byteLength(memo, "utf8") > MEMO_MAX_BYTES);
    const capped = capMemo(memo, MEMO_MAX_BYTES);
    assert.equal(capped, "GERAK v1|abcdef123456");
    assert.ok(Buffer.byteLength(capped, "utf8") <= MEMO_MAX_BYTES);
    // No partial symbol survives: the symbol is gone whole, not cut.
    // (A run of 10 A's would mean a cut piece of the 150-A symbol.)
    assert.ok(!capped.includes("A".repeat(10)));
  });

  it("capMemo leaves a short memo untouched", () => {
    const memo = "GERAK v1|PIXEL|1h|+18.4%|Medium|abcdef123456";
    assert.equal(capMemo(memo, MEMO_MAX_BYTES), memo);
  });
});

describe("the publish transaction (as the browser builds it)", () => {
  it("has exactly 1 instruction, the Memo program, no System/Token program", () => {
    const packs = loadAllFixtures(resolve("fixtures"));
    const wallet = new PublicKey(
      "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK",
    );
    const blockhash = "11111111111111111111111111111111";
    for (const p of packs) {
      const memo = capMemo(memoFingerprint(p), MEMO_MAX_BYTES);
      const tx = buildPublishTx(wallet, blockhash, memo);
      // In-memory: one instruction, Memo, the wallet as the only signer.
      assert.equal(tx.instructions.length, 1);
      const ix = tx.instructions[0];
      assert.equal(ix.programId.toBase58(), MEMO_PROGRAM_ID);
      assert.deepEqual(ix.keys, [
        { pubkey: wallet, isSigner: true, isWritable: false },
      ]);
      assert.equal(Buffer.from(ix.data).toString("utf8"), memo);
      // Cross-check the serialized message with @solana/web3.js: parse
      // the bytes back and verify the same single Memo instruction.
      const msg = Message.from(tx.serializeMessage());
      assert.equal(msg.instructions.length, 1);
      const prog = msg.accountKeys[msg.instructions[0].programIdIndex];
      assert.equal(prog.toBase58(), MEMO_PROGRAM_ID);
      const sys = new PublicKey(SYSTEM_PROGRAM_ID);
      const tok = new PublicKey(TOKEN_PROGRAM_ID);
      assert.ok(
        !msg.accountKeys.some((k) => k.equals(sys)),
        "no System Program in the message",
      );
      assert.ok(
        !msg.accountKeys.some((k) => k.equals(tok)),
        "no Token Program in the message",
      );
      // The instruction data round-trips through the serialized message
      // (it is stored base58 in the compiled message).
      const data = bs58.decode(msg.instructions[0].data);
      assert.equal(Buffer.from(data).toString("utf8"), memo);
      // The fee payer is the wallet (the only signer).
      assert.equal(msg.accountKeys[0].toBase58(), wallet.toBase58());
    }
  });
});
