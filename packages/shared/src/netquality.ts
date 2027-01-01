// How good the connection is, for the small signal-bars icon on the game screen. Pure (no DOM, no clock): the caller passes `now`.

/** 0 good (no icon), 1 slow (amber), 2 bad (red), 3 lost (no snapshot for a while) */
export type NetQuality = 0 | 1 | 2 | 3;

/** Thresholds, in ms and ticks; tune by playing on a real mobile connection. */
export const NET_QUALITY = {
  slowPingMs: 120, slowJitterMs: 40,
  badPingMs: 250, badAheadTicks: 10,
  lostMs: 1500,
  /** the icon only gets better after the connection has been better for this long, so it does not flicker */
  holdMs: 1000,
};

export interface NetSample { rtt: number; jitter: number; ahead: number; sinceSnapshotMs: number }

/** The quality of one moment, with no memory. */
export function rateConnection(s: NetSample, t = NET_QUALITY): NetQuality {
  if (s.sinceSnapshotMs > t.lostMs) return 3;
  if (s.rtt > t.badPingMs || s.ahead > t.badAheadTicks) return 2;
  if (s.rtt > t.slowPingMs || s.jitter > t.slowJitterMs) return 1;
  return 0;
}

/** Worse shows at once; better waits for `holdMs` of better readings, so a single good sample does not clear the icon. */
export class NetMeter {
  quality: NetQuality = 0;
  private betterSince = -1;
  constructor(private t = NET_QUALITY) {}
  update(s: NetSample, now: number): NetQuality {
    const q = rateConnection(s, this.t);
    if (q >= this.quality) { this.quality = q; this.betterSince = -1; }
    else {
      if (this.betterSince < 0) this.betterSince = now;
      if (now - this.betterSince >= this.t.holdMs) { this.quality = q; this.betterSince = -1; }
    }
    return this.quality;
  }
  reset(): void { this.quality = 0; this.betterSince = -1; }
}
