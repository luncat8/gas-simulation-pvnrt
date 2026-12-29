// owns: automated checks of the incompressible water prototype on node:test
// edit for: water invariants, editing and grid smoke coverage

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { load } = require("../experiments/load.js");

const {
	Water, TICK, T0, T_MIN, SOURCE, SINK, SOLID, WALL, DEFAULTS, SCENES, loadScene,
	MAX_DEPLETION_RATE, MAX_SOURCE_CURRENT, MAX_FLOW, noise, FRICTION_NOISE, GRAVITY, AIR_COLOR, paintField, WaterView,
} = load("water");

const index = (g, x, y) => (y + 1) * g.W + x + 1;
const cells = (g) => {
	const out = [];
	for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) out.push(index(g, x, y));
	return out;
};
const total = (g, a, where = cells(g)) => where.reduce((sum, i) => sum + a[i], 0);
const finite = (g) => [g.T, g.p, g.u, g.v].every((a) => a.every(Number.isFinite));
const residual = (g) => {
	let sum = 0, max = 0, count = 0;
	for (let y = 1; y < g.N - 1; y++) for (let x = 1; x < g.N - 1; x++) {
		const i = index(g, x, y);
		if (g.solid[i] || g.solid[i - 1] || g.solid[i + 1] || g.solid[i - g.W] || g.solid[i + g.W]) continue;
		const avg = (g.T[i - 1] + g.T[i + 1] + g.T[i - g.W] + g.T[i + g.W]) * 0.25;
		const d = Math.abs(g.T[i] - avg);
		sum += d; max = Math.max(max, d); count++;
	}
	return { mean: count ? sum / count : 0, max };
};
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
	for (const momentum of [true, false]) for (const gravity of [false, true]) {
		it(`conserves temperature in a closed box, momentum=${momentum}, gravity=${gravity}`, () => {
			const g = world(16, { momentum, gravity, depletion: 0, conduct: 0.1, viscosity: 0.05 });
			const where = cells(g);
			for (const i of where) g.T[i] = 300 + (i % 17) * 10;
			const before = total(g, g.T, where);
			run(g, 60);
			const after = total(g, g.T, where);
			assert.ok(Math.abs(after / before - 1) < 1e-6, `${before} -> ${after}`);
			assert.ok(finite(g));
			if (gravity) assert.ok(g.divMax < 0.1, `divergence ${g.divMax}`);
			else assert.equal(g.divMax, 0);
		});
	}

	it("keeps heat inside each disconnected closed body", () => {
		const g = world(16, { gravity: true, depletion: 0, soak: 0, conduct: 0, viscosity: 0 });
		for (let y = 0; y < g.N; y++) g.type[index(g, 8, y)] = SOLID;
		g.markSolid();
		const left = [], right = [];
		for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) {
			const i = index(g, x, y);
			if (g.solid[i]) continue;
			(x < 8 ? left : right).push(i);
			g.T[i] = (x < 8 ? 300 : 400) + (x % 5) * 3 + (y % 7) * 2;
		}
		const before = [total(g, g.T, left), total(g, g.T, right)];
		run(g, 300);
		const after = [total(g, g.T, left), total(g, g.T, right)];
		for (let k = 0; k < 2; k++) assert.ok(Math.abs(after[k] / before[k] - 1) < 2e-6, `body ${k}: ${before[k]} -> ${after[k]}`);
		assert.ok(finite(g));
	});

	it("does not let a source in one body disturb another closed body", () => {
		const g = world(16, { gravity: true, depletion: 0, soak: 0, conduct: 0, viscosity: 0, sinkSource: 2 });
		for (let y = 0; y < g.N; y++) g.type[index(g, 8, y)] = SOLID;
		g.type[index(g, 12, 3)] = SOURCE;
		g.type[index(g, 12, 12)] = SINK;
		g.markSolid();
		const left = [];
		for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) {
			const i = index(g, x, y);
			if (g.solid[i]) continue;
			if (x < 8) { left.push(i); g.T[i] = 300; }
			else g.T[i] = 400;
		}
		run(g, 300);
		assert.ok(g.sourceCurrent > 0, "the other body still has its source and sink");
		assert.ok(Math.max(...left.map((i) => g.T[i])) - Math.min(...left.map((i) => g.T[i])) < 1e-3, "closed body stays uniform");
		assert.ok(Math.abs(total(g, g.T, left) / left.length - 300) < 1e-3, "closed body keeps its heat");
		assert.ok(finite(g));
	});

	it("removes an alternating temperature mode without changing its mean", () => {
		const g = world(16, { depletion: 0 });
		for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) g.T[index(g, x, y)] = T0 + ((x + y) % 2 ? 20 : -20);
		const where = cells(g), before = total(g, g.T, where);
		g.antiAliasT(Water.ANTIALIAS);
		assert.ok(Math.abs(total(g, g.T, where) / before - 1) < 1e-6);
		for (let y = 2; y < g.N - 2; y++) for (let x = 2; x < g.N - 2; x++) assert.ok(Math.abs(g.T[index(g, x, y)] - T0) < 1e-4);
	});

	it("keeps body-force and thermal-buoyancy controls independent", () => {
		const forced = (par, temperature) => {
			const g = world(8, { gravity: true, ...par });
			g.dt = TICK;
			g.buoyRef = T0;
			g.buoyT.fill(temperature);
			g.forces();
			return g;
		};
		const off = forced({ gForce: 0 }, T0 + 100);
		assert.ok(off.v.every((v) => v === 0));
		const hot = forced({ buoyancy: 0 }, T0 + 100), uniform = forced({ buoyancy: 0 }, T0);
		assert.deepEqual([...hot.v], [...uniform.v]);
	});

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

