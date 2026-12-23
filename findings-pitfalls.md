# Findings and pitfalls

## Measuring

- `module.stripTypeScriptTypes` makes everything else in the same node process about 15% slower, even after one call. Transpile in a child process, or a js port looks 15% faster than it is.
- Classic script scope is as fast as function or module scope for the solver (16.0 vs 16.0 ms per tick at 256).
- The same code differs by up to 10% between runs a minute apart. Alternate the targets, use fresh processes and take the fastest round; that brings it below 5%.
- `heapUsed` before and after a loop reads far too low once a garbage collection falls into the window: 170 instead of 5005 heap numbers per tick. Use a window of a few hundred kB, or `HeapProfiler` sampling with collected objects included.
- `Math.hypot` boxes its arguments and result, 80 bytes per call. `Math.sqrt(x * x + y * y)` allocates nothing and made the tracers 11% faster.
- The colour ranges ease in real time, also while paused. Compare pictures only after 30 s of pause and after the same number of ticks.
- `vm.createContext` intercepts global lookups. Use `vm.runInThisContext`.

## Solver

- Momentum off: `D * dt` per face is calm up to 0.27 and flickers from 0.28 (mean ripple 0.0004 to 0.018). Linear theory says 0.37; steep density fronts carry up to twice the gas. It shows in the first ticks at the pressure front, so a test that skips the start misses it.
- A cap must average the same cells as the term it limits. A cap from the two cells at the face let single cells jump by 3 times their pressure.
- Momentum off drifts by about 1.5e-9 of the heat per substep: float32 rounding of tiny fluxes. In float64 it is 1e-14, so it is not a leak.
- Beside a wall the 9-point pressure gradient reads the gas trapped in the wall. Its pressure never evens out, so gas at rest gets a draft along the wall that never stops (13.6 cells/s after 60 s). Repeat the face row when a side row touches `solid`; the draft is then zero.
- Friction just below `WALL` is not a wall: a room at double pressure behind 1999 1/s is empty of its excess within a minute, at 2000 it loses nothing. Block advection on the first substep after a wall edit, before stale velocities can carry gas through it.
- Still gas hardly conducts heat: one heater cell held at 350 K warms a closed 16x16 room by 3 K per minute. `conduct` controls gas mixing and is capped at `0.2 / dt`; wall faces stay at `WALL_CONDUCTION`, so stronger mixing does not make walls leak.
- The outer ghost face must not conduct: it can leak heat after a direct edit before the ghost rim is refreshed. Zero both advection and conduction there.

## Browser globals

- In classic scripts `class Range`, `class History` and `const history` load without error and hide the browser's own. `const top` is an error.
- The same name declared by two scripts stops the second one from loading.
