// Every feel-relevant number lives here, in one object, so the client can expose
// them in a live debug panel and reset to the original values.
// Units: "per tick" where a tick = 1/40 s (the original's 0.025 s time base).
export interface Tunables {
  // world physics (physics_constants in battle_sequence.cpp)
  gravity: number;
  xFriction: number;
  yFriction: number;
  accelCoeffX: number;
  accelCoeffY: number;
  velCoeffX: number;
  velCoeffY: number;
  impactCoeff: number;
  // ship
  thrustMax: number;
  angleStep: number; // degrees per tick while rotating; also the collision-mask frame step
  maxFuel: number;
  fuelDownPerTick: number;
  fuelUpPerTick: number;
  fuelPerShot: number;
  maxShield: number;
  shieldDownPerTick: number;
  shieldUpPerTick: number;
  // landing / bounce (test_landed)
  landAngleWindow: number; // degrees either side of upright (original: 20)
  landBounceDivY: number;
  landBounceDivX: number;
  landedSpeedLimit: number;
  // shooting
  maxBullets: number;
  bulletSpeed: number;
  bulletInheritDiv: number; // ship velocity / this is added to the bullet
  muzzleDistance: number;
  // death / respawn
  explosionTicks: number;
  respawnTicks: number;
  // debris (init_debris / plot_debris)
  debrisImpulse: number;
  debrisInheritDivX: number;
  debrisInheritDivY: number;
  // powerups (option.cpp). Config lives here so a menu can drive it later.
  powerupsEnabled: boolean;
  powerupMaxFuel: boolean; // per-type enable flags
  powerupSlowShield: boolean;
  powerupBackShot: boolean;
  powerupTripleShot: boolean;
  powerupThrust: boolean;
  powerupAppearTicks: number; // after a ship starts exploding
  powerupLiveTicks: number; // how long an uncollected powerup stays
  powerupHeldTicks: number; // how long a collected powerup lasts
  powerupThrustMax: number; // thrust powerup: thrust strength
  powerupShieldDown: number; // slow-shield powerup: shield drain per tick
  tripleSpreadDeg: number; // triple shot: angle of the two outer bullets
  backShotInherit: boolean; // B10: back bullets inherit ship velocity like the front ones (original: no)
  // bots
  botHoldTicks: number; // a bot holds thrust/shield at least this long on and off (a human cannot tap faster)
  // rules
  startLives: number;
  wallCollision: boolean; // false = bounce off walls instead of dying (ADR 0020)
  /** bounce mode experiment 1: a wall hit costs shield (wallShieldPerSpeed x impact speed at once), touching a wall drains it at the normal rate, and no shield left means the ship explodes */
  wallShield: boolean;
  wallShieldPerSpeed: number;
  wallFlashTicks: number; // how long the shield flashes (and the bar shows red) after a hit
  wallRestitution: number; // bounce mode: the share of speed kept, reversed, when a ship hits a wall head on
  /** true = a ship respawns on the base farthest from the enemy (ADR 0017); false = always on its own base, as the original */
  smartRespawn: boolean;
  /** 0 = a lives game (last ship standing). > 0 = a timed game: ships respawn without limit and the match ends after this many ticks. */
  timeLimitTicks: number;
}

export const ORIGINAL_TUNABLES: Readonly<Tunables> = Object.freeze({
  gravity: 0.07,
  xFriction: 0.984,
  yFriction: 0.99,
  accelCoeffX: 0.6,
  accelCoeffY: 0.6,
  velCoeffX: 0.6,
  velCoeffY: 0.6,
  impactCoeff: 0.2,
  thrustMax: 0.32,
  angleStep: 8,
  maxFuel: 1284,
  fuelDownPerTick: 1,
  fuelUpPerTick: 8,
  fuelPerShot: 3,
  maxShield: 214,
  shieldDownPerTick: 2,
  shieldUpPerTick: 2,
  landAngleWindow: 20,
  landBounceDivY: 1.2,
  landBounceDivX: 1.1,
  landedSpeedLimit: 1.0,
  maxBullets: 50,
  bulletSpeed: 5.1,
  bulletInheritDiv: 3.5,
  muzzleDistance: 18,
  explosionTicks: 48,
  respawnTicks: 200,
  debrisImpulse: 7.5,
  debrisInheritDivX: 2.5,
  debrisInheritDivY: 8.5,
  powerupsEnabled: true,
  powerupMaxFuel: true,
  powerupSlowShield: true,
  powerupBackShot: true,
  powerupTripleShot: true,
  powerupThrust: true,
  powerupAppearTicks: 49,
  powerupLiveTicks: 150,
  powerupHeldTicks: 1500,
  powerupThrustMax: 0.47,
  powerupShieldDown: 1,
  tripleSpreadDeg: 2,
  backShotInherit: true,
  botHoldTicks: 3, // 75 ms: press, release, press takes a human about 150-200 ms
  startLives: 10,
  wallCollision: true,
  wallShield: true,
  wallShieldPerSpeed: 25,
  wallFlashTicks: 10,
  wallRestitution: 0.5, // the original bounce_vaisseau halved and reversed the velocity
  smartRespawn: false, // the original; matches switch it on (createTunables)
  timeLimitTicks: 0,
});

export const createTunables = (): Tunables => ({ ...ORIGINAL_TUNABLES, smartRespawn: true });
