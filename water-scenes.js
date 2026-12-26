// owns: liquid default settings and the noise/flat/maze scenes for the water solver
// edit for: liquid scene parameters, maps and route fixtures

const WATER_DEFAULTS = {
	momentum: true,
	gravity: false, // body force on the v faces: the projection holds it as a pressure growing with depth
	gForce: 1, // multiplier on the downward body force (body force = GRAVITY * gForce). With momentum off also the seepage drive
	buoyancy: 1, // multiplier on the Boussinesq coefficient: how strongly temperature drives up/down flow
	depletion: 0.01,
	sinkSource: 8,
	srcT: 300,
	fricOn: true,
	fricRate: 1,
	soak: 0.2,
	conduct: 0.1,
	viscosity: 0.05,
	sky: false,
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
		// The same cell as the gas scene: a warmed-from-below, cooled-from-above box. Boussinesq
		// buoyancy makes the hot bottom rise and the cold top sink, so the liquid convects like the gas.
		build(g) {
			verticalCell(g);
			return { par: { gravity: true, depletion: 0 }, pin: [0.5, 0.5] };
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
};

function loadWaterScene(g, id) {
	g.reset();
	// A choice of solver: keep every parameter this mode defines, so switching Gas | Liquid only
	// swaps the solver instead of resetting shared settings.
	const prev = g.par;
	g.par = { ...WATER_DEFAULTS };
	for (const k in prev) if (k in WATER_DEFAULTS) g.par[k] = prev[k];
	const setup = WATER_SCENES[id].build(g);
	Object.assign(g.par, setup.par);
	g.markSolid();
	g.measureGround();
	return setup;
}
