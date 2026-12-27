// Transport abstraction: the netcode only ever sees a Connection, so WebSocket today can be replaced by WebRTC or
// WebTransport later, and tests can use an in-memory link with simulated lag and loss.

export type Message = string | Uint8Array;

export interface Connection {
  /** Send one message (text frames carry JSON control messages, binary frames carry packets). */
  send(data: Message): void;
  close(): void;
  /** set by the user of the connection */
  onMessage: ((data: Message) => void) | null;
  onClose: (() => void) | null;
}

export interface LinkOptions {
  /** one-way delay in ms */
  delayMs: number;
  /** extra random delay, 0..jitterMs */
  jitterMs: number;
  /** chance (0..1) that a message is dropped */
  loss: number;
}

export const NO_LINK_TROUBLE: LinkOptions = { delayMs: 0, jitterMs: 0, loss: 0 };

/** Small seeded PRNG for the link simulator (deterministic tests). */
export function linkRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Wrap a Connection so that what it sends and receives is delayed, jittered and dropped. `schedule(fn, ms)` is the
 * clock: setTimeout in the browser, a virtual clock in tests. Only binary messages (inputs, snapshots) are dropped; control messages are text and always arrive. Messages may be reordered by jitter.
 * Used for the lag/loss simulator (?lag= ?loss=) and the netcode tests.
 */
export function troubledConnection(
  inner: Connection, up: () => LinkOptions, down: () => LinkOptions,
  schedule: (fn: () => void, ms: number) => void, rng: () => number,
): Connection {
  const out: Connection = {
    send(data) {
      const o = up();
      if (typeof data !== "string" && rng() < o.loss) return; // control messages are reliable (a real transport retransmits or has a reliable channel)
      schedule(() => inner.send(data), o.delayMs + rng() * o.jitterMs);
    },
    close() { inner.close(); },
    onMessage: null, onClose: null,
  };
  inner.onMessage = (data) => {
    const o = down();
    if (typeof data !== "string" && rng() < o.loss) return;
    schedule(() => out.onMessage?.(data), o.delayMs + rng() * o.jitterMs);
  };
  inner.onClose = () => out.onClose?.();
  return out;
}

/** A connected pair of in-memory Connections (messages arrive via a microtask-free direct call). */
export function memoryPair(): [Connection, Connection] {
  const mk = (): Connection => ({ send() {}, close() {}, onMessage: null, onClose: null });
  const a = mk(), b = mk();
  let closed = false;
  const close = (self: Connection, other: Connection) => () => { if (closed) return; closed = true; self.onClose?.(); other.onClose?.(); };
  a.send = (d) => { if (!closed) b.onMessage?.(d); };
  b.send = (d) => { if (!closed) a.onMessage?.(d); };
  a.close = close(a, b); b.close = close(b, a);
  return [a, b];
}
