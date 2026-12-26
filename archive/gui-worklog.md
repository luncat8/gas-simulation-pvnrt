# GUI draft worklog

- plan: `draft/GUI.md` — tracer tri-state on the active canvas, central canvas active by default, active follows interaction.
- changed: `particles.js` — tails capped at 4 cells on the 64 grid (`MAX_STREAK`), scaled with `N`; below the cap and the particle positions are untouched, so `tracers_hash` stands. Fast gas jets measured 9.5 cells at 64 / 40 at 256 before.
- changed: `pointer.js` — `activate(panel)` on canvas pointerdown (before the tools/pinning guards, so watch views count too); hover cleared on `load` instead of showing the old grid's cell.
- changed: `panels.js` — `activate(panel)` on picker change and on any pointerdown/focusin inside the view section; sliders and buttons in a view therefore move the outline and the tracers too; `panel.show` stays activation-free so a scene-load view change cannot steal it.
- changed: `panels.js` — liquid source-current input rounded to 2 decimals (`syncNum` was fed the raw float sum); `insights.js` — route rows rebuilt only when the `run.routes` array changes, not on every settings-change emit.
- changed: `tests/tracers.js` new — cap reached at 64 and scaled at 256, moderate and still tails unchanged.
- validation: L0 `node --check` on all changed scripts; `node --test tests/tracers.js` 4/4; fake-DOM smokes (throwaway, Path2D/ResizeObserver stubs) for pointer/panels activation paths and the insights route guard; `node experiments/cases.js root` and `water` — every `*_hash` matches `experiments/logs/*.log` except the pre-existing `vertical_*_state_hash` drift below. Full suite not rerun: no solver file changed.
- decisions: cap only the drawn tail, not the integration (`HOP` steps and x/y unchanged); activation on user events only, never in `show()`; hover dropped on load rather than rescaled, the next pointermove restores it.
- pitfalls: `activate()` having exactly two call sites, both at boot, is what "never changes" looked like; `vertical_*_state_hash` baselines do not reproduce with solver files untouched. Full notes in findings.
- next step: manual browser pass — Flat scene jets should keep short streaks, and clicking each canvas / changing each picker should move the outline and the tracers to that canvas.
