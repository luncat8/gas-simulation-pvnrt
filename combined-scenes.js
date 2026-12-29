// owns: combined-mode watch scenes and their loader: heat exchange across the surface, U-tank air compression
// edit for: combined scene parameters, profiles and level fixtures

const COMBINED_SCENES = {
	exchange: {
		label: "Exchange",
		profile: "fill",
		// A pool of water with air above and a heater in the air: the warm air exchanges heat with the
		// water surface through the interface, so the surface layer warms while the bulk stays cool.
		build(g) {
			const { N, W } = g;
			room(g, 0, 0, 63, 63);
			// Heater in the air just above the water surface. Gravity is off so the warm air layer stays
			// on the water: the surface exchange warms the surface layer while the bulk below stays cool.
			g.devices.set([{ x: Math.round(0.5 * N), y: Math.round(0.64 * N), kind: "heater", target: 420, power: 1000 }]);
			const seed = (Math.round(0.5 * N) + 1) * W + Math.round(0.5 * N) + 1;
			return {
				views: ["temperature", "speed", "pressure"],
				par: { surface: "fill", gravity: false, buoyancy: 0, gForce: 0, depletion: 0, sinkSource: 0, srcT: 300, soak: 0, conduct: 5, heatExchange: 4 },
				pin: [0.5, 0.55],
				levels: [[seed, Math.round(0.65 * N)]],
			};
		},
	},
	utube: {
		label: "U-tank",
		profile: "fill",
		// A U-tube: a narrow divider splits the box into two chambers, connected only by a channel at the
		// bottom. The left chamber starts full of water, the right full of air, and a heater in the left
		// air heats the trapped gas there: its pressure pushes the water through the channel into the
		// right, until gas pressure plus water column balance on both sides. The channel is closed by a
		// friction wall (MAZE_WALL) so the flow is throttled and stable, not a wide-open pipe.
		build(g) {
			const { N, W, type, fric } = g, s = Math.max(1, Math.round(N / 64));
			room(g, 0, 0, 63, 63);
			g.devices.set([{ x: Math.round(0.25 * N), y: Math.round(0.12 * N), kind: "heater", target: 450, power: 1000 }]);
			const dx = Math.round(32 * s);
			// Divider stands to row 54; the channel under it is closed by a friction wall.
			for (let y = s; y < 54 * s; y++) type.fill(SOLID, (y + 1) * W + dx + 1, (y + 1) * W + dx + 2 + 1);
			for (let y = 54 * s; y < 63 * s; y++) fric.fill(MAZE_WALL, (y + 1) * W + dx + 1, (y + 1) * W + dx + 2 + 1);
			const left = (40 * s + 1) * W + 16 * s + 1, right = (40 * s + 1) * W + 48 * s + 1;
			return {
				views: ["pressure", "speed", "temperature"],
				par: { surface: "fill", gravity: true, gForce: 3 * s, buoyancy: 2, depletion: 0, sinkSource: 0, srcT: 300, soak: 0, conduct: 1, heatExchange: 2, fricRate: 0.05 },
				pin: [0.25, 0.6],
				// Left filled to two thirds of the chamber height, right empty: the heated left gas pushes
				// water through, compressing the air in the right chamber until the columns balance it.
				levels: [[left, 22 * s], [right, N]],
			};
		},
	},
};

/** Load a combined section: gas and water start together, then the scene's walls, levels and devices are placed. */
function loadCombinedScene(g, id, scenes = COMBINED_SCENES, userPar) {
	const scene = scenes[id];
	const explicit = sceneUserParameters(g, COMBINED_DEFAULTS, userPar, ["surface"]);
	g.setPar({ ...COMBINED_DEFAULTS, ...explicit, surface: "fill" });
	g.reset();
	g.fillSurface.fill.fill(0);
	g.fillSurface.labelsDirty = true;
	const setup = scene.build(g);
	// Walls stand in both domains: the facade type is the water's, so mirror SOLID into the gas's own map.
	for (let i = 0; i < g.type.length; i++) if (g.type[i] === SOLID) g.gas.type[i] = SOLID;
	Object.assign(g.par, setup.par);
	g.setSurfaceMode();
	g.markSolid();
	// Place levels with the channel seals solid, whatever rate this load carries: below the wall threshold
	// the chambers merge into one cavity and a level would fill both. The seals are reopened after.
	const levels = setup.levels ?? [];
	if (levels.length) {
		const { W, type } = g, { fricOn, fricRate } = g.par;
		g.par.fricOn = true;
		g.par.fricRate = Math.max(1, fricRate);
		g.markSolid();
		const seals = setup.seals ?? [];
		for (const [x0, y0, x1, y1] of seals)
			for (let y = y0; y <= y1; y++) type.fill(SOLID, (y + 1) * W + x0 + 1, (y + 1) * W + x1 + 2);
		if (seals.length) g.markSolid();
		for (const [cell, row] of levels) g.setLevel(cell, row);
		if (seals.length)
			for (const [x0, y0, x1, y1] of seals)
				for (let y = y0; y <= y1; y++) type.fill(0, (y + 1) * W + x0 + 1, (y + 1) * W + x1 + 2);
		g.par.fricOn = fricOn;
		g.par.fricRate = fricRate;
		g.markSolid();
	}
	g.initializeGasSurface(P0, T0);
	g.measureGround();
	rememberSceneParameters(g, explicit, COMBINED_DEFAULTS, ["surface"]);
	return setup;
}
