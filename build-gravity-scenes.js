// owns: build-gravity.html scenes as data and their loaders: walls, objects, creatures, levels, scene presets
// edit for: section layouts, initial levels, per-scene sinkSource, soak and gForce presets

// Coordinates are cells of the 64 grid, y growing downward; the actor scales them to the live grid.
// A level is [x, row]: the cavity of (x, row) — x inside the room, row the first full row of water.
const WATER_HOUSE_SCENES = {
	cellar: {
		label: "Cellar",
		profile: "fill",
		build(g) {
			const s = g.N / 64;
			return {
				par: { surface: "fill", gravity: true, depletion: 0, soak: 0.2, sinkSource: 4, gForce: 3 * s },
				house: {
					walls: [
						[2, 60, 61, 60], [2, 61, 61, 61],
						[4, 38, 4, 61], [59, 38, 59, 61], [4, 38, 59, 38],
						[32, 38, 32, 61],
					],
					objects: [
						["door", 32, 57, { opened: true }],
						["tap", 8, 59],
						["drain", 54, 59],
					],
					creatures: [[40, 59, 0]],
				},
				levels: [[10, 50]],
			};
		},
	},
	floors: {
		label: "Two floors",
		profile: "fill",
		build(g) {
			const s = g.N / 64;
			return {
				par: { surface: "fill", gravity: true, depletion: 0, soak: 0, sinkSource: 6, gForce: 3 * s },
				house: {
					walls: [
						[2, 60, 61, 60], [2, 61, 61, 61],
						[4, 18, 4, 61], [59, 18, 59, 61], [4, 18, 59, 18],
						[4, 38, 13, 38], [16, 38, 59, 38],
					],
					objects: [
						["tap", 20, 19],
						["door", 59, 54, { opened: true }],
					],
					creatures: [[24, 59, 0]],
				},
				levels: [[30, 28]],
				seals: [[13, 38, 16, 38]],
			};
		},
	},
	empty: {
		label: "Empty plot",
		profile: "fill",
		build(g) {
			const s = g.N / 64;
			return {
				par: { surface: "fill", gravity: true, depletion: 0, soak: 0.2, sinkSource: 4, gForce: 3 * s },
				house: {
					walls: [
						[2, 60, 61, 60], [2, 61, 61, 61],
						[4, 44, 4, 61], [59, 44, 59, 61],
					],
					objects: [],
					creatures: [],
				},
				levels: [],
			};
		},
	},
};

/** Gas scenes for build-gravity.html: vertical cross-section houses with gas solver. */
const GAS_HOUSE_SCENES = {
	rooms: {
		label: "Two rooms",
		build(g) {
			g.reset(P0, 270);
			openEdge(g);
			return {
				par: { sky: true, cool: 30, depletion: 0, conduct: 3, gravity: true, gForce: 1.5, buoyancy: 2 },
				house: {
					walls: [
						[16, 21, 47, 21], [16, 42, 47, 42], [16, 21, 16, 42], [47, 21, 47, 42], [33, 21, 33, 42],
					],
					objects: [
						["door", 33, 31],
						["door", 24, 42],
						["heater", 20, 26],
						["blower", 21, 26],
					],
					creatures: [[40, 41, 2], [8, 34, 0]],
					roofs: [[16, 21, 47, 42]],
				},
			};
		},
	},
	convection: {
		label: "Convection",
		build(g) {
			const s = g.N / 64;
			g.reset(P0, 270);
			openEdge(g);
			return {
				par: { sky: true, cool: 30, depletion: 0, conduct: 3, gravity: true, gForce: 2 * s, buoyancy: 3 },
				house: {
					walls: [
						[4, 18, 4, 55], [59, 18, 59, 55], [4, 55, 59, 55],
					],
					objects: [
						["heater", 15, 53],
						["heater", 48, 53, { target: 260 }],
					],
					creatures: [],
					roofs: [[4, 18, 59, 55]],
				},
			};
		},
	},
	empty_gas: {
		label: "Empty plot",
		build(g) {
			g.reset(P0, 270);
			openEdge(g);
			return {
				par: { sky: true, cool: 30, depletion: 0, conduct: 3, gravity: true, gForce: 1.5, buoyancy: 2 },
				house: {
					walls: [],
					objects: [],
					creatures: [],
					roofs: [],
				},
			};
		},
	},
};

/** Load a water section: the liquid defaults and explicit user settings first, the scene's presets on top.
 *  The build only describes; the actor places walls, objects and levels (load order in run.js). */
