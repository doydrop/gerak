// GERAK Live chart points — windowed changes to a price line.
// The pack's changesPct is NOT a price series: each value is the % change
// over one window ending now. Plotting those raw values slopes down
// whenever the longer window moved more, even when the trigger is
// +58.9%. Reconstructing the implied price levels (100 = now) gives a
// line whose shape matches the sign of the move.
import test from "node:test";
import assert from "node:assert/strict";
import {
  windowPricePoints,
  priceLevelAt,
  windowLabel,
  WINDOW_ORDER,
} from "../../../apps/web/chart-points.js";

test("window order is oldest to newest: 24h -> 6h -> 1h -> 5m -> now", () => {
  assert.deepEqual(WINDOW_ORDER, ["h24", "h6", "h1", "m5"]);
  const pts = windowPricePoints({ h24: 31.2, h6: 24.6, h1: 18.4, m5: 2.1 });
  assert.deepEqual(
    pts.map((p) => p.label),
    ["24h", "6h", "1h", "5m", "now"],
  );
});

test("a positive trigger rises: PIXEL (+18.4% 1h) is a rising line", () => {
  // The fixture's own windowed changes, which plotted raw slope DOWN
  // (31.2 -> 24.6 -> 18.4 -> 2.1) even though the trigger is +18.4%.
  const pts = windowPricePoints({ h24: 31.2, h6: 24.6, h1: 18.4, m5: 2.1 });
  const values = pts.map((p) => p.value);
  // Strictly rising (each price level is higher than the one before).
  for (let i = 1; i < values.length; i++) {
    assert.ok(values[i] > values[i - 1], `point ${i} (${values[i]}) should be above point ${i - 1} (${values[i - 1]})`);
  }
  assert.equal(pts[pts.length - 1].value, 100);
});

test("a negative trigger falls: BONK (-16.2% 6h) ends below where it starts", () => {
  const pts = windowPricePoints({ h24: -9.8, h6: -16.2, h1: -4.3, m5: -0.8 });
  assert.ok(pts[pts.length - 1].value < pts[0].value, "a negative move ends below its start");
  assert.equal(pts[pts.length - 1].value, 100);
});

test("only the windows the pack has are plotted (plus now)", () => {
  const pts = windowPricePoints({ h1: 58.9, m5: 3.0 });
  assert.deepEqual(
    pts.map((p) => p.label),
    ["1h", "5m", "now"],
  );
});

test("no windows means no points; one window still draws (window + now)", () => {
  assert.deepEqual(windowPricePoints({}), []);
  assert.deepEqual(windowPricePoints({ h1: 10 }), [{ label: "1h", value: 100 / 1.1 }, { label: "now", value: 100 }]);
});

test("priceLevelAt reconstructs the price then: +100% means it doubled", () => {
  const level = (c: number | null | undefined) => {
    const v = priceLevelAt(c);
    assert.ok(v !== null, `priceLevelAt(${c}) should not be null`);
    return v;
  };
  assert.ok(Math.abs(level(100) - 50) < 1e-9);
  assert.ok(Math.abs(level(0) - 100) < 1e-9);
  assert.ok(Math.abs(level(-50) - 200) < 1e-9);
  assert.equal(priceLevelAt(-100), 0);
  assert.equal(priceLevelAt(null), null);
  assert.equal(priceLevelAt(undefined), null);
});

test("windowLabel names each window", () => {
  assert.equal(windowLabel("h24"), "24h");
  assert.equal(windowLabel("h6"), "6h");
  assert.equal(windowLabel("h1"), "1h");
  assert.equal(windowLabel("m5"), "5m");
});
