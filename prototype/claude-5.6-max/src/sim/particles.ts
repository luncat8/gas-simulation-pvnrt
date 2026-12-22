import { Gas, SINK } from "./gas";

const COUNT = 1200;
const STREAK = 0.1; // s of travel shown behind each particle on the 64 grid

/** Massless tracers carried by the gas. They read the velocity field and never affect it. */
export class Particles {
  private readonly x = new Float32Array(COUNT);
  private readonly y = new Float32Array(COUNT);
  private readonly life = new Float32Array(COUNT);
  private readonly tail = new Float32Array(COUNT * 2);

  reset() {
    this.life.fill(0);
  }

  step(g: Gas, dt: number) {
    const { x, y, life, tail } = this, { N, W, u, v, type } = g;
    const edge = N - 0.001, streak = (STREAK * N) / 64;
    for (let k = 0; k < COUNT; k++) {
      life[k] -= dt;
      if (life[k] <= 0) {
        x[k] = Math.random() * edge;
        y[k] = Math.random() * edge;
        life[k] = 0.5 + Math.random() * 2.5;
      }
      const X = x[k], Y = y[k];
      // u sits on right faces: whole numbers in x, cell centres in y. v is the other way round.
      let i = ((Y + 0.5) | 0) * W + (X | 0), a = X % 1, b = (Y + 0.5) % 1;
      const vx = (u[i] * (1 - a) + u[i + 1] * a) * (1 - b) + (u[i + W] * (1 - a) + u[i + W + 1] * a) * b;
      i = (Y | 0) * W + ((X + 0.5) | 0);
      a = (X + 0.5) % 1;
      b = Y % 1;
      const vy = (v[i] * (1 - a) + v[i + 1] * a) * (1 - b) + (v[i + W] * (1 - a) + v[i + W + 1] * a) * b;
      x[k] = Math.max(0, Math.min(edge, X + vx * dt));
      y[k] = Math.max(0, Math.min(edge, Y + vy * dt));
      tail[2 * k] = x[k] - vx * streak - 0.01; // never zero length, so still gas shows a dot
      tail[2 * k + 1] = y[k] - vy * streak;
      if (type[((y[k] | 0) + 1) * W + (x[k] | 0) + 1] === SINK) life[k] = 0;
    }
  }

  /** scale = canvas pixels per cell. */
  draw(ctx: CanvasRenderingContext2D, scale: number, width: number) {
    const { x, y, life, tail } = this;
    ctx.beginPath();
    for (let k = 0; k < COUNT; k++) {
      if (life[k] <= 0) continue;
      ctx.moveTo(tail[2 * k] * scale, tail[2 * k + 1] * scale);
      ctx.lineTo(x[k] * scale, y[k] * scale);
    }
    ctx.lineCap = "round";
    ctx.lineWidth = width;
    ctx.strokeStyle = "rgb(255 255 255 / 0.7)";
    ctx.stroke();
  }
}
