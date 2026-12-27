"""Convert legacy Mayhem 2 assets (8-bit BMP, black = transparent) into runtime assets.

Usage: python tools/convert_assets.py [path-to-legacy-mayhem-repo]
Default legacy path: ../mayhem

The level collision bitmaps live in this repo, in assets-src/levelN/ (see assets-src/README.md): edit those, then re-run.
The converter reads them from there first and falls back to the legacy repo for any that are missing.

Outputs to packages/client/public/assets/. Re-run is idempotent.
Scope: levels 1-6, the 4 ships, explosion sheet, powerups, sound effects.
"""
import base64, json, os, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(os.path.dirname(ROOT), "mayhem")
OUT = os.path.join(ROOT, "packages", "client", "public", "assets")
KEEP = os.path.join(ROOT, "assets-src")  # the collision sources kept in this repo


def out(*p):
    path = os.path.join(OUT, *p)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return path


def black_to_alpha(path):
    im = Image.open(path).convert("RGB")
    px = im.load()
    rgba = Image.new("RGBA", im.size)
    rp = rgba.load()
    for y in range(im.size[1]):
        for x in range(im.size[0]):
            r, g, b = px[x, y]
            rp[x, y] = (r, g, b, 0 if (r, g, b) == (0, 0, 0) else 255)
    return rgba


