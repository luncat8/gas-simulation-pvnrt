# Water solver prototype

Top-view incompressible water on a staggered grid, with friction and a recirculating source.

## Run

- Open `index.html` in a browser (no server, no build).
- Tests: `node --test tests/water.test.js`

## Controls

- Views: three panels, each picks head, speed, direction, friction, dye or source.
- Tools: water, source, wall, friction, dye. Left paints; right button or shift reverses.
- Depletion: each water cell sheds water to the source at this rate; without a source it does nothing.
- Momentum: on for inertia (Navier–Stokes style), off for a seeping, friction-only flow.
- Friction: on/off and a rate multiplier. Noise and Flat buttons fill or clear the friction map.
- Scenes: flat, noise, maze. Restart settles the current scene again, keeping painted maps and source.

## Files

| File | Owns |
|---|---|
| `index.html` | markup and script load order |
| `style.css` | layout |
| `src/water.js` | solver, fields, passes, brushes, constants |
| `src/views.js` | colour views, auto range, legend |
| `src/scenes.js` | starting scenes and seeded friction noise |
| `src/app.js` | DOM controls, tools, pointer, run loop, boot |
| `tests/water.test.js` | node invariants |
