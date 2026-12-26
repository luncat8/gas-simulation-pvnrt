// owns: automated checks of the incompressible water prototype on node:test
// edit for: water invariants, editing and grid smoke coverage

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { load } = require("../experiments/load.js");

const {
	Water, TICK, T0, T_MIN, SOURCE, SINK, SOLID, WALL, DEFAULTS, SCENES, loadScene,
	MAX_DEPLETION_RATE, MAX_SOURCE_CURRENT, MAX_FLOW, noise, FRICTION_NOISE, GRAVITY,
} = load("water");

const index = (g, x, y) => (y + 1) * g.W + x + 1;
const cells = (g) => {
	const out = [];
	for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) out.push(index(g, x, y));
	return out;
};
const total = (g, a, where = cells(g)) => where.reduce((sum, i) => sum + a[i], 0);
const finite = (g) => [g.T, g.p, g.u, g.v].every((a) => a.every(Number.isFinite));
const run = (g, ticks) => { for (let k = 0; k < ticks; k++) g.step(); };
const hash = (a) => createHash("md5").update(Buffer.from(a.buffer)).digest("hex");

function world(N = 16, par = {}) {
	return new Water(N, { ...DEFAULTS, soak: 0, ...par });
}

describe("balanced depletion", () => {
	it("pairs every capped cell depletion with the source current", () => {
		const g = world(16, { depletion: 0.01 });
		g.type[index(g, 3, 3)] = SOURCE;
		g.type[index(g, 12, 12)] = SINK;
		g.markSolid();
		g.prepareDepletion();
		assert.ok(g.sourceCurrent > 0);
		assert.ok(Math.abs(g.sourceCurrent - g.sinkCurrent) < 1e-5);
		assert.ok(Math.abs(g.sourceCurrent - (total(g, g.deplete) + g.par.sinkSource)) < 1e-5);
		assert.ok(Math.abs(total(g, g.q)) < 1e-5);
		assert.ok(Math.max(...g.deplete) <= MAX_DEPLETION_RATE + 1e-6);
		run(g, 30);
		assert.ok(Math.abs(g.volume - (g.volume0 + g.volumeIn - g.volumeOut)) < 1e-3);
		assert.ok(total(g, g.drained) > 0);
		assert.ok(finite(g));
	});

	it("does nothing without a source, a sink or a rate", () => {
		const g = world(16, { depletion: 1, sinkSource: 0 });
		g.prepareDepletion();
		assert.equal(g.sourceCurrent, 0);
		assert.equal(g.sinkCurrent, 0);
		assert.equal(total(g, g.deplete), 0);
		assert.equal(total(g, g.q), 0);
	});

	it("caps one source serving many sinks", () => {
		const g = world(16, { depletion: 1 });
		g.type[index(g, 7, 7)] = SOURCE;
		for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) if ((x + y) % 3 === 0) g.type[index(g, x, y)] = SINK;
		g.markSolid();
		g.prepareDepletion();
		const ambient = total(g, g.deplete);
		assert.ok(ambient > 0);
		assert.ok(g.sinkCurrent - ambient <= MAX_FLOW + 1e-3);
		assert.ok(ambient <= MAX_SOURCE_CURRENT * 4 + 1e-3);
		assert.ok(Math.max(...g.deplete) <= MAX_DEPLETION_RATE + 1e-6);
		assert.ok(Math.abs(g.q[index(g, 7, 7)] - g.sourceCurrent) < 1e-5);
	});
});

