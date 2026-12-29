# AGENTS.md

these are not strict rules, use best.

## style

- use a single tab indentation. LF end.
const $ = id => document.getElementById(id);
- avoid deep nesting of braces { } and long if-else; flatten with early returns, helper functions, or flat data tables.
- avoid duplication of code.
- avoid allocations in the hot path (per-frame loop, sim, render): no new {}, [], object literals, closures, or string concat in the frame loop; reuse preallocated buffers / typed arrays / scratch objects; allocate once at setup, mutate in place per frame.
- comments say why and decisions only. what-code-does belongs in names.
- 0-2 comments per function is normal. 3+ usually means names or structure are wrong — rename or restructure, don't comment.
- no banners, no commented-out code, no TODOs in code — that goes to plan or findings instead.

good:
	// 2x step: halves samples, still >60fps (plan 0.3, log 11-02)
not good:
	// increment i
	// loop over items

- no legacy support, no old versions, no outdated browsers, no leftovers and no over protecting from unreal edge cases. we need clean architecture.

good:
obj.action(obj.data)
obj.data.action()

not good:
getObj().data().action()

## runtime

- file:// friendly, classic <script> tags, no modules, no build.
- guard module.exports so files also run under node.
- no internet links: vendor any lib as a local js file.
- prototypes may be written in other way.

## architecture

- index.html defines script load order. plain top-level globals, no per-file IIFE, no modules.
- one composer file owns root, $, shared objects and the boot tail. it implements nothing.
- feature files own their state and DOM refs. never reach into another file's internals.
- shared code gets a named owner. no junk drawers: no state.js, utils.js, misc.js, common.js.
- no definition-time cross-file reads: other files' code is called from inside functions only.
- top-level names must not collide with index.html ids (window[id] binding). check before adding any global. on collision: rename the newer binding; collision patterns -> findings.

## files

- every source file starts with a 1-2 line header:
	// owns: input handling and rebinding
	// edit for: key maps, bind changes
- relevance is decided from head -12. never read a full file just to learn what it is.

- keep this map updated when ownership changes:
	main.js — owns boot/wiring and the solver modes table (gas|liquid). edit for load order, boot, modes.
	devices.js — owns heaters and blowers, power limits and energy used. edit for device inputs, face sharing and energy accounting.
	outdoors.js — owns the day and night switch, clock and outdoor sliders. edit for slider ranges and texts. The model behind them is in gas.js.
	constants.js — owns the constants shared by both solvers (cell types, TICK, T0, T_MIN, WALL, drag, boost, FILL_EPS). edit for shared constants.
	scene-maps.js — owns seeded noise, map helpers, scene-parameter state, the room and vertical-cell builders, the maze generator shared by both scene builders, and trace(), the wall-tracing helper. edit for noise params, map helpers, explicit scene settings, vertical strips, maze.
	gas.js — owns the ideal-gas solver, ground (one temperature per cell, `held` = one-way exchange), day and night, brushes. edit for passes and gas constants.
	water.js — owns the incompressible staggered-grid solver, liquid `full | level | fill` profile selection and active surface allocation, balanced source/depletion terms, brushes and ground exchange. edit for passes, profile wiring and water constants.
	surface.js — owns the free water surface in "level" mode: one level per body, volumes, wet cells, source/sink/drain exchange on levels. edit for level rule, relabel transfer, volume exchange.
	water-fill.js — owns the free water surface in "fill" mode: per-cell fill transported by face velocities, wet-body labels, explicit source/sink/drain fill terms. edit for fill transport, wet-body labels, Dirichlet air boundary.
	combined.js — owns the combined air+water solver facade, shared maps, water-first tick order, gas-pocket surface pressure, interface heat and moving-surface gas coupling. edit for coupling rates, composite view and combined defaults.
	scenes.js — owns gas defaults and the noise/flat/vertical/maze/house scenes. edit for gas scene parameters.
	water-scenes.js — owns liquid defaults and all liquid scenes, including each scene's `full | level | fill` profile. edit for liquid scene parameters, profiles and route fixtures.
	run.js — owns the running simulation of a page and its solver modes (the gas|liquid|combined switch). edit for scenes, restart, tick order, setMode. `actors` are what the player built and what moves in it.
	playback.js — owns scene buttons (rebuilt on a solver switch), pause, step, restart, speed, tracers. header.js: solver switch, grid, momentum and gravity; Gravity is disabled for non-full liquid profiles.
	panels.js — owns the views: markup, picker, legend, tools per field. pointer.js: strokes; a `builder` takes them over on build.html.
	build.js — owns boot of build.html. build.css: its layout; everything else is in style.css.
	house.js — owns what the player built: placing rules, doors, transfer into `type` and devices, power in use. The only writer of SOLID on build.html.
	creatures.js — owns walking. house-scenes.js: starting house as data. house-view.js: symbols. palette.js: tools, settings, clicks and drags.
	build-gravity-state.js — owns what the player built on build-gravity.html (liquid mode): walls, doors, taps, drains, creature passability in water, initial levels. The only writer of SOLID/SOURCE/SINK there. edit for placing rules, door following, level placement.
	build-gravity-scenes.js — owns both gas and liquid scenes as data (64-unit coords) and their loaders. edit for section layouts, levels, seals, presets.
	build-gravity-palette.js — owns the building tools for both gas and liquid modes, clicks and drags, per-mode settings (heater/blower or tap/drain rate). edit for tools and hints, rate and brush ranges.
	build-gravity.js — owns boot of build-gravity.html. Switches between gas (House) and liquid (WaterHouseState) modes. build.html is the gas-only building page; this is the combined gravity page.
	experiments/ — node measurement scripts. load.js: targets; cases.js: what is measured; its own house.js: deterministic house fixture; bench.js: rounds and logs; compare.js: diff of two logs; utube.js: U-tube equalisation and 10-second level-difference diagnostic.
