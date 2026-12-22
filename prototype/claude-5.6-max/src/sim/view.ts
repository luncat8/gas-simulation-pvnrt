import { Gas, R, SINK, SOURCE } from "./gas";

export const MODES = {
  pressure: { label: "Pressure", unit: "kPa" },
  temperature: { label: "Temperature", unit: "K" },
  speed: { label: "Speed", unit: "cells/s" },
  direction: { label: "Direction", unit: "°" },
  friction: { label: "Friction field", unit: "1/s" },
  heat: { label: "Heating / cooling field", unit: "K/s" },
};
export type Mode = keyof typeof MODES;

// ---- colour tables: value -> packed RGBA, built once ----

const LEVELS = 1024;
const HUES = 256;
const SHADES = 32; // brightness steps of the direction view

const pack = (r: number, g: number, b: number) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;

/** gamma < 1 spends more of the palette on low values. */
function table(stops: string, gamma = 1) {
  const c = stops.split(" ").map((h) => [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)));
  return Uint32Array.from({ length: LEVELS }, (_, i) => {
    const t = Math.pow(i / (LEVELS - 1), gamma) * (c.length - 1);
    const k = Math.min(c.length - 2, Math.floor(t)), f = t - k;
    const [r, g, b] = c[k].map((v, j) => Math.round(v + (c[k + 1][j] - v) * f));
    return pack(r, g, b);
  });
}

const hueTable = Uint32Array.from({ length: HUES * SHADES }, (_, i) => {
  const h = ((i % HUES) / HUES) * 6, value = Math.sqrt(Math.floor(i / HUES) / (SHADES - 1));
  const ch = (k: number) => {
    const m = (k + h) % 6;
    return Math.round(255 * value * (1 - 0.82 * Math.max(0, Math.min(m, 4 - m, 1))));
  };
  return pack(ch(5), ch(3), ch(1));
});

const TABLES: Record<Mode, Uint32Array> = {
  pressure: table("440154 472d7b 3b528b 2c728e 21918c 28ae80 5ec962 addc30 fde725"),
  temperature: table("000004 1b0c41 4a0c6b 781c6d a52c60 cf4446 ed6925 fb9b06 f7d13d fcffa4"),
  speed: table("30123b 4145ab 4675ed 39a2fc 1bcfd4 24eca6 61fc6c a4fc3b d1e834 f3c63a fe9b2d f36315 d93806 b11901 7a0403", 0.6),
  direction: hueTable,
  friction: table("c9ffe2 2fc48a 0e1013 8d55d6 ecd2ff"), // green accelerates, violet resists
  heat: table("c4e6ff 3f86e6 0e1013 dd5230 ffdca6"), // blue cools, red heats
};

/** CSS gradient that matches a table, for the legend. */
export function legend(mode: Mode) {
  const steps = 32;
  const stops = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const k = mode === "direction" ? HUES * (SHADES - 1) + (Math.round(t * HUES) % HUES) : Math.round(t * (LEVELS - 1));
    const c = TABLES[mode][k];
    return `rgb(${c & 255} ${(c >> 8) & 255} ${(c >> 16) & 255})`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

// ---- auto colour range ----

const GROW = 0.12; // s
const SHRINK = 2.5; // s

/**
 * Colour range that eases towards the data: quick when values leave it, slow when they retreat.
 * It only needs an estimate of min and max, so a GPU port can feed it a few sampled cells.
 */
export class Range {
  lo = 0;
  hi = 1;

  /** dt = Infinity jumps straight to the data. minSpan stops rounding noise from being stretched. */
  follow(lo: number, hi: number, minSpan: number, dt: number) {
    const pad = (minSpan - (hi - lo)) / 2;
    if (pad > 0) {
      lo = lo < 0 ? lo - pad : Math.max(0, lo - pad);
      hi = lo + minSpan;
    }
    const fast = 1 - Math.exp(-dt / GROW), slow = 1 - Math.exp(-dt / SHRINK);
    this.lo += (lo - this.lo) * (lo < this.lo ? fast : slow);
    this.hi += (hi - this.hi) * (hi > this.hi ? fast : slow);
  }
}

// ---- painting ----

/** Colour every cell of the field into px (N*N packed RGBA). */
export function paintField(mode: Mode, g: Gas, range: Range, px: Uint32Array) {
  if (mode === "speed") paintSpeed(g, range.hi, px);
  else if (mode === "direction") paintDirection(g, range.hi, px);
  else if (mode === "pressure") paintLinear(g, g.U, R, range, TABLES.pressure, px);
  else if (mode === "temperature") paintLinear(g, g.T, 1, range, TABLES.temperature, px);
  else if (mode === "friction") paintLinear(g, g.fric, g.par.fricRate, range, TABLES.friction, px);
  else paintLinear(g, g.heat, g.par.heatRate, range, TABLES.heat, px);
}

function paintLinear(g: Gas, a: Float32Array, scale: number, r: Range, lut: Uint32Array, px: Uint32Array) {
  const { N, W } = g, top = LEVELS - 1, k = top / (r.hi - r.lo), lo = r.lo;
  for (let y = 1, o = 0; y <= N; y++)
    for (let i = y * W + 1, e = i + N; i < e; i++) {
      const t = (a[i] * scale - lo) * k;
      px[o++] = lut[t > 0 ? (t < top ? t | 0 : top) : 0];
    }
}

function paintSpeed(g: Gas, hi: number, px: Uint32Array) {
  const { N, W, u, v } = g, lut = TABLES.speed, top = LEVELS - 1, k = (0.5 * top) / hi;
  for (let y = 1, o = 0; y <= N; y++)
    for (let i = y * W + 1, e = i + N; i < e; i++) {
      const a = u[i] + u[i - 1], b = v[i] + v[i - W], t = k * Math.sqrt(a * a + b * b);
      px[o++] = lut[t < top ? t | 0 : top];
    }
}

/** Hue is the heading: 0 = right, 90 = up, 180 = left, 270 = down. Below 5% of top speed it fades to black. */
function paintDirection(g: Gas, hi: number, px: Uint32Array) {
  const { N, W, u, v } = g, lut = TABLES.direction;
  const turn = HUES / (2 * Math.PI), top = SHADES - 1, k = (0.5 * top) / (0.05 * hi);
  for (let y = 1, o = 0; y <= N; y++)
    for (let i = y * W + 1, e = i + N; i < e; i++) {
      const a = u[i] + u[i - 1], b = v[i] + v[i - W], s = k * Math.sqrt(a * a + b * b);
      const hue = Math.round(Math.atan2(-b, a) * turn) & (HUES - 1);
      px[o++] = lut[(s < top ? s | 0 : top) * HUES + hue];
    }
}

/** Outline of source and sink cells in cell units, plus a fill for the sinks. */
export function markers(g: Gas) {
  const { N, W, type } = g, outline = new Path2D(), sinks = new Path2D();
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y + 1) * W + x + 1, k = type[i];
      if (k !== SOURCE && k !== SINK) continue;
      if (k === SINK) sinks.rect(x, y, 1, 1);
      const edge = (other: number, x0: number, y0: number, x1: number, y1: number) => {
        if (other === k) return;
        outline.moveTo(x0, y0);
        outline.lineTo(x1, y1);
      };
      edge(type[i - W], x, y, x + 1, y);
      edge(type[i + W], x, y + 1, x + 1, y + 1);
      edge(type[i - 1], x, y, x, y + 1);
      edge(type[i + 1], x + 1, y, x + 1, y + 1);
    }
  return { outline, sinks };
}
