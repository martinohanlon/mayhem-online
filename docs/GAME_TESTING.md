# Testing the game (developer options)

The game starts from its menus. The developer options are off unless the address has **`?testing`**, so players never meet them. Add options with `&`, for example `http://localhost:5173/?testing&level=3&players=3`.

With `?testing` in **local play** (not online, where the server sets the rules):

- **Tab** shows or hides the **tunables panel**, which edits every feel-relevant number live (gravity, friction, thrust, landing window, bullet speed, viewport size, ...) and has *Reset to original*.
- `?level=N` (1 to 6), `?players=N` (2 to 4), `?bots=easy|normal|hard` and `?spawns=0,2,4` (spawn platform per ship) start a match straight away, skipping the menu.
- `?smart=0` uses the original respawn rule (a ship always returns to its own base).
- `?server=host:port` points the menu at another game server.
- `?dead=`, `?tap=` and `?autofire=` try other touch-control feels.
- Keys: **1–4** cycle that ship between *human → turret bot → hunter bot*; **+ / −** change the number of ships (2–4); **[** / **]** change level. Default: P1 human, the rest hunter bots.
- The **turret** bot, for testing only (the menus offer just human and bot): it stays put, lifts off, hovers above its home platform, turns to face the nearest enemy and shoots when it has a clear line of sight, shields against incoming shots and lands to refuel. The **1–4** keys cycle a ship through human, turret and hunter (the normal bot).

Always available in every game:

- `?room=CODE` joins a hosted game; it is what the lobby's invite link uses.
- `?lag=<ms round trip>&jitter=<ms>&loss=<percent>` simulates a bad link for online play on that window, and the bottom line shows ping and corrections.
- `?touch` shows the phone layout and controls on a desktop.
- `?selftest` replays the golden determinism logs in the browser and prints PASS or FAIL.

Keys always available in local play: **R** restart (also after game over), **P** pause, **T** slow-mo and **`\`** single-step (tap for one tick, hold to run the game while held).

The end-to-end scripts in `tools/` (`e2e-menu.mjs`, `e2e-touch.mjs`) open the game with `?testing`; their headers say how to run them.
