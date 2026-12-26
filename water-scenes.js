// owns: liquid default settings and the noise/flat/maze scenes for the water solver
// edit for: liquid scene parameters, maps and route fixtures

const WATER_DEFAULTS = {
	momentum: true,
	gravity: false, // body force on the v faces: the projection holds it as a pressure growing with depth
	gForce: 1.5, // multiplier on the downward body force (body force = GRAVITY * gForce)
	buoyancy: 2, // multiplier on the Boussinesq gain: how strongly temperature drives up/down flow
	depletion: 0.01,
	sinkSource: 8,
	srcT: 300,
	fricOn: true,
	fricRate: 1,
	soak: 0.2,
	conduct: 0.1,
	viscosity: 0.05,
	sky: false,
	surface: false, // a scene that has a free water level sets it; it never carries over
};

const WATER_SCENES = {
	noise: {
		label: "Noise maps",
		build(g) {
			const scale = 64 / g.N;
			noise(g.fric, g.N, 35, FRICTION_NOISE.amp, FRICTION_NOISE.bias);
			noise(g.ground, g.N, 21, GROUND_NOISE.amp, GROUND_NOISE.bias);
			g.held.fill(1);
			block(g, 0.23, 0.31, 1, SOURCE);
			block(g, 0.75, 0.68, 1, SOURCE);
			block(g, 0.8, 0.2, 1, SINK);
			// Ambient drain scales with the cell count, so keep the flow speed of the 64 grid.
			return { par: { depletion: 0.004 * scale }, pin: [0.5, 0.5] };
		},
	},
	flat: {
		label: "Flat",
		build(g) {
			const scale = 64 / g.N;
			block(g, 0.3, 0.5, 2, SOURCE);
			block(g, 0.75, 0.5, 2, SINK);
			return { par: { depletion: 0.002 * scale }, pin: [0.5, 0.375] };
		},
	},
	vertical: {
		label: "Vertical",
		// The same cell as the gas scene. Liquid needs the gas scene's ground exchange rate for
		// the thermal boundary layers to drive a visible Boussinesq circulation.
		build(g) {
			verticalCell(g);
			return { par: { gravity: true, depletion: 0, soak: 1 }, pin: [0.5, 0.5] };
		},
	},
	maze: {
		label: "Maze",
		build(g) {
			const scale = 64 / g.N;
			const { way, lane } = maze(g, 6);
			g.ground.fill(MAZE_GROUND);
			g.held.fill(1);
			const routes = [["Maze", way], ["Direct lane", lane]].map(([name, points]) => {
				const [[ax, ay], [bx, by]] = [points[0], points[points.length - 1]];
				const source = block(g, ax / g.N, ay / g.N, 2, SOURCE), sink = block(g, bx / g.N, by / g.N, 2, SINK);
				return { name, source, sink, path: routeCells(g, points) };
			});
			return { par: { depletion: 0.003 * scale, soak: MAZE_SOAK * scale, srcT: 500 }, routes };
		},
	},
	utube: {
		label: "U-tube",
		// The divider stands to row 54; the channel under it is closed by a friction wall, which can be painted down.
		build(g) {
			const { N, W, type, fric } = g, s = N / 64;
			room(g, 0, 0, 63, 63);
			for (let y = s; y < 54 * s; y++) type.fill(SOLID, (y + 1) * W + 32 * s + 1, (y + 1) * W + 33 * s + 1);
			for (let y = 54 * s; y < 63 * s; y++) fric.fill(MAZE_WALL, (y + 1) * W + 32 * s + 1, (y + 1) * W + 33 * s + 1);
			const left = (40 * s + 1) * W + 16 * s + 1, right = (40 * s + 1) * W + 48 * s + 1;
			// Left filled to two thirds of the chamber height, right empty: the barrier opening shows the levels meet.
			return { par: { surface: true, gravity: true, depletion: 0 }, pin: [0.25, 0.6], levels: [[left, 22 * s], [right, N]] };
		},
	},
	tank: {
		label: "Tank",
		// Divider from the floor to half height (row 32), source in the left chamber and sink low in the right one.
		// The left chamber starts a row under the divider top, so it overflows into the sink chamber within a few
		// seconds; the two then hold one level until the sink has drained them apart again.
		build(g) {
			const { N, W, type } = g, s = N / 64;
			room(g, 0, 0, 63, 63);
			for (let y = 32 * s; y < 63 * s; y++) type.fill(SOLID, (y + 1) * W + 32 * s + 1, (y + 1) * W + 33 * s + 1);
			block(g, 0.25, 0.8, 2, SOURCE);
			block(g, 0.75, 0.85, 2, SINK);
			const left = (50 * s + 1) * W + 16 * s + 1, right = (50 * s + 1) * W + 48 * s + 1;
			return { par: { surface: true, gravity: true, depletion: 0, sinkSource: 24 }, pin: [0.25, 0.6], levels: [[left, 34 * s], [right, N]] };
		},
	},
};

function loadWaterScene(g, id) {
	g.reset();
	// A choice of solver: keep every parameter this mode defines, so switching Gas | Liquid only
	// swaps the solver instead of resetting shared settings.
	const prev = g.par;
	g.par = { ...WATER_DEFAULTS };
	for (const k in prev) if (k in WATER_DEFAULTS) g.par[k] = prev[k];
	g.par.surface = WATER_DEFAULTS.surface;
	const setup = WATER_SCENES[id].build(g);
	Object.assign(g.par, setup.par);
	g.markSolid();
	for (const [cell, row] of setup.levels ?? []) g.setLevel(cell, row);
	g.measureGround();
	return setup;
}
