// owns: liquid default settings, scene profiles and all scenes for the water solver
// edit for: liquid scene parameters, profiles, maps and route fixtures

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
	surface: false, // false | "level" | "fill": a scene that has a free water level sets it; it never carries over
};

const WATER_SCENES = {
	noise: {
		label: "Noise maps",
		profile: "full",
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
		profile: "full",
		build(g) {
			const scale = 64 / g.N;
			block(g, 0.3, 0.5, 2, SOURCE);
			block(g, 0.75, 0.5, 2, SINK);
			return { par: { depletion: 0.002 * scale }, pin: [0.5, 0.375] };
		},
	},
	vertical: {
		label: "Vertical",
		profile: "full",
		// The same cell as the gas scene. Liquid needs the gas scene's ground exchange rate for
		// the thermal boundary layers to drive a visible Boussinesq circulation.
		build(g) {
			verticalCell(g);
			return { par: { gravity: true, depletion: 0, soak: 1 }, pin: [0.5, 0.5] };
		},
	},
	maze: {
		label: "Maze",
		profile: "full",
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
		profile: "fill",
		// The divider stands to row 54; the channel under it is closed by a friction wall, which can be painted down.
		build(g) {
			const { N, W, type, fric } = g, s = N / 64;
			room(g, 0, 0, 63, 63);
			for (let y = s; y < 54 * s; y++) type.fill(SOLID, (y + 1) * W + 32 * s + 1, (y + 1) * W + 33 * s + 1);
			for (let y = 54 * s; y < 63 * s; y++) fric.fill(MAZE_WALL, (y + 1) * W + 32 * s + 1, (y + 1) * W + 33 * s + 1);
			const left = (40 * s + 1) * W + 16 * s + 1, right = (40 * s + 1) * W + 48 * s + 1;
			// Left filled to two thirds of the chamber height, right empty: the barrier opening shows the levels meet.
			// gForce rides the grid like the other per-cell scene rates: without it the finer grids drain the
			// head through a longer channel at a weaker pull and equalisation stalls (findings: free surface).
			// The dam starts at a very small friction rate, below the solid threshold: water seeps through it
			// slowly, and the friction view shows the rate to lower (or raise, to close the dam again).
			return { views: ["friction", "temperature", "speed"], par: { surface: "fill", gravity: true, gForce: 3 * s, depletion: 0, fricRate: 0.05 }, pin: [0.25, 0.6], levels: [[left, 22 * s], [right, N]] };
		},
	},
	upwelling: {
		label: "Upwelling",
		profile: "fill",
		// A hot submerged source in a part-filled tank: the fill surface can show the rising plume and its hill.
		build(g) {
			const { N } = g, s = Math.max(1, N / 64);
			room(g, 0, 0, 63, 63);
			block(g, 0.5, 0.85, 4, SOURCE);
			const seed = (Math.round(0.75 * N) + 1) * g.W + Math.round(0.25 * N) + 1;
			// Buoyancy rides the grid, not gForce: the per-cell buoyant pull falls as 64/N, while scaling the
			// hydrostatic force instead dips the surface at 128 (measured, findings: free surface).
			return { par: { surface: "fill", gravity: true, gForce: 2, buoyancy: 2 * s, depletion: 0, srcT: 500, soak: 0 }, pin: [0.5, 0.4], levels: [[seed, Math.round(0.55 * N)]] };
		},
	},
	tank: {
		label: "Tank",
		profile: "level",
		// Divider from bottom to half height (row 32): source in left chamber, sink in right chamber.
		// Left starts just below the divider top so water overflows into the right chamber soon after start.
		// The source is hot (500) so the overflow carries visible heat into the sink chamber.
		build(g) {
			// Half-height divider from the bottom; wall thickness scales with the grid like room() does.
			// Source in the left chamber, sink in the right chamber.
			const { N, W, type } = g, s = Math.max(1, Math.round(N / 64));
			for (let y = 0; y < N; y++)
				for (let x = 0; x < N; x++)
					type[(y + 1) * W + x + 1] = x < s || y < s || x >= N - s || y >= N - s ? SOLID : 0;
			const mid = Math.round(N / 2);
			for (let y = mid; y < N - s; y++)
				for (let x = mid; x < mid + s; x++) type[(y + 1) * W + x + 1] = SOLID;
			block(g, 0.25, 0.75, 2, SOURCE);
			block(g, 0.75, 0.75, 2, SINK);
			const left = (Math.round(0.75 * N) + 1) * W + Math.round(0.25 * N) + 1;
			const right = (Math.round(0.75 * N) + 1) * W + Math.round(0.75 * N) + 1;
			// Body force and source rate ride the grid: gravity per cell falls as 64/N, and the volume up to
			// the crest grows as N^2 while the source adds a fixed volume per second.
			return { par: { surface: "level", gravity: true, gForce: 1.5 * s, sinkSource: 8 * s * s, depletion: 0, srcT: 500 }, pin: [0.25, 0.6], levels: [[left, Math.round(0.5625 * N)], [right, N]] };
		},
	},
};

function loadWaterScene(g, id, scenes = WATER_SCENES, userPar) {
	const scene = scenes[id];
	// Surface is scene-local; all other explicit settings precede this scene's presets.
	const explicit = sceneUserParameters(g, WATER_DEFAULTS, userPar, ["surface"]);
	g.par = { ...WATER_DEFAULTS, ...explicit };
	const initialProfile = scene.profile || "full";
	g.setSurfaceMode(initialProfile === "full" ? false : initialProfile);
	g.reset();
	const setup = scene.build(g);
	Object.assign(g.par, setup.par);
	const profile = scene.profile || g.par.surface || false;
	g.setSurfaceMode(profile === "full" ? false : profile);
	g.markSolid();
	// Place levels with the friction walls solid, whatever rate this load carries: below the wall threshold
	// the chambers merge into one cavity and a later level would empty an earlier chamber (Rate=0 reload).
	const levels = setup.levels ?? [];
	if (levels.length) {
		const { fricOn, fricRate } = g.par;
		g.par.fricOn = true;
		g.par.fricRate = Math.max(1, fricRate);
		g.markSolid();
		for (const [cell, row] of levels) g.setLevel(cell, row);
		g.par.fricOn = fricOn;
		g.par.fricRate = fricRate;
		g.markSolid();
	}
	g.measureGround();
	rememberSceneParameters(g, explicit, WATER_DEFAULTS, ["surface"]);
	return setup;
}