describe("sink and source objects", () => {
	it("drains through a sink with the global depletion at zero", () => {
		const g = world(16, { depletion: 0, sinkSource: 8 });
		const source = index(g, 3, 3), sink = index(g, 12, 12);
		g.type[source] = SOURCE;
		g.type[sink] = SINK;
		g.markSolid();
		g.prepareDepletion();
		assert.ok(Math.abs(g.sourceCurrent - 8) < 1e-5);
		assert.ok(Math.abs(g.sinkCurrent - 8) < 1e-5);
		assert.ok(Math.abs(g.q[sink] + 8) < 1e-5);
		run(g, 60);
		assert.ok(total(g, g.drained) > 0);
		assert.ok(Math.abs(g.tMean - T0) < 1, `mean ${g.tMean}`);
		assert.ok(finite(g));
	});

	it("keeps a body still when it has only a source or only a sink", () => {
		for (const kind of [SOURCE, SINK]) {
			const g = world(16, { depletion: 0, sinkSource: 8, conduct: 0, viscosity: 0 });
			const cell = index(g, 8, 8);
			g.type[cell] = kind;
			g.markSolid();
			g.prepareDepletion();
			assert.equal(g.q[cell], 0, `${kind} flows alone`);
			assert.equal(g.sourceCurrent, 0);
			assert.equal(g.sinkCurrent, 0);
			run(g, 60);
			assert.ok(g.sMax < 1e-6, `speed ${g.sMax}`);
			assert.ok(Math.abs(g.tMean - T0) < 1e-4, `mean ${g.tMean}`);
			assert.ok(finite(g));
		}
	});

	it("lets the weaker side set the flow of one body", () => {
		const g = world(16, { depletion: 0, sinkSource: 6 });
		g.type[index(g, 2, 2)] = SOURCE;
		g.type[index(g, 13, 2)] = SOURCE;
		g.type[index(g, 8, 13)] = SINK;
		g.markSolid();
		g.prepareDepletion();
		// Two sources and one sink in one body: the sink takes six, so each source pushes three.
		assert.ok(Math.abs(g.sinkCurrent - 6) < 1e-5);
		assert.ok(Math.abs(g.q[index(g, 2, 2)] - 3) < 1e-5);
		assert.ok(Math.abs(g.sourceCurrent - g.sinkCurrent) < 1e-5);
	});

	it("pairs objects inside each separate body of water", () => {
		const g = world(16, { depletion: 0, sinkSource: 6 });
		for (let y = 0; y < g.N; y++) g.type[index(g, 8, y)] = SOLID;
		g.type[index(g, 3, 8)] = SOURCE;
		g.type[index(g, 5, 8)] = SINK;
		g.markSolid();
		g.prepareDepletion();
		const left = Math.abs(g.q[index(g, 5, 8)]);
		assert.ok(Math.abs(left - 6) < 1e-5, `pairs across the wall: ${left}`);
		assert.ok(Math.abs(g.sourceCurrent - g.sinkCurrent) < 1e-5);
		g.type[index(g, 3, 8)] = 0;
		g.type[index(g, 12, 8)] = SOURCE;
		g.markSolid();
		g.prepareDepletion();
		// The remaining sink is in the left body and the new source in the right one: nothing flows.
		assert.ok(Math.abs(g.sourceCurrent) < 1e-5, `inflow ${g.sourceCurrent}`);
		assert.ok(Math.abs(g.sinkCurrent) < 1e-5);
	});

	it("gives a clicked cell the same pull as a scene block", () => {
		const cell = world(16, { depletion: 0, sinkSource: 6 });
		const block = world(16, { depletion: 0, sinkSource: 6 });
		for (const g of [cell, block]) {
			g.type[index(g, 2, 8)] = SOURCE;
			g.type[index(g, 8, 8)] = SINK;
			g.markSolid();
		}
		block.type[index(block, 9, 8)] = SINK;
		block.type[index(block, 8, 9)] = SINK;
		block.type[index(block, 9, 9)] = SINK;
		block.markSolid();
		cell.prepareDepletion();
		block.prepareDepletion();
		assert.ok(Math.abs(cell.sinkCurrent - block.sinkCurrent) < 1e-5);
		assert.ok(Math.abs(cell.q[index(cell, 8, 8)] + 6) < 1e-5);
		assert.ok(Math.abs(block.q[index(block, 8, 8)] + 1.5) < 1e-5);
	});

	it("ignores objects painted into a wall", () => {
		const g = world(16, { depletion: 0, sinkSource: 8, fricOn: true, fricRate: 1 });
		const cell = index(g, 8, 8);
		g.type[cell] = SINK;
		g.fric[cell] = WALL;
		g.markSolid();
		g.prepareDepletion();
		assert.equal(g.solid[cell], 1);
		assert.equal(g.sinkCurrent, 0);
	});
});

