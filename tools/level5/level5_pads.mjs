// Level 5 art: replaces the lime-green landing pads with thick cyan plates with a lit lamp block at each end, part of the plate.
//   node tools/level5/level5_pads.mjs [--runtime] [--cyan]
// It also lays dusty air into the empty space (soft cloudy haze and faint out-of-focus particles), thickest around the lighter parts of the map (pale metal, the pads).
// The default look is the glowing spark plug (cream-white ceramic shading to hot amber, warm halo); --cyan is the earlier cool cyan look.
// Reads  assets-src/level5/Mayhem_Level5_Original.bmp   the original level: art and collision in one (non-black = solid)
// Writes assets-src/level5/Mayhem_Level5_Collision.bmp  what the game plays on: the original's solid pixels, black and white
//        assets-src/level5/Mayhem_Level5_Map_256c.bmp   the art: the same rock with the pads redrawn (lamps and glow are art only, not solid)
// --runtime also writes packages/client/public/assets/level5/map.png, which tools/convert_assets.py normally does.
// Pad positions come from the level's platform list (level.json); the lime strip is only partly lime where it crosses rock, so the
// whole strip under each platform is repainted. The first four platforms are the start bases: they glow along the whole plate, the
// other landing places only at their two lamps.
import fs from "node:fs";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const srcPath = join(root, "assets-src/level5/Mayhem_Level5_Original.bmp");
const colPath = join(root, "assets-src/level5/Mayhem_Level5_Collision.bmp");
const outPath = join(root, "assets-src/level5/Mayhem_Level5_Map_256c.bmp");
const platforms = JSON.parse(fs.readFileSync(join(root, "packages/client/public/assets/level5/level.json"), "utf8")).platforms;

const src = fs.readFileSync(srcPath);
const srcOff = src.readUInt32LE(10), W = src.readInt32LE(18), H = Math.abs(src.readInt32LE(22)), bpp = src.readUInt16LE(28);
if (bpp !== 8 || src.readUInt32LE(30) !== 0) throw new Error("need an uncompressed 8-bit BMP");
const rs = (W + 3) & ~3;
// The original declares a palette of 117 colours and its pixels start right after it. The new art needs more colours than that, so it is
// rebuilt here with a full 256-entry palette (headers, palette, pixels): the new colours must live in the file's palette, not past it.
const raw = Buffer.alloc(54 + 1024 + rs * H);
src.copy(raw, 0, 0, 54); src.copy(raw, 54, 54, srcOff); src.copy(raw, 1078, srcOff, srcOff + rs * H);
raw.writeUInt32LE(raw.length, 2); raw.writeUInt32LE(1078, 10); raw.writeUInt32LE(rs * H, 34); raw.writeUInt32LE(256, 46); raw.writeUInt32LE(0, 50);
const off = 1078, at = (x, y) => off + (H - 1 - y) * rs + x;
const pal = Array.from({ length: 256 }, (_, i) => [raw[54 + 4 * i + 2], raw[54 + 4 * i + 1], raw[54 + 4 * i]]);
// Empty space is any pixel whose colour is black, not just palette index 0: the original has black pixels under other indexes too,
// and treating only index 0 as empty left black patches (and let the pad plates and the haze skip them).
const blackAt = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = pal[raw[at(x, y)]]; blackAt[y * W + x] = c[0] === 0 && c[1] === 0 && c[2] === 0 ? 1 : 0; }
const used = new Set(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) used.add(raw[at(x, y)]);
const lime = (c) => c[1] > 180 && c[0] < 120 && c[2] < 120;
const free = [...Array(256).keys()].filter((i) => !used.has(i) && i > 0);
let next = 0; const alloc = (c) => { const i = free[next++]; if (i === undefined) throw new Error("out of palette entries"); raw[54 + 4 * i + 2] = c[0]; raw[54 + 4 * i + 1] = c[1]; raw[54 + 4 * i] = c[2]; pal[i] = c; return i; };
const q4 = (v) => Math.min(255, Math.round(v / 4) * 4);
const ramp = (to, n) => Array.from({ length: n + 1 }, (_, k) => alloc(to.map((v) => q4((v * k) / n)))); // entry 0 is black
const CYAN = process.argv.includes("--cyan");
const PLATE = (CYAN ? [[170, 255, 250], [60, 224, 228], [28, 150, 164], [14, 90, 104]] : [[255, 246, 214], [255, 226, 150], [236, 164, 52], [150, 80, 20]]).map(alloc);
const LAMP = (CYAN ? [[224, 255, 255], [90, 240, 240], [40, 170, 185]] : [[255, 255, 238], [255, 214, 110], [240, 140, 30]]).map(alloc);
const GLOW_RGB = CYAN ? [40, 200, 215] : [255, 176, 64]; // the colour of the brightest light in the air

