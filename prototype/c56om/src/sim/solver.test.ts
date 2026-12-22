// Automated checks of the solver: `npm test`. Each one states a property the simulation must keep.

import { describe, expect, it } from "vitest";
import { Gas, MIN_FRICTION, R, SINK, SOURCE, T_MIN, TICK } from "./gas";
import { DEFAULTS, loadScene, SceneId, SCENES } from "./scenes";

const scenes = Object.keys(SCENES) as SceneId[];

/** Every scene with either solver. */
const cases = scenes.flatMap((id) => [true, false].map((momentum) => ({ id, momentum })));

function scene(id: SceneId, momentum = true, N = 64) {
  const g = new Gas(N, { ...DEFAULTS, momentum });
  return { g, ...loadScene(g, id) };
}

/** An empty box without depletion, so nothing enters or leaves. */
function closedBox(momentum = true, N = 64) {
  return new Gas(N, { ...DEFAULTS, momentum, depletion: 0 });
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
  it.each(cases)("accounts for every mole while the scene is edited: %o", ({ id, momentum }) => {
    const { g } = scene(id, momentum);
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

  it.each([true, false])("keeps mass and heat in a closed box while gas moves, momentum %s", (momentum) => {
    const g = closedBox(momentum);
    hotBlob(g, 20, 40, 8, 1500);
    const n = total(g, g.n), U = total(g, g.U);
    run(g, 5);
    expect(g.sMax).toBeGreaterThan(0.1); // something did happen
    // Seeping moves so little per substep that float32 rounding shows; in float64 it is exact too.
    const allowed = momentum ? 1e-6 : 1e-5;
    expect(Math.abs(total(g, g.n) / n - 1)).toBeLessThan(allowed);
    expect(Math.abs(total(g, g.U) / U - 1)).toBeLessThan(allowed);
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
  it.each([true, false])("keeps a centred blob symmetric, also across the diagonal, momentum %s", (momentum) => {
    const g = closedBox(momentum);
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
  it.each(cases)("does not make the pressure flicker: %o", ({ id, momentum }) => {
    const { g } = scene(id, momentum);
    const probes = cells(g).filter((i) => i % 5 === 0 && !g.type[i] && g.fric[i] < g.wall);
    expect(ripple(g, probes, 600, 60)).toBeLessThan(0.005);
  });
});

describe("extreme settings", () => {
  it.each([
    { srcP: 1e7, srcT: 1e6, depletion: 1, fricRate: 100, heatRate: 100 },
    { srcP: 1e9, srcT: 50 },
    { srcP: 0, srcT: 50, depletion: 0, fricRate: 0, heatRate: 3 },
    { momentum: false, srcP: 1e7, srcT: 1e6, depletion: 1, fricRate: 100, heatRate: 100 },
    { momentum: false, srcP: 1e9, srcT: 50 },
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

describe("momentum off", () => {
  /** Twice the pressure in the left half. */
  function step(momentum: boolean, friction = 0) {
    const g = closedBox(momentum);
    g.fric.fill(friction);
    for (const i of cells(g)) {
      if (i % g.W > g.N / 2) continue;
      g.n[i] *= 2;
      g.U[i] *= 2;
    }
    return g;
  }

  /** Mean pressure of the left half over that of the whole box. */
  const lean = (g: Gas) => total(g, g.U, cells(g).filter((i) => i % g.W <= g.N / 2)) / total(g, g.U) - 0.5;

  it("evens pressure out without ever swinging past the balance", () => {
    const swings = (momentum: boolean) => {
      const g = step(momentum);
      let least = Infinity;
      for (let k = 0; k < 600; k++) {
        g.step();
        least = Math.min(least, lean(g));
      }
      return least;
    };
    expect(swings(true)).toBeLessThan(-0.02);
    expect(swings(false)).toBeGreaterThan(0);
  });

  it("spreads pressure at the rate of the diffusion equation", () => {
    const g = closedBox(false);
    const wave = (i: number) => Math.cos((2 * Math.PI * ((i % g.W) - 0.5)) / g.N);
    const amplitude = () => cells(g).reduce((s, i) => s + g.U[i] * wave(i), 0);
    for (const i of cells(g)) {
      g.n[i] *= 1 + 0.02 * wave(i);
      g.U[i] = g.n[i] * 300;
    }
    run(g, 0.5);
    const before = amplitude();
    run(g, 2);
    const rate = Math.log(before / amplitude()) / 2 / ((2 * Math.PI) / g.N) ** 2;
    expect(rate / ((R * 300) / 75)).toBeCloseTo(1, 2); // c^2 over 15 * 5, SLOWDOWN * OPEN
  });

  it("flows slower the more friction there is, and faster where it is negative", () => {
    const left = [-3, 0, 5, 35].map((friction) => {
      const g = step(false, friction);
      run(g, 3);
      return lean(g);
    });
    expect(left).toEqual([...left].sort((a, b) => a - b));
    expect(left[1] / left[0]).toBeGreaterThan(1.1);
    expect(left[3] / left[1]).toBeGreaterThan(1.1);
  });

  it("does not flicker at the limit of each face, in very hot gas", () => {
    const g = new Gas(64, { ...DEFAULTS, momentum: false, srcT: 5000 });
    g.reset(101, 5000);
    g.type[32 * g.W + 32] = SOURCE;
    g.type[10 * g.W + 12] = SINK;
    // It starts at the front of the first pressure wave, so the early ticks count.
    expect(ripple(g, cells(g).filter((i) => !g.type[i]), 60)).toBeLessThan(0.001);
  });

  it("stays chosen when a scene is loaded, while other settings reset", () => {
    const { g } = scene("flat", false);
    g.par.srcP = 5;
    loadScene(g, "noise");
    expect(g.par).toEqual({ ...DEFAULTS, momentum: false });
  });
});

describe("maze", () => {
  it.each([true, false])("lets no gas through its walls, momentum %s", (momentum) => {
    const { g } = scene("maze", momentum);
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
