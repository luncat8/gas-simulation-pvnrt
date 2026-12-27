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

## Free surface

- The surface is the boundary of the water domain, not a line inside a full box. Solving velocity/temperature over the whole cavity lets flow pierce the surface: in the tank the plume rose through it at about 3 cells/s and the return entered back down at the dam at about 2 cells/s, so the dam's top cell was fed mostly from "above" and its temperature anomaly decayed cell by cell toward the divider (25.8 K at the plume to 6.8 K at the dam, tick 800). With the surface on, all passes run on wet cells only and dry faces are closed, like walls; dry cells keep frozen T/ground. There is no water-air exchange in the model to patch. With the surface off `wet` is every non-solid cell, so full-domain scenes stay bit-identical.
- Surface heat must be counted once. The relabel hand-over creates heat for every share a cell gains (body-mean temperature) and the old dry-sink removal in the phantom air region cancelled it by accident. Balance gains and losses per body in `carryHeat` (uniform adjustment), leaving only spill transfers net (donor debited, receiver credited — including steady spill = drain, where the receiver's shares do not change). Source heat enters in transport (the part beyond the velocity divergence at the source cell) plus the unpaired remainder credited after the exchange.
- Pair source/sink by water body, not by cavity: under a surface, chambers joined only through dry space are separate bodies. Recount `bodyIn`/`bodyOut` per wet body in `prepareDepletion` — the counts from `labelObjects` are by cavity at label time and go stale when `setLevel` splits or merges bodies (a dry sink was still counted in the source body and paired with it).
- An unpaired sink has no inflow velocity to balance a local removal term: spread its heat removal over the body (share-weighted denominator, not cell count — fractional surface rows made the count drift the mean by about 5 K in a sink-only tank). A paired sink keeps the local term, which its inflow velocity balances.
- Spill temperature is crest-local: top-row cells beside a solid with an exposed top (the divider), else the top-row mean. With the domain fixed, the crest cells carry the surface current's heat, so the basin gets the temperature at the point of overflow.
- Fill-mode pressure runs on bulk cells (`fill > 0.5`), not wet cells (`fill > eps`): thin precursor cells ahead of a front join the pressure domain, spread the head gradient over ~10 cells, and throttle the front to ~1 cell/s (measured in the U-tube channel). Bulk domain + thin neighbours as Dirichlet `p = 0` restores a coherent front. Painting/statistics/tracers keep the eps wet domain; only `project()` uses bulk.
- Split the velocity fields in fill mode: momentum/temperature velocities are openness-scaled at the end of `project()` (`min(fill)` bulk-bulk, bulk fill on bulk/thin faces), while fill transport reads the raw projected velocities × donor coverage. Scaling transport by `min(fill)` makes front growth exponential in the receiver's own fill (crawl); unscaled momentum lets a thin surface row rectify checkerboard velocity through donor-weighted transport (up-flux from a full donor ≫ down-flux from a thin donor) and pumps a still tank's surface up row by row until fill homogenises. Both failure modes measured; the split passes both gates.
- Fill transport limiting must be on the *net* change per cell (two rounds of donor/receiver scales), not per-direction capacity: through-flow in full cells nets to zero and must pass, or a submerged source cannot displace water (accepted 0.12 of 6.0 in 60 ticks before the fix, 6.0 after warm-up with `q` = scalar rate).
- Fill transport must drain thin films downward faster than donor weighting allows. Outside the pressure domain a thin cell's face velocities are ~0 (openness scaling nulls gravity accumulation there), so a film shed by a falling surface drains at fill × ~0 and hangs in air for ~90 s (U-tube: 97 cell-volumes airborne, gap 18 rows, at +900 ticks after the barrier opens; volume exact throughout — it is transport, not a leak). Fix: downward coverage `min(1, fill·(4−3·fill))` for thin donors — amplification bounded at 4× as fill → 0. Rejected shapes, both measured: a coverage floor `max(fill, 0.5)` amplifies ∝ 1/fill and a still tank's surface mode goes exponential once the residue row thins below ~0.03 (tick ~3400); a velocity-independent drain velocity creates divergence in thin cells the bulk projection cannot cancel and drives the same mode immediately (still-tank `sMax` > 10). Rule: in fill mode transport may amplify the projected velocity field, never add to it where the projection cannot see.
- Fill-mode surface-layer velocity: thin cells' horizontal faces were closed (openness 0), so the surface film's stored velocity had no horizontal component — painted speed at half the bulk value with a hue locked vertical, flipping with heave (1.4% of cell-ticks changed direction >45° in the U-tube slosh window; bulk rows 0%). Two-part fix: thin-to-thin horizontal faces now scale by `min(fill)` like bulk faces (bulk-touching faces keep the shipped rule — widening openness to all both-wet faces drops a submerged source's accepted rate 6 → 5.985 through displacement coupling via the surface return path); the speed/direction painters draw a thin cell's velocity from the first bulk cell beneath it in the column (flips → 0.0%, painted surface speed matches bulk). Still tank stable at 20 000 ticks; the source book stays exact.
- `experiments/logs/water.log` surface-scene keys predated 0.6.4: at the 0.6.4 base commit, `tank_*` and `utube_*` hashes differ from the committed log with solver files untouched (verified via `git archive` + one cases run). Hash gates for surface scenes must compare against a base-commit run, not only the committed log. Log renewed in 0.6.1.
- U-tube equalisation stalls on finer grids when a scene's body-force preset stays at its 64-grid value: per-cell gravity falls as 64/N while the channel and columns grow as N. Measured 10 s level-difference ratio / first level-meet tick at gForce 2: 0.159/995 (64), 0.641/2673 (128), never within 7200 (256). Compensate the preset with the grid like the other per-cell scene rates: `gForce ∝ N/64` holds the 64-grid per-cell acceleration. With utube `gForce = 3·N/64`: 64 → 0.045/589, 128 (6) → 0.382/1868, 256 (12) → 0.740/3440. Exact parity would need gForce ∝ N² (48 at 256, max speeds past the substep budget): rejected. The gForce slider max is 12 so grid-scaled presets display honestly.

## Profiles and playback

- A scaled U-tube fixture has a divider of thickness `N / 64`; opening only the cell at `x = N / 2` leaves the other friction cells closed at 128 and 256. Clear the whole scaled range before measuring equalisation.
- `Clock.advance` clears its simulated-time debt when the solver budget is exceeded. On a heavy grid this can make ×4 no faster than ×1 even when the physics is unchanged; measure playback rate separately from equalisation time.
- Profile selection must happen before `markSolid()` and initial `setLevel()` calls. `Run.load` must reconstruct on a profile change; changing only `par.surface` can leave the active surface model and labels stale.
- A scene/reset load must start with fresh active-surface bookkeeping and cleared solver scratch. Otherwise a level-mode relabel can perform a heat hand-over from the previous scene, and stepped gas/water flux or transport arrays can survive a reload. Do not fix this with a post-build `settle()`: the documented pre-scene `volume0`/`mass0 = 4096` baseline at 64² is intentional.
