// owns: automated checks of the solver on node:test
// edit for: solver invariants, conservation, shape, extreme settings, momentum off, maze

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../experiments/load.js");

const { Gas, MIN_FRICTION, R, SINK, SOURCE, T_MIN, TICK, DEFAULTS, loadScene, SCENES } = load("root");

const scenes = Object.keys(SCENES);
const cases = scenes.flatMap((id) => [true, false].map((momentum) => ({ id, momentum })));

const near = (actual, expected, digits = 2) => {
	const eps = Math.pow(10, -digits) / 2;
	assert.ok(Math.abs(actual - expected) < eps, `${actual} not close to ${expected} (digits=${digits})`);
};

function scene(id, momentum = true, N = 64) {
	const g = new Gas(N, { ...DEFAULTS, momentum });
	return { g, ...loadScene(g, id) };
}

function closedBox(momentum = true, N = 64) {
	return new Gas(N, { ...DEFAULTS, momentum, depletion: 0 });
}

function run(g, seconds) {
	for (let k = 0; k < Math.round(seconds / TICK); k++) g.step();
}

function cells(g) {
	const all = [];
	for (let y = 1; y <= g.N; y++) for (let x = 1; x <= g.N; x++) all.push(y * g.W + x);
	return all;
}

const total = (g, a, where = cells(g)) => where.reduce((s, i) => s + a[i], 0);

function massError(g) {
	return Math.abs(total(g, g.n) - (g.mass0 + g.massIn - g.massOut)) / Math.max(g.mass0, g.massIn);
}

function ripple(g, probes, ticks, settle = 0) {
	let before = probes.map((i) => R * g.U[i]), now = before, sum = 0, samples = 0;
	for (let k = 0; k < ticks; k++) {
		g.step();
		const next = probes.map((i) => R * g.U[i]);
		if (k > settle) {
			next.forEach((p, j) => (sum += Math.abs(now[j] - (before[j] + p) / 2) / now[j]));
			samples += probes.length;
		}
		before = now;
		now = next;
	}
	return sum / samples;
}

function hotBlob(g, x, y, radius, T) {
	for (const i of cells(g)) {
		const cx = (i % g.W) - 0.5, cy = Math.floor(i / g.W) - 0.5;
		if ((cx - x) ** 2 + (cy - y) ** 2 < radius ** 2) {
			g.T[i] = T;
			g.U[i] = g.n[i] * T;
		}
	}
}

describe("conservation", () => {
	for (const c of cases) {
		it(`accounts for every mole while the scene is edited: ${c.id} momentum=${c.momentum}`, () => {
			const { g } = scene(c.id, c.momentum);
			run(g, 5);
			for (let x = 20; x < 30; x++) {
				g.type[10 * g.W + x] = SOURCE;
				g.type[40 * g.W + x] = SINK;
			}
			g.heatBrush(32, 32, 500);
			run(g, 3);
			g.type.fill(0);
			run(g, 2);
			assert.ok(g.massIn > 0);
			assert.ok(massError(g) < 1e-6);
			near(g.mass, total(g, g.n), 3);
		});
	}

	for (const momentum of [true, false]) {
		it(`keeps mass and heat in a closed box while gas moves, momentum ${momentum}`, () => {
			const g = closedBox(momentum);
			hotBlob(g, 20, 40, 8, 1500);
			const n = total(g, g.n), U = total(g, g.U);
			run(g, 5);
			assert.ok(g.sMax > 0.1);
			const allowed = momentum ? 1e-6 : 1e-5;
			assert.ok(Math.abs(total(g, g.n) / n - 1) < allowed);
			assert.ok(Math.abs(total(g, g.U) / U - 1) < allowed);
		});
	}

	for (const depletion of [0.1, 0.5]) {
		it(`depletes by exp(-dt) at d = ${depletion} without changing the temperature`, () => {
			const g = new Gas(64, { ...DEFAULTS, depletion });
			const n = total(g, g.n);
			run(g, 4);
			near(total(g, g.n) / n / Math.exp(-depletion * g.time), 1, 4);
			near(g.tMin, 300, 2);
			near(g.tMax, 300, 2);
		});
	}
});