describe("thin-film temperature limiter", () => {
	const fillWorld = (N = 16, par = {}) => world(N, { surface: "fill", gravity: true, depletion: 0, ...par });
	const heatOf = (g) => cells(g).reduce((sum, i) => sum + g.T[i] * (g.wet[i] ? g.fillSurface.fill[i] : 0), 0);

	it("clamps a thin surface cell into its neighbour range and conserves the fluid heat", () => {
		const g = fillWorld();
		g.setLevel(index(g, 0, 0), 7.5); // surface row 8 is a half-full film, row 9+ is bulk
		const thin = index(g, 5, 7); // row 8 (0-indexed 7): fill 0.5, the thin film
		assert.ok(g.fillSurface.fill[thin] > 0 && g.fillSurface.fill[thin] <= 0.5, `thin cell fill ${g.fillSurface.fill[thin]}`);
		for (const i of cells(g)) if (g.wet[i]) g.T[i] = T0;
		g.T[thin] = T0 + 200; // a new extremum the un-limited transport would create
		const before = heatOf(g);
		g.limitThinFilmT();
		// The thin cell's extremum is gone: the excess heat is handed to the bulk, so the film is bounded.
		assert.ok(g.T[thin] < T0 + 50, `thin cell not clamped: ${g.T[thin]}`);
		assert.ok(Math.abs(heatOf(g) - before) < 1e-3, `heat not conserved: ${before} -> ${heatOf(g)}`);
		assert.ok(finite(g));
	});

	it("leaves a uniform still surface untouched", () => {
		const g = fillWorld();
		g.setLevel(index(g, 0, 0), 6);
		for (const i of cells(g)) if (g.wet[i]) g.T[i] = T0 + 10;
		const before = heatOf(g);
		g.limitThinFilmT();
		assert.ok(Math.abs(heatOf(g) - before) < 1e-6, `still surface changed: ${before} -> ${heatOf(g)}`);
		for (const i of cells(g)) if (g.wet[i]) assert.ok(Math.abs(g.T[i] - (T0 + 10)) < 1e-4, `cell moved ${g.T[i]}`);
	});

	it("is a no-op outside fill mode", () => {
		const g = world(16, { gravity: true, depletion: 0 }); // full profile
		for (const i of cells(g)) g.T[i] = T0 + ((i % 3) - 1) * 50;
		const before = total(g, g.T);
		g.limitThinFilmT();
		assert.equal(total(g, g.T), before, "full profile must not be limited");
	});

	it("keeps a filled tank finite and bounded over a long run", () => {
		const g = fillWorld(32, { sinkSource: 6, srcT: 500 });
		g.setLevel(index(g, 0, 0), 18);
		g.type[index(g, 8, 28)] = SOURCE;
		g.markSolid();
		run(g, 1800);
		assert.ok(finite(g));
		assert.ok(g.tMin >= T_MIN, `tMin ${g.tMin}`);
	});
});

