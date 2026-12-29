const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../experiments/load.js");

const api = load("combined");
const { CombinedSolver, COMBINED_DEFAULTS, COMBINED_HOUSE_SCENES, loadCombinedHouseScene, CombinedHouseState, TICK, T0 } = api;

function makeScene(id, N = 48) {
	const g = new CombinedSolver(N, { ...COMBINED_DEFAULTS });
	const setup = loadCombinedHouseScene(g, id, COMBINED_HOUSE_SCENES);
	const house = new CombinedHouseState(g);
	house.load(setup);
	return { g, house, setup };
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
	assert.equal(g.solid, g.gas.solid);
	assert.equal(g.type, g.water.type);
	assert.equal(g.wet, g.water.wet);
	assert.equal(g.fillSurface, g.water.fillSurface);
	assert.equal(g.gas.surfaceFill, g.water.fillSurface.fill);
});