describe("shape", () => {
	for (const momentum of [true, false]) {
		it(`keeps a centred blob symmetric, also across the diagonal, momentum ${momentum}`, () => {
			const g = closedBox(momentum);
			hotBlob(g, 32, 32, 6, 900);
			for (const i of cells(g)) {
				const r = Math.hypot((i % g.W) - 32.5, Math.floor(i / g.W) - 32.5);
				g.fric[i] = 3 * Math.cos(r / 3);
				g.heat[i] = 20 * Math.sin(r / 4);
			}
			run(g, 2);
			const at = (x, y) => g.U[(y + 1) * g.W + x + 1];
			let worst = 0;
			for (let y = 0; y < g.N; y++)
				for (let x = 0; x < g.N; x++)
					worst = Math.max(worst, Math.abs(at(x, y) - at(63 - x, y)), Math.abs(at(x, y) - at(x, 63 - y)), Math.abs(at(x, y) - at(y, x)));
			assert.ok(Math.abs(at(32, 8) - at(32, 32)) > 0.1);
			assert.ok(worst / at(0, 0) < 1e-5);
		});
	}

	for (const c of cases) {
		it(`does not make the pressure flicker: ${c.id} momentum=${c.momentum}`, () => {
			const { g } = scene(c.id, c.momentum);
			const probes = cells(g).filter((i) => i % 5 === 0 && !g.type[i] && g.fric[i] < g.wall);
			assert.ok(ripple(g, probes, 600, 60) < 0.005);
		});
	}
});

describe("extreme settings", () => {
	const extremes = [
		{ srcP: 1e7, srcT: 1e6, depletion: 1, fricRate: 100, heatRate: 100 },
		{ srcP: 1e9, srcT: 50 },
		{ srcP: 0, srcT: 50, depletion: 0, fricRate: 0, heatRate: 3 },
		{ momentum: false, srcP: 1e7, srcT: 1e6, depletion: 1, fricRate: 100, heatRate: 100 },
		{ momentum: false, srcP: 1e9, srcT: 50 },
	];
	for (const par of extremes) {
		it(`stays finite and positive with ${JSON.stringify(par)}`, () => {
			const { g } = scene("noise");
			Object.assign(g.par, par);
			for (let k = 0; k < 10; k++) {
				g.heatBrush(32, 32, 1e5);
				g.mapBrush(g.fric, 16, 16, -20);
			}
			run(g, 3);
			for (const i of cells(g)) {
				for (const a of [g.n, g.U, g.T, g.u, g.v]) assert.ok(Number.isFinite(a[i]));
				assert.ok(g.n[i] >= 0);
				if (g.n[i] > 1e-5 && !g.type[i]) assert.ok(g.T[i] > T_MIN - 1);
			}
			assert.ok(g.time > 0.1);
			assert.ok(massError(g) < 1e-6);
		});
	}
});

