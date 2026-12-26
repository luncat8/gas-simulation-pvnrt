# Findings and pitfalls

## Measuring

- `module.stripTypeScriptTypes` makes everything else in the same node process about 15% slower, even after one call. Transpile in a child process, or a js port looks 15% faster than it is.
- Classic script scope is as fast as function or module scope for the solver (16.0 vs 16.0 ms per tick at 256).
- The same code differs by up to 10% between runs a minute apart. Alternate the targets, use fresh processes and take the fastest round; that brings it below 5%.
- `heapUsed` before and after a loop reads far too low once a garbage collection falls into the window: 170 instead of 5005 heap numbers per tick. Use a window of a few hundred kB, or `HeapProfiler` sampling with collected objects included.
- Times in `root.log` only compare on the machine that wrote it: another sandbox was 20 to 48% slower with identical code. Unpack the old commit with `git archive <commit> | tar -x -C /tmp/base` and alternate both.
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
- An exchange that is slow against a tick (ground and air, 1 per second) belongs in one pass per tick. In every substep it cost 11 to 15% instead of 4 to 8%, for the same result.
- A constant K/s below the gas has no end: gas ran from the 50 K floor to 790 K. Hold a temperature instead; the exchange then stops by itself.
- A roofed room is only steady when it starts at `balance`: walls conduct, so any other start drifts towards the outdoors.

## Gravity

- A horizontally uniform hot layer under cold gas is an exact fixed point of the symmetric solver: buoyancy acts only through a horizontal pressure lean, and no float noise breaks the symmetry (a strip heated to 550 K sat at v = 0.01 cells/s for 15 s). Offset the heater and cooler strips in x; the offset columns lean the pressure against each other and a cell turns from the first tick.
- Held ground under the whole plume is a distributed heat sink: with soak 1 the rising gas was chilled back to 300 K within a few rows and the cell never started. Hold only the heater and cooler strips and let the rest of the ground follow the gas.
- Gravity keeps real fluxes in a settled box, so float32 state rounding shows as mass drift: ~4 ppm after 80 s of seep, unchanged at 160 s (rounding noise, not a leak — a leak grows linearly). Tolerances in gravity tests: 1e-6 momentum on, 1e-4 with seep legs.
- A constant-pressure blob (n halved, T doubled, or the reverse) leaves p untouched, so with gravity off it does not move at all and the control shift is exactly zero. In seep the hot blob's rise is non-monotonic for the first ~40 s (re-equilibration after insertion); measure from 60 s on.
- `step_*_heap_numbers` in the bench logs is machine-dependent: the base commit also measures 228/456 in this sandbox against 0/0 committed. Only the `*_hash` keys compare across machines.
- Except `vertical_*_state_hash`: those in `experiments/logs/*.log` do not reproduce at the commit that ships them, verified with the solver files untouched (gas vertical 256, water vertical 64 and 256 differ; every other hash matches root and water). Renew the baselines before trusting those four.
- Water `volume0` counts scene walls: `settle()` snapshots it before the scene builder adds them. Compare volume against a post-step capture, not `volume0`.

## Water surface

- A level per region, re-derived from the water each pass, oscillates at a spill: the water climbed over a divider, the source chamber emptied, the wet sets never matched, 8 passes of popping. A footprint that only grows within a tick, re-derived on merge or split, settles in one.
- A body seeded at a default level floods its whole cavity on the first scan: seed the deepest row + 1, or an empty footprint levels to the bottom of the map.
- The level loop must exit only when the level is unchanged *and* nothing was claimed. Exiting once the level is above the footprint's lowest row left claimed cells from the jumped level.
- Labeling bodies through `this.claim(b, x, y)` per cell and the same call per claimed cell in `scan` cost 5.0 ms and 6.1 ms against 1.3 and 3.7 ms with the box updated inline, at 256.
- A body's box must come from the cells it owns, not from a walk of the cavity: claiming the first body's box from a seed merged both tank chambers through the divider gap (`box 0 63 0 63`).

## Page

- `pointer.activate()` was called only at boot (`main.js`, `build.js`), so the active canvas, its outline and the "Active canvas" tracers never followed the user. When a state never changes, grep the setter's call sites before debugging the state.
- Colour ranges that follow a daily cycle make steady rooms change colour. Ranges with day and night on hold the whole day.
- Look at the page at 1280x720 to 1440x800: a view is only 304 px wide there, which leaves 120 px for its name beside the legend.
- No browser in the sandbox: `npm i puppeteer-core @sparticuz/chromium` in `/tmp`, unpack its `al2023`, `fonts` and `swiftshader` archives, set `LD_LIBRARY_PATH` to the `lib` folder of `al2023` in every shell call. Copy the fonts to `/tmp/fonts` and set `FONTCONFIG_PATH` to it, and `HOME` to a writable folder, otherwise the page crashes with "Navigating frame was detached". It opens `file://` pages.

## Creatures

- Right-hand rule: a creature that has the wall on its left must turn back in a corner, not right. Turning right it follows the wall with the wrong hand for ever and passes every door.
- In the open a creature walks to the outdoor ring and circles the plot. Start it facing a wall.

## Browser globals

- In classic scripts `class Range`, `class History` and `const history` load without error and hide the browser's own. `const top` is an error.
- The same name declared by two scripts stops the second one from loading.