- new code goes to its owner, never appended "because the file is already there". no owner exists -> new file + header + map entry.
- Keep files under ~600 lines where practical. Go beyond that only with a reason
- moves are pure moves: contiguous ranges, snap to enclosing declarations, no behavior change.
- refactor or dedup mixed into a move = defect. separate plan, record the idea as a finding.

- findings-pitfalls.md — notes and pitfalls for LLM agents.
- skills/ — write if found a good way to do something.
- archive/ — implemented plans, worklogs.

## plans

- plan*.md is NOT the implementation log. final plan = standalone design artifact, written as if implemented today: no references to chat, to what was tried, or to what was done. usable for a fork or reimplementation.
- plan numbers (0.1, gui.1) identify subjects, not version or execution order. ok to continue old numbers by subject and implement in any useful order.
- drafts (0.1.x-draft.md) — human thoughts about goals and design. user prompts may be stored as drafts to keep a reference of the global task.

## worklogs

- worklog = index + evidence, not a diary. it has two future readers: the agent bisecting a regression into this change, and whoever forks or reimplements.
- worklog is named after its plan: archive/0.1.0-plan.md -> archive/0.1.0-worklog.md.
- entry <= 15 lines:
	plan id
	changed: file + nature (move/feature/fix), one line each
	validation: what ran, result, key numbers
	decisions and why — the only part anyone rereads
	pitfalls: one line here, full note in findings
	next step suggestion
- never record: plan restatement, attempt narrative, code walkthrough. git already has the diff.
- placement of process text:
	archive/ — how it was done
	findings — reusable lessons
- dev-process text anywhere else (README, UI) = defect.
- so "we added a button to sum a and b" never exists outside archive/.

## experiments

- experiments/ — node measurement scripts.
- logs are machine format: fixed keys, fixed units, one line per metric.
	fps_pre=58 fps_post=61 step=2x plan=0.3
	a log a human must parse is a defect.
- comparison = a ~15-line node script: diff two logs by key, flag |delta| > 5%. conclusion (1 sentence + numbers) -> findings, raw stays in logs.
- keep only runs that produced a decision. prune the rest when the plan closes.

