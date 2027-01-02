// App icons and favicon from the game's own ship sprite (ship 2 with its thrust flame, over a starfield). A tiny PNG decoder/encoder on node:zlib, no dependencies.
// Run: node tools/make-icons.cjs   (writes packages/client/public/icons/ and favicon.ico)
const fs = require("fs"), zlib = require("zlib");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const SHIPS = path.join(ROOT, "packages/client/public/assets/ships") + "/";
const OUT = path.join(ROOT, "packages/client/public/icons") + "/";
function decode(file) {
  const b = fs.readFileSync(file); let p = 8, w = 0, h = 0; const idat = [];
  while (p < b.length) { const len = b.readUInt32BE(p), type = b.toString("ascii", p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); } else if (type === "IDAT") idat.push(d); p += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), bpp = 4, stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, u = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += u; else if (f === 3) v += (a + u) >> 1;
      else if (f === 4) { const pp = a + u - c, pa = Math.abs(pp - a), pb = Math.abs(pp - u), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      px[y * stride + x] = v & 255;
    }
  }
  return { w, h, px };
}
const crcT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const t = Buffer.from(type), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]); }
function encode(size, rgba) {
  const stride = size * 4, raw = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) { raw[y * (stride + 1)] = 0; rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(size, 0); ih.writeUInt32BE(size, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** ship sprite scaled (nearest, crisp like the game) to `scale` of the icon, over a background function */
function icon(size, shipFile, bg, scale, rot = 0) {
  const s = decode(SHIPS + shipFile), out = Buffer.alloc(size * size * 4), target = Math.round(size * scale), cx = size / 2, cy = size / 2;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let [r, g, b] = bg(x / size, y / size, x, y);
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    const sx = Math.floor(((dx * cos + dy * sin) / target + 0.5) * s.w), sy = Math.floor(((-dx * sin + dy * cos) / target + 0.5) * s.h);
    if (sx >= 0 && sx < s.w && sy >= 0 && sy < s.h) {
      const i = (sy * s.w + sx) * 4, a = s.px[i + 3] / 255;
      r = r * (1 - a) + s.px[i] * a; g = g * (1 - a) + s.px[i + 1] * a; b = b * (1 - a) + s.px[i + 2] * a;
    }
    const o = (y * size + x) * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
  }
  return encode(size, out);
}
const flat = (c) => () => c;
const glow = (c0, c1) => (u, v) => { const d = Math.min(1, Math.hypot(u - 0.5, v - 0.5) * 1.6); return c0.map((a, i) => a + (c1[i] - a) * d); };
const stars = (base) => (u, v, x, y) => { const h = (Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 0) % 1000; return h < 4 ? [200, 210, 230] : base; };

const sky = stars([8, 10, 18]);
const plain = flat([8, 10, 18]);
// the ship is tilted, as in flight; "maskable" icons are cropped to a circle or squircle by the phone, so the ship stays in the middle 60%
const ship = "ship2_thrust.png", tilt = 0.3;
const files = {
  "icon-192.png": icon(192, ship, sky, 0.62, tilt),
  "icon-512.png": icon(512, ship, sky, 0.62, tilt),
  "icon-maskable-512.png": icon(512, ship, sky, 0.5, tilt),
  "apple-touch-icon.png": icon(180, ship, sky, 0.62, tilt),
  "favicon-32.png": icon(32, ship, plain, 0.95, tilt),
  "favicon-16.png": icon(16, ship, plain, 0.95, tilt),
};
for (const [n, b] of Object.entries(files)) fs.writeFileSync(OUT + n, b);
// favicon.ico: an ICO file holding the 32 px and 16 px PNGs
const imgs = [files["favicon-32.png"], files["favicon-16.png"]], sizes = [32, 16];
const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(imgs.length, 4);
let off = 6 + 16 * imgs.length; const dir = [];
imgs.forEach((b, k) => { const e = Buffer.alloc(16); e[0] = sizes[k]; e[1] = sizes[k]; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(b.length, 8); e.writeUInt32LE(off, 12); off += b.length; dir.push(e); });
fs.writeFileSync(path.join(ROOT, "packages/client/public/favicon.ico"), Buffer.concat([head, ...dir, ...imgs]));
console.log("wrote", Object.keys(files).join(", "), "and favicon.ico");
