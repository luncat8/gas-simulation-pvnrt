import { TICK } from "./gas";

/**
 * Turns real time into solver ticks at the chosen speed. Ticks are rounded to the nearest frame, so
 * that rAF jitter cannot leave one frame empty and give the next one two. A further tick only starts
 * if at least half of it still fits the frame budget; what does not fit is dropped: a heavy grid or
 * a high speed then runs slower, but the page keeps its frame rate.
 */
export class Clock {
  private debt = 0; // simulated time still owed, s

  reset() {
    this.debt = 0;
  }

  /** Run the ticks due after `real` seconds. Returns how many ran. */
  advance(real: number, speed: number, budgetMs: number, tick: () => void, now = () => performance.now()) {
    const start = now();
    let ticks = 0;
    this.debt += real * speed;
    while (this.debt >= TICK / 2) {
      this.debt -= TICK;
      tick();
      ticks++;
      if (this.debt >= TICK / 2) {
        const spent = now() - start;
        if (spent + (0.5 * spent) / ticks >= budgetMs) this.debt = 0;
      }
    }
    return ticks;
  }
}

export interface Frame {
  interval: number; // ms since the previous frame
  solver: number; // ms spent on ticks: solver, tracers and readings
  step: number; // ms of that inside the solver itself
  draw: number; // ms spent painting the views
  ticks: number;
  sim: number; // simulated seconds
  updates: number; // cell updates, i.e. cells x substeps x ticks
}

export interface Summary {
  fps: number;
  rate: number; // simulated seconds per real second
  solver: number; // ms per frame
  draw: number; // ms per frame
  perTick: number; // ms per solver tick, NaN while nothing ran
  updates: number; // million cell updates per second of solver time, NaN while nothing ran
}

/** Timings of the last few seconds of frames. */
export class PerfMeter {
  static readonly SIZE = 240;
  private readonly frames: Frame[] = [];
  private head = 0; // where the next frame goes

  reset() {
    this.frames.length = this.head = 0;
  }

  record(frame: Frame) {
    if (frame.interval <= 0 || frame.interval > 500) return; // first frame, or the tab was hidden
    this.frames[this.head] = frame;
    this.head = (this.head + 1) % PerfMeter.SIZE;
  }

  /** Frames from oldest to newest. */
  recent() {
    return this.frames.length < PerfMeter.SIZE
      ? this.frames.slice()
      : [...this.frames.slice(this.head), ...this.frames.slice(0, this.head)];
  }

  /** Averages over the last `span` ms. */
  summary(span = 1000): Summary | null {
    const frames = this.recent();
    let interval = 0, solver = 0, step = 0, draw = 0, ticks = 0, sim = 0, updates = 0, count = 0;
    for (let k = frames.length - 1; k >= 0 && interval < span; k--, count++) {
      const f = frames[k];
      interval += f.interval;
      solver += f.solver;
      step += f.step;
      draw += f.draw;
      ticks += f.ticks;
      sim += f.sim;
      updates += f.updates;
    }
    if (!count) return null;
    return {
      fps: (1000 * count) / interval,
      rate: (1000 * sim) / interval,
      solver: solver / count,
      draw: draw / count,
      perTick: ticks ? step / ticks : NaN,
      updates: step > 0 ? updates / step / 1000 : NaN,
    };
  }
}