## Validation

Scope = blast radius of the change. Never "run everything to be safe".

| Level | What | When | Cost |
|---|---|---|---|
| L0 | `node --check` on changed scripts | Every edit batch | Seconds |
| L1 | Targeted smoke of the touched area (e.g. `dom_smoke`) | After a behavior change or a code move | Short |
| L2 | Full suite + manual pass list | Plan completion, handoff, or shared/boot files touched | Long |

- Leaf file touched: run L1 at most.
- Shared or boot file touched (`index.html`, script load order, global namespace, composer, event bus): run L2.
- A previous stage's validation still stands until something it covers changes. Do not rerun to feel safe.
- Batch checks at checkpoints. Never run per file inside one move. Running the full suite is wasted CPU.
- Manual pass list (look, sound, feel, interaction) lives in the plan.
- commit must be logical change that passes L0 and L1 on its own (keeps `git bisect` reliable).

## workflow

- start work with review of the previous task: it was done by another agent and you can find a better way or real issues.
- fix in place, one line in your own worklog. no test reruns: previous stage already validated it, rerun only your fix itself.
- review next step plan. improve it if have a concrete reason, then implement.
- write `archive/*-worklog.md`
- separate planning from implementation: commit plans and drafts to github separate from implementation and worklogs. no PR, push to gh.

after commit:
- if user can visually inspect: ask is change looks as expected
- suggest continue work or stop

if user select or ask to stop: end the job with a next step suggestion (prompt to next agent).

## sandbox

- git push returns "Invalid username or token" is ok, no need to investigate or report - i will apply manually

## current workstream

[rewritten each phase, never accumulated. only constraints that matter right now. delete lines that stopped mattering.]

0.7.0 (multigrid pressure), 0.8.0 (free-surface look), 0.9.0 (water house page, now `build-gravity.html`) and 0.10.0 (combined air+water with heat exchange) are implemented. Suggested next, in order: a conservative thin-film temperature limiter for the legacy Water free surface; a solver drain API so the water house Restart can keep the player's building; profiling the non-pressure passes at 256² (they bound the tick now); `works` overflow tempo at 256² (its preset rate is clipped by MAX_FLOW).
the root runs a `gas | liquid` switch; `experiments/logs/root.log` and `experiments/logs/water.log` are the two solver baselines. Run `node experiments/bench.js root water` to renew them; compare hashes with them, times only on one machine.
Liquid scenes have an authoritative `profile`: `full` (noise/flat/vertical/maze), `level` (`tank`) or `fill` (`utube`/`upwelling`). `par.surface` remains the numerical value `false | "level" | "fill"`; `Water.setSurfaceMode` allocates only the active representation. The full profile still uses the level adapter as a compatibility state until its numerical passes are extracted; do not claim a fully independent fast solver yet.
`Run.load` reconstructs the liquid solver on grid or profile changes. In `fill` mode a wet cell with only air below is `detached` and keeps its gravity-given fall velocity (capped at `fillSurface.fallSpeed`) instead of being scaled by openness; a cell with water below never is. Surface scenes require `gravity: true` and the header disables Gravity for them; `utube` presets `gForce = 3·N/64`, and `upwelling` is the dedicated hill scene. Full scenes carry explicit gravity like momentum, while scene presets remain local to their scene. Scene/reset loads must clear active-surface and solver scratch state; the pre-scene `volume0`/`mass0 = 4096` baseline at 64² is intentional.
`gas.js` and `water.js` share `constants.js` and `scene-maps.js` so both load in one page; `run.gas.liquid` selects the water path through the shared GUI. The header switch calls `run.setMode`, which rebuilds the solver and reloads the scene.
`prototype/c56om` is historical, not a dependency; keep it untouched unless explicitly asked.

if something is not clear or you have better idea than draft - ask user with few variants, do not guess what user mean.


## housekeeping

- this file is editable law: a rule that produced a bad outcome gets fixed in place, never worked around.
- prune dead rules when a plan closes.
