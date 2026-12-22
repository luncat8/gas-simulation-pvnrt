// Speed control and history: bugs here would be hard to see on screen.

import { describe, expect, it } from "vitest";
import { TICK } from "./gas";
import { History } from "./history";
import { Clock } from "./perf";

/** Ticks per frame at the given speed, for frame times that jitter around exactly 60 Hz. */
function frames(speed: number, tickMs: number) {
  const clock = new Clock(), counts: number[] = [];
  let time = 0;
  for (let k = 0; k < 600; k++) {
    const interval = TICK + (k % 2 ? -1e-4 : 1e-4);
    counts.push(clock.advance(interval, speed, 14, () => (time += tickMs), () => time));
  }
  return counts;
}

describe("clock", () => {
  it.each([1, 2, 4])("runs %i ticks in every frame when they fit, despite jitter", (speed) => {
    expect(new Set(frames(speed, 1))).toEqual(new Set([speed]));
  });

  it("runs slower rather than overrun the frame budget", () => {
    expect(new Set(frames(4, 5))).toEqual(new Set([3])); // 3 x 5 ms of the 14 ms budget
    expect(new Set(frames(1, 30))).toEqual(new Set([1])); // one tick always runs
  });

  it("keeps real time on a 30 Hz screen", () => {
    const clock = new Clock();
    let ticks = 0;
    for (let k = 0; k < 30; k++) ticks += clock.advance(1 / 30, 1, 14, () => {}, () => 0);
    expect(ticks * TICK).toBeCloseTo(1, 1);
  });
});

describe("history", () => {
  it("keeps the whole run, with its extremes, in a fixed number of columns", () => {
    const history = new History(1, 64);
    for (let k = 0; k < 10_000; k++) history.push(k, [k === 1234 ? 99 : k % 2]);
    expect(history.length).toBeLessThanOrEqual(64);
    expect(history.time[history.length - 1]).toBe(9999);
    const columns = Array.from({ length: history.length }, (_, k) => k);
    expect(Math.max(...columns.map((k) => history.max(0, k)))).toBe(99);
    // Alternating 0 and 1 still shows its amplitude in every column.
    for (const k of columns) expect(history.max(0, k) - history.min(0, k)).toBeGreaterThanOrEqual(1);
    expect(history.mean(0, 0)).toBeCloseTo(0.5, 1);
  });

  it("leaves a gap where there is no reading", () => {
    const history = new History(2, 8);
    history.push(0, [1, NaN]);
    history.push(1, [2, 3]);
    expect(history.mean(1, 0)).toBeNaN();
    expect(history.mean(1, 1)).toBe(3);
    history.erase(1);
    expect(history.mean(1, 1)).toBeNaN();
    expect(history.mean(0, 1)).toBe(2);
  });
});
