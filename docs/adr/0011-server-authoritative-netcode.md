# 11. Server-authoritative netcode with whole-world client prediction over WebSocket

- Status: Accepted
- Date: 2026-12-22

## Context

Online play needs a model that tolerates latency and cheats poorly (DESIGN §5.2). The sim is tiny, deterministic and snapshot-able (ADR 0003, 0004). Browsers offer WebSocket (reliable, ordered, TCP), WebRTC data channels and WebTransport. Martin approved the draft protocol at the start of M3.

## Decision

- The server owns the match: it runs `step` at 40 Hz and applies each player's input for the tick it is addressed to; a missing input repeats the player's last known input.
- Clients send an input packet every tick, tick-addressed, repeating the last 6 inputs. The server sends full world snapshots at 20 Hz, each with the last applied input of every ship.
- Each client predicts by running the same `step` ahead of the server. On every snapshot it restores the server world and re-simulates the ticks since with its own recorded inputs, while other players are assumed to keep holding their last input. Remote ships are therefore predicted, not interpolated; revisit if play-testing shows popping.
- The client runs ahead of the server by about half a round trip plus a 3-tick lead, found from ping/pong samples (the `start` message counts as a sample at tick 0).
- Transport is behind a `Connection` interface (`@mayhem/shared`). WebSocket first. Text frames are JSON control messages and are reliable; binary frames are inputs and snapshots, which the netcode tolerates losing. Matches begin when all seats are filled and ready.
- The server keeps no timers or sockets inside `Room`; the host drives it, so it is tested on a virtual clock with simulated lag, jitter and loss.

## Consequences

Own-ship feel is local; the cost is re-simulating a few ticks per snapshot, which is cheap. Over TCP a lost packet shows up as a stall rather than a missing packet, so the loss simulator is harsher than WebSocket reality but is the right test for a later unreliable transport. Hit fairness is decided by the server on real positions, so a shooter may see a hit that the server later refuses; lag compensation is added only if play-testing says so. Snapshot bandwidth is roughly 1 KB x 20 Hz per client for 3 ships, with delta coding available later.