describe("gravity", () => {
	it("holds a still tank down by a linear depth pressure and keeps the volume", () => {
		const g = world(32, { gravity: true, depletion: 0 });
		run(g, 400);
		const col = (y) => g.p[index(g, 16, y)], top = col(2), mid = col(16), bottom = col(29);
		assert.ok(top < 0 && bottom > 0, `top ${top} bottom ${bottom}`);
		const lean = (mid - top) / (bottom - mid);
		assert.ok(Math.abs(lean - 14 / 13) < 0.02, `profile bends: ${lean}`);
		const expected = 27 * g.dt * ((GRAVITY * 64) / g.N) * (g.par.gForce ?? 1);
		assert.ok(Math.abs((bottom - top) / expected - 1) < 0.05, `span ${bottom - top} vs ${expected}`);
		assert.ok(g.sMax < 0.02, `speed ${g.sMax}`);
		assert.ok(g.tMax - g.tMin < 1e-3, `temperature spread ${g.tMax - g.tMin}`);
		assert.equal(g.volume, g.volume0);
		assert.ok(finite(g));
	});

	it("loads the vertical scene with gravity on and convects from its heated floor", () => {
		const g = new Water(64, { ...DEFAULTS });
		loadScene(g, "vertical");
		assert.equal(g.par.gravity, true);
		assert.equal(g.par.depletion, 0);
		const volume = (run(g, 1), g.volume); // statistics refreshes it: settle counts the scene walls as fluid
		const speeds = [];
		for (let k = 0; k < 3599; k++) {
			if (k === 600 || k === 1800) speeds.push(g.sMax);
			g.step();
		}
		speeds.push(g.sMax);
		const floor = total(g, g.T, cells(g).filter((i) => { const y = Math.floor(i / g.W) - 1; return y >= 56 && y <= 62; })) / 500;
		const ceiling = total(g, g.T, cells(g).filter((i) => { const y = Math.floor(i / g.W) - 1; return y >= 1 && y <= 7; })) / 500;
		assert.ok(g.p[index(g, 32, 61)] > g.p[index(g, 32, 2)], "pressure grows downward");
		// Boussinesq buoyancy drives a sustained circulation, not just a startup transient.
		assert.ok(speeds.every((speed) => speed > 0.5), `speeds ${speeds.join(", ")}`);
		assert.ok(floor > ceiling + 20, `floor ${floor} ceiling ${ceiling}`);
		const noise = residual(g);
		assert.ok(noise.mean < 0.1 && noise.max < 2, `checker residual ${noise.mean} / ${noise.max}`);
		assert.ok(finite(g));
		assert.equal(g.volume, volume);
		assert.equal(g.volumeIn + g.volumeOut, 0);
	});

	it("keeps the vertical liquid still when gravity is off", () => {
		const g = new Water(64, { ...DEFAULTS });
		loadScene(g, "vertical");
		g.par.gravity = false;
		run(g, 600);
		assert.ok(g.sMax < 1e-6, `speed ${g.sMax}`);
		assert.ok(finite(g));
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

describe("free surface", () => {
	const surfaceWorld = (N = 16, par = {}) => world(N, { surface: true, depletion: 0, ...par });
	const bodyOf = (g, x, y) => g.fluid[index(g, x, y)];
	const wetRows = (g) => {
		const rows = new Set();
		for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) if (g.wet[index(g, x, y)]) rows.add(y);
		return [...rows].sort((a, b) => a - b);
	};
	const wetCount = (g) => cells(g).filter((i) => g.wet[i]).length;
	const wall = (g, x, y0, y1) => { for (let y = y0; y < y1; y++) g.type[index(g, x, y)] = SOLID; g.markSolid(); };

	it("puts a level at the volume of a closed tank, cell by cell", () => {
		const g = surfaceWorld();
		g.setLevel(index(g, 0, 0), 8);
		assert.equal(g.volume, 8 * 16);
		assert.equal(wetCount(g), 8 * 16);
		assert.deepEqual(wetRows(g), [8, 9, 10, 11, 12, 13, 14, 15]);
		assert.equal(g.submerged(index(g, 5, 7)), 0);
		assert.equal(g.submerged(index(g, 5, 8)), 1);
	});

	it("gives a fractional level from a fractional volume", () => {
		const g = surfaceWorld();
		g.setLevel(index(g, 0, 0), 8);
		g.surfaces.place(bodyOf(g, 0, 0), 8 * 16 + 8);
		assert.ok(Math.abs(g.surfaces.level[bodyOf(g, 0, 0)] - 7.5) < 1e-12);
		assert.ok(Math.abs(g.submerged(index(g, 5, 7)) - 0.5) < 1e-12);
		assert.equal(g.submerged(index(g, 5, 6)), 0);
	});

	it("keeps the volume and the level of a still closed tank for 60 s", () => {
		const g = surfaceWorld(16, { gravity: true });
		g.setLevel(index(g, 0, 0), 6);
		const volume = g.volume, rows = wetRows(g).join();
		run(g, 3600);
		assert.ok(Math.abs(g.volume - volume) < 1e-9, `volume ${volume} -> ${g.volume}`);
		assert.equal(wetRows(g).join(), rows);
		assert.ok(finite(g));
	});

	it("raises the level at the source rate and lowers it at the sink rate", () => {
		const up = surfaceWorld(16, { sinkSource: 6 });
		up.setLevel(index(up, 0, 0), 8);
		up.type[index(up, 3, 3)] = SOURCE;
		up.markSolid();
		run(up, 60);
		assert.ok(Math.abs(up.volume - (128 + 6)) < 1e-9, `volume ${up.volume}`);
		assert.ok(Math.abs(up.volumeIn - 6) < 1e-9 && up.volumeOut === 0);
		assert.ok(Math.abs(up.sourceCurrent - 6) < 1e-9 && up.sinkCurrent === 0);
		const down = surfaceWorld(16, { sinkSource: 6 });
		down.setLevel(index(down, 0, 0), 8);
		down.type[index(down, 3, 12)] = SINK;
		down.markSolid();
		run(down, 60);
		assert.ok(Math.abs(down.volume - (128 - 6)) < 1e-9, `volume ${down.volume}`);
		assert.ok(Math.abs(down.sinkCurrent - 6) < 1e-9 && down.sourceCurrent === 0);
	});

	it("keeps a body flat when its own source and sink balance", () => {
		const g = surfaceWorld(16, { sinkSource: 6 });
		g.setLevel(index(g, 0, 0), 8);
		g.type[index(g, 3, 3)] = SOURCE;
		g.type[index(g, 12, 12)] = SINK;
		g.markSolid();
		run(g, 60);
		assert.ok(Math.abs(g.volume - 128) < 1e-9, `volume ${g.volume}`);
		assert.ok(Math.abs(g.volumeIn - g.volumeOut) < 1e-9);
	});

	it("accepts only what fits in a full body", () => {
		const g = surfaceWorld(16, { sinkSource: 6 });
		g.type[index(g, 3, 3)] = SOURCE;
		g.markSolid();
		run(g, 10);
		assert.equal(g.volume, 256);
		assert.equal(g.volumeIn, 0);
		assert.equal(g.sourceCurrent, 0);
	});

	it("books volume exactly: start + in - out, drain over wet cells only", () => {
		const g = surfaceWorld(16, { sinkSource: 4, depletion: 0.5 });
		g.setLevel(index(g, 0, 0), 8);
		g.type[index(g, 3, 3)] = SOURCE;
		g.type[index(g, 12, 12)] = SINK;
		g.markSolid();
		const start = g.volume;
		g.step();
		let drainWet = 0;
		for (const i of cells(g)) if (g.wet[i]) drainWet += g.deplete[i];
		assert.ok(drainWet > 0 && g.deplete[index(g, 3, 3)] === 0);
		assert.ok(Math.abs(g.sinkCurrent - (4 + drainWet)) < 1e-6, `out ${g.sinkCurrent}`);
		run(g, 120);
		assert.ok(Math.abs(g.volume - (start + g.volumeIn - g.volumeOut)) < 1e-9, `balance ${g.volume}`);
	});

	it("splits a body with a wall through its water and keeps the volume", () => {
		const g = surfaceWorld();
		g.setLevel(index(g, 0, 0), 8);
		wall(g, 8, 0, 16);
		assert.ok(Math.abs(g.volume - 128) < 1e-9, `volume ${g.volume}`);
		const left = bodyOf(g, 2, 15), right = bodyOf(g, 12, 15);
		assert.notEqual(left, right);
		const levelLeft = g.surfaces.level[left], levelRight = g.surfaces.level[right];
		assert.ok(Math.abs(levelLeft - levelRight) < 1e-9, `levels ${levelLeft} ${levelRight}`);
		assert.ok(levelLeft < 8, "the remaining water rises");
	});

	it("equalises two bodies when the barrier between them is removed", () => {
		const g = surfaceWorld();
		wall(g, 8, 0, 16);
		g.setLevel(index(g, 2, 0), 8);
		g.setLevel(index(g, 12, 0), 16);
		assert.equal(g.surfaces.totalVolume(), 64);
		for (let y = 0; y < 16; y++) g.type[index(g, 8, y)] = 0;
		g.markSolid();
		assert.ok(Math.abs(g.volume - 64) < 1e-9);
		assert.ok(Math.abs(g.submerged(index(g, 2, 11))) < 1e-9 && g.submerged(index(g, 2, 12)) === 1);
		assert.ok(Math.abs(g.submerged(index(g, 12, 11))) < 1e-9 && g.submerged(index(g, 12, 12)) === 1);
	});

	it("keeps every non-solid cell wet with the surface off", () => {
		const g = world(16);
		wall(g, 8, 4, 12);
		for (const i of cells(g)) assert.equal(g.wet[i], g.solid[i] ? 0 : 1);
		assert.equal(g.volume, cells(g).filter((i) => !g.solid[i]).length);
	});

	it("paints cells above the level as air in every liquid view", () => {
		const g = surfaceWorld();
		g.setLevel(index(g, 0, 0), 8);
		const pixels = new Uint32Array(16 * 16), extent = { min: 0, max: 0 };
		for (const mode of ["pressure", "speed", "direction", "temperature", "friction", "ground"]) {
			paintField(mode, g, { lo: 0, hi: 1 }, pixels, extent);
			assert.equal(pixels[2 * 16 + 3], AIR_COLOR, `${mode} above the level`);
			assert.notEqual(pixels[12 * 16 + 3], AIR_COLOR, `${mode} under the level`);
		}
	});
});

describe("U-tube scene", () => {
	it("starts with a partial left level and an empty right chamber, then one level after the barrier opens", () => {
		const g = new Water(64, { ...DEFAULTS });
		loadScene(g, "utube");
		assert.equal(g.par.surface, "fill");
		assert.equal(g.par.fricRate, 0.05, "dam starts below the wall threshold, seeping");
		const left = index(g, 16, 40), right = index(g, 48, 40);
		assert.ok(g.wet[index(g, 16, 30)] && !g.wet[index(g, 16, 20)], "left level at row 22");
		assert.equal(g.submerged(right), 0);
		const before = g.volume;
		run(g, 120);
		assert.ok(Math.abs(g.volume - before) < 1e-3, `volume ${before} -> ${g.volume}`);
		for (let y = 0; y < 64; y++) g.fric[index(g, 32, y)] = 0;
		g.markSolid();
		assert.equal(g.fluid[left], g.fluid[right]);
		assert.ok(Math.abs(g.volume - before) < 1e-3);
		assert.ok(finite(g));
	});

	it("places both chamber levels when the load's friction rate opens the dam", () => {
		// Regression: Rate=0 (or the 0.05 start) merges the chambers into one cavity, and the right
		// chamber's empty level used to empty the left one's water on resolution change.
		for (const userPar of [{ fricRate: 0 }, { fricOn: false }]) {
			const g = new Water(64, { ...DEFAULTS });
			loadScene(g, "utube", undefined, userPar);
			assert.equal(g.volume, 1271, `volume with ${JSON.stringify(userPar)}`);
			assert.ok(g.wet[index(g, 16, 30)], "left chamber holds its water");
			assert.equal(g.submerged(index(g, 48, 40)), 0, "right chamber starts empty");
			run(g, 600);
			assert.ok(g.fillSurface.fill[index(g, 48, 60)] > 0, "water crosses the open dam");
			assert.ok(finite(g));
		}
	});
});

describe("Tank scene (0.6.3 water components)", () => {
	it("starts with separate chambers below a half-height divider, then overflows from source chamber to sink chamber", () => {
		const g = new Water(16, { ...DEFAULTS });
		loadScene(g, "tank");
		assert.equal(g.par.surface, "level");
		const left = index(g, 4, 14), right = index(g, 12, 14);
		assert.ok(g.wet[left], "left chamber starts with water");
		assert.equal(g.wet[right], 0, "right chamber starts empty");
		assert.equal(g.submerged(index(g, 4, 5)), 0, "left level starts below divider top");
		const startVol = g.volume;
		// Before overflow: source adds water to left chamber while right remains dry.
		run(g, 30);
		assert.ok(g.volume > startVol, "volume rises from source");
		assert.equal(g.wet[right], 0, "right chamber still dry before overflow");
		assert.equal(g.volumeOut, 0, "sink has not drained before overflow");
		// Run until the source chamber fills to the divider top (row 8) and spills into the right chamber,
		// then the pool rises until it reaches the sink (rows 12+) and the sink drains.
		run(g, 400);
		assert.ok(g.wet[right], "water overflows into the sink chamber");
		assert.ok(g.volumeOut > 0, "sink drains after overflow");
		assert.ok(Math.abs(g.volume - (startVol + g.volumeIn - g.volumeOut)) < 1e-6, `volume balance ${g.volume}`);
		assert.ok(finite(g));
	});

	it("shares one level across the divider once the crest is topped", () => {
		const g = world(16, { surface: true, depletion: 0, sinkSource: 6 });
		for (let y = 8; y < 16; y++) g.type[index(g, 8, y)] = SOLID;
		g.markSolid();
		g.type[index(g, 4, 12)] = SOURCE;
		g.setLevel(index(g, 4, 12), 9);
		const start = g.volume;
		run(g, 60);
		assert.equal(g.surfaces.bodies, 1, "single body fills the left chamber to the brim");
		run(g, 1000);
		assert.equal(g.surfaces.bodies, 1, "one shared body once both chambers sit at the crest");
		assert.ok(g.surfaces.level[1] < 8, `shared level below the divider top, got ${g.surfaces.level[1]}`);
		assert.ok(g.wet[index(g, 14, 9)] && g.wet[index(g, 1, 9)], "both chambers wet at the shared level");
		assert.equal(g.volumeOut, 0, "no sink drains in this scene");
		assert.ok(Math.abs(g.volume - (start + g.volumeIn - g.volumeOut)) < 1e-9, `balance ${g.volume}`);
		assert.ok(finite(g));
	});
});

describe("Overflow heat (surface relabel hand-over)", () => {
	const share = (g, i) => g.surfaces.fraction(i, Math.floor(i / g.W) - 1);
	const heat = (g) => cells(g).reduce((sum, i) => sum + g.T[i] * (g.wet[i] ? share(g, i) : 0), 0);
	const sinkCells = (g) => cells(g).filter((i) => i % g.W - 1 >= g.N / 2 && g.wet[i]);
	// Left chamber filled to the crest, then temperature set per row, then a volume just past the crest.
	const spilled = (rowT) => {
		const g = new Water(16, { ...DEFAULTS });
		loadScene(g, "tank");
		const left = index(g, 4, 14);
		g.setLevel(left, 8);
		for (let y = 0; y < g.N; y++) {
			for (let x = 0; x < g.N / 2; x++) g.T[index(g, x, y)] = rowT(y);
			for (let x = g.N / 2; x < g.N; x++) g.T[index(g, x, y)] = T0;
		}
		const b = g.surfaces.body[left], before = g.surfaces.volume[b];
		g.surfaces.place(b, before + 0.5);
		return { g, before };
	};

	it("keeps uniform hot water hot when it spills into the sink chamber", () => {
		const { g, before } = spilled(() => 400);
		assert.ok(sinkCells(g).length > 0, "water spilled into the sink chamber");
		const volume = g.surfaces.totalVolume();
		assert.ok(Math.abs(volume - (before + 0.5)) < 1e-9, `volume ${volume}`);
		// The relabel transfers heat; it adds none. The spilled 0.5 arrives at 400 and the donor loses it.
		assert.ok(Math.abs(heat(g) - 400 * before) < 1e-3 * before, `heat ${heat(g)} vs 400 * before ${400 * before}`);
		for (const i of sinkCells(g)) assert.ok(Math.abs(g.T[i] - 400) < 1e-9, `sink cell carries the overflow temperature, got ${g.T[i]}`);
	});

	it("carries the surface layer of the source chamber over the crest, not the chamber mean", () => {
		const { g } = spilled((y) => 300 + 10 * y);
		const sink = sinkCells(g);
		assert.ok(sink.length > 0, "water spilled into the sink chamber");
		const surface = 300 + 10 * 8;
		for (const i of sink) assert.ok(Math.abs(g.T[i] - surface) < 1e-9, `sink cell at the crest surface ${surface}, got ${g.T[i]}`);
	});
	it("carries the crest cells' temperature over, not the whole top row mean", () => {
		const g = new Water(16, { ...DEFAULTS });
		loadScene(g, "tank");
		const left = index(g, 4, 14);
		g.setLevel(left, 8);
		for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N / 2; x++) g.T[index(g, x, y)] = 400;
		for (let x = 0; x < g.N / 2; x++) g.T[index(g, x, 8)] = 300 + 10 * x;
		const b = g.surfaces.body[left], before = g.surfaces.volume[b];
		g.surfaces.place(b, before + 0.5);
		const sink = sinkCells(g);
		assert.ok(sink.length > 0, "water spilled into the sink chamber");
		// Crest cell is x=7 in the top row (divider at x=8): 370, while the top row mean is 340.
		for (const i of sink) assert.ok(Math.abs(g.T[i] - 370) < 1e-9, `sink cell at the crest temperature 370, got ${g.T[i]}`);
	});

});

describe("fractional fill surface (0.6.1)", () => {
	const fillWorld = (N = 16, par = {}) => world(N, { surface: "fill", gravity: true, depletion: 0, ...par });
	const fillSum = (g) => {
		let sum = 0, lo = Infinity, hi = -Infinity;
		for (const i of cells(g)) {
			if (g.solid[i]) continue;
			const f = g.fillSurface.fill[i];
			sum += f;
			lo = Math.min(lo, f);
			hi = Math.max(hi, f);
		}
		return { sum, lo, hi };
	};
	const colSum = (g, x) => {
		let sum = 0;
		for (let y = 0; y < g.N; y++) { const i = index(g, x, y); if (!g.solid[i]) sum += g.fillSurface.fill[i]; }
		return sum;
	};

	it("keeps a still closed tank's volume and bounds for 60 s", () => {
		const g = fillWorld();
		g.setLevel(index(g, 0, 0), 6);
		run(g, 3600);
		const { sum, lo, hi } = fillSum(g);
		assert.ok(Math.abs(sum - 160) < 0.16, `volume drift ${sum}`);
		assert.ok(lo >= -1e-3 && hi <= 1 + 1e-3, `fill range ${lo}..${hi}`);
		assert.ok(g.sMax < 0.05, `still surface moves at ${g.sMax}`);
		assert.ok(Math.abs(colSum(g, 5) - 10) < 0.16, `column holds its 10 cells: ${colSum(g, 5)}`);
		assert.ok(g.fillSurface.fill[index(g, 5, 6)] > 0.75, "row below the level is mostly full");
		assert.ok(g.fillSurface.fill[index(g, 5, 5)] < 0.5, "row above the level is at most residue");
		// A supported surface film is the body's pressure boundary: no cell may be treated as free-falling,
		// or the unscaled velocity pumps the surface (findings: free surface).
		assert.equal(total(g, g.fillSurface.detached), 0, "still surface is supported, not in flight");
		assert.ok(finite(g));
	});

	it("falls a detached drop to the surface instead of leaving it hanging in the air", () => {
		const g = fillWorld(32, { gForce: 2 });
		g.setLevel(index(g, 0, 0), 20);
		const drop = index(g, 16, 4), volume = fillSum(g).sum + 1;
		g.fillSurface.fill[drop] = 1;
		g.fillSurface.labelsDirty = true;
		let merged = -1;
		for (let k = 1; k <= 600 && merged < 0; k++) {
			g.step();
			merged = 1;
			for (let y = 4; y <= 17; y++) if (g.fillSurface.wet[index(g, 16, y)]) merged = -1;
		}
		// 17 rows of air. Before the fall speed existed the drop crawled at ~1.7 cells/s and needed
		// 587 ticks; at FALL_SPEED it takes 299.
		assert.ok(merged > 0 && merged < 400, `drop reached the surface after ${merged} ticks`);
		assert.ok(Math.abs(fillSum(g).sum - volume) < 1e-3, `volume ${fillSum(g).sum} vs ${volume}`);
		assert.ok(finite(g));
	});

	it("paints partial cells blended with air, full cells at full colour", () => {
		const g = fillWorld();
		g.setLevel(index(g, 0, 0), 7.5);
		const pixels = new Uint32Array(16 * 16), extent = { min: 0, max: 0 };
		paintField("temperature", g, { lo: 299, hi: 301 }, pixels, extent);
		assert.equal(pixels[6 * 16 + 3], AIR_COLOR, "dry row is air");
		assert.notEqual(pixels[7 * 16 + 3], AIR_COLOR, "half-full row is not air");
		assert.notEqual(pixels[7 * 16 + 3], pixels[8 * 16 + 3], "half-full row blends toward air");
	});

	it("paints a thin surface cell with the bulk velocity beneath, not its own faces", () => {
		const g = fillWorld();
		g.setLevel(index(g, 0, 0), 6);
		run(g, 60);
		const i = index(g, 5, 5), thin = g.fillSurface.fill[i];
		assert.ok(thin > 1e-3 && thin <= 0.5, `surface residue row is thin: ${thin}`);
		const seen = { min: 0, max: 0 };
		const wildSpeed = new Uint32Array(16 * 16), calmSpeed = new Uint32Array(16 * 16);
		const wildDir = new Uint32Array(16 * 16), calmDir = new Uint32Array(16 * 16);
		g.u[i - 1] = g.u[i] = g.v[i - g.W] = 50;
		paintField("speed", g, { lo: 0, hi: 1 }, wildSpeed, seen);
		paintField("direction", g, { lo: 0, hi: 1 }, wildDir, seen);
		g.u[i - 1] = g.u[i] = g.v[i - g.W] = 0;
		paintField("speed", g, { lo: 0, hi: 1 }, calmSpeed, seen);
		paintField("direction", g, { lo: 0, hi: 1 }, calmDir, seen);
		assert.equal(wildSpeed[5 * 16 + 5], calmSpeed[5 * 16 + 5], "speed paint ignores the thin cell's own faces");
		assert.equal(wildDir[5 * 16 + 5], calmDir[5 * 16 + 5], "direction paint ignores the thin cell's own faces");
	});

	it("solves a sealed fully wet body without gaining volume", () => {
		const g = fillWorld();
		run(g, 600);
		assert.ok(Math.abs(fillSum(g).sum - 256) < 0.256, `volume ${fillSum(g).sum}`);
		assert.ok(g.sMax < 0.05, `sMax ${g.sMax}`);
		assert.ok(finite(g));
	});

	it("raises the level at the accepted source rate and lowers it at the sink rate", () => {
		const up = fillWorld(16, { sinkSource: 6 });
		up.setLevel(index(up, 0, 0), 8);
		up.type[index(up, 3, 12)] = SOURCE;
		up.markSolid();
		run(up, 60);
		const before = fillSum(up).sum;
		run(up, 60);
		assert.ok(Math.abs(fillSum(up).sum - before - 6) < 0.05, `source gain ${fillSum(up).sum - before}`);
		assert.ok(Math.abs(up.sourceCurrent - 6) < 1e-9, `sourceCurrent ${up.sourceCurrent}`);
		const down = fillWorld(16, { sinkSource: 6 });
		down.setLevel(index(down, 0, 0), 8);
		down.type[index(down, 3, 12)] = SINK;
		down.markSolid();
		run(down, 60);
		assert.ok(Math.abs(fillSum(down).sum - 122) < 1e-3, `sink volume ${fillSum(down).sum}`);
		assert.ok(Math.abs(down.sinkCurrent - 6) < 1e-9, `sinkCurrent ${down.sinkCurrent}`);
	});

	it("equalises the U-tube through the channel, not instantly", () => {
		const g = new Water(64, { ...DEFAULTS });
		loadScene(g, "utube");
		g.par.fricRate = 1; // close the seeping dam so the opening below is the only path
		g.markSolid();
		assert.equal(colSum(g, 48), 0, "right chamber starts empty");
		run(g, 120);
		const volume = fillSum(g).sum;
		for (let y = 0; y < 64; y++) g.fric[index(g, 32, y)] = 0;
		g.markSolid();
		assert.equal(g.submerged(index(g, 48, 60)), 0, "right chamber still dry the tick the barrier opens");
		run(g, 60);
		assert.ok(colSum(g, 48) < 1, `right column after 1 s: ${colSum(g, 48)}`);
		let equalised = false;
		for (let t = 0; t < 3600 && !equalised; t++) {
			g.step();
			equalised = Math.abs(colSum(g, 48) - colSum(g, 16)) <= 2;
		}
		assert.ok(equalised, "fill-weighted levels meet within 2 cells");
		run(g, 900);
		// The falling left surface sheds a thin film; donor-weighted transport alone left it
		// hanging in the air for tens of seconds. What remains may sit on the surface layer
		// (one row above bulk) but not float above it.
		const fill = g.fillSurface.fill;
		let airborne = 0;
		for (let x = 0; x < 64; x++) {
			let top = 64;
			for (let y = 0; y < 64; y++) {
				const i = index(g, x, y);
				if (!g.solid[i] && fill[i] > 0.5) { top = y; break; }
			}
			for (let y = 0; y < top - 1; y++) {
				const i = index(g, x, y);
				if (!g.solid[i] && fill[i] > 1e-3 && fill[i] <= 0.5) airborne += fill[i];
			}
		}
		assert.ok(airborne < 1, `thin film hanging in air: ${airborne.toFixed(2)} cells of water`);
		assert.ok(Math.abs(fillSum(g).sum - volume) < 0.5, `volume ${volume} -> ${fillSum(g).sum}`);
		assert.ok(finite(g));
	});

	it("meets the equalisation target: level difference under 20% ten seconds after the barrier opens", () => {
		const g = new Water(64, { ...DEFAULTS });
		loadScene(g, "utube");
		run(g, 120);
		const initial = Math.abs(colSum(g, 48) - colSum(g, 16));
		for (let y = 0; y < 64; y++) g.fric[index(g, 32, y)] = 0;
		g.markSolid();
		run(g, 600);
		const ratio = Math.abs(colSum(g, 48) - colSum(g, 16)) / initial;
		assert.ok(ratio < 0.2, `level difference after 10 s: ${(ratio * 100).toFixed(1)}%`);
		assert.ok(finite(g));
	});
});

describe("multigrid pressure", () => {
	it("leaves the divergence of a closed box below the 16-sweep Jacobi value", () => {
		const worst = (solver) => {
			const g = new Water(64, { ...DEFAULTS, pressure: solver });
			loadScene(g, "noise");
			g.par.pressure = solver; // the header applies the setting the same way
			let peak = 0;
			for (let k = 0; k < 120; k++) {
				g.step();
				if (k >= 60 && g.divMax > peak) peak = g.divMax;
			}
			return peak;
		};
		const jacobi = worst("jacobi"), mg = worst("multigrid");
		assert.ok(mg < jacobi * 0.5, `multigrid ${mg} vs jacobi ${jacobi}`);
	});

	it("keeps a still tank under multigrid for 3600 ticks with the volume flat and the speed unchanged", () => {
		const still = (solver) => {
			const g = world(16, { surface: true, depletion: 0, gravity: true, pressure: solver });
			g.setLevel(index(g, 0, 0), 6);
			const start = g.volume;
			run(g, 3600);
			return { g, start };
		};
		const jacobi = still("jacobi"), mg = still("multigrid");
		assert.ok(Math.abs(mg.g.volume - mg.start) < 1e-9, `volume ${mg.start} -> ${mg.g.volume}`);
		assert.ok(mg.g.volume === jacobi.g.volume, `level volume ${mg.g.volume} vs ${jacobi.g.volume}`);
		assert.ok(mg.g.sMax <= Math.max(jacobi.g.sMax * 1.5, 2e-3), `speed ${mg.g.sMax} vs ${jacobi.g.sMax}`);
		assert.ok(finite(mg.g));
	});
});

describe("free-surface paint (0.8.0)", () => {
	const fakeGrid = () => {
		const N = 8, W = N + 2, size = W * W;
		const fa = new Float32Array(size), bulk = new Uint8Array(size), wet = new Uint8Array(size), solid = new Uint8Array(size), detached = new Uint8Array(size);
		const at = (x, y) => (y + 1) * W + x + 1;
		const fill = (x, y0, y1, f) => { for (let y = y0; y <= y1; y++) { fa[at(x, y)] = f; wet[at(x, y)] = 1; bulk[at(x, y)] = f > 0.5 ? 1 : 0; } };
		fill(0, 4, 7, 1); fill(1, 4, 7, 1); fill(2, 6, 7, 1); // a step down toward the right
		fa[at(4, 2)] = 1; wet[at(4, 2)] = 1; bulk[at(4, 2)] = 1; detached[at(4, 2)] = 1; // a droplet above an empty column
		fa[at(5, 5)] = 0.3; wet[at(5, 5)] = 1; // a film with no bulk below
		for (let y = 0; y < N; y++) for (const x of [6]) { solid[at(x, y)] = 1; } // a full-height wall column
		fill(7, 2, 7, 1); // drawn next to the wall
		return { N, W, solid, fillSurface: { fill: fa, bulk, wet, detached } };
	};

	it("gives an empty column no water, excludes droplets from the line, and flattens taps across a wall", () => {
		const wv = new WaterView(8).surface(fakeGrid());
		const raw = Array.from(wv.raw.slice(0, 8));
		for (const [k, expected] of [4, 4, 6, 8, 8, 5.7, 8, 2].entries())
			assert.ok(Math.abs(raw[k] - expected) < 1e-6, `raw[${k}] = ${raw[k]}, expected ${expected}`);
		assert.equal(wv.h[3], 8, "a column with no water is air top to bottom");
		assert.equal(wv.h[4], 8, "a detached droplet does not lower the line");
		assert.ok(Math.abs(wv.h[1] - 4.4) < 1e-6, `wet tap pulls: ${wv.h[1]}`);
		assert.ok(Math.abs(wv.h[2] - 28 / 6) < 1e-6, `empty tap contributes no weight: ${wv.h[2]}`);
		assert.equal(wv.h[7], 2, "a tap across a full-height wall repeats this column");
		assert.equal(wv.h[6], 8, "an empty wall column is air");
	});

	it("paints dry columns air, full body below the smoothed line, and a slope on the crossing row", () => {
		const wv = new WaterView(8);
		wv.h.set([4, 4.4, 4.667, 8, 8, 5.3, 8, 2]);
		const color = 0xff112233;
		assert.equal(wv.surfacePixel(color, 0, 7, 3), AIR_COLOR, "empty column stays air below the grid");
		assert.equal(wv.surfacePixel(color, 0, 2, 0), AIR_COLOR, "dry row is air");
		assert.equal(wv.surfacePixel(color, 1, 5, 0), color, "body below the line is full colour");
		const crossing = wv.surfacePixel(color, 1, 4, 2);
		assert.notEqual(crossing, color);
		assert.notEqual(crossing, AIR_COLOR, "the crossing row blends");
		const film = wv.surfacePixel(color, 0.3, 4, 5);
		assert.notEqual(film, AIR_COLOR, "a film above the line stays faint but visible");
	});

	it("draws a detached cell as a droplet instead of paint it leaves alone", () => {
		const g = world(16, { surface: "fill", depletion: 0, gravity: true });
		g.setLevel(index(g, 0, 0), 10);
		const drop = index(g, 8, 2);
		g.fillSurface.fill[drop] = 0.5;
		g.fillSurface.wet[drop] = 1;
		g.fillSurface.labelsDirty = true;
		const extent = { min: 0, max: 0 }, pixels = new Uint32Array(16 * 16);
		paintField("temperature", g, { lo: 299, hi: 301 }, pixels, extent);
		const plain = pixels[2 * 16 + 8];
		g.fillSurface.detached[drop] = 1;
		paintField("temperature", g, { lo: 299, hi: 301 }, pixels, extent);
		assert.notEqual(pixels[2 * 16 + 8], plain, "the spray pass repaints the droplet cell");
		assert.equal(g.waterView.dropCount, 0, "the spray pass consumes the droplet list");
		assert.ok(finite(g));
	});
});
