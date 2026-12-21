"""Convert legacy Mayhem 2 assets (8-bit BMP, black = transparent) into runtime assets.

Usage: python tools/convert_assets.py [path-to-legacy-mayhem-repo]
Default legacy path: ../mayhem

Outputs to packages/client/public/assets/. Re-run is idempotent.
Spike 1 scope: level 1, the 4 ships, explosion sheet.
"""
import base64, json, os, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(os.path.dirname(ROOT), "mayhem")
OUT = os.path.join(ROOT, "packages", "client", "public", "assets")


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


# --- level 1 ---------------------------------------------------------------
lvl = os.path.join(SRC, "assets", "level1")
m = Image.open(os.path.join(lvl, "Mayhem_Level1_Map_256c.bmp")).convert("RGB")
m.save(out("level1", "map.png"))
Image.open(os.path.join(lvl, "Mini_map1.bmp")).convert("RGB").save(out("level1", "minimap.png"))
w, h = m.size
px = m.load()
# solid = any non-black pixel (levels 1-5 use the art itself as the collision map)
solid = [px[x, y] != (0, 0, 0) for y in range(h) for x in range(w)]
with open(out("level1", "collision.bin"), "wb") as f:
    f.write(pack_bits(solid))

# From battle_sequence.cpp: platforms1 / edgedata (xmin, xmax, yflat)
platforms = [[464, 513, 333], [60, 127, 1045], [428, 497, 531], [504, 568, 985], [178, 241, 875],
             [8, 37, 187], [302, 351, 271], [434, 521, 835], [499, 586, 1165], [68, 145, 1181]]
level = {
    "id": "level1",
    "width": w,
    "height": h,
    "platforms": [{"xmin": a, "xmax": b, "yflat": c} for a, b, c in platforms],
    "edge": {"leftx": 0, "rightx": 791, "topy": 0, "bottomy": 1500, "wrapx": False, "wrapy": False},
    # warp zone (level 1 only, not yet implemented): enter box -> exit position
    "warps": [
        {"from": {"ymax": 160, "xmin": 174, "xmax": 184}, "to": {"x": 344, "y": 1052}},
        {"from": {"ymin": 1053, "xmin": 339, "xmax": 349}, "to": {"x": 179, "y": 165}},
    ],
    "assets": {"map": "level1/map.png", "minimap": "level1/minimap.png", "collision": "level1/collision.bin"},
}
with open(out("level1", "level.json"), "w") as f:
    json.dump(level, f, indent=2)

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
print("converted ->", OUT)
