import type { MatchConfig } from "@mayhem/core";

// Wire protocol between client and server (DESIGN §5.3). Nothing here touches a socket: it is only the message
// shapes and their byte layouts, so client, server and tests share one definition.
//
//   * control messages: JSON text frames (rare: join, start, over)
//   * input packets:   binary, client -> server, every tick (carries the last few ticks too, in case a packet is lost)
//   * snapshot frames: binary, server -> client, ~20 Hz (full world snapshot from @mayhem/core's encodeWorld)
// All multi-byte numbers are little-endian.

export const PROTOCOL_VERSION = 4;

/**
 * What happens when a room is not full: `auto` bots fill the empty seats after a countdown, `host` the host starts the match
 * (with bots in the empty seats) when ready, `none` it waits for humans only.
 */
export type FillMode = "auto" | "host" | "none";

/** How a client wants to join: the always-on arena, quick-match a public room, create a private one, or join one by its code. */
export interface JoinRequest {
  mode?: "quick" | "create" | "join" | "arena";
  /** how a quick/create room fills empty seats (default: quick `auto`, create `host`) */
  fill?: FillMode;
  /** join: the room code */
  room?: string;
  /** quick/create: seats (2-4) and 1-based level; quick-match only pairs players who ask for the same */
  ships?: number;
  level?: number;
}

export type ControlMessage =
  | ({ type: "hello"; protocol: number; name?: string } & JoinRequest)
  /** server -> client: you are `slot` of `ships` in room `room`; the match will be on `level` (1-based), so load it now */
  | { type: "welcome"; protocol: number; slot: number; ships: number; level: number; room: string }
  /**
   * server -> client: no match running yet. `have` of `ships` seats are filled; `fillMs` is how long until bots fill the
   * empty seats (null: not counting down yet); `host` is the slot that may send `go`.
   */
  | { type: "wait"; have: number; ships: number; fillMs: number | null; host: number; fill: FillMode }
  /** client -> server: level loaded and clock synced, ready to play */
  | { type: "ready" }
  /** client (host) -> server: start now, bots fill the empty seats */
  | { type: "go" }
  /**
   * server -> client: you are in the match. `tick` is the server's current tick (0 for a new match; later when you take
   * over a bot's seat mid-match). `bots[i]` says whether ship i is a bot.
   */
  | { type: "start"; config: MatchConfig; tick: number; bots: boolean[] }
  /** clocks: the client sends t (its own ms), the server answers with the same t and its current tick */
  | { type: "ping"; t: number }
  | { type: "pong"; t: number; tick: number }
  | { type: "error"; message: string }
  | { type: "bye" };

export const encodeControl = (m: ControlMessage): string => JSON.stringify(m);

export function decodeControl(s: string): ControlMessage {
  const m = JSON.parse(s) as ControlMessage;
  if (!m || typeof m.type !== "string") throw new Error("bad control message");
  return m;
}

export const Packet = { Input: 1, Snapshot: 2 } as const;

/** Client -> server: the inputs for ticks firstTick .. firstTick+count-1 of one ship (oldest first). */
export interface InputPacket {
  slot: number;
  /** newest snapshot tick the client has applied, so the server can stop resending/knows how far behind it is */
  ackTick: number;
  firstTick: number;
  inputs: number[];
}

export const MAX_INPUTS_PER_PACKET = 32;
const INPUT_HEADER = 11;

export function encodeInputPacket(p: InputPacket): Uint8Array {
  if (p.inputs.length > MAX_INPUTS_PER_PACKET) throw new Error("too many inputs in one packet");
  const out = new Uint8Array(INPUT_HEADER + p.inputs.length);
  const v = new DataView(out.buffer);
  out[0] = Packet.Input; out[1] = p.slot; v.setUint32(2, p.ackTick, true); v.setUint32(6, p.firstTick, true); out[10] = p.inputs.length;
  p.inputs.forEach((b, i) => { out[INPUT_HEADER + i] = b & 255; });
  return out;
}

export function decodeInputPacket(b: Uint8Array): InputPacket {
  if (b.length < INPUT_HEADER || b[0] !== Packet.Input) throw new Error("not an input packet");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = b[10];
  if (count > MAX_INPUTS_PER_PACKET || b.length !== INPUT_HEADER + count) throw new Error("bad input packet length");
  return { slot: b[1], ackTick: v.getUint32(2, true), firstTick: v.getUint32(6, true), inputs: Array.from(b.subarray(INPUT_HEADER, INPUT_HEADER + count)) };
}

/**
 * Server -> client: the world after `tick` ticks. `ackTicks[i]` is the newest input tick of ship i the server has
 * applied, so a client can re-apply only its newer inputs on top of the snapshot (prediction).
 */
export interface SnapshotFrame {
  tick: number;
  /** per ship: the newest input tick the server has received from it */
  ackTicks: number[];
  /** per ship: the input the server last applied, which a client assumes the other ships keep holding */
  inputs: number[];
  world: Float64Array;
}

export function encodeSnapshotFrame(f: SnapshotFrame): Uint8Array {
  const n = f.ackTicks.length;
  const headerLen = 6 + n * 4 + n;
  const pad = (8 - (headerLen % 8)) % 8; // keep the doubles 8-byte aligned so the client can view them in place
  const out = new Uint8Array(headerLen + pad + f.world.length * 8);
  const v = new DataView(out.buffer);
  out[0] = Packet.Snapshot; out[1] = f.ackTicks.length; v.setUint32(2, f.tick, true);
  f.ackTicks.forEach((t, i) => v.setUint32(6 + i * 4, t, true));
  f.inputs.forEach((b, i) => { out[6 + n * 4 + i] = b & 255; });
  const base = headerLen + pad;
  for (let i = 0; i < f.world.length; i++) v.setFloat64(base + i * 8, f.world[i], true);
  return out;
}

export function decodeSnapshotFrame(b: Uint8Array): SnapshotFrame {
  if (b.length < 6 || b[0] !== Packet.Snapshot) throw new Error("not a snapshot frame");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = b[1];
  const headerLen = 6 + n * 4 + n;
  const base = headerLen + ((8 - (headerLen % 8)) % 8);
  if (b.length < base || (b.length - base) % 8 !== 0) throw new Error("bad snapshot frame length");
  const ackTicks = Array.from({ length: n }, (_, i) => v.getUint32(6 + i * 4, true));
  const world = new Float64Array((b.length - base) / 8);
  for (let i = 0; i < world.length; i++) world[i] = v.getFloat64(base + i * 8, true);
  const inputs = Array.from(b.subarray(6 + n * 4, 6 + n * 5));
  return { tick: v.getUint32(2, true), ackTicks, inputs, world };
}

export const packetType = (b: Uint8Array): number => b[0];
