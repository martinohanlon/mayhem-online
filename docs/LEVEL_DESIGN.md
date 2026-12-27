# Level design rules

Rules for making a new level. They are guidelines measured from the six existing levels, not law: the checker (`tools/check-level.ts`) reports **warnings only** and never fails a build or a test. If a good level breaks a rule, either keep the level and note why, or improve the bots (`packages/core/src/bot.ts`) so they cope. A rule must not become a reason to keep the bots weak.

The numbers come from quick measurements (accurate to about 8 px, the nav grid cell) and the worst point across a pad, so treat them as approximate.

## Check a level

```
pnpm --filter @mayhem/server exec tsx ../../tools/check-level.ts [level numbers | all]
pnpm --filter @mayhem/server exec tsx ../../tools/bot-bases.ts [games] [skill] [minutes] [levels]   # balance (slow)
```

The checker covers size, platform count and width, headroom, reachability, route width, base separation, overlooked bases and single routes. Balance and bot behaviour are measured with `bot-bases.ts` and play-testing, not the checker. The existing levels do trip some warnings (low headroom, single routes); that is expected and shows where the bots, not the levels, have to cope.

## Format

A level has up to three bitmaps (see [assets-src/README.md](../assets-src/README.md)):

- **Collision bitmap**: what the game plays on. 8-bit uncompressed BMP, black = empty, any other colour = solid. Exactly **792 × 1200 px**. Kept in `assets-src/levelN/`.
- **Art (background)**: what the player sees (`map.png`). Either the collision bitmap itself (levels 1–5: the art is the collision) or, for a level with a background (level 6), a separate `Mayhem_LevelN_Map_256c.bmp` of exactly the **same size** and aligned pixel for pixel with the collision bitmap. Name the collision file in the level's `LEVELS` entry (`"collision": ...`).
- **Minimap**: a small picture of the level for the shared minimap (`Mini_mapN.bmp`, still read from the legacy repo).

Players and bots only ever meet the collision bitmap, so the rules below (and the checker) apply to it; with a separate background, check that the art does not show gaps or walls that the collision bitmap does not have, because the checker cannot see that.

- Edges are plain, or wrap left–right (`wrapx`, as levels 4, 5 and 6), in which case the openings at the left and right edges must match in both the collision bitmap and the art.

## Bases and platforms

- **At least 4 start bases.** The first four platforms in the `LEVELS` table in `tools/convert_assets.py` are the start bases: ship *i* starts on base *i*, and they are the only places a ship respawns (ADR 0017).
- 6–11 platforms in total (existing levels: 8–11).
- Platforms are flat and horizontal, **at least 45 px wide** (the ship is 32 px; landing needs to be within 3 px of the platform and within ±20° of upright). Existing widths 29–101 px.
- Every platform must pass the safe-spawn test in `packages/core/test/levels.test.ts` (a ship rests on it, does not crash, refuels).
- Start bases are **at least about 500 px apart by flight path**.
- No start base is directly overlooked by another platform within about 200 px with a clear line of fire (level 6 base 4 sits under base 3).

## Headroom

- **At least 70 px free above the whole pad width**: the lift-off clearance is 28 px, plus room to coast while rising.
- Each start base has a side exit at least 56 px wide.
- Existing worst-point headroom over the four start bases is as low as 0–7 px on levels 2–6, which is the source of the take-off crashes; do not copy it.

## Routes

- The narrowest route between start bases is **at least 40 px** (existing levels reach about 35–39 px). Bots plan with a 28 px box (`CLEARANCE` in `nav.ts`).
- Main routes are 56 px or wider.
- Every platform is reachable from every start base on a route the bots can plan (the shared nav grid).
- At least **two separate routes** between any two start bases. Dead ends are fine, but not on the only route to a base.

## Balance (measure, then adjust)

Use `tools/bot-bases.ts` at easy and hard skill:

- No start base wins under about 15% or over about 35% of decided matches.
- The best-to-worst gap in deaths per match across bases is about 2 or less.
- Bots leave each start base within about 500 ticks, with no more than about 10% of lives ending before leaving it (level 6 base 4 failed this before the take-off fix).

## Adding the level to the game

1. Add the level to `LEVELS` in `tools/convert_assets.py` (platforms, edges, warps) and run `pnpm convert-assets`. This writes `packages/client/public/assets/levelN/` and `levels.json`.
2. Add it to the scenario list in `packages/core/test/difficulty.test.ts` and to the level loops in the other tests that load levels by number.
3. Raise the level count: the arena and random-level choice use a default of 6 (`levels` in the Lobby, `ARENA_LEVEL` range in `packages/server/src/config.ts`).
4. A new level takes the next number (level 7, and so on); it can also replace an existing one, as the new level 4 did (plan item 3.18). Nothing limits the game to six levels, but the count is set in the places named in step 3.
5. Run `check-level.ts`, `bot-bases.ts`, then `pnpm typecheck`, `pnpm test`, `pnpm build`. Adding a level does not change the golden replays.

## Level 4: a generated level

Level 4 is made by a script rather than drawn: `tools/level4/level4_generator.py` (needs Python with numpy, scipy and pillow) writes the art, the collision bitmap, the minimap and the platform list, and `tools/level4/level4_check.py` checks the result (clearances, platforms, routes, seam). Run the generator into a scratch folder, check it, copy the three bitmaps into `assets-src/level4/` and the platform list (`P.json`) into the `LEVELS` entry in `tools/convert_assets.py`, then run `check-level.ts`. Change the layout lists at the top of the generator (platforms `P`, chambers `CH`, tunnels `TU`) rather than editing the bitmap by hand.