def pack_bits(flags):
    data = bytearray((len(flags) + 7) // 8)
    for i, f in enumerate(flags):
        if f:
            data[i >> 3] |= 0x80 >> (i & 7)  # MSB first
    return bytes(data)


def read_bmp8_solid(path):
    """Solid flags (palette colour != black) for an uncompressed 8-bit BMP, read directly.
    Pillow mis-reads level 6's 8-bit, 2-colour collision bitmap as 1-bit (wrong pixel count)."""
    import struct
    raw = open(path, "rb").read()
    off = struct.unpack_from("<I", raw, 10)[0]
    dib = struct.unpack_from("<I", raw, 14)[0]
    w, h, _planes, bpp, comp = struct.unpack_from("<iiHHI", raw, 18)
    assert bpp == 8 and comp == 0, "expected an uncompressed 8-bit BMP"
    ncol = struct.unpack_from("<I", raw, 46)[0] or 256
    pal = [raw[14 + dib + 4 * i: 14 + dib + 4 * i + 3] != b"\x00\x00\x00" for i in range(ncol)]
    rowsz = (w + 3) // 4 * 4
    flip = h > 0  # bottom-up rows
    h = abs(h)
    flags = []
    for y in range(h):
        r = (h - 1 - y) if flip else y
        flags.extend(pal[v] for v in raw[off + r * rowsz: off + r * rowsz + w])
    return w, h, flags


# --- levels 1-6 ---------------------------------------------------------------
# Data from battle_sequence.cpp: platforms (xmin, xmax, yflat), edge data, and level 1's warp zone.
EDGE_PLAIN = {"leftx": 0, "rightx": 791, "topy": 0, "bottomy": 1500, "wrapx": False, "wrapy": False}
EDGE_WRAP = {"leftx": 0, "rightx": 790, "topy": 0, "bottomy": 1500, "wrapx": True, "wrapy": False}
LEVELS = [
    {"platforms": [[464, 513, 333], [60, 127, 1045], [428, 497, 531], [504, 568, 985], [178, 241, 875],
                    [8, 37, 187], [302, 351, 271], [434, 521, 835], [499, 586, 1165], [68, 145, 1181]],
     "edge": EDGE_PLAIN,
     # warp zone: a ship inside the 'from' box is moved to 'to' (velocity kept). Hard-coded in warp_zone().
     "warps": [{"from": {"ymax": 160, "xmin": 174, "xmax": 184}, "to": {"x": 344, "y": 1052}},
               {"from": {"ymin": 1053, "xmin": 339, "xmax": 349}, "to": {"x": 179, "y": 165}}]},
    {"platforms": [[201, 259, 175], [21, 92, 1087], [552, 615, 513], [468, 525, 915],
                    [546, 599, 327], [660, 697, 447], [350, 435, 621], [596, 697, 1141]], "edge": EDGE_PLAIN},
    {"platforms": [[14, 65, 111], [38, 93, 1121], [713, 760, 231], [473, 540, 617], [565, 616, 459],
                    [343, 398, 207], [316, 385, 805], [492, 548, 987], [66, 145, 1180]], "edge": EDGE_PLAIN},
    # level 4 is new (built by tools/level4/level4_generator.py, platforms from its P list); it has its own collision bitmap and wraps
    {"platforms": [[110, 175, 213], [700, 760, 165], [185, 245, 1110], [560, 625, 1125], [45, 100, 585],
                    [375, 430, 305], [445, 510, 665], [635, 690, 500], [300, 365, 918]], "edge": EDGE_WRAP,
     "collision": "Mayhem_Level4_Collision.bmp"},
    {"platforms": [[504, 568, 985], [464, 513, 333], [428, 497, 531], [178, 241, 875], [8, 37, 187],
                    [302, 351, 271], [434, 521, 835], [60, 127, 1045], [348, 377, 1089], [499, 586, 1165],
                    [68, 145, 1181]], "edge": EDGE_WRAP,
     "collision": "Mayhem_Level5_Collision.bmp"},  # level 5's art has its own pads and lamps (tools/level5/), so it has a separate collision bitmap
    {"platforms": [[19, 69, 111], [32, 84, 1121], [556, 607, 459], [487, 547, 617], [705, 755, 231],
                    [344, 393, 207], [326, 377, 805], [502, 554, 987], [66, 145, 1180]], "edge": EDGE_WRAP,
     "collision": "Mayhem_Level6_Collision.bmp"},  # level 6 has a separate collision bitmap
]
for n, spec in enumerate(LEVELS, start=1):
    lvl = os.path.join(SRC, "assets", f"level{n}")
    art = os.path.join(KEEP, f"level{n}", f"Mayhem_Level{n}_Map_256c.bmp")  # the art kept in this repo wins over the legacy one
    m = Image.open(art if os.path.exists(art) else os.path.join(lvl, f"Mayhem_Level{n}_Map_256c.bmp")).convert("RGB")
    m.save(out(f"level{n}", "map.png"))
    mini = os.path.join(KEEP, f"level{n}", f"Mini_map{n}.bmp")  # a minimap kept in this repo wins over the legacy one
    Image.open(mini if os.path.exists(mini) else os.path.join(lvl, f"Mini_map{n}.bmp")).convert("RGB").save(out(f"level{n}", "minimap.png"))
    # solid = any non-black pixel of the collision bitmap (levels 1-5 use the art itself)
    w, h = m.size
    cname = spec.get("collision", f"Mayhem_Level{n}_Map_256c.bmp")
    kept = os.path.join(KEEP, f"level{n}", cname)
    cw, ch, solid = read_bmp8_solid(kept if os.path.exists(kept) else os.path.join(lvl, cname))
    assert (cw, ch) == (w, h)
    with open(out(f"level{n}", "collision.bin"), "wb") as f:
        f.write(pack_bits(solid))
    level = {
        "id": f"level{n}",
        "name": f"Level {n}",
        "width": w,
        "height": h,
        "platforms": [{"xmin": a, "xmax": b, "yflat": y} for a, b, y in spec["platforms"]],
        "edge": spec["edge"],
        "warps": spec.get("warps", []),
        "assets": {"map": f"level{n}/map.png", "minimap": f"level{n}/minimap.png", "collision": f"level{n}/collision.bin"},
    }
    with open(out(f"level{n}", "level.json"), "w") as f:
        json.dump(level, f, indent=2)
with open(out("levels.json"), "w") as f:
    json.dump({"levels": [{"id": f"level{n}", "name": f"Level {n}"} for n in range(1, len(LEVELS) + 1)]}, f, indent=2)

# --- ships -----------------------------------------------------------------
ships = {}
for n in range(1, 5):
    base = f"ship{n}"
    for suffix, name in (("_256c", base), ("_thrust_256c", base + "_thrust"),
                         ("_thrust2_256c", base + "_thrust2"), ("_shield_256c", base + "_shield")):
        black_to_alpha(os.path.join(SRC, "assets", "default", f"ship{n}{suffix}.bmp")).save(out("ships", name + ".png"))
    # collision source = the normal sprite, non-black pixels (as the original builds its masks)
    im = Image.open(os.path.join(SRC, "assets", "default", f"ship{n}_256c.bmp")).convert("RGB")
    p = im.load()
    flags = [p[x, y] != (0, 0, 0) for y in range(32) for x in range(32)]
    ships[base] = base64.b64encode(pack_bits(flags)).decode()
with open(out("ships", "ships.json"), "w") as f:
    json.dump({"size": 32, "masks": ships}, f, indent=2)

# --- explosion sheet (24 frames of 32x32) -----------------------------------
black_to_alpha(os.path.join(SRC, "assets", "default", "Sprite_explosion.bmp")).save(out("fx", "explosion.png"))
# --- powerup sprites (13x13, five types) -------------------------------------
for n in range(1, 6):
    black_to_alpha(os.path.join(SRC, "assets", "default", f"Option{n}.bmp")).save(out("powerups", f"powerup{n}.png"))
# --- sound effects: the original 16-bit mono WAVs are tiny and every browser decodes them; copied as-is
import shutil
for dst, srcname in [("thrust", "loop_thrust"), ("shield", "loop_shield"), ("refuel", "loop_refuel"),
                     ("shoot", "shoot"), ("boom", "boom"), ("rebound", "rebound")]:
    shutil.copyfile(os.path.join(SRC, "assets", "default", f"sfx_{srcname}.WAV"), out("sfx", dst + ".wav"))
print("converted ->", OUT)
