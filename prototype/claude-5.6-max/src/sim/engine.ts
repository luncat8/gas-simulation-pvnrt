import { BRUSH, Gas, Params, R, SINK, SOURCE, TICK } from "./gas";
import { Particles } from "./particles";
import { DEFAULTS, FRICTION_NOISE, HEAT_NOISE, loadScene, noise, SceneId } from "./scenes";
import { markers, Mode, paintField, Range } from "./view";

// Glue between solver, canvases and pointer. The solver only changes data, view.ts only draws it.

const STEP_BUDGET = 14; // ms of solver time per frame
const HUD_PERIOD = 125; // ms
const STRENGTH: Partial<Record<Mode, number>> = { temperature: 500, friction: 10, heat: 60 }; // brush, units per s

interface Panel {
  ctx: CanvasRenderingContext2D;
  mode: Mode;
  swap: boolean; // primary button acts as the secondary one, for touch screens
}

interface Stroke {
  panel: Panel;
  sign: number; // +1 left, -1 right
  put: number; // pressure view: cell type being drawn, 0 erases
  x: number;
  y: number;
  lastX: number;
  lastY: number;
}

export class Engine {
  gas = new Gas(64, { ...DEFAULTS });
  scene: SceneId = "noise";
  paused = false;
  tracers = false;
  hover: { panel: Panel; x: number; y: number } | null = null;
  fps = 0;
  rate = 0; // simulated seconds per real second
  tickMs = 0;

  readonly ranges: Record<Mode, Range> = {
    pressure: new Range(),
    temperature: new Range(),
    speed: new Range(),
    direction: new Range(),
    friction: new Range(),
    heat: new Range(),
  };

  private readonly particles = new Particles();
  private readonly panels = new Map<HTMLCanvasElement, Panel>();
  private readonly listeners = { hud: new Set<() => void>(), change: new Set<() => void>() };
  private readonly buffer = document.createElement("canvas"); // one pixel per cell
  private image!: ImageData;
  private pixels!: Uint32Array;
  private marks!: ReturnType<typeof markers>;
  private stroke: Stroke | null = null;
  private fricPeak = 0;
  private heatPeak = 0;
  private debt = 0; // real time not yet simulated, s
  private seed = 100;

  constructor() {
    this.load("noise", 64);
  }

  on(event: "hud" | "change", fn: () => void) {
    this.listeners[event].add(fn);
    return () => void this.listeners[event].delete(fn);
  }

  load(scene: SceneId, N: number) {
    if (this.gas.N !== N) this.gas = new Gas(N, { ...DEFAULTS });
    if (this.buffer.width !== N || !this.image) {
      this.buffer.width = this.buffer.height = N;
      this.image = new ImageData(N, N);
      this.pixels = new Uint32Array(this.image.data.buffer);
    }
    this.scene = scene;
    this.stroke = null;
    this.debt = 0;
    loadScene(this.gas, scene);
    this.particles.reset();
    this.marks = markers(this.gas);
    this.measureMaps();
    this.updateRanges(Infinity);
    this.emit("change");
  }

  set(patch: Partial<Params>) {
    Object.assign(this.gas.par, patch);
    this.emit("change");
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    this.debt = 0;
    this.emit("change");
  }

  setTracers(on: boolean) {
    this.tracers = on;
    this.particles.reset();
    this.emit("change");
  }

  setMap(name: "fric" | "heat", kind: "noise" | "flat") {
    const map = this.gas[name], { amp, bias } = name === "fric" ? FRICTION_NOISE : HEAT_NOISE;
    if (kind === "flat") map.fill(0);
    else noise(map, this.gas.N, this.seed++, amp, bias);
    this.measureMaps();
  }

  clearCells() {
    this.gas.type.fill(0);
    this.marks = markers(this.gas);
  }

  /** One solver tick. Also what the Step button does while paused. */
  tick() {
    this.gas.step();
    if (this.tracers) this.particles.step(this.gas, TICK);
  }

  start() {
    let raf = 0, last = performance.now(), hudAt = last, hudTime = this.gas.time, frames = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); // a hidden tab must not cause a burst
      last = now;
      this.applyStroke(dt);
      if (!this.paused) this.advance(dt);
      this.updateRanges(dt);
      for (const [canvas, panel] of this.panels) this.draw(canvas, panel);
      frames++;
      if (now - hudAt >= HUD_PERIOD) {
        const wall = (now - hudAt) / 1000, sim = Math.max(0, this.gas.time - hudTime);
        this.fps += (frames / wall - this.fps) * (this.fps ? 0.2 : 1);
        this.rate += (sim / wall - this.rate) * (this.rate ? 0.2 : 1);
        hudAt = now;
        hudTime = this.gas.time;
        frames = 0;
        this.emit("hud");
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }

