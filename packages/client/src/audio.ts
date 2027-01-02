import type { World } from "@mayhem/core";
import { HEAR_DISTANCE, SHOT_HEAR_DISTANCE, firedThisTick, proximity } from "@mayhem/shared";

// Sound, ported from soundfx.cpp. Like the original it is DERIVED from ship state once per sim tick
// (the core stays pure and knows nothing about sound):
//   loops:     thrust (thrust > 0), shield (shield up with charge), refuel (refuelling)
//   one-shots: shoot (fire press), rebound (bounced off a pad), boom (first tick of an explosion)
// Every ship has its own loops, all at full volume as in the original (local play); the master volume scales the mix.
// Online play sets `listener` to your own ship: every other ship then sounds quieter with distance, silent beyond
// HEAR_DISTANCE, and panned to the side it is on, so you hear where people are. Your own ship is always full and centred.
// Shots are the exception: they carry further (SHOT_HEAR_DISTANCE), because gunfire is the danger.

const FILES = { thrust: "thrust.wav", shield: "shield.wav", refuel: "refuel.wav", shoot: "shoot.wav", boom: "boom.wav", rebound: "rebound.wav" };
type Name = keyof typeof FILES;
const LOOPS: Name[] = ["thrust", "shield", "refuel"];

/** two "new bullet" sightings of one ship closer together than this are one shot (a rollback can show the same bullet twice) */
const SHOT_GAP_TICKS = 4;

