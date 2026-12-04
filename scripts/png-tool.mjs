// SPDX-License-Identifier: Apache-2.0
// Read PNG screenshots (8-bit RGB or RGBA, not interlaced, as `herdr-app shot` writes them) with
// Node alone: the smoke test cuts the gallery preview from a real window and checks that group
// headers are drawn by counting their dot colors.
//
//   node scripts/png-tool.mjs crop IN.png OUT.png X Y WIDTH HEIGHT
//   node scripts/png-tool.mjs count IN.png X Y WIDTH HEIGHT '#rrggbb' ...   prints {"#rrggbb": n}
//   node scripts/png-tool.mjs ink IN.png X Y WIDTH HEIGHT   prints how many pixels differ from the
//                                                          box's most common color (its background)
//   node scripts/png-tool.mjs size IN.png X Y WIDTH HEIGHT '#rrggbb' ...   prints {"#rrggbb": [w, h]},
//                                                          the extent of that color's pixels (null: none)
//   node scripts/png-tool.mjs bounds IN.png '#rrggbb' ...   prints {"#rrggbb": [x, y, w, h]}, where in the
//                                                          whole image (null: none)
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync, inflateSync, crc32 } from "node:zlib";
import { pathToFileURL } from "node:url";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function decode(buffer) {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  let offset = 8, header = null;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  if (!header || header.depth !== 8 || ![2, 6].includes(header.color) || header.interlace) throw new Error("only 8-bit RGB/RGBA, non-interlaced PNGs");
  const channels = header.color === 6 ? 4 : 3, stride = header.width * channels;
  const raw = inflateSync(Buffer.concat(data));
  const pixels = Buffer.alloc(header.height * header.width * 4, 255);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < header.height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0, b = previous[i], c = i >= channels ? previous[i - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`unknown PNG filter ${filter}`);
      line[i] = (line[i] + add) & 255;
    }
    for (let x = 0; x < header.width; x++) line.copy(pixels, (y * header.width + x) * 4, x * channels, x * channels + channels);
    previous = line;
  }
  return { width: header.width, height: header.height, pixels };
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

export function encode({ width, height, pixels }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

export function crop(image, x, y, width, height) {
  if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > image.width || y + height > image.height) throw new Error("crop outside the image");
  const pixels = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) image.pixels.copy(pixels, row * width * 4, ((y + row) * image.width + x) * 4, ((y + row) * image.width + x + width) * 4);
  return { width, height, pixels };
}

export function count(image, colors) {
  const out = Object.fromEntries(colors.map((c) => [c, 0]));
  const wanted = new Map(colors.map((c) => [parseInt(c.slice(1), 16), c]));
  for (let p = 0; p < image.pixels.length; p += 4) {
    const hit = wanted.get((image.pixels[p] << 16) | (image.pixels[p + 1] << 8) | image.pixels[p + 2]);
    if (hit) out[hit]++;
  }
  return out;
}

// The box around each color's exact pixels, [x, y, width, height], or null where there are none.
export function bounds(image, colors) {
  const box = new Map(colors.map((c) => [parseInt(c.slice(1), 16), null]));
  for (let p = 0; p < image.pixels.length; p += 4) {
    const key = (image.pixels[p] << 16) | (image.pixels[p + 1] << 8) | image.pixels[p + 2];
    if (!box.has(key)) continue;
    const x = (p / 4) % image.width, y = Math.floor(p / 4 / image.width), b = box.get(key);
    box.set(key, b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)] : [x, y, x, y]);
  }
  return Object.fromEntries(colors.map((c) => {
    const b = box.get(parseInt(c.slice(1), 16));
    return [c, b && [b[0], b[1], b[2] - b[0] + 1, b[3] - b[1] + 1]];
  }));
}

// The width and height of that box.
export function size(image, colors) {
  return Object.fromEntries(Object.entries(bounds(image, colors)).map(([c, b]) => [c, b && b.slice(2)]));
}

export function ink(image) {
  const seen = new Map();
  for (let p = 0; p < image.pixels.length; p += 4) {
    const key = image.pixels.readUInt32BE(p) >>> 8;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return image.width * image.height - Math.max(0, ...seen.values());
}

// Run as a script only, so tests can import the functions above.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const box = (list) => list.map(Number);
  if (command === "crop" && args.length === 6) {
    writeFileSync(args[1], encode(crop(decode(readFileSync(args[0])), ...box(args.slice(2)))));
  } else if (command === "count" && args.length >= 6 && args.slice(5).every((c) => /^#[0-9a-fA-F]{6}$/.test(c))) {
    const colors = args.slice(5).map((c) => c.toLowerCase());
    console.log(JSON.stringify(count(crop(decode(readFileSync(args[0])), ...box(args.slice(1, 5))), colors)));
  } else if (command === "size" && args.length >= 6 && args.slice(5).every((c) => /^#[0-9a-fA-F]{6}$/.test(c))) {
    const colors = args.slice(5).map((c) => c.toLowerCase());
    console.log(JSON.stringify(size(crop(decode(readFileSync(args[0])), ...box(args.slice(1, 5))), colors)));
  } else if (command === "bounds" && args.length >= 2 && args.slice(1).every((c) => /^#[0-9a-fA-F]{6}$/.test(c))) {
    console.log(JSON.stringify(bounds(decode(readFileSync(args[0])), args.slice(1).map((c) => c.toLowerCase()))));
  } else if (command === "ink" && args.length === 5) {
    console.log(ink(crop(decode(readFileSync(args[0])), ...box(args.slice(1)))));
  } else {
    console.error("usage: png-tool.mjs crop IN OUT X Y W H | count IN X Y W H #rrggbb... | size IN X Y W H #rrggbb... | bounds IN #rrggbb... | ink IN X Y W H");
    process.exit(2);
  }
}
