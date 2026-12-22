import { Gas, Params, SINK, SOURCE } from "./gas";

export const DEFAULTS: Params = {
  depletion: 0.1,
  srcP: 1000,
  srcT: 300,
  fricOn: true,
  fricRate: 1,
  heatOn: true,
  heatRate: 1,
};

export const FRICTION_NOISE = { amp: 5, bias: 2 }; // 1/s, so roughly a third of the map accelerates
export const HEAT_NOISE = { amp: 30, bias: 0 }; // K/s

/** Seeded generator: same seed, same map. */
export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 2D gradient noise, scaled to exactly bias - amp .. bias + amp. */
export function noise(map: Float32Array, N: number, seed: number, amp: number, bias: number) {
  const W = N + 2, rnd = mulberry32(seed);
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  map.fill(0);
  for (let octave = 0, freq = 4, a = 1; octave < 3; octave++, freq *= 2, a /= 2) {
    const G = freq + 1, gx = new Float32Array(G * G), gy = new Float32Array(G * G);
    for (let i = 0; i < G * G; i++) {
      const t = rnd() * Math.PI * 2;
      gx[i] = Math.cos(t);
      gy[i] = Math.sin(t);
    }
    for (let y = 1; y <= N; y++)
      for (let x = 1; x <= N; x++) {
        const X = ((x - 0.5) / N) * freq, Y = ((y - 0.5) / N) * freq;
        const k = (Y | 0) * G + (X | 0), p = X % 1, q = Y % 1, s = ease(p);
        const top = (1 - s) * (gx[k] * p + gy[k] * q) + s * (gx[k + 1] * (p - 1) + gy[k + 1] * q);
        const b = k + G;
        const bottom = (1 - s) * (gx[b] * p + gy[b] * (q - 1)) + s * (gx[b + 1] * (p - 1) + gy[b + 1] * (q - 1));
        map[y * W + x] += a * (top + (bottom - top) * ease(q));
      }
  }
  let lo = Infinity, hi = -Infinity;
  for (let y = 1; y <= N; y++)
    for (let i = y * W + 1; i <= y * W + N; i++) {
      lo = Math.min(lo, map[i]);
      hi = Math.max(hi, map[i]);
    }
  for (let i = 0; i < map.length; i++) map[i] = ((map[i] - lo) / (hi - lo)) * 2 * amp - amp + bias;
}

/** Square of source or sink cells centred on x, y (0..1). size is in cells of the 64 grid. */
function block(g: Gas, x: number, y: number, size: number, type: number) {
  const s = (size * g.N) / 64;
  const x0 = Math.round(x * g.N - s / 2), y0 = Math.round(y * g.N - s / 2);
  for (let cy = y0; cy < y0 + s; cy++)
    for (let cx = x0; cx < x0 + s; cx++) g.type[(cy + 1) * g.W + cx + 1] = type;
}

const ROOMS = 8;

/** Perfect maze: exactly one open route between any two rooms, so gas has no shortcut except walls. */
function maze(g: Gas, seed: number, wall: number) {
  const { N, W, fric } = g, rnd = mulberry32(seed);
  const pitch = N / ROOMS, half = pitch / 8; // walls are a quarter of the room pitch
  const carve = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) fric.fill(0, (y + 1) * W + x0 + 1, (y + 1) * W + x1 + 1);
  };
  // Room rectangle; the outer rooms reach the edge of the box.
  const lo = (r: number) => (r ? r * pitch + half : 0);
  const hi = (r: number) => (r < ROOMS - 1 ? (r + 1) * pitch - half : N);
  fric.fill(wall);
  const seen = new Uint8Array(ROOMS * ROOMS), stack = [0];
  seen[0] = 1;
  carve(lo(0), lo(0), hi(0), hi(0));
  while (stack.length) {
    const c = stack[stack.length - 1], x = c % ROOMS, y = (c / ROOMS) | 0, options: number[] = [];
    if (x > 0 && !seen[c - 1]) options.push(c - 1);
    if (x < ROOMS - 1 && !seen[c + 1]) options.push(c + 1);
    if (y > 0 && !seen[c - ROOMS]) options.push(c - ROOMS);
    if (y < ROOMS - 1 && !seen[c + ROOMS]) options.push(c + ROOMS);
    if (!options.length) {
      stack.pop();
      continue;
    }
    const next = options[(rnd() * options.length) | 0], nx = next % ROOMS, ny = (next / ROOMS) | 0;
    // One rectangle over both rooms also opens the wall between them.
    carve(lo(Math.min(x, nx)), lo(Math.min(y, ny)), hi(Math.max(x, nx)), hi(Math.max(y, ny)));
    seen[next] = 1;
    stack.push(next);
  }
}

export const SCENES = {
  noise: {
    label: "Noise maps",
    build(g: Gas): Partial<Params> {
      noise(g.fric, g.N, 35, FRICTION_NOISE.amp, FRICTION_NOISE.bias);
      noise(g.heat, g.N, 21, HEAT_NOISE.amp, HEAT_NOISE.bias);
      block(g, 0.23, 0.31, 1, SOURCE);
      block(g, 0.75, 0.68, 1, SOURCE);
      block(g, 0.8, 0.2, 1, SINK);
      return {};
    },
  },
  flat: {
    label: "Flat",
    build(g: Gas): Partial<Params> {
      block(g, 0.5, 0.5, 2, SOURCE);
      return {};
    },
  },
  maze: {
    label: "Maze",
    // Hot gas enters top left, the only sink is bottom right, everything cools at a constant rate.
    // Corridors are as many times longer as the grid is larger, so loss rates shrink to match.
    build(g: Gas): Partial<Params> {
      const scale = 64 / g.N, door = 0.5 / ROOMS;
      maze(g, 6, 4000);
      g.heat.fill(-15 * scale);
      block(g, door, door, 2, SOURCE);
      block(g, 1 - door, 1 - door, 2, SINK);
      return { depletion: scale === 1 ? 0.03 : 0.01, srcT: 500 };
    },
  },
};

export type SceneId = keyof typeof SCENES;

export function loadScene(g: Gas, id: SceneId) {
  g.reset();
  g.par = { ...DEFAULTS, ...SCENES[id].build(g) };
}
