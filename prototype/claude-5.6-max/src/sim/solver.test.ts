// Automated checks of the solver: `npm test`. Each one states a property the simulation must keep.

import { describe, expect, it } from "vitest";
import { Gas, MIN_FRICTION, R, SINK, SOURCE, T_MIN, TICK } from "./gas";
import { DEFAULTS, loadScene, SceneId, SCENES } from "./scenes";

const scenes = Object.keys(SCENES) as SceneId[];

function scene(id: SceneId, N = 64) {
  const g = new Gas(N, { ...DEFAULTS });
  return { g, ...loadScene(g, id) };
}

/** An empty box without depletion, so nothing enters or leaves. */
function closedBox(N = 64) {
  return new Gas(N, { ...DEFAULTS, depletion: 0 });
}

function run(g: Gas, seconds: number) {
  for (let k = 0; k < Math.round(seconds / TICK); k++) g.step();
}

/** Array indices of the cells, without the ghost rim. */
function cells(g: Gas) {
  const all: number[] = [];
  for (let y = 1; y <= g.N; y++) for (let x = 1; x <= g.N; x++) all.push(y * g.W + x);
  return all;
}

const total = (g: Gas, a: Float32Array, where = cells(g)) => where.reduce((s, i) => s + a[i], 0);

/** Moles not accounted for, relative to all that was ever in the box. */
function massError(g: Gas) {
  return Math.abs(total(g, g.n) - (g.mass0 + g.massIn - g.massOut)) / Math.max(g.mass0, g.massIn);
}

/**
 * How much the pressure of the probed cells jumps back and forth from one tick to the next, as a
 * fraction of itself. A calm solver stays far below 0.005, an unstable one (CFL 0.9) gives about 4.
 */
function ripple(g: Gas, probes: number[], ticks: number, settle = 0) {
  let before = probes.map((i) => R * g.U[i]), now = before, sum = 0, samples = 0;
  for (let k = 0; k < ticks; k++) {
    g.step();
    const next = probes.map((i) => R * g.U[i]);
    if (k > settle) {
      next.forEach((p, j) => (sum += Math.abs(now[j] - (before[j] + p) / 2) / now[j]));
      samples += probes.length;
    }
    before = now;
    now = next;
  }
  return sum / samples;
}

/** Heat a disc of the gas to T kelvin. */
function hotBlob(g: Gas, x: number, y: number, radius: number, T: number) {
  for (const i of cells(g)) {
    const cx = (i % g.W) - 0.5, cy = Math.floor(i / g.W) - 0.5;
    if ((cx - x) ** 2 + (cy - y) ** 2 < radius ** 2) {
      g.T[i] = T;
      g.U[i] = g.n[i] * T;
    }
  }
}

describe("conservation", () => {
  it.each(scenes)("accounts for every mole in the %s scene, also while it is edited", (id) => {
    const { g } = scene(id);
    run(g, 5);
    for (let x = 20; x < 30; x++) {
      g.type[10 * g.W + x] = SOURCE;
      g.type[40 * g.W + x] = SINK;
    }
    g.heatBrush(32, 32, 500);
    run(g, 3);
    g.type.fill(0);
    run(g, 2);
    expect(g.massIn).toBeGreaterThan(0);
    expect(massError(g)).toBeLessThan(1e-6);
    expect(g.mass).toBeCloseTo(total(g, g.n), 3);
  });

  it("keeps mass and heat in a closed box while waves run through it", () => {
    const g = closedBox();
    hotBlob(g, 20, 40, 8, 1500);
    const n = total(g, g.n), U = total(g, g.U);
    run(g, 5);
    expect(g.sMax).toBeGreaterThan(1); // something did happen
    expect(Math.abs(total(g, g.n) / n - 1)).toBeLessThan(1e-6);
    expect(Math.abs(total(g, g.U) / U - 1)).toBeLessThan(1e-6);
  });

  it.each([0.1, 0.5])("depletes by exp(-dt) at d = %f without changing the temperature", (depletion) => {
    const g = new Gas(64, { ...DEFAULTS, depletion });
    const n = total(g, g.n);
    run(g, 4);
    expect(total(g, g.n) / n / Math.exp(-depletion * g.time)).toBeCloseTo(1, 4);
    expect(g.tMin).toBeCloseTo(300, 2);
    expect(g.tMax).toBeCloseTo(300, 2);
  });
});