interface Loop { src: AudioBufferSourceNode | null; ticks: number; off: number }
interface Bus { gain: GainNode; pan: StereoPannerNode | null }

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
  private buses: Bus[] = [];
  /** the ship whose ears these are (online play), or null: everything at full volume, as in the original */
  listener: number | null = null;
  /** the volume (0..1) each ship currently has for the listener, for tests and debugging */
  mix: number[] = [];
  /** where each ship is relative to the listener (px), for the shot sound's own, longer range */
  private rel: Array<{ dx: number; dy: number }> = [];
  /** how many times each one-shot sound was triggered (even when too far away to hear), for tests */
  triggered: Record<string, number> = {};
  /** last tick's bullet slots and explosion flag per ship: online, other ships' shots and deaths are spotted from changes in these */
  private prev: Array<{ free: boolean[]; explode: boolean }> = [];
  private ticks = 0;
  private lastShot: number[] = [];
  private lastBoom: number[] = []; // tick of each ship's last explosion sound

  private hidden = false; // the page is in the background: the sound stops with it, and comes back on return
  private silent: HTMLAudioElement | null = null;

  constructor(private base: string) {
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { this.hidden = document.hidden; this.sync(); });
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
      // a limiter on the way out, so loops and an explosion together do not distort a small phone speaker
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.15;
      this.master.connect(comp); comp.connect(this.ctx.destination);
      this.applyVolume();
      this.decodeAll();
    }
    if (!this.silent) this.playInMediaChannel();
    // "interrupted" is Safari's state after a call or Siri: like suspended, it needs a touch to come back
    if (this.ctx.state !== "running" && !this.paused && !this.hidden) void this.ctx.resume();
  }

  /**
   * iPhones mute Web Audio when the silent switch is on. A page that is playing an audio element (or says it is playing media)
   * is in the media channel instead, which the switch does not mute: play a silent one, once, from the first touch.
   */
  private playInMediaChannel(): void {
    try { (navigator as unknown as { audioSession?: { type: string } }).audioSession && ((navigator as unknown as { audioSession: { type: string } }).audioSession.type = "playback"); } catch { /* not supported */ }
    if (this.silent || !matchMedia("(pointer: coarse)").matches) return; // phones and tablets only: on a desktop it would only light the tab's speaker icon
    const el = new Audio("data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==");
    el.loop = true; // 0.1 s of silence, not an empty clip: an empty one on a loop can spin the browser
    this.silent = el;
    void el.play().catch(() => { this.silent = null; }); // refused: the next touch tries again
  }

  /** the context runs only while the game is shown and not paused */
  private sync(): void {
    if (!this.ctx) return;
    if (this.paused || this.hidden) void this.ctx.suspend(); else void this.ctx.resume();
  }

  private paused = false;
  setPaused(p: boolean): void {
    this.paused = p;
    this.sync();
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

  /** a ship's own mixer channel: loops play through it, so one gain and pan setting covers all of that ship's sounds */
  private bus(i: number): Bus | null {
    if (!this.ctx || !this.master) return null;
    let b = this.buses[i];
    if (!b) {
      const gain = this.ctx.createGain();
      const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
      if (pan) { gain.connect(pan); pan.connect(this.master); } else gain.connect(this.master);
      b = this.buses[i] = { gain, pan };
    }
    return b;
  }

  private once(n: Name, ship: number): void {
    this.triggered[n] = (this.triggered[n] ?? 0) + 1;
    const b = this.buf[n], bus = this.bus(ship);
    if (!this.ctx || !bus || !b) return;
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    if (n === "shoot" && this.listener !== null && ship !== this.listener) {
      // gunfire has its own, longer range: skip the ship's bus (which fades at HEAR_DISTANCE) and set gain and pan here
      const r = this.rel[ship], p = r ? proximity(r.dx, r.dy, SHOT_HEAR_DISTANCE) : { gain: 1, pan: 0 };
      if (p.gain < 0.01 || !this.master) return;
      const g = this.ctx.createGain(); g.gain.value = p.gain;
      if (this.ctx.createStereoPanner) { const pan = this.ctx.createStereoPanner(); pan.pan.value = p.pan; s.connect(g); g.connect(pan); pan.connect(this.master); }
      else { s.connect(g); g.connect(this.master); }
      s.start();
      return;
    }
    if ((this.mix[ship] ?? 1) < 0.01) return; // out of earshot: do not even start it
    s.connect(bus.gain); s.start();
  }

  /**
   * A ship's explosion sound. A ship cannot die again until it has respawned (respawnTicks later), so a second "start of
   * an explosion" inside that time is the same explosion seen twice: online, a predicted explosion that the next snapshot
   * takes back and then confirms a few ticks later would otherwise play the sound twice, overlapping.
   */
  private boom(ship: number, w: World): void {
    if (this.ticks - (this.lastBoom[ship] ?? -1e9) < w.tunables.respawnTicks) return;
    this.lastBoom[ship] = this.ticks;
    this.once("boom", ship);
  }

  private setLoop(l: Loop, n: Name, on: boolean, ship: number): void {
    if (on) l.off = 0;
    if (on && !l.src) {
      const b = this.buf[n], bus = this.bus(ship);
      if (!this.ctx || !bus || !b) return;
      const s = this.ctx.createBufferSource();
      s.buffer = b; s.loop = true; s.connect(bus.gain); s.start();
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
    this.loops.forEach((ship, i) => { for (const n of LOOPS) { ship[n].off = Infinity; this.setLoop(ship[n], n, false, i); } });
    this.loops = [];
    this.buses = []; this.mix = []; this.rel = []; this.prev = []; this.lastShot = []; this.lastBoom = []; // the next match may have another ship count
  }

  /** Set each ship's volume and pan for the listener (smoothly, so nothing clicks). */
  private spatialise(w: World): void {
    const me = this.listener !== null ? w.ships[this.listener] : undefined;
    for (let i = 0; i < w.ships.length; i++) {
      const bus = this.bus(i);
      if (!bus || !this.ctx) continue;
      const p = me && i !== this.listener ? proximity(w.ships[i].px - me.px, w.ships[i].py - me.py, HEAR_DISTANCE) : { gain: 1, pan: 0 };
      this.mix[i] = p.gain;
      this.rel[i] = me && i !== this.listener ? { dx: w.ships[i].px - me.px, dy: w.ships[i].py - me.py } : { dx: 0, dy: 0 };
      const t = this.ctx.currentTime;
      bus.gain.gain.setTargetAtTime(p.gain, t, 0.03);
      bus.pan?.pan.setTargetAtTime(p.pan, t, 0.03);
    }
  }

  /** Call once after every sim tick. */
  onTick(w: World): void {
    if (!this.ctx || !this.ready || this.paused || this.hidden) return;
    while (this.loops.length < w.ships.length) this.loops.push({ thrust: { src: null, ticks: 0, off: 0 }, shield: { src: null, ticks: 0, off: 0 }, refuel: { src: null, ticks: 0, off: 0 } });
    this.ticks++;
    this.spatialise(w);
    for (let i = 0; i < w.ships.length; i++) {
      const s = w.ships[i], l = this.loops[i];
      this.setLoop(l.thrust, "thrust", s.thrust > 0, i);
      this.setLoop(l.shield, "shield", (s.shield || s.wallTouch) && s.shieldForce > 0, i);
      this.setLoop(l.refuel, "refuel", s.refueling, i);
      if (s.rebound) this.once("rebound", i);
      if (this.listener === null) {
        if (s.fireDelay) this.once("shoot", i);
        if (s.explode && s.explodeTick === 1) this.boom(i, w);
      } else {
        // online: other ships are predicted from their last input, so the fire-pressed and first-tick-of-explosion
        // moments can be skipped over by a snapshot; look for what changed since the last tick instead
        const before = this.prev[i];
        if (firedThisTick(before?.free, s) && this.ticks - (this.lastShot[i] ?? -99) >= SHOT_GAP_TICKS) { this.lastShot[i] = this.ticks; this.once("shoot", i); }
        if (before && s.explode && !before.explode) this.boom(i, w);
        this.prev[i] = { free: s.bullets.map((b) => b.free), explode: s.explode };
      }
    }
  }
}