// Light from the pads goes into one field (0..1) and is drawn together with the dusty haze, through one smooth ramp with white-noise
// dithering. (The first version drew each halo on its own ramp with an ordered dither, which showed as horizontal lines above a long plate.)
const glowField = new Float32Array(W * H);
const glow = (rect, strength, down = false) => { // down: a ceiling pad, whose open space is below it
  const [x0, x1, yTop] = rect;
  for (let y = Math.max(0, yTop - 60); y < Math.min(H, yTop + 60); y++) for (let x = Math.max(0, x0 - 50); x < Math.min(W, x1 + 51); x++) {
    const dxx = Math.max(x0 - x, x - x1, 0), dyy = down ? y - yTop : yTop - y, d = Math.hypot(dxx, dyy > 0 ? dyy * 0.7 : -dyy * 2.2);
    const f = strength * Math.exp(-((d / 12) ** 1.4)); // smooth shoulder, no hard edge
    if (f > glowField[y * W + x]) glowField[y * W + x] = f;
  }
};

let nBase = 0, nOther = 0;
const info = [];
platforms.forEach((p, n) => {
  const isBase = n < 4, yf = p.yflat;
  // the plate: the extent of the original strip (its lime pixels, or lilac for platform 8), not the platform's whole x range, because the
  // platform list is wider than the drawn strip on some pads and painting the extra would colour the rock around it. Every solid pixel
  // in the six rows under the platform line, between the strip's two ends, is painted (only the top two rows are collision; the rest is rock).
  const isStrip = (x, y) => { const c = pal[raw[at(x, y)]]; return lime(c) || (n === 8 && c[0] === 157 && c[1] === 137 && c[2] === 174); };
  let sx0 = Infinity, sx1 = -Infinity;
  for (let y = yf + 1; y <= yf + 4; y++) for (let x = Math.max(0, p.xmin - 12); x <= Math.min(W - 1, p.xmax + 12); x++) if (isStrip(x, y)) { sx0 = Math.min(sx0, x); sx1 = Math.max(sx1, x); }
  const THICK = 6; // rows of plate under the platform line; only solid pixels are painted, so the collision (2 rows) is not touched
  const px = [];
  for (let y = yf + 1; y <= yf + THICK; y++) for (let x = sx0; x <= sx1; x++) if (isStrip(x, y) || !blackAt[y * W + x]) px.push([x, y]);
  if (!px.length) throw new Error("no pad found for platform " + n);
  const x0 = sx0, x1 = sx1, yTop = yf + 1, yBot = yf + THICK;
  const SHADE = [0, 1, 1, 2, 2, 3]; // a bright top edge, shading down to a dark underside
  const LAMPW = 4; // the lamps are the two ends of the plate, as wide as this, in the same rows
  for (const [x, y] of px) { const lampEnd = x < x0 + LAMPW || x > x1 - LAMPW; raw[at(x, y)] = lampEnd ? (y - yTop < 2 ? LAMP[0] : y - yTop < 4 ? LAMP[1] : LAMP[2]) : PLATE[SHADE[y - yTop]]; }
  const lamps = [[x0, x0 + LAMPW - 1], [x1 - LAMPW + 1, x1]];
  if (isBase) { glow([x0, x1, yTop], 0.4); nBase++; } else { for (const [a, b] of lamps) glow([a, b, yTop], 0.28); nOther++; }
  info.push(`${isBase ? "base" : "pad "} ${n} x${x0}-${x1} y${yTop}-${yBot}`);
});
// The upside-down pad in the top left: a lilac strip on the underside of the ceiling that ships bounce off (it is not a platform).
// It is found as the lilac strip that is not platform 8, repainted the same way but mirrored: lit edge at the bottom, glow below.
{
  const lil = (x, y) => { const c = pal[raw[at(x, y)]]; return c[0] === 157 && c[1] === 137 && c[2] === 174; };
  const seenL = new Uint8Array(W * H);
  for (let y = 0; y < 400; y++) for (let x = 0; x < W; x++) {
    if (seenL[y * W + x] || !lil(x, y)) continue;
    const st = [[x, y]], px = []; seenL[y * W + x] = 1;
    while (st.length) { const [cx, cy] = st.pop(); px.push([cx, cy]);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && ny >= 0 && nx < W && ny < 400 && !seenL[ny * W + nx] && lil(nx, ny)) { seenL[ny * W + nx] = 1; st.push([nx, ny]); } } }
    if (px.length < 20) continue;
    const xs = px.map((q) => q[0]), ys = px.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), yTop0 = Math.min(...ys), yBot = Math.max(...ys);
    const yTop = yBot - 5; // six rows ending at the strip's lowest row, painted over the rock above it
    for (let yy = yTop; yy <= yBot; yy++) for (let xx = x0; xx <= x1; xx++) {
      if (!(lil(xx, yy) || !blackAt[yy * W + xx])) continue;
      const lampEnd = xx < x0 + 4 || xx > x1 - 4, r = yBot - yy; // r: rows up from the lit bottom edge
      raw[at(xx, yy)] = lampEnd ? (r < 2 ? LAMP[0] : r < 4 ? LAMP[1] : LAMP[2]) : PLATE[[0, 1, 1, 2, 2, 3][r]];
    }
    for (const [a, b] of [[x0, x0 + 3], [x1 - 3, x1]]) glow([a, b, yBot], 0.28, true);
    info.push(`bounce x${x0}-${x1} y${yTop}-${yBot} (ceiling pad)`);
  }
}
// ---- background: light bleeding out of the lighter parts of the map, as a haze and as drifting motes (art only; empty pixels only) ----
{
  // how much light each solid pixel gives: pale metal and the glowing pads are bright, dark rust gives little
  const src = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = raw[at(x, y)]; if (blackAt[y * W + x]) continue;
    const c = pal[v], L = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    src[y * W + x] = Math.pow(Math.max(0, (L - 70) / 185), 1.3) * (L > 200 ? 2 : 1);
  }
  const blur = (a, r, passes) => { // separable box blur, repeated: close to a Gaussian
    let cur = a;
    for (let p = 0; p < passes; p++) {
      const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
      for (let y = 0; y < H; y++) { let sum = 0; const row = y * W;
        for (let x = -r; x < W + r; x++) { if (x + r < W && x + r >= 0) sum += cur[row + x + r]; if (x - r - 1 >= 0 && x - r - 1 < W) sum -= cur[row + x - r - 1]; if (x >= 0 && x < W) tmp[row + x] = sum / (2 * r + 1); } }
      for (let x = 0; x < W; x++) { let sum = 0;
        for (let y = -r; y < H + r; y++) { if (y + r < H && y + r >= 0) sum += tmp[(y + r) * W + x]; if (y - r - 1 >= 0 && y - r - 1 < H) sum -= tmp[(y - r - 1) * W + x]; if (y >= 0 && y < H) out[y * W + x] = sum / (2 * r + 1); } }
      cur = out;
    }
    return cur;
  };
  const near = blur(src, 8, 3), wide = blur(src, 40, 3);
  const field = new Float32Array(W * H); let fmax = 0;
  for (let i = 0; i < W * H; i++) { field[i] = near[i] * 1.2 + wide[i] * 3.2; fmax = Math.max(fmax, field[i]); }
  for (let i = 0; i < W * H; i++) field[i] = Math.min(1, field[i] / (fmax * 0.32));
  const STEPS = 56; // a long ramp: black, through the dim brown of the dust, to the colour of the light. Many fine steps, so the dither between them is too small to see and the dust grades smoothly
  const HAZE = [0];
  for (let k = 1; k <= STEPS; k++) { const t = k / STEPS, m = Math.min(1, t / 0.45), h = Math.max(0, (t - 0.45) / 0.55); HAZE.push(alloc([0, 1, 2].map((c) => Math.round([112, 64, 28][c] * m * (1 - h) + GLOW_RGB[c] * h)))); }
  let seed = 5; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  // dusty air, not specks: soft cloudy variation (noise blurred at three sizes) in how much light the air holds, plus faint soft-edged
  // out-of-focus particles added into the same field, and the whole thing drawn as one dithered ramp so nothing has a hard edge
  const cloud = (r) => { const n = new Float32Array(W * H); for (let i = 0; i < n.length; i++) n[i] = rnd(); const bl = blur(n, r, 3); let lo = Infinity, hi = -Infinity; for (const v of bl) { lo = Math.min(lo, v); hi = Math.max(hi, v); } for (let i = 0; i < bl.length; i++) bl[i] = (bl[i] - lo) / (hi - lo); return bl; };
  const c1 = cloud(30), c2 = cloud(11), c3 = cloud(4);
  const dust = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) { const nz = 0.5 * c1[i] + 0.3 * c2[i] + 0.2 * c3[i]; dust[i] = 0.72 * (field[i] + 0.07) * (0.25 + 1.5 * nz); }
  // out-of-focus particles: soft round blobs, a few px across, more of them near the light
  let blobs = 0;
  for (let i = 0; i < 60000; i++) {
    const x = Math.floor(rnd() * W), y = Math.floor(rnd() * H), f = field[y * W + x];
    if (rnd() > 0.012 + f * 0.18) continue;
    const rr = 4 + rnd() * 6, amp = 0.06 + rnd() * 0.12 * (0.5 + f); // big, faint and soft: out-of-focus dust, not spots
    for (let dy = -Math.ceil(rr); dy <= Math.ceil(rr); dy++) for (let dx = -Math.ceil(rr); dx <= Math.ceil(rr); dx++) {
      const px_ = x + dx, py_ = y + dy; if (px_ < 0 || py_ < 0 || px_ >= W || py_ >= H) continue;
      dust[py_ * W + px_] += amp * Math.exp(-((dx * dx + dy * dy) / (rr * rr)) * 1.8);
    }
    blobs++;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = at(x, y); if (!blackAt[y * W + x]) continue;
    const nz = 0.5 * c1[y * W + x] + 0.3 * c2[y * W + x] + 0.2 * c3[y * W + x];
    const total = Math.min(1, dust[y * W + x] * 0.45 + glowField[y * W + x] * (0.55 + 0.5 * nz)); // the dust makes the light uneven, as it is in real dusty air
    const lv = Math.floor(total * STEPS + rnd()); // white-noise dither: with this many steps it is invisible, and it has no lattice
    if (lv > 0) raw[p] = HAZE[Math.min(STEPS, lv)];
  }
  const motes = blobs;
  console.log("background: dusty haze with", motes, "soft particles");
}
fs.writeFileSync(outPath, raw);
{ // the collision map: the original's non-black pixels as white, in the format of levels 4 and 6 (8-bit, two colours)
  const orig = src, rows = Buffer.alloc(rs * H);
  let solid = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = orig[srcOff + (H - 1 - y) * rs + x], c = [orig[54 + 4 * v + 2], orig[54 + 4 * v + 1], orig[54 + 4 * v]]; if (c[0] || c[1] || c[2]) { rows[(H - 1 - y) * rs + x] = 1; solid++; } }
  const hdr = Buffer.alloc(62); hdr.write("BM"); hdr.writeUInt32LE(62 + rows.length, 2); hdr.writeUInt32LE(62, 10);
  hdr.writeUInt32LE(40, 14); hdr.writeInt32LE(W, 18); hdr.writeInt32LE(H, 22); hdr.writeUInt16LE(1, 26); hdr.writeUInt16LE(8, 28); hdr.writeUInt32LE(rows.length, 34); hdr.writeInt32LE(2835, 38); hdr.writeInt32LE(2835, 42); hdr.writeUInt32LE(2, 46); hdr.writeUInt32LE(2, 50);
  hdr.set([0, 0, 0, 0, 255, 255, 255, 0], 54);
  fs.writeFileSync(colPath, Buffer.concat([hdr, rows])); console.log("collision map written,", solid, "solid pixels");
}
console.log(`${platforms.length} pads (${nBase} bases, ${nOther} other):\n  ` + info.join("\n  "));
console.log(`palette entries used: ${next} of ${free.length} free`);

if (process.argv.includes("--runtime")) {
  const rgb = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = pal[raw[at(x, y)]]; rgb.set(c, (y * W + x) * 3); }
  const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const scan = Buffer.alloc((W * 3 + 1) * H); for (let y = 0; y < H; y++) rgb.copy(scan, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(H, 4); ih[8] = 8; ih[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(scan, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
  fs.writeFileSync(join(root, "packages/client/public/assets/level5/map.png"), png);
  console.log("wrote packages/client/public/assets/level5/map.png");
}
