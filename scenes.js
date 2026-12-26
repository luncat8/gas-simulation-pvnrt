// owns: gas default settings, scene builders and the loadScene entry point
// edit for: gas scenes, default parameters

const DEFAULTS = {
	momentum: true,
	gravity: false, // body force on the v faces: hot gas rises, cold sinks, pressure grows with depth
	gForce: 1.5, // multiplier on the downward body force (body force = BUOYANCY * gForce)
	buoyancy: 2, // multiplier on thermal buoyancy (1 = natural ideal gas, 0 = none)
	depletion: 0.1,
	srcP: 1000,
	srcT: 300,
	fricOn: true,
	fricRate: 1,
	soak: 1, // 1/s, heat exchange between ground and air. 0 switches the ground off
	conduct: 0.1,
	airP: P0,
	airT: 270,
	sky: false, // day and night
	day: 10, // s
	sun: 20, // K per day, as the next two
	cool: 20,
	outdoor: 0,
};

/** Outdoor air on the outermost cells. */
function openEdge(g) {
	const { N, W, type } = g;
	for (let k = 1; k <= N; k++) type[W + k] = type[N * W + k] = type[k * W + 1] = type[k * W + N] = AIR;
}

const HOUSE_VIEWS = ["ground", "temperature", "speed"];

const SCENES = {
	noise: {
		label: "Noise maps",
		build(g) {
			noise(g.fric, g.N, 35, FRICTION_NOISE.amp, FRICTION_NOISE.bias);
			noise(g.ground, g.N, 21, GROUND_NOISE.amp, GROUND_NOISE.bias);
			g.held.fill(1);
			block(g, 0.23, 0.31, 1, SOURCE);
			block(g, 0.75, 0.68, 1, SOURCE);
			block(g, 0.8, 0.2, 1, SINK);
			return { pin: [0.5, 0.5] };
		},
	},
	flat: {
		label: "Flat",
		build(g) {
			block(g, 0.5, 0.5, 2, SOURCE);
			return { pin: [0.5, 0.375] };
		},
	},
	vertical: {
		label: "Vertical",
		// Rayleigh-Benard cell: the held floor strip heats the gas, it rises, the held ceiling strip
		// cools it, and it descends and returns along the floor. Flat low friction is the flow the
		// plume has to beat. Same id as the liquid scene, so the mode switch keeps it.
		build(g) {
			verticalCell(g);
			return { par: { gravity: true, depletion: 0 }, pin: [0.5, 0.5] };
		},
	},
	maze: {
		label: "Maze",
		// Hot gas has two ways from a source to a sink: through a long maze without friction, or
		// straight along a short lane with friction. The ground is equally cold on both, so what arrives
		// tells them apart. Corridors are as many times longer as the grid is larger, so the
		// rates of loss shrink to match.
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
			return { par: { depletion: 0.03 * scale, soak: MAZE_SOAK * scale, srcT: 500 }, routes };
		},
	},
	house: {
		label: "House",
		// Two equal closed rooms, one with a roof: only the other one follows the outdoors. The start is
		// close to the temperature that sun and cooling settle at.
		build(g) {
			const s = g.N / 64;
			g.reset(P0, 270);
			openEdge(g);
			room(g, 8, 20, 28, 43);
			room(g, 35, 20, 55, 43);
			g.cover(8 * s, 20 * s, 29 * s - 1, 44 * s - 1, true);
			return { views: HOUSE_VIEWS, par: { sky: true, cool: 30, depletion: 0, conduct: 3 }, pin: [18.5 / 64, 0.5] };
		},
	},
};

function loadScene(g, id, scenes = SCENES) {
	g.reset();
	// A choice of solver, so scenes can be compared in it: keep every parameter this mode defines,
	// so switching Gas | Liquid only swaps the solver instead of resetting shared settings.
	const prev = g.par;
	g.par = { ...DEFAULTS };
	for (const k in prev) if (k in DEFAULTS) g.par[k] = prev[k];
	const setup = scenes[id].build(g);
	Object.assign(g.par, setup.par);
	g.measureGround();
	return setup;
}
