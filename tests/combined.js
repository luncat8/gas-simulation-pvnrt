const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../experiments/load.js");

const api = load("combined");
const { CombinedSolver, COMBINED_DEFAULTS, COMBINED_HOUSE_SCENES, COMBINED_SCENES, loadCombinedHouseScene, loadCombinedScene, CombinedHouseState, TICK, T0, P0, R, SURFACE_PRESSURE_GAIN } = api;

function makeScene(id, N = 48) {
	const g = new CombinedSolver(N, { ...COMBINED_DEFAULTS });
	const setup = loadCombinedHouseScene(g, id, COMBINED_HOUSE_SCENES);
	const house = new CombinedHouseState(g);
	house.load(setup);
	return { g, house, setup };
}

function makeWatch(id, N = 64) {
	const g = new CombinedSolver(N, { ...COMBINED_DEFAULTS });
	const setup = loadCombinedScene(g, id, COMBINED_SCENES);
	g.markSolid();
	return { g, setup };
}

function finite(...arrays) {
	return arrays.every((a) => a.every(Number.isFinite));
}

test("combined scenes load and step with finite state", () => {
	for (const id of ["pool", "empty_combined", "waterfall"]) {
		const { g, house } = makeScene(id);
		for (let k = 0; k < 120; k++) {
			house.step(TICK);
			g.step();
		}
		assert.ok(finite(g.T, g.p, g.u, g.v, g.gas.n, g.gas.U, g.water.T), `${id} produced non-finite state`);
		assert.ok(Number.isFinite(g.volume), `${id} volume is not finite`);
	}
});

test("combined heat exchange warms surface water from warm air", () => {
	const { g, house } = makeScene("pool");
	house.step(TICK);
	g.step();
	const { W, N } = g.water;
	const fill = g.water.fillSurface.fill;
	let surface = 0;
	for (let y = 1; y <= N && !surface; y++)
		for (let x = 1; x <= N; x++) {
			const i = y * W + x;
			if (fill[i] > 0.5 && y > 1 && fill[i - W] <= 0) { surface = i; break; }
		}
	assert.ok(surface, "pool scene has no free surface cell");
	const before = g.water.T[surface];
	const air = surface - W;
	g.gas.T[air] = 400;
	g.gas.U[air] = 400 * g.gas.n[air];
	for (let k = 0; k < 20; k++) {
		house.step(TICK);
		g.step();
	}
	assert.ok(g.water.T[surface] > before, "surface water did not warm from warm air");
});

test("combined water volume is conserved over a long run", () => {
	const { g, house } = makeScene("pool");
	const start = g.volume;
	for (let k = 0; k < 1800; k++) {
		house.step(TICK);
		g.step();
	}
	assert.ok(Math.abs(g.volume - start) < 0.1, `pool volume drifted by ${g.volume - start}`);
});

test("combined waterfall stays finite and bounded", () => {
	const { g, house } = makeScene("waterfall");
	for (let k = 0; k < 1800; k++) {
		house.step(TICK);
		g.step();
	}
	assert.ok(finite(g.T, g.p, g.u, g.v, g.gas.n, g.gas.U, g.water.T), "waterfall produced non-finite state");
	assert.ok(g.water.tMin > 200 && g.water.tMax < 400, `waterfall water range ${g.water.tMin}..${g.water.tMax}`);
});

test("combined facade exposes shared gas and water maps", () => {
	const { g } = makeScene("pool");
	// solid is the water's authoritative wall map (combined scenes write walls to water.type); gas keeps
	// its own separate solid array so its markSolid cannot clobber the water's walls.
	assert.equal(g.solid, g.water.solid);
	assert.notEqual(g.gas.solid, g.water.solid);
	assert.equal(g.type, g.water.type);
	assert.equal(g.wet, g.water.wet);
	assert.equal(g.fillSurface, g.water.fillSurface);
	assert.equal(g.gas.surfaceFill, g.water.fillSurface.fill);
});

