import { Gas, SINK } from "./gas";

const COUNT = 1000;
const FROM_SOURCES = 300; // the first ones start at a source, to show where the injected gas goes
const STREAK = 0.1; // s of travel shown behind each particle on the 64 grid
const HOP = 0.6; // cells a particle may move per integration step

/** Massless tracers carried by the gas. They read the velocity field and never affect it. */
export class Particles {
  readonly x = new Float32Array(COUNT);
  readonly y = new Float32Array(COUNT);
  readonly injected = new Uint8Array(COUNT); // 1 = started at a source
  private readonly life = new Float32Array(COUNT);
  private readonly wait = new Float32Array(COUNT); // s before first appearing
  private readonly tail = new Float32Array(COUNT * 2);
  private readonly vel = new Float32Array(2);

  constructor(private readonly random: () => number = Math.random) {
    this.reset();
  }

  reset() {
    this.life.fill(0);
    this.injected.fill(0);
    // Spread the first departures, so the source tracers do not leave as one clump.
    for (let k = 0; k < COUNT; k++) this.wait[k] = k < FROM_SOURCES ? this.random() * 3 : 0;
  }

  /** Move every tracer by dt. `sources` are the cell indices of the source cells. */
  step(g: Gas, dt: number, sources: ArrayLike<number>) {
    const { x, y, life, wait, tail, vel } = this, { N, W, type, fric, wall } = g;
    const edge = N - 0.001, streak = (STREAK * N) / 64;
    for (let k = 0; k < COUNT; k++) {
      if (wait[k] > 0) {
        wait[k] -= dt;
        continue;
      }
      life[k] -= dt;
      if (life[k] <= 0) this.spawn(g, k, sources);

      let X = x[k], Y = y[k];
      this.velocity(g, X, Y);
      const steps = Math.min(4, Math.max(1, Math.ceil((Math.hypot(vel[0], vel[1]) * dt) / HOP)));
      const h = dt / steps;
      for (let s = 0; s < steps; s++) {
        if (s) this.velocity(g, X, Y);
        this.velocity(g, X + 0.5 * h * vel[0], Y + 0.5 * h * vel[1]); // midpoint
        X = Math.max(0, Math.min(edge, X + h * vel[0]));
        Y = Math.max(0, Math.min(edge, Y + h * vel[1]));
      }
      x[k] = X;
      y[k] = Y;
      tail[2 * k] = X - vel[0] * streak - 0.01; // never zero length, so still gas shows a dot
      tail[2 * k + 1] = Y - vel[1] * streak;
      const i = ((Y | 0) + 1) * W + (X | 0) + 1;
      if (type[i] === SINK || fric[i] >= wall) life[k] = 0; // swallowed, or born in a wall
    }
  }

  /** A source cell, picked in proportion to the gas leaving it, so tracer density follows the flow. */
  private source(g: Gas, sources: ArrayLike<number>) {
    const { n, u, v, W } = g;
    const flux = (i: number) =>
      n[i] * (Math.max(0, u[i]) + Math.max(0, -u[i - 1]) + Math.max(0, v[i]) + Math.max(0, -v[i - W]));
    let total = 0;
    for (let k = 0; k < sources.length; k++) total += flux(sources[k]);
    let pick = this.random() * total;
    for (let k = 0; k < sources.length; k++) {
      pick -= flux(sources[k]);
      if (pick < 0) return sources[k];
    }
    return sources[(this.random() * sources.length) | 0]; // nothing flows yet
  }

  private spawn(g: Gas, k: number, sources: ArrayLike<number>) {
    const { N, W } = g, rnd = this.random;
    if (k < FROM_SOURCES && sources.length) {
      const i = this.source(g, sources);
      this.x[k] = (i % W) - 1 + rnd();
      this.y[k] = ((i / W) | 0) - 1 + rnd();
      this.life[k] = ((6 + 8 * rnd()) * N) / 64; // long enough to get somewhere
      this.injected[k] = 1;
    } else {
      this.x[k] = rnd() * (N - 0.001);
      this.y[k] = rnd() * (N - 0.001);
      this.life[k] = 0.5 + rnd() * 2.5;
      this.injected[k] = 0;
    }
  }

  /** Bilinear velocity at X, Y (cell units) into this.vel. Positions outside are clamped. */
  private velocity(g: Gas, X: number, Y: number) {
    const { N, W, u, v } = g, edge = N - 0.001;
    X = X < 0 ? 0 : X > edge ? edge : X;
    Y = Y < 0 ? 0 : Y > edge ? edge : Y;
    // u sits on right faces: whole numbers in x, cell centres in y. v is the other way round.
    let i = ((Y + 0.5) | 0) * W + (X | 0), a = X % 1, b = (Y + 0.5) % 1;
    this.vel[0] = (u[i] * (1 - a) + u[i + 1] * a) * (1 - b) + (u[i + W] * (1 - a) + u[i + W + 1] * a) * b;
    i = (Y | 0) * W + ((X + 0.5) | 0);
    a = (X + 0.5) % 1;
    b = Y % 1;
    this.vel[1] = (v[i] * (1 - a) + v[i + 1] * a) * (1 - b) + (v[i + W] * (1 - a) + v[i + W + 1] * a) * b;
  }

  /** scale = canvas pixels per cell. Tracers from a source are bright, the others faint. */
  draw(ctx: CanvasRenderingContext2D, scale: number, dpr: number) {
    const { x, y, life, wait, tail, injected } = this;
    const ambient = new Path2D(), sourced = new Path2D();
    for (let k = 0; k < COUNT; k++) {
      if (wait[k] > 0 || life[k] <= 0) continue;
      const path = injected[k] ? sourced : ambient;
      path.moveTo(tail[2 * k] * scale, tail[2 * k + 1] * scale);
      path.lineTo(x[k] * scale, y[k] * scale);
    }
    ctx.lineCap = "round";
    ctx.lineWidth = 1.1 * dpr;
    ctx.strokeStyle = "rgb(255 255 255 / 0.45)";
    ctx.stroke(ambient);
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = "rgb(0 0 0 / 0.55)";
    ctx.stroke(sourced);
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = "#fff";
    ctx.stroke(sourced);
  }
}