describe("shape", () => {
  it("keeps a centred blob symmetric left to right, top to bottom and across the diagonal", () => {
    const g = closedBox();
    hotBlob(g, 32, 32, 6, 900);
    for (const i of cells(g)) {
      // Friction and heating rings, so that those terms are checked too.
      const r = Math.hypot((i % g.W) - 32.5, Math.floor(i / g.W) - 32.5);
      g.fric[i] = 3 * Math.cos(r / 3);
      g.heat[i] = 20 * Math.sin(r / 4);
    }
    run(g, 2);
    const at = (x: number, y: number) => g.U[(y + 1) * g.W + x + 1];
    let worst = 0;
    for (let y = 0; y < g.N; y++)
      for (let x = 0; x < g.N; x++)
        worst = Math.max(worst, Math.abs(at(x, y) - at(63 - x, y)), Math.abs(at(x, y) - at(x, 63 - y)), Math.abs(at(x, y) - at(y, x)));
    expect(Math.abs(at(32, 8) - at(32, 32))).toBeGreaterThan(0.1); // not trivially uniform
    expect(worst / at(0, 0)).toBeLessThan(1e-5);
  });

  // An unstable scheme makes the pressure jump back and forth from one tick to the next.
  it.each(scenes)("does not make the pressure flicker in the %s scene", (id) => {
    const { g } = scene(id);
    const probes = cells(g).filter((i) => i % 5 === 0 && !g.type[i] && g.fric[i] < g.wall);
    expect(ripple(g, probes, 600, 60)).toBeLessThan(0.005);
  });
});

describe("extreme settings", () => {
  it.each([
    { srcP: 1e7, srcT: 1e6, depletion: 1, fricRate: 100, heatRate: 100 },
    { srcP: 1e9, srcT: 50 },
    { srcP: 0, srcT: 50, depletion: 0, fricRate: 0, heatRate: 3 },
  ])("stays finite and positive with %o", (par) => {
    const { g } = scene("noise");
    Object.assign(g.par, par);
    for (let k = 0; k < 10; k++) {
      g.heatBrush(32, 32, 1e5);
      g.mapBrush(g.fric, 16, 16, -20); // strong acceleration field
    }
    run(g, 3);
    for (const i of cells(g)) {
      for (const a of [g.n, g.U, g.T, g.u, g.v]) expect(Number.isFinite(a[i])).toBe(true);
      expect(g.n[i]).toBeGreaterThanOrEqual(0);
      if (g.n[i] > 1e-5 && !g.type[i]) expect(g.T[i]).toBeGreaterThan(T_MIN - 1);
    }
    expect(g.time).toBeGreaterThan(0.1); // may slow down, must not stall
    expect(massError(g)).toBeLessThan(1e-6);
  });
});

describe("maze", () => {
  it("lets no gas through its walls", () => {
    const { g } = scene("maze");
    const walls = cells(g).filter((i) => g.fric[i] >= g.wall);
    const before = total(g, g.n, walls);
    run(g, 10);
    expect(walls.length).toBeGreaterThan(500);
    // Walls only deplete, like every cell.
    expect(total(g, g.n, walls) / before / Math.exp(-g.par.depletion * g.time)).toBeCloseTo(1, 4);
  });

  it.each([1, 3])("stays calm after the brush has opened a wall, at friction rate x%d", (fricRate) => {
    const { g } = scene("maze");
    g.par.fricRate = fricRate;
    run(g, 5);
    const wall = 56 * g.W + 33; // between the maze and the lane
    expect(g.fric[wall]).toBeGreaterThanOrEqual(g.wall);
    // One second of the right button on it, as strong as the brush is next to walls.
    for (let k = 0; k < 60; k++) {
      g.mapBrush(g.fric, 32.5, 55.5, -4000 * TICK, MIN_FRICTION);
      g.step();
    }
    expect(g.fric[wall]).toBeLessThan(g.wall);
    const near = cells(g).filter((i) => Math.hypot((i % g.W) - 33, Math.floor(i / g.W) - 56) < 10 && g.fric[i] < g.wall);
    expect(ripple(g, near, 300)).toBeLessThan(0.005);
  });

  it("connects each source to its own sink only", () => {
    const { g, routes } = scene("maze");
    for (const { path, source, sink } of routes!) {
      // Everything reachable from the source without crossing a wall.
      const reach = new Set([...source]);
      for (const i of reach)
        for (const j of [i - 1, i + 1, i - g.W, i + g.W]) {
          const x = j % g.W, y = Math.floor(j / g.W);
          if (x >= 1 && x <= g.N && y >= 1 && y <= g.N && g.fric[j] < g.wall) reach.add(j);
        }
      for (const i of [...path, ...sink]) expect(reach.has(i)).toBe(true);
      for (const other of routes!.filter((r) => r.source !== source))
        for (const i of [...other.source, ...other.sink]) expect(reach.has(i)).toBe(false);
    }
  });
});
