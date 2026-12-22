import { Gas, OCCUPIED, R, SINK, SOURCE } from "./gas";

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

/** warp bends the value axis before the lookup; the legend samples the table, so it shows the bend. */
function table(stops: string, warp: (t: number) => number = (t) => t) {
  const c = stops.split(" ").map((h) => [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)));
  return Uint32Array.from({ length: LEVELS }, (_, i) => {
    const t = warp(i / (LEVELS - 1)) * (c.length - 1);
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
  // More of the palette for low speeds.
  speed: table("30123b 4145ab 4675ed 39a2fc 1bcfd4 24eca6 61fc6c a4fc3b d1e834 f3c63a fe9b2d f36315 d93806 b11901 7a0403",
    (t) => Math.pow(t, 0.6)),
  direction: hueTable,
  // Green accelerates, violet resists. Bent around zero so that weak friction shows next to walls.
  friction: table("c9ffe2 2fc48a 0e1013 8d55d6 ecd2ff", (t) => 0.5 + 0.5 * Math.sign(2 * t - 1) * Math.pow(Math.abs(2 * t - 1), 0.4)),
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

/** Smallest and largest value painted: the real data, however the colour range is chosen. */
export interface Extent {
  min: number;
  max: number;
}

const WALL_COLOR = 0xff322d2b; // neutral grey, as ABGR: not a data colour

// Which cells count for the extent.
const ALL = 0;
const FREE = 1; // not a source or sink, whose values are pinned
const FILLED = 2; // holds gas

/** Colour every cell of the field into px (N*N packed RGBA). Walls are grey in the views of the gas. */
export function paintField(mode: Mode, g: Gas, range: Range, px: Uint32Array, seen: Extent) {
  if (mode === "speed") paintSpeed(g, range.hi, px, seen);
  else if (mode === "direction") paintDirection(g, range.hi, px);
  else if (mode === "pressure") paintLinear(g, g.U, R, range, TABLES.pressure, px, FREE, seen);
  else if (mode === "temperature") paintLinear(g, g.T, 1, range, TABLES.temperature, px, FILLED, seen);
  else if (mode === "friction") paintLinear(g, g.fric, g.par.fricRate, range, TABLES.friction, px, ALL, seen);
  else paintLinear(g, g.heat, g.par.heatRate, range, TABLES.heat, px, ALL, seen);
}

function paintLinear(
  g: Gas, a: Float32Array, scale: number, r: Range, lut: Uint32Array, px: Uint32Array, only: number, seen: Extent,
) {
  const { N, W, n, type, fric } = g, top = LEVELS - 1, k = top / (r.hi - r.lo), lo = r.lo;
  const wall = only === ALL ? Infinity : g.wall; // the maps show their walls as values
  let min = Infinity, max = -Infinity;
  for (let y = 1, o = 0; y <= N; y++)
    for (let i = y * W + 1, e = i + N; i < e; i++) {
      if (fric[i] >= wall) {
        px[o++] = WALL_COLOR;
        continue;
      }
      const v = a[i] * scale, t = (v - lo) * k;
      px[o++] = lut[t > 0 ? (t < top ? t | 0 : top) : 0];
      if (only === ALL || (only === FREE ? type[i] === 0 : n[i] > OCCUPIED)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  seen.min = min;
  seen.max = max;
}

function paintSpeed(g: Gas, hi: number, px: Uint32Array, seen: Extent) {
  const { N, W, n, u, v, fric, wall } = g, lut = TABLES.speed, top = LEVELS - 1, k = (0.5 * top) / hi;
  let min = Infinity, max = -Infinity;
  for (let y = 1, o = 0; y <= N; y++)
    for (let i = y * W + 1, e = i + N; i < e; i++) {
      if (fric[i] >= wall) {
        px[o++] = WALL_COLOR;
        continue;
      }
      const a = u[i] + u[i - 1], b = v[i] + v[i - W], s = Math.sqrt(a * a + b * b), t = k * s;
      px[o++] = lut[t < top ? t | 0 : top];
      if (n[i] > OCCUPIED) {
        if (s < min) min = s;
        if (s > max) max = s;
      }
    }
  seen.min = 0.5 * min;
  seen.max = 0.5 * max;
}

/** Hue is the heading: 0 = right, 90 = up, 180 = left, 270 = down. Below 5% of top speed it fades to black. */
function paintDirection(g: Gas, hi: number, px: Uint32Array) {
  const { N, W, u, v, fric, wall } = g, lut = TABLES.direction;
  const turn = HUES / (2 * Math.PI), top = SHADES - 1, k = (0.5 * top) / (0.05 * hi);
  for (let y = 1, o = 0; y <= N; y++)
    for (let i = y * W + 1, e = i + N; i < e; i++) {
      if (fric[i] >= wall) {
        px[o++] = WALL_COLOR;
        continue;
      }
      const a = u[i] + u[i - 1], b = v[i] + v[i - W], s = k * Math.sqrt(a * a + b * b);
      const hue = Math.round(Math.atan2(-b, a) * turn) & (HUES - 1);
      px[o++] = lut[(s < top ? s | 0 : top) * HUES + hue];
    }
}

/** Outline of source and sink cells in cell units, a fill for the sinks, and the source cells. */
export function markers(g: Gas) {
  const { N, W, type } = g, outline = new Path2D(), sinks = new Path2D(), sources: number[] = [];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y + 1) * W + x + 1, k = type[i];
      if (k !== SOURCE && k !== SINK) continue;
      if (k === SINK) sinks.rect(x, y, 1, 1);
      else sources.push(i);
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
  return { outline, sinks, sources };
}
