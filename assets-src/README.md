# Level collision sources

The original Mayhem 2 bitmaps that `collision.bin` is built from, kept here so a level can be changed later without the
legacy `mayhem` repo.

| Level | Collision source | Also the art |
|---|---|---|
| 1 to 3 | `levelN/Mayhem_LevelN_Map_256c.bmp` | yes: the art is the collision (any non-black pixel is solid) |
| 4 | `level4/Mayhem_Level4_Collision.bmp` | no: `Mayhem_Level4_Map_256c.bmp` is the art, and has the same size. Level 4 is generated: see `tools/level4/` |
| 5 | `level5/Mayhem_Level5_Collision.bmp` | no: `Mayhem_Level5_Map_256c.bmp` is the art (the original with redrawn pads), and has the same size. Both are made from `Mayhem_Level5_Original.bmp` by `tools/level5/level5_pads.mjs` |
| 6 | `level6/Mayhem_Level6_Collision.bmp` | no: `Mayhem_Level6_Map_256c.bmp` is the art, and has the same size |

8-bit uncompressed BMPs. **Black is empty, any other colour is solid.** The file format that comes out
(`packages/client/public/assets/levelN/collision.bin`, one bit per pixel) is described in
[docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) section 2.3.

To change a level: edit the BMP (keep its size, and keep it 8-bit), then run `python tools/convert_assets.py`.
That rewrites `map.png` and `collision.bin` for every level. Platforms, warps and edges are not in the bitmap: they are
in the `LEVELS` table in `tools/convert_assets.py`, so moving a base means changing both. Commit the BMP and the
regenerated assets together.

The minimaps (`Mini_mapN.bmp`) are still read from the legacy repo, except one kept here (`level4/Mini_map4.bmp`), which wins when present.