  private emit(event: "hud" | "change") {
    for (const fn of this.listeners[event]) fn();
  }

  private advance(dt: number) {
    const start = performance.now();
    let ticks = 0, spent = 0;
    this.debt += dt;
    while (this.debt >= TICK) {
      this.debt -= TICK;
      this.tick();
      ticks++;
      spent = performance.now() - start;
      if (spent > STEP_BUDGET) this.debt = 0; // too slow for real time: run slower, stay responsive
    }
    if (ticks) this.tickMs += (spent / ticks - this.tickMs) * (this.tickMs ? 0.1 : 1);
  }

  private updateRanges(dt: number) {
    const g = this.gas, r = this.ranges;
    // Three deviations either side, or the few cells touching a source would use up the palette.
    const spread = 3 * g.pDev;
    r.pressure.follow(Math.max(g.pMin, g.pMean - spread), Math.min(g.pMax, g.pMean + spread), 0.04 * g.pMean + 0.01, dt);
    r.temperature.follow(g.tMin, g.tMax, 20, dt);
    r.speed.follow(0, g.sMax, 0.5, dt);
    r.direction.follow(0, g.sMax, 0.5, dt);
    const f = Math.max(0.1, this.fricPeak * g.par.fricRate), h = Math.max(1, this.heatPeak * g.par.heatRate);
    r.friction.follow(-f, f, 0, dt);
    r.heat.follow(-h, h, 0, dt);
  }

