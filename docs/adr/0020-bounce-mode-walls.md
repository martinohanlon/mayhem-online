# 20. Bounce mode: a ship is never inside a wall

- Status: Accepted
- Date: 2027-01-01

## Context

The menu's wall collision setting, now called **Hardcore** (Off or Crash!), has two values: Crash! (a wall kills the ship, as the original) and Off (the ship bounces). Off is the default, and the arena is Hardcore Off. Bounce mode was the original's `bounce_vaisseau`, which on any overlap only halved and reversed the velocity. The ship stayed where it was, inside the rock, so it overlapped again next tick. Play-testing (Martin, 2026-12-31) found: the bounce does not always work and a ship gets stuck in a wall and creeps out; turning beside a wall turns the ship into the wall; a ship falling beside a wall does not slide; a ship with no fuel sits stuck on the floor. Bounce mode is meant to make the game easier for new players, so it has to work properly. Bouncing with no consequence makes walls harmless, so a crash must cost something; the consequences are tried one at a time in play-tests (Martin).

## Decision

- **Invariant: in bounce mode no pixel of a ship (its 31x31 collision box, as Q4) is ever inside a wall** at the end of a tick. Landing grace beside a pad (Q2) still applies.
- **Movement is swept.** A ship moves a pixel at a time, one axis at a time (x, then y). The axis that meets a wall stops at its last free position and its velocity is reversed and scaled by `wallRestitution` (0.5, the original's halving); the other axis carries on. So a ship bounces off a wall and slides along it, and falls down it.
- **Turning never turns a ship into a wall.** A turn that would overlap is first tried with the ship nudged up to 2 px clear; if none fits the ship does not turn that tick.
- **Safety net:** a ship that starts a tick inside a wall (a warp, a respawn) is moved to the nearest free spot within 6 px.
- **Experiment 1: a crash costs shield** (tunable `wallShield`, on; play-tested and liked, Martin 2027-01-01):
  - A wall hit takes `wallShieldPerSpeed` (25) times the head-on impact speed from the shield bar at once: the harder the crash, the more it costs.
  - A hit faster than 0.5 px per tick flashes the ship's shield sprite and turns the shield bar red for `wallFlashTicks` (10). A brush does not flash.
  - While a ship is not landed and touches a wall (within a pixel) its shield shows and drains at the normal rate, and does not recharge. This is a separate state (`wallTouch`) from the shield key, so it never blocks thrust (Q1).
  - A ship whose shield is empty and that touches a wall explodes.
  - The ship fields `wallFlash` and `wallTouch` are in the snapshot, so the golden logs were regenerated.
- **No fuel, no bounce.** A ship that is out of fuel and touching a wall (within a pixel) crashes as in crash mode: it cannot fly away, so it would otherwise sit stuck on the floor. It respawns with full fuel.
- **Crash mode (`wallCollision` on) is unchanged**, including the golden replays.
- Tunables: `wallRestitution`, `wallShield`, `wallShieldPerSpeed`, `wallFlashTicks`.
- **Protocol:** the setting is still `wallCollision` on the wire, but a missing value now means bounce (Hardcore Off) and snapshots carry two new ship fields, so `PROTOCOL_VERSION` needs a bump before release (held back while more changes are coming).
- **Other consequences to try** are added here as they are tested.
