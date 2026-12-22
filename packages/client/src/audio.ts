import type { World } from "@mayhem/core";

// Sound, ported from soundfx.cpp. Like the original it is DERIVED from ship state once per sim tick
// (the core stays pure and knows nothing about sound):
//   loops:     thrust (thrust > 0), shield (shield up with charge), refuel (refuelling)
//   one-shots: shoot (fire press), rebound (bounced off a pad), boom (first tick of an explosion)
// Every ship has its own loops, all at full volume as in the original; the master volume scales the mix.

const FILES = { thrust: "thrust.wav", shield: "shield.wav", refuel: "refuel.wav", shoot: "shoot.wav", boom: "boom.wav", rebound: "rebound.wav" };
type Name = keyof typeof FILES;
const LOOPS: Name[] = ["thrust", "shield", "refuel"];

interface Loop { src: AudioBufferSourceNode | null; ticks: number; off: number }

export const sound = {
  muted: false,
  volume: 0.5,
  /** The original tried to raise the refuel loop's pitch by 0.005 per tick but the call hit an unused
   *  instance, so it never actually changed. 0 = as it sounded; try ~0.005 for the intended "twist". */
  refuelPitchStep: 0,
  /** A loop keeps playing through gaps shorter than this many ticks (1 tick = 25 ms). Bots flick thrust and shield
   *  on and off every few ticks; restarting the sample each time sounds like a stutter. 0 = follow the state exactly. */
  loopHoldTicks: 6,
};

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private raw: Partial<Record<Name, ArrayBuffer>> = {};
  private buf: Partial<Record<Name, AudioBuffer>> = {};
  private loops: Array<Record<string, Loop>> = [];
  private ready = false;

  constructor(private base: string) {
    // fetch early; decoding needs an AudioContext, which browsers only allow after a user gesture
    for (const n of Object.keys(FILES) as Name[]) {
      fetch(this.base + FILES[n]).then((r) => r.arrayBuffer()).then((b) => { this.raw[n] = b; this.decodeAll(); }).catch(() => {});
    }
  }

  /** Call from a key/pointer handler. Safe to call repeatedly. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.applyVolume();
      this.decodeAll();
    }
    if (this.ctx.state === "suspended" && !this.paused) void this.ctx.resume();
  }

  private paused = false;
  setPaused(p: boolean): void {
    this.paused = p;
    if (!this.ctx) return;
    if (p) void this.ctx.suspend(); else void this.ctx.resume();
  }

  applyVolume(): void { if (this.master) this.master.gain.value = sound.muted ? 0 : sound.volume; }

  private decodeAll(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const n of Object.keys(FILES) as Name[]) {
      const raw = this.raw[n];
      if (!raw || this.buf[n]) continue;
      this.raw[n] = undefined;
      ctx.decodeAudioData(raw).then((b) => { this.buf[n] = b; this.ready = (Object.keys(FILES) as Name[]).every((k) => this.buf[k]); }).catch(() => {});
    }
  }

  private once(n: Name): void {
    const b = this.buf[n];
    if (!this.ctx || !this.master || !b) return;
    const s = this.ctx.createBufferSource();
    s.buffer = b; s.connect(this.master); s.start();
  }

  private setLoop(l: Loop, n: Name, on: boolean): void {
    if (on) l.off = 0;
    if (on && !l.src) {
      const b = this.buf[n];
      if (!this.ctx || !this.master || !b) return;
      const s = this.ctx.createBufferSource();
      s.buffer = b; s.loop = true; s.connect(this.master); s.start();
      l.src = s; l.ticks = 0;
    } else if (!on && l.src && ++l.off > sound.loopHoldTicks) {
      try { l.src.stop(); } catch { /* already stopped */ }
      l.src.disconnect(); l.src = null; l.ticks = 0;
    } else if (on && l.src && n === "refuel" && sound.refuelPitchStep) {
      l.ticks++;
      l.src.playbackRate.value = 1 + sound.refuelPitchStep * l.ticks;
    }
  }

  stopAll(): void {
    for (const ship of this.loops) for (const n of LOOPS) { ship[n].off = Infinity; this.setLoop(ship[n], n, false); }
    this.loops = [];
  }

  /** Call once after every sim tick. */
  onTick(w: World): void {
    if (!this.ctx || !this.ready || this.paused) return;
    while (this.loops.length < w.ships.length) this.loops.push({ thrust: { src: null, ticks: 0, off: 0 }, shield: { src: null, ticks: 0, off: 0 }, refuel: { src: null, ticks: 0, off: 0 } });
    for (let i = 0; i < w.ships.length; i++) {
      const s = w.ships[i], l = this.loops[i];
      this.setLoop(l.thrust, "thrust", s.thrust > 0);
      this.setLoop(l.shield, "shield", s.shield && s.shieldForce > 0);
      this.setLoop(l.refuel, "refuel", s.refueling);
      if (s.rebound) this.once("rebound");
      if (s.fireDelay) this.once("shoot");
      if (s.explode && s.explodeTick === 1) this.once("boom");
    }
  }
}
