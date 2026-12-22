import { Gas, Params, SINK, SOURCE } from "./gas";

export const DEFAULTS: Params = {
  momentum: true,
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

/** One way from a source to a sink, measured so that a scene can compare several. */
export interface Route {
  name: string;
  path: Int32Array; // cells along the middle of the way, source to sink, about one cell apart
  source: Int32Array; // the source cells at its start
  sink: Int32Array; // and the sink cells at its end
}

export interface Setup {
  par?: Partial<Params>;
  routes?: Route[];
  pin?: [number, number]; // default probe cell, as fractions of the box
}

/** Square of source or sink cells centred on x, y (0..1). size is in cells of the 64 grid. */
function block(g: Gas, x: number, y: number, size: number, type: number) {
  const s = (size * g.N) / 64, cells: number[] = [];
  const x0 = Math.round(x * g.N - s / 2), y0 = Math.round(y * g.N - s / 2);
  for (let cy = y0; cy < y0 + s; cy++)
    for (let cx = x0; cx < x0 + s; cx++) cells.push((cy + 1) * g.W + cx + 1);
  for (const i of cells) g.type[i] = type;
  return Int32Array.from(cells);
}

/** Cells along a polyline given in cell units, about one cell apart. */
function trace(g: Gas, points: [number, number][]) {
  const cells: number[] = [];
  for (let k = 1; k < points.length; k++) {
    const [ax, ay] = points[k - 1], [bx, by] = points[k], steps = Math.ceil(Math.hypot(bx - ax, by - ay));
    for (let j = k === 1 ? 0 : 1; j <= steps; j++) {
      const t = j / steps, x = Math.floor(ax + (bx - ax) * t), y = Math.floor(ay + (by - ay) * t);
      cells.push((Math.min(g.N - 1, y) + 1) * g.W + Math.min(g.N - 1, x) + 1);
    }
  }
  return Int32Array.from(cells);
}

const ROOMS = 8; // rooms across the box
const MAZE_ROWS = 7; // the maze takes the top seven eighths, the direct lane the last one
export const MAZE_WALL = 4000; // 1/s, solid (see WALL)
export const LANE_FRICTION = 35; // 1/s on the 64 grid. Finer grids make the lane longer, so it drags less

/**
 * Perfect maze (exactly one open way between any two rooms) above one straight lane with friction.
 * Returns the room centres along the way from the top left to the bottom right room of the maze,
 * and the two ends of the lane.
 */
function maze(g: Gas, seed: number) {
  const { N, W, fric } = g, rnd = mulberry32(seed);
  const pitch = N / ROOMS, half = pitch / 8; // walls are a quarter of the room pitch
  const open = (x0: number, y0: number, x1: number, y1: number, friction = 0) => {
    for (let y = y0; y < y1; y++) fric.fill(friction, (y + 1) * W + x0 + 1, (y + 1) * W + x1 + 1);
  };
  // Room rectangle; the outer rooms reach the edge of the box, the bottom row ends above the lane.
  const left = (x: number) => (x ? x * pitch + half : 0);
  const right = (x: number) => (x < ROOMS - 1 ? (x + 1) * pitch - half : N);
  const top = (y: number) => (y ? y * pitch + half : 0);
  const bottom = (y: number) => (y + 1) * pitch - half;
  const centre = (c: number): [number, number] => {
    const x = c % ROOMS, y = (c / ROOMS) | 0;
    return [(left(x) + right(x)) / 2, (top(y) + bottom(y)) / 2];
  };
  const goal = ROOMS * MAZE_ROWS - 1;
  let way: number[] = [];

  fric.fill(MAZE_WALL);
  const seen = new Uint8Array(ROOMS * MAZE_ROWS), stack = [0];
  seen[0] = 1;
  open(left(0), top(0), right(0), bottom(0));
  while (stack.length) {
    const c = stack[stack.length - 1], x = c % ROOMS, y = (c / ROOMS) | 0, options: number[] = [];
    if (x > 0 && !seen[c - 1]) options.push(c - 1);
    if (x < ROOMS - 1 && !seen[c + 1]) options.push(c + 1);
    if (y > 0 && !seen[c - ROOMS]) options.push(c - ROOMS);
    if (y < MAZE_ROWS - 1 && !seen[c + ROOMS]) options.push(c + ROOMS);
    if (!options.length) {
      stack.pop();
      continue;
    }
    const next = options[(rnd() * options.length) | 0], nx = next % ROOMS, ny = (next / ROOMS) | 0;
    // One rectangle over both rooms also opens the wall between them.
    open(left(Math.min(x, nx)), top(Math.min(y, ny)), right(Math.max(x, nx)), bottom(Math.max(y, ny)));
    seen[next] = 1;
    stack.push(next);
    if (next === goal) way = stack.slice(); // the stack is the way from the first room to this one
  }
  const laneTop = MAZE_ROWS * pitch + half, laneY = (laneTop + N) / 2;
  open(0, laneTop, N, N, (LANE_FRICTION * 64) / N);
  return {
    way: way.map(centre),
    lane: [[centre(0)[0], laneY], [centre(goal)[0], laneY]] as [number, number][],
  };
}

export const SCENES = {
  noise: {
    label: "Noise maps",
    build(g: Gas): Setup {
      noise(g.fric, g.N, 35, FRICTION_NOISE.amp, FRICTION_NOISE.bias);
      noise(g.heat, g.N, 21, HEAT_NOISE.amp, HEAT_NOISE.bias);
      block(g, 0.23, 0.31, 1, SOURCE);
      block(g, 0.75, 0.68, 1, SOURCE);
      block(g, 0.8, 0.2, 1, SINK);
      return { pin: [0.5, 0.5] };
    },
  },
  flat: {
    label: "Flat",
    build(g: Gas): Setup {
      block(g, 0.5, 0.5, 2, SOURCE);
      return { pin: [0.5, 0.375] };
    },
  },
  maze: {
    label: "Maze",
    // Hot gas has two ways from a source to a sink: through a long maze without friction, or
    // straight along a short lane with friction. Both cool at the same rate, so what arrives
    // tells them apart. Corridors are as many times longer as the grid is larger, so the loss
    // rates shrink to match.
    build(g: Gas): Setup {
      const scale = 64 / g.N;
      const { way, lane } = maze(g, 6);
      g.heat.fill(-15 * scale);
      const routes = ([["Maze", way], ["Direct lane", lane]] as const).map(([name, points]) => {
        const [[ax, ay], [bx, by]] = [points[0], points[points.length - 1]];
        const source = block(g, ax / g.N, ay / g.N, 2, SOURCE), sink = block(g, bx / g.N, by / g.N, 2, SINK);
        return { name, source, sink, path: trace(g, points) };
      });
      return { par: { depletion: 0.03 * scale, srcT: 500 }, routes };
    },
  },
};

export type SceneId = keyof typeof SCENES;

export function loadScene(g: Gas, id: SceneId): Setup {
  g.reset();
  g.par = { ...DEFAULTS, momentum: g.par.momentum }; // a choice of solver, so scenes can be compared in it
  const setup = SCENES[id].build(g);
  Object.assign(g.par, setup.par);
  return setup;
}