describe("momentum off", () => {
	function step(momentum, friction = 0) {
		const g = closedBox(momentum);
		g.fric.fill(friction);
		for (const i of cells(g)) {
			if (i % g.W > g.N / 2) continue;
			g.n[i] *= 2;
			g.U[i] *= 2;
		}
		return g;
	}

	const lean = (g) => total(g, g.U, cells(g).filter((i) => i % g.W <= g.N / 2)) / total(g, g.U) - 0.5;

	it("evens pressure out without ever swinging past the balance", () => {
		const swings = (momentum) => {
			const g = step(momentum);
			let least = Infinity;
			for (let k = 0; k < 600; k++) {
				g.step();
				least = Math.min(least, lean(g));
			}
			return least;
		};
		assert.ok(swings(true) < -0.02);
		assert.ok(swings(false) > 0);
	});

	it("spreads pressure at the rate of the diffusion equation", () => {
		const g = closedBox(false);
		const wave = (i) => Math.cos((2 * Math.PI * ((i % g.W) - 0.5)) / g.N);
		const amplitude = () => cells(g).reduce((s, i) => s + g.U[i] * wave(i), 0);
		for (const i of cells(g)) {
			g.n[i] *= 1 + 0.02 * wave(i);
			g.U[i] = g.n[i] * 300;
		}
		run(g, 0.5);
		const before = amplitude();
		run(g, 2);
		const rate = Math.log(before / amplitude()) / 2 / ((2 * Math.PI) / g.N) ** 2;
		near(rate / ((R * 300) / 75), 1, 2);
	});

	it("flows slower the more friction there is, and faster where it is negative", () => {
		const left = [-3, 0, 5, 35].map((friction) => {
			const g = step(false, friction);
			run(g, 3);
			return lean(g);
		});
		assert.deepEqual(left, [...left].sort((a, b) => a - b));
		assert.ok(left[1] / left[0] > 1.1);
		assert.ok(left[3] / left[1] > 1.1);
	});

	it("does not flicker at the limit of each face, in very hot gas", () => {
		const g = new Gas(64, { ...DEFAULTS, momentum: false, srcT: 5000 });
		g.reset(101, 5000);
		g.type[32 * g.W + 32] = SOURCE;
		g.type[10 * g.W + 12] = SINK;
		assert.ok(ripple(g, cells(g).filter((i) => !g.type[i]), 60) < 0.001);
	});

	it("stays chosen when a scene is loaded, while other settings reset", () => {
		const { g } = scene("flat", false);
		g.par.srcP = 5;
		loadScene(g, "noise");
		assert.deepEqual(g.par, { ...DEFAULTS, momentum: false });
	});
});

describe("maze", () => {
	for (const momentum of [true, false]) {
		it(`lets no gas through its walls, momentum ${momentum}`, () => {
			const { g } = scene("maze", momentum);
			const walls = cells(g).filter((i) => g.fric[i] >= g.wall);
			const before = total(g, g.n, walls);
			run(g, 10);
			assert.ok(walls.length > 500);
			near(total(g, g.n, walls) / before / Math.exp(-g.par.depletion * g.time), 1, 4);
		});
	}

	for (const fricRate of [1, 3]) {
		it(`stays calm after the brush has opened a wall, at friction rate x${fricRate}`, () => {
			const { g } = scene("maze");
			g.par.fricRate = fricRate;
			run(g, 5);
			const wall = 56 * g.W + 33;
			assert.ok(g.fric[wall] >= g.wall);
			for (let k = 0; k < 60; k++) {
				g.mapBrush(g.fric, 32.5, 55.5, -4000 * TICK, MIN_FRICTION);
				g.step();
			}
			assert.ok(g.fric[wall] < g.wall);
			const nearCells = cells(g).filter((i) => Math.hypot((i % g.W) - 33, Math.floor(i / g.W) - 56) < 10 && g.fric[i] < g.wall);
			assert.ok(ripple(g, nearCells, 300) < 0.005);
		});
	}

	it("connects each source to its own sink only", () => {
		const { g, routes } = scene("maze");
		for (const { path, source, sink } of routes) {
			const reach = new Set([...source]);
			for (const i of reach)
				for (const j of [i - 1, i + 1, i - g.W, i + g.W]) {
					const x = j % g.W, y = Math.floor(j / g.W);
					if (x >= 1 && x <= g.N && y >= 1 && y <= g.N && g.fric[j] < g.wall) reach.add(j);
				}
			for (const i of [...path, ...sink]) assert.ok(reach.has(i));
			for (const other of routes.filter((r) => r.source !== source))
				for (const i of [...other.source, ...other.sink]) assert.ok(!reach.has(i));
		}
	});
});
