# Water solver vs gas model: what it costs, what it looks like

Measured on one machine (Node 22, `experiments/bench.js`, best of five), plus headless Chromium
frames for the same pages. Logs: `experiments/logs/water.log` and `experiments/logs/root.log`.

## What was wrong with the clicked sink

1. `prepareDepletion()` returned early without a source, so a sink alone pulled nothing, and the
   sink rate was `min(rate * SINK_BOOST, MAX_DEPLETION_RATE)` scaled by a global cap, so with the
   default 1 %/s its total pull was 0.03 cell vols/s against a source's 8: invisible in every view.
   Sinks now pull from their own `sinkSource` setting, and each sink or source *group* (a 4-neighbour
   flood fill, so one click is one group) gets the same flow, on every grid size.
2. `depletion: 0` killed both objects. Depletion is now an ambient drain only: it needs a source to
   refill it and never touches the object flow.
3. Painting a sink or source into a friction wall made a dead black square: `pointer.js` now skips
   solid cells.
4. `transportTemperature()` used the raw `q` while `project()` solved against `q - correction`, so a
   sink chilled cells it never touched. It now uses the solved divergence and only a `SOURCE` injects
   at `srcT`.
5. The UI had no way to size an object: `Sink / source` (0–24 cell vols/s each, default 8) is a new
   slider next to `Depletion`, and the status line reports inflow and outflow separately.

## Cost per tick (ms, momentum on unless noted)

| grid | scene | gas | water | gas, momentum off | water, momentum off |
| --- | --- | --- | --- | --- | --- |
| 64² | maze | 0.81 | 0.91 | 2.14 | 0.82 |
| 64² | flat | 0.97 | 1.06 | 1.49 | 0.98 |
| 64² | noise | 0.97 | 1.09 | 1.85 | 1.86 |
| 256² | maze | 13.68 | 14.73 | 37.84 | 13.35 |
| 256² | flat | 16.22 | 16.56 | 24.97 | 15.32 |
| 256² | noise | 16.31 | 16.72 | 31.21 | 15.36 |

Headless Chromium, three views, noise scene (`perf.summary`): water 1.73 / 7.61 / 23.64 ms per frame
at 64 / 128 / 256 (60, 60, 36 fps), gas 1.37 / 6.36 / 18.24 ms (60, 60, 45 fps).

Two headlines:

- **At the same grid the two solvers now cost the same** (within 5 %): the water prototype is no
  longer the expensive one. Before dropping the pressure sweeps from 32 to 16 it was ~1.6× the gas
  cost at 256².
- **Momentum off flips the ranking**: water skips a pass and gets ~10 % cheaper, gas needs 4–7
  substeps instead of 2 and gets 1.5–2.8× dearer. Any "look at friction and cooling" demo is
  cheaper on water.

## Where the time goes

Water (256² maze, share of a tick): `project` 68 %, `advectVelocity` 8 %, `forces` 7 %,
`closeFaces` 6.6 %, `prepareDepletion` 5 % (of which the two flood fills are 2 %),
`transportTemperature` 4.5 %, `markSolid` 1.1 %, `statistics` 2 %.

Gas (128² maze, momentum): `velocity` 44 %, `flux` 23 %, `cells` 18 %, `outflow` 7 %,
`warmGround` 4 %. Momentum off adds `seep` 34 % and 7 substeps instead of 2.

So the water solver pays a fixed, globally coupled price (a pressure projection over the whole grid)
while the gas model pays a local price that grows with whatever speed the scene reaches.

## Character for the same money

Maze, 64², momentum on, after 5 s simulated:

| | flow speed | box mean | route rate |
| --- | --- | --- | --- |
| gas | 73 cells/s (2 substeps) | 370 K | 7.9 cell vols/s |
| water | 3.2 cells/s (1 substep) | 243 K | 7–8 cell vols/s |

The gas lattice pushes heat through the maze in about a second and reads as air: it moves fast,
diffuses hard, and looks lively. The water prototype is incompressible, so the flow is limited by
what the pressure field can push through one-cell corridors; it reads as liquid, drifts calmly, and
paints a clean pressure/speed field. Same CPU, different game feel: gas for anything that needs to
feel fast (rooms, doors, blowers), water where the slow, swirling look is the point.

## Optimisations tried

- **16 pressure sweeps instead of 32** (committed): −30 % of the projection, divergence 4.6e-3 → 7e-3
  at 256², invisible in the views. `PRESSURE_ITERS` is now 16.
- **Red-black SOR** instead of Jacobi: better divergence per sweep, but +10 % time per sweep on this
  layout (parity loop, worse locality) and it exploded at six sweeps (divergence 160, 68 cells/s,
  water at 50 K). Rejected.
- **Early exit on the sweep-to-sweep change**: the change never drops under 2e-3 at 64² or more, so
  it saved nothing on 113 of 120 ticks and cost 10 %. Rejected.

## Still on the table

1. **Multigrid V-cycle for the projection.** The only way to stop paying `sweeps × N²`: a V-cycle is
   one or two sweeps' worth of work for a converged field, so 3–5× cheaper at 256². That is the one
   change that would make water comfortable at 256² in the browser.
2. Cache the object flood fills (2 % of a tick): recompute only when `type` or the wall mask changes.
3. `advectVelocity` closes faces twice; with momentum on the first pair is redundant (~1.5 %).
4. Merge the pressure recentring pass into `statistics()` (~1 %).
5. `MAX_SPEED`, `CFL` and the sweep count interact: at 16 sweeps the maze tops out near 3 cells/s. A
   faster liquid needs more sweeps or a better solver, not a bigger source.

## Issues found that are not fixed

1. **Negative friction pumps in the noise scene are grid dependent**: `FRICTION_NOISE.amp = 5` with
   bias 2 produces pumps, and `sMax` runs 9 (64²) → 30 (128², clamped by `MAX_SPEED`). That makes the
   noise scene the noisiest benchmark in the suite and can pin the solver at the speed clamp. Scaling
   the pump term with `64 / N` (as the scenes already do for depletion) would fix it.
2. **Momentum advection is not mirror symmetric**: a centred source gives a field that is exactly
   symmetric under x↔y but 0.5–4 % off under a mirror, growing with amplitude. Visually harmless;
   the symmetry test in `tests/water.js` therefore uses a relative tolerance.
3. **An unbalanced field cools the box at twice its drain rate**: with a sink and no source, the
   projection removes the mean divergence and every free cell then expands, which removes a little
   heat everywhere as well. At 16² that is 18 K/s, at 64² 1.2 K/s, at 256² 0.07 K/s. Acceptable for a
   game, but worth knowing before making a single sink the whole scene.
4. **Ambient depletion is grid dependent**: the drain is per cell, so the same 1 %/s moves four times
   as much water on a 128² grid. The scenes scale it by `64 / N`; a hand-written scene must too.
5. The maze ground is held at 100 K, so over two minutes of simulated time the whole maze water
   reaches the wall temperature (98 K at the sink). Correct physics, but it turns the heat-arrival
   demo cold if you let it run; the first three seconds are the interesting ones.
