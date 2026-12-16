import test from "node:test";
import assert from "node:assert/strict";
import { syntheticButtonBounds, targetIoU } from "./latency-scoring.mjs";

test("synthetic ground truth uses the image dimensions, including a nonstandard height", () => {
  const bitmap = Buffer.alloc(100 * 77 * 4, 255);
  for (let y = 20; y < 25; y++) for (let x = 30; x < 40; x++) {
    bitmap.set([216, 104, 40, 255], (y * 100 + x) * 4);
  }
  const expected = syntheticButtonBounds(bitmap, 100, 77);
  assert.equal(expected.x, 300);
  assert.equal(expected.y, 20 / 77 * 1000);
  assert.equal(expected.height, 5 / 77 * 1000);
  assert.equal(targetIoU(expected, expected), 1);
  assert.equal(targetIoU({ ...expected, displayId: "other" }, expected), 0);
  assert.equal(targetIoU({ ...expected, x: 700 }, expected), 0);
  assert.throws(() => syntheticButtonBounds(Buffer.alloc(100 * 4), 10, 10), /missing/);
});
