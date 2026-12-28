// owns: water house sections as data and their loader: walls, objects, creatures, levels, scene presets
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

/** Load a section: the liquid defaults and explicit user settings first, the scene's presets on top.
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
