// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { decode, encode, crop, count, ink, size, bounds } from "../scripts/png-tool.mjs";

// image(width, height, paint): an RGBA image, paint(x, y) -> [r, g, b] or undefined (background).
function image(width, height, paint = () => undefined) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y) ?? [241, 241, 238];
      pixels.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
}

test("ink counts the pixels that are not the background", () => {
  const dot = image(10, 10, (x, y) => (x >= 2 && x < 5 && y >= 2 && y < 4 ? [152, 152, 154] : undefined));
  assert.equal(ink(dot), 6);
  assert.equal(ink(image(10, 10)), 0);
});

test("ink ignores alpha and looks only inside a crop", () => {
  const dot = image(10, 10, (x, y) => (x === 8 && y === 8 ? [0, 0, 0] : undefined));
  dot.pixels[3] = 0; // a transparent background pixel is still background
  assert.equal(ink(dot), 1);
  assert.equal(ink(crop(dot, 0, 0, 5, 5)), 0);
});

test("ink survives a PNG round trip, as with real screenshots", () => {
  const two = image(6, 4, (x, y) => (y === 1 && x < 2 ? [59, 111, 216] : undefined));
  const back = decode(encode(two));
  assert.equal(ink(back), 2);
  assert.deepEqual(count(back, ["#3b6fd8"]), { "#3b6fd8": 2 });
});

test("size and bounds give the extent of each color's pixels, null when absent", () => {
  const bar = image(20, 10, (x, y) => (x >= 3 && x < 15 && y >= 4 && y < 7 ? [59, 111, 216] : undefined));
  assert.deepEqual(size(decode(encode(bar)), ["#3b6fd8", "#2f9e6e"]), { "#3b6fd8": [12, 3], "#2f9e6e": null });
  assert.deepEqual(size(crop(bar, 0, 0, 10, 10), ["#3b6fd8"]), { "#3b6fd8": [7, 3] });
  assert.deepEqual(bounds(bar, ["#3b6fd8", "#2f9e6e"]), { "#3b6fd8": [3, 4, 12, 3], "#2f9e6e": null });
});
