// Trig lookup tables for integer-degree angles.
// The sim never calls Math.sin/cos at step time, so results cannot differ between JS engines
// (Math.sin is implementation-defined). Tables are rounded to 12 decimals at startup to
// canonicalise any last-bit engine differences.
const round12 = (v: number) => Math.round(v * 1e12) / 1e12;

export const SIN = new Float64Array(360);
export const COS = new Float64Array(360);
for (let i = 0; i < 360; i++) {
  const r = (i * Math.PI) / 180;
  SIN[i] = round12(Math.sin(r));
  COS[i] = round12(Math.cos(r));
}

export const normAngle = (a: number) => ((Math.trunc(a) % 360) + 360) % 360;
export const sinDeg = (a: number) => SIN[normAngle(a)];
export const cosDeg = (a: number) => COS[normAngle(a)];