test("combined exchange scene warms the water surface from warm air", () => {
	const { g } = makeWatch("exchange");
	const { W, N } = g.water;
	const fill = g.water.fillSurface.fill;
	// Surface cell under the heater (x = N/2).
	let surface = 0;
	for (let y = 1; y <= N && !surface; y++) {
		const i = y * W + Math.round(N / 2) + 1;
		if (fill[i] > 0.5 && y > 1 && fill[i - W] <= 0) { surface = i; break; }
	}
	assert.ok(surface, "exchange scene has no free surface cell under the heater");
	const before = g.water.T[surface];
	for (let k = 0; k < 400; k++) g.step();
	assert.ok(g.water.T[surface] > before + 1, `surface did not warm: ${before} -> ${g.water.T[surface]}`);
	// The bulk below the surface should stay cooler than the warmed surface layer.
	let deep = 0;
	for (let y = Math.floor(surface / W) + 8; y <= N; y++) {
		const i = y * W + Math.round(N / 2) + 1;
		if (fill[i] > 0.9) { deep = i; break; }
	}
	assert.ok(deep, "exchange scene has no deep water cell");
	assert.ok(g.water.T[deep] < g.water.T[surface], "bulk water did not stay cooler than the warmed surface");
	assert.ok(finite(g.T, g.p, g.u, g.v, g.gas.n, g.gas.U, g.water.T), "exchange produced non-finite state");
});

test("combined U-tank scene flows water into the right chamber and compresses the air", () => {
	const { g } = makeWatch("utube");
	const { W, N } = g.water;
	const fill = g.water.fillSurface.fill;
	const rightCol = Math.round(0.75 * N);
	const countRight = () => {
		let s = 0;
		for (let y = 1; y <= N; y++) {
			const i = y * W + rightCol + 1;
			if (!g.water.solid[i]) s += fill[i];
		}
		return s;
	};
	const rightPressure = () => {
		let sum = 0, count = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + rightCol + 1, e = y * W + N + 1; i < e; i++) {
				if (g.water.solid[i] || g.gas.block[i]) continue;
				sum += g.gas.p[i];
				count++;
			}
		return count ? sum / count : 0;
	};
	assert.ok(countRight() < 1, "right chamber should start empty");
	const initialRightPressure = rightPressure();
	for (let k = 0; k < 900; k++) g.step();
	assert.ok(countRight() > 1, `right chamber did not fill with water: ${countRight()}`);
	assert.ok(finite(g.T, g.p, g.u, g.v, g.gas.n, g.gas.U, g.water.T), "utube produced non-finite state");
	assert.ok(g.water.tMax < 500, `utube water temperature ran away: ${g.water.tMax}`);
	assert.ok(rightPressure() > initialRightPressure + 1, `trapped right-chamber air did not compress: ${initialRightPressure} -> ${rightPressure()}`);
});