  private measureMaps() {
    const peak = (a: Float32Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    this.fricPeak = peak(this.gas.fric);
    this.heatPeak = peak(this.gas.heat);
  }

  // ---- pointer ----

  attach(canvas: HTMLCanvasElement, mode: Mode) {
    const panel: Panel = { ctx: canvas.getContext("2d", { alpha: false })!, mode, swap: false };
    this.panels.set(canvas, panel);
    const place = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect(), s = this.gas.N / r.width;
      return { x: (e.clientX - r.left) * s, y: (e.clientY - r.top) * s };
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 2) return;
      canvas.setPointerCapture(e.pointerId);
      const { x, y } = place(e);
      const primary = (e.button === 0 && !e.ctrlKey) !== panel.swap;
      this.hover = { panel, x, y };
      this.stroke = { panel, sign: primary ? 1 : -1, put: 0, x, y, lastX: x, lastY: y };
      if (panel.mode === "pressure") {
        const want = primary ? SOURCE : SINK;
        this.stroke.put = this.near(x, y, want) ? 0 : want;
      }
      this.applyStroke(TICK); // so that even the shortest click does something
    };
    const move = (e: PointerEvent) => {
      const { x, y } = place(e);
      this.hover = { panel, x, y };
      if (this.stroke?.panel === panel) {
        this.stroke.x = x;
        this.stroke.y = y;
      }
    };
    const up = (e: PointerEvent) => {
      if (this.stroke?.panel === panel) {
        this.applyStroke(0);
        this.stroke = null;
      }
      if (e.pointerType === "touch") this.hover = null;
    };
    const leave = () => {
      if (this.hover?.panel === panel && !this.stroke) this.hover = null;
    };
    const menu = (e: Event) => e.preventDefault();
    const resize = new ResizeObserver(() => {
      const size = Math.round(canvas.clientWidth * devicePixelRatio);
      if (size && canvas.width !== size) canvas.width = canvas.height = size;
    });
    resize.observe(canvas);
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("contextmenu", menu);
    return () => {
      resize.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("contextmenu", menu);
      this.panels.delete(canvas);
    };
  }

  configure(canvas: HTMLCanvasElement, mode: Mode, swap: boolean) {
    const panel = this.panels.get(canvas);
    if (panel) Object.assign(panel, { mode, swap });
  }

  /** How far from a cell a press still counts as hitting it. Zero on the coarse grid. */
  private slop() {
    const canvas = this.stroke?.panel.ctx.canvas ?? this.hover?.panel.ctx.canvas;
    return canvas ? Math.floor((5 * this.gas.N) / canvas.clientWidth) : 0;
  }

  private near(x: number, y: number, want: number) {
    const { N, W, type } = this.gas, s = this.slop(), cx = Math.floor(x), cy = Math.floor(y);
    for (let j = Math.max(0, cy - s); j <= Math.min(N - 1, cy + s); j++)
      for (let i = Math.max(0, cx - s); i <= Math.min(N - 1, cx + s); i++)
        if (type[(j + 1) * W + i + 1] === want) return true;
    return false;
  }

  private applyStroke(dt: number) {
    const s = this.stroke;
    if (!s) return;
    const g = this.gas, { mode } = s.panel, dx = s.x - s.lastX, dy = s.y - s.lastY;
    if (mode === "pressure") {
      const erase = s.sign > 0 ? SOURCE : SINK, reach = s.put ? 0 : this.slop();
      const steps = Math.ceil(2 * Math.max(Math.abs(dx), Math.abs(dy))) || 1;
      for (let k = 0; k <= steps; k++) {
        const cx = Math.floor(s.lastX + (dx * k) / steps), cy = Math.floor(s.lastY + (dy * k) / steps);
        for (let y = Math.max(0, cy - reach); y <= Math.min(g.N - 1, cy + reach); y++)
          for (let x = Math.max(0, cx - reach); x <= Math.min(g.N - 1, cx + reach); x++) {
            const i = (y + 1) * g.W + x + 1;
            if (s.put || g.type[i] === erase) g.type[i] = s.put;
          }
      }
      this.marks = markers(g);
    } else if (STRENGTH[mode]) {
      // Stamp along the path so a fast stroke leaves no gaps; the dose depends on time, not on speed.
      const stamps = Math.ceil(Math.hypot(dx, dy) / (BRUSH / 2)) || 1;
      const peak = mode === "friction" ? this.fricPeak : mode === "heat" ? this.heatPeak : 0;
      const dose = (s.sign * Math.max(STRENGTH[mode]!, peak) * dt) / stamps;
      for (let k = 1; k <= stamps; k++) {
        const x = s.lastX + (dx * k) / stamps, y = s.lastY + (dy * k) / stamps;
        if (mode === "temperature") g.heatBrush(x, y, dose);
        else g.mapBrush(mode === "friction" ? g.fric : g.heat, x, y, dose);
      }
      if (mode !== "temperature") this.measureMaps();
    }
    s.lastX = s.x;
    s.lastY = s.y;
  }

  // ---- drawing ----

  private draw(canvas: HTMLCanvasElement, panel: Panel) {
    const { ctx, mode } = panel, g = this.gas, size = canvas.width, scale = size / g.N, dpr = devicePixelRatio;
    const off = (mode === "friction" && !g.par.fricOn) || (mode === "heat" && !g.par.heatOn);
    paintField(mode, g, this.ranges[mode], this.pixels);
    this.buffer.getContext("2d")!.putImageData(this.image, 0, 0);
    ctx.imageSmoothingEnabled = false;
    if (off) {
      ctx.fillStyle = "#0e1013";
      ctx.fillRect(0, 0, size, size);
      ctx.globalAlpha = 0.3; // map is switched off
    }
    ctx.drawImage(this.buffer, 0, 0, size, size);
    ctx.globalAlpha = 1;
    if (this.tracers) this.particles.draw(ctx, scale, 1.2 * dpr);

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fill(this.marks.sinks);
    ctx.lineCap = "square";
    this.outline(ctx, this.marks.outline, dpr / scale);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    if (this.hover) {
      const { x, y } = this.hover, here = this.hover.panel === panel, shape = new Path2D();
      if (here && STRENGTH[mode]) shape.arc(x * scale, y * scale, BRUSH * scale, 0, 2 * Math.PI);
      else if (here && mode === "pressure") {
        const c = Math.max(scale, 6 * dpr);
        shape.rect((Math.floor(x) + 0.5) * scale - c / 2, (Math.floor(y) + 0.5) * scale - c / 2, c, c);
      } else
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          shape.moveTo(x * scale + a * 4 * dpr, y * scale + b * 4 * dpr);
          shape.lineTo(x * scale + a * 10 * dpr, y * scale + b * 10 * dpr);
        }
      this.outline(ctx, shape, dpr);
    }
  }

  /** White line on a dark one, readable on every palette. */
  private outline(ctx: CanvasRenderingContext2D, path: Path2D, px: number) {
    ctx.strokeStyle = "rgb(0 0 0 / 0.65)";
    ctx.lineWidth = 3.5 * px;
    ctx.stroke(path);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5 * px;
    ctx.stroke(path);
  }

  /** Values of the cell under the pointer. */
  probe() {
    if (!this.hover) return null;
    const g = this.gas, x = Math.floor(this.hover.x), y = Math.floor(this.hover.y);
    if (x < 0 || y < 0 || x >= g.N || y >= g.N) return null;
    const i = (y + 1) * g.W + x + 1, vx = 0.5 * (g.u[i] + g.u[i - 1]), vy = 0.5 * (g.v[i] + g.v[i - g.W]);
    return {
      x,
      y,
      P: R * g.U[i],
      n: g.n[i],
      T: g.T[i],
      speed: Math.hypot(vx, vy),
      angle: ((Math.atan2(-vy, vx) * 180) / Math.PI + 360) % 360,
      friction: g.par.fricOn ? g.fric[i] * g.par.fricRate : 0,
      heat: g.par.heatOn ? g.heat[i] * g.par.heatRate : 0,
      type: g.type[i],
    };
  }
}