describe("water invariants", () => {
	for (const momentum of [true, false]) {
		it(`conserves passive temperature in a closed box, momentum=${momentum}`, () => {
			const g = world(16, { momentum, depletion: 0, conduct: 0.1, viscosity: 0.05 });
			const where = cells(g);
			for (const i of where) g.T[i] = 300 + (i % 17) * 10;
			const before = total(g, g.T, where);
			run(g, 60);
			const after = total(g, g.T, where);
			assert.ok(Math.abs(after / before - 1) < 1e-6, `${before} -> ${after}`);
			assert.ok(finite(g));
			assert.equal(g.divMax, 0);
		});
	}

	it("keeps every face next to a solid wall closed", () => {
		const g = world(16);
		for (let y = 0; y < g.N; y++) g.type[index(g, 7, y)] = SOLID;
		g.u.fill(3);
		g.v.fill(-2);
		g.markSolid();
		g.step();
		for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) {
			if (g.solid[index(g, x, y)] || (x + 1 < g.N && g.solid[index(g, x + 1, y)])) assert.equal(g.u[index(g, x, y)], 0);
			if (g.solid[index(g, x, y)] || (y + 1 < g.N && g.solid[index(g, x, y + 1)])) assert.equal(g.v[index(g, x, y)], 0);
		}
	});

	it("lets negative friction pump instead of only reducing drag", () => {
		const g = world(8, { viscosity: 0, fricOn: true, fricRate: 1 });
		g.fric.fill(-10);
		g.u1.fill(1);
		g.v1.fill(0);
		g.dt = TICK;
		g.forces();
		assert.ok(g.u[index(g, 3, 3)] > 1);
	});

	it("keeps a centred source symmetric", () => {
		const N = 15, g = world(N, { depletion: 0.001, sinkSource: 0, conduct: 0, viscosity: 0 });
		g.type[index(g, 7, 7)] = SOURCE;
		g.markSolid();
		run(g, 10);
		let worst = 0;
		for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
			const p = g.p[index(g, x, y)];
			worst = Math.max(worst, Math.abs(p - g.p[index(g, N - 1 - x, y)]), Math.abs(p - g.p[index(g, x, N - 1 - y)]));
		}
		assert.ok(worst < 1e-3, `symmetry error ${worst}`);
		assert.ok(finite(g));
	});

	it("stays finite with momentum off and extreme settings", () => {
		const g = world(32, { momentum: false, depletion: 1, srcT: 1000, fricRate: 100, soak: 3, conduct: 1000, viscosity: 1000 });
		loadScene(g, "noise");
		Object.assign(g.par, { depletion: 1, srcT: 1000, fricRate: 100, soak: 3, conduct: 1000, viscosity: 1000 });
		run(g, 5);
		assert.ok(finite(g));
		assert.ok(g.tMin >= T_MIN);
	});

	for (const N of [64, 128, 256]) {
		it(`loads and steps the noise scene at ${N}x${N}`, () => {
			const g = world(N);
			loadScene(g, "noise");
			run(g, 2);
			assert.ok(finite(g));
			assert.ok(g.time > 0);
			assert.ok(g.divMax < 0.5, `divergence ${g.divMax}`);
		});
	}
});