test("combined U-tank heated gas pushes water to the low-pressure chamber and balances", () => {
	const columns = (g) => {
		const { W, N } = g.water, fill = g.water.fillSurface.fill;
		const sum = (x) => {
			let s = 0;
			for (let y = 0; y < N; y++) {
				const i = (y + 1) * W + x + 1;
				if (!g.water.solid[i]) s += fill[i];
			}
			return s;
		};
		return [sum(Math.round(0.25 * N)), sum(Math.round(0.75 * N))];
	};
	const run = (heatK) => {
		const { g } = makeWatch("utube");
		if (!heatK) g.gas.devices.clear();
		const { W, N } = g.water, fill = g.water.fillSurface.fill, divider = Math.round(32 * (N / 64));
		if (heatK)
			for (let y = 0; y < N; y++)
				for (let x = 0; x < divider; x++) {
					const i = (y + 1) * W + x + 1;
					if (g.water.solid[i] || fill[i] > 1e-3 || g.gas.n[i] <= 0) continue;
					g.gas.T[i] = heatK;
					g.gas.U[i] = g.gas.n[i] * heatK;
					g.gas.p[i] = R * g.gas.U[i];
				}
		g.gas.hottest = Math.max(g.gas.hottest, heatK);
		const volume0 = g.volume, mass0 = g.gas.mass;
		for (let k = 0; k < 1800; k++) g.step();
		const [colL, colR] = columns(g);
		const pocket = (x) => P0 + g.surfacePressure[(1 + 1) * W + x + 1] / SURFACE_PRESSURE_GAIN;
		return {
			g, colL, colR,
			pocketDp: pocket(Math.round(0.25 * N)) - pocket(Math.round(0.75 * N)),
			volumeDrift: Math.abs(g.volume - volume0),
			massDrift: Math.abs(g.gas.mass - mass0),
		};
	};
	const cold = run(0), hot = run(450);
	// Heating the left pocket raises its pressure enough to hold measurably more water in the right.
	assert.ok(hot.colR > cold.colR + 1, `heated gas did not push water right: cold ${cold.colR} hot ${hot.colR}`);
	assert.ok(hot.colL < cold.colL - 1, `heated side level did not fall: cold ${cold.colL} hot ${hot.colL}`);
	// Balance: pocket pressure difference (left - right) carries the column difference (right - left)
	// at the gain's kPa per cell (2 at this preset), instead of the old equal-levels outcome.
	const diff = hot.colR - hot.colL, ratio = hot.pocketDp / diff;
	assert.ok(hot.pocketDp < 0 && diff < 0, `balance signs disagree: dp ${hot.pocketDp} diff ${diff}`);
	assert.ok(ratio > 1.2 && ratio < 3.2, `pocket dp / column diff ${ratio} kPa/cell, expected near 2`);
	assert.ok(Math.abs(diff) > 5, `columns equalised instead of balancing: diff ${diff}`);
	assert.ok(hot.volumeDrift < 0.1 && hot.massDrift < 1e-3, `drift vol ${hot.volumeDrift} mass ${hot.massDrift}`);
	assert.ok(finite(hot.g.T, hot.g.p, hot.g.u, hot.g.v, hot.g.gas.n, hot.g.gas.U, hot.g.water.T), "heated utube produced non-finite state");
});

test("combined water source displaces trapped air and raises its pressure without creating gas", () => {
	const { P0, SOURCE, SOLID } = api;
	const N = 32, W = N + 2;
	const g = new CombinedSolver(N, {
		...COMBINED_DEFAULTS,
		surface: "fill", gravity: false, gForce: 0, buoyancy: 0,
		sinkSource: 2, depletion: 0, soak: 0, conduct: 0, heatExchange: 0,
		fricOn: false, momentum: false,
	});
	g.reset();
	g.fillSurface.fill.fill(0);
	g.fillSurface.labelsDirty = true;
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) if (x === 0 || y === 0 || x === N - 1 || y === N - 1) {
			const i = (y + 1) * W + x + 1;
			g.type[i] = SOLID;
			g.gas.type[i] = SOLID;
		}
	g.markSolid();
	const source = 20 * W + 16;
	g.type[source] = SOURCE; // water tap only; the gas type map deliberately stays empty
	g.water.bodyDirty = true;
	g.water.labelObjects();
	g.setLevel(28 * W + 16, 20);
	g.initializeGasSurface(P0, T0);
	const initialVolume = g.volume, initialMass = g.gas.mass, initialPressure = g.gas.pMean;
	for (let k = 0; k < 240; k++) g.step();
	assert.ok(g.volume > initialVolume + 2, `water source did not add volume: ${initialVolume} -> ${g.volume}`);
	assert.ok(g.gas.pMean > initialPressure + 0.5, `trapped air was not compressed: ${initialPressure} -> ${g.gas.pMean}`);
	assert.ok(Math.abs(g.gas.mass - initialMass) < 1e-3, `interface transfer created or lost gas: ${initialMass} -> ${g.gas.mass}`);
	assert.ok(finite(g.gas.n, g.gas.U, g.gas.T, g.gas.p), "sealed-tank gas state is not finite");
});