function loadWaterHouseScene(g, id, scenes = WATER_HOUSE_SCENES, userPar) {
	const scene = scenes[id];
	const explicit = sceneUserParameters(g, WATER_DEFAULTS, userPar, ["surface"]);
	g.par = { ...WATER_DEFAULTS, ...explicit };
	g.setSurfaceMode("fill");
	g.reset();
	// A reset starts full (the full-profile start state relabels every fluid cell to fill 1, and
	// setLevelAt only rewrites its seed cavity), so a room no level names would ship full. Sections
	// start dry; the actor places the named levels into the cavities its walls make.
	g.fillSurface.fill.fill(0);
	g.fillSurface.labelsDirty = true;
	const setup = scene.build(g);
	setup.gas = g; // the actor rebinds to it in load: Run replaces the solver on a grid change
	Object.assign(g.par, setup.par);
	g.setSurfaceMode("fill");
	g.markSolid();
	rememberSceneParameters(g, explicit, WATER_DEFAULTS, ["surface"]);
	return setup;
}

/** Load a gas section: the gas defaults and explicit user settings first, the scene's presets on top. */
function loadGasHouseScene(g, id, scenes = GAS_HOUSE_SCENES, userPar) {
	const scene = scenes[id];
	const explicit = sceneUserParameters(g, DEFAULTS, userPar);
	g.reset();
	g.par = { ...DEFAULTS, ...explicit };
	const setup = scene.build(g);
	setup.gas = g;
	Object.assign(g.par, setup.par);
	g.measureGround();
	rememberSceneParameters(g, explicit, DEFAULTS);
	return setup;
}

const COMBINED_HOUSE_SCENES = {
	pool: {
		label: "Pool",
		profile: "fill",
		build(g) {
			const s = g.N / 64;
			return {
				start: { P: P0, T: T0 },
				par: { surface: "fill", gravity: true, gForce: 0.5, buoyancy: 2, depletion: 0, sinkSource: 0, soak: 0, conduct: 30, sky: false, heatExchange: 2 },
				house: {
					walls: [[4, 18, 59, 18], [4, 18, 4, 61], [59, 18, 59, 61], [4, 60, 59, 60], [4, 61, 59, 61]],
					objects: [["heater", 20, 42, { target: 400 }], ["blower", 45, 34, { angle: 270, speed: 8 }]],
					creatures: [],
					roofs: [[4, 18, 59, 18]],
				},
				levels: [[30, 46]],
			};
		},
	},
	waterfall: {
		label: "Waterfall",
		profile: "fill",
		build(g) {
			const s = g.N / 64;
			return {
				start: { P: P0, T: T0 },
				par: { surface: "fill", gravity: true, gForce: 0.5, buoyancy: 2, depletion: 0, sinkSource: 0, soak: 0, conduct: 30, sky: false, heatExchange: 2 },
				house: {
					walls: [[4, 18, 4, 61], [59, 18, 59, 61], [4, 18, 59, 18], [4, 38, 13, 38], [16, 38, 59, 38], [4, 60, 59, 60], [4, 61, 59, 61]],
					objects: [["door", 59, 54, { opened: true }], ["heater", 45, 25, { target: 280 }]],
					creatures: [],
					roofs: [[4, 18, 59, 18]],
				},
				levels: [[30, 28]],
				seals: [[13, 38, 16, 38]],
			};
		},
	},
	empty_combined: {
		label: "Empty plot",
		profile: "fill",
		build(g) {
			const s = g.N / 64;
			return {
				start: { P: P0, T: T0 },
				par: { surface: "fill", gravity: true, gForce: 3 * s, depletion: 0, sinkSource: 0, soak: 0.2, conduct: 3, sky: false, heatExchange: 2 },
				house: {
					walls: [[4, 44, 4, 61], [59, 44, 59, 61], [4, 60, 59, 60], [4, 61, 59, 61]],
					objects: [],
					creatures: [],
					roofs: [],
				},
				levels: [],
			};
		},
	},
};

/** Load a combined section: gas and water start together, then the actor places the shared building and water level. */
function loadCombinedHouseScene(g, id, scenes = COMBINED_HOUSE_SCENES, userPar) {
	const scene = scenes[id];
	const explicit = sceneUserParameters(g, COMBINED_DEFAULTS, userPar, ["surface"]);
	g.setPar({ ...COMBINED_DEFAULTS, ...explicit, surface: "fill" });
	g.reset();
	g.fillSurface.fill.fill(0);
	g.fillSurface.labelsDirty = true;
	const setup = scene.build(g);
	setup.gas = g;
	Object.assign(g.par, setup.par);
	g.setSurfaceMode();
	g.markSolid();
	g.initializeGasSurface(P0, T0);
	rememberSceneParameters(g, explicit, COMBINED_DEFAULTS, ["surface"]);
	return setup;
}