describe("gravity", () => {
	it("holds a still tank down by a linear depth pressure and keeps the volume", () => {
		const g = world(32, { gravity: true, depletion: 0 });
		run(g, 400);
		const col = (y) => g.p[index(g, 16, y)], top = col(2), mid = col(16), bottom = col(29);
		assert.ok(top < 0 && bottom > 0, `top ${top} bottom ${bottom}`);
		const lean = (mid - top) / (bottom - mid);
		assert.ok(Math.abs(lean - 14 / 13) < 0.02, `profile bends: ${lean}`);
		const expected = 27 * g.dt * (GRAVITY * 64) / g.N;
		assert.ok(Math.abs((bottom - top) / expected - 1) < 0.05, `span ${bottom - top} vs ${expected}`);
		assert.ok(g.sMax < 0.02, `speed ${g.sMax}`);
		assert.equal(g.volume, g.volume0);
		assert.ok(finite(g));
	});

	it("loads the vertical scene with gravity on and convects from its heated floor", () => {
		const g = new Water(64, { ...DEFAULTS });
		loadScene(g, "vertical");
		assert.equal(g.par.gravity, true);
		assert.equal(g.par.depletion, 0);
		const volume = (run(g, 1), g.volume); // statistics refreshes it: settle counts the scene walls as fluid
		run(g, 3599);
		const floor = total(g, g.T, cells(g).filter((i) => { const y = Math.floor(i / g.W) - 1; return y >= 56 && y <= 62; })) / 500;
		const ceiling = total(g, g.T, cells(g).filter((i) => { const y = Math.floor(i / g.W) - 1; return y >= 1 && y <= 7; })) / 500;
		assert.ok(g.p[index(g, 32, 61)] > g.p[index(g, 32, 2)], "pressure grows downward");
		// Boussinesq buoyancy drives convection: the liquid is in motion and the heated floor
		// stays hotter than the cooled ceiling through circulation, not just conduction.
		assert.ok(g.sMax > 0.1, `speed ${g.sMax}`);
		assert.ok(floor > ceiling + 20, `floor ${floor} ceiling ${ceiling}`);
		assert.ok(finite(g));
		assert.equal(g.volume, volume);
		assert.equal(g.volumeIn + g.volumeOut, 0);
	});
});

describe("scene parity", () => {
	it("uses the same friction and ground noise maps as the gas page", () => {
		// Root-gas fingerprints, using the same hash convention as experiments/cases.js.
		const expected = {
			64: ["766b60d5cf800a35935f645795be36a4", "842cc6d2b6049cd27cac25f6c6008be7"],
			128: ["cd798b16d056d824ca84097219cfa474", "b0e641569809101a9597f542bbbc0b5f"],
			256: ["c0cf1b31627c0b2d9b0f12d4ae89a00a", "8115842d505a34e53b20199631bfeb0f"],
		};
		for (const [N, [fric, ground]] of Object.entries(expected)) {
			const g = world(Number(N));
			loadScene(g, "noise");
			assert.equal(hash(g.fric), fric, `friction map at ${N}`);
			assert.equal(hash(g.ground), ground, `ground map at ${N}`);
		}
	});
});

describe("friction floor", () => {
	const interior = (g) => cells(g).map((i) => g.fric[i]);

	it("keeps the lowest generated friction at the floor and the top at bias + amp", () => {
		const N = 64, map = new Float32Array((N + 2) * (N + 2));
		const { amp, bias } = FRICTION_NOISE;
		noise(map, N, 35, amp, bias, 0);
		const values = interior({ N, W: N + 2, fric: map });
		assert.ok(values.every((v) => v >= 0), "no negative friction");
		assert.equal(Math.min(...values), 0);
		assert.ok(Math.abs(Math.max(...values) - (bias + amp)) < 1e-4);
	});

	it("leaves the default floor at the old range", () => {
		const N = 64, a = new Float32Array((N + 2) * (N + 2)), b = new Float32Array(a.length);
		noise(a, N, 35, FRICTION_NOISE.amp, FRICTION_NOISE.bias);
		noise(b, N, 35, FRICTION_NOISE.amp, FRICTION_NOISE.bias, FRICTION_NOISE.bias - FRICTION_NOISE.amp);
		assert.equal(hash(a), hash(b));
	});
});

describe("water editing", () => {
	it("heats, holds ground and clears source and sink cells", () => {
		const g = world(16);
		const i = index(g, 4, 4), source = index(g, 2, 2), sink = index(g, 12, 12);
		g.type[source] = SOURCE;
		g.type[sink] = SINK;
		g.heatBrush(4.5, 4.5, 100);
		assert.ok(g.T[i] > T_MIN);
		g.holdBrush(4.5, 4.5, 400, true);
		assert.equal(g.held[i], 1);
		assert.equal(g.ground[i], 400);
		g.clearCells();
		assert.equal(g.type[source], 0);
		assert.equal(g.type[sink], 0);
	});
});
