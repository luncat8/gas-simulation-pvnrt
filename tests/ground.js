// owns: automated checks of ground, day and night, outdoor settings, held ground and roofs
// edit for: outdoor temperature, swing, slider ranges, roofs, ground heat

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("vm");
const v8 = require("v8");
const { load } = require("../experiments/load.js");

const { Gas, R, P0, T0, T_MIN, TICK, SOLID, AIR, GROUND, DEFAULTS } = load("root");

// Open ground is the same everywhere, so a few cells show what a large grid would.
const SMALL = 8;
const HOUSE = { sun: 20, cool: 30 };

const index = (g, x, y) => (y + 1) * g.W + x + 1;
const close = (a, b, eps, what = "") => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} not within ${eps} of ${b}`);

function world(par = {}, start = null, N = SMALL) {
	const g = new Gas(N, { ...DEFAULTS, depletion: 0, conduct: 3, sky: true, ...par });
	g.reset(P0, start ?? g.balance);
	return g;
}

function cells(g) {
	const all = [];
	for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) all.push(index(g, x, y));
	return all;
}

function run(g, seconds) {
	for (let k = 0; k < Math.round(seconds / TICK); k++) g.step();
}

/** Range, mean and hour of the maximum of one array in one cell over a day. */
function watch(g, name, i) {
	return { g, name, i, lo: Infinity, hi: -Infinity, sum: 0, hour: 0 };
}

function day(g, i = index(g, g.N >> 1, g.N >> 1)) {
	const air = watch(g, "T", i), ground = watch(g, "ground", i), ticks = Math.round(g.par.day / TICK);
	for (let k = 0; k < ticks; k++) {
		g.step();
		for (const w of [air, ground]) {
			const v = g[w.name][i];
			w.sum += v / ticks;
			w.lo = Math.min(w.lo, v);
			if (v > w.hi) {
				w.hi = v;
				w.hour = (g.phase * 24 + 6) % 24;
			}
		}
	}
	return { air, ground };
}

function days(g, count, i) {
	let last;
	for (let k = 0; k < count; k++) last = day(g, i);
	return last;
}

function room(g, x0, y0, x1, y1) {
	for (let y = y0; y <= y1; y++)
		for (let x = x0; x <= x1; x++) if (x === x0 || x === x1 || y === y0 || y === y1) g.type[index(g, x, y)] = SOLID;
}

function airRing(g) {
	for (const i of cells(g)) {
		const x = i % g.W, y = (i / g.W) | 0;
		if (x === 1 || x === g.N || y === 1 || y === g.N) g.type[i] = AIR;
	}
}

const state = (g) => [g.n, g.U, g.T, g.u, g.v, g.ground];

describe("day and night", () => {
	it("gains 20 K/day by day and loses 20 K/day by night at 300 K", () => {
		const g = world();
		let light = 0;
		for (const half of [0, 0.5]) {
			let sum = 0;
			for (let k = 0; k < 1000; k++) {
				g.phase = half + (k + 0.5) / 2000;
				sum += (g.daylight * g.par.day - g.par.cool) / 1000; // the loss at 300 K
			}
			close(sum, half ? -20 : 20, 0.2);
			light += sum;
		}
		close(light, 0, 0.2);
	});

	for (const par of [{}, { momentum: false }]) {
		it(`swings by 5 K around the balance, ground first, air two hours later ${JSON.stringify(par)}`, () => {
			const g = world(par), { air, ground } = days(g, 5);
			assert.equal(g.balance, 300);
			close(air.lo, 295, 0.6);
			close(air.hi, 305, 0.6);
			close(air.sum, 300, 0.5);
			close(ground.hour, 16, 0.5);
			close(air.hour, 18, 0.5);
		});
	}

	it("swings alike at any length of the day", () => {
		for (const length of [5, 10, 30, 120]) {
			const { ground } = days(world({ ...HOUSE, day: length }), length > 60 ? 2 : 4);
			assert.ok(ground.hi - ground.lo > 10 && ground.hi - ground.lo < 14, `${length} s: ${ground.hi - ground.lo}`);
		}
	});

	it("drifts back when ground and air start 10 K too warm", () => {
		const a = world(HOUSE), b = world(HOUSE, a.balance + 10);
		const after5 = days(b, 5).air.sum - days(a, 5).air.sum, after10 = days(b, 5).air.sum - days(a, 5).air.sum;
		assert.ok(after5 > 0 && after5 < 3, `${after5}`);
		assert.ok(after10 > 0 && after10 < 1, `${after10}`);
	});

	it("keeps the time of day when its length changes, and shows noon at the start", () => {
		const g = world();
		assert.equal(g.phase, 0.25);
		run(g, 3);
		const before = g.phase;
		g.par.day = 60;
		g.step();
		close(g.phase, before, 0.001);
	});
});

describe("outdoor settings", () => {
	// sun, cooling, outdoor, balance
	const rows = [
		[20, 20, 0, 300], [20, 30, 0, 271], [40, 30, 0, 322], [10, 30, 0, 228], [20, 10, 0, 357],
		[20, 60, 0, 228], [20, 30, 10, 300], [20, 30, -10, 228], [40, 60, 0, 271],
	];
	for (const [sun, cool, outdoor, balance] of rows) {
		it(`settles at ${balance} K with sun ${sun}, cooling ${cool}, outdoor ${outdoor}`, () => {
			const g = world({ sun, cool, outdoor }), { air } = days(g, 5);
			close(g.balance, balance, 0.6);
			close(air.sum, g.balance, 1);
			close((air.hi - air.lo) / 2 / (sun / 4), 1, 0.15);
		});
	}

	const moves = [
		[{ sun: 40 }, [278, 303, 315]], [{ sun: 10 }, [267, 254, 246]], [{ cool: 15 }, [275, 291, 302]],
		[{ cool: 60 }, [264, 244, 236]], [{ outdoor: 10 }, [275, 287, 294]], [{ outdoor: -10 }, [267, 254, 246]],
	];
	for (const [patch, means] of moves) {
		it(`follows ${JSON.stringify(patch)} over a few days`, () => {
			const g = world(HOUSE);
			days(g, 3);
			Object.assign(g.par, patch);
			const seen = [1, 2, 3, 4, 5].map(() => day(g).air.sum);
			[seen[0], seen[2], seen[4]].forEach((v, k) => close(v, means[k], 1, `day ${2 * k + 1}`));
		});
	}

	it("has no balance below the coldest gas", () => {
		assert.equal(world({ outdoor: -40 }, 300).balance, T_MIN);
	});
});

describe("roofs", () => {
	it("keeps a closed room steady, while the same room without a roof follows the outdoors", () => {
		const g = world(HOUSE, null, 24);
		airRing(g);
		room(g, 3, 6, 10, 17);
		room(g, 13, 6, 20, 17);
		g.cover(3, 6, 10, 17, true);
		const covered = index(g, 6, 12), yard = index(g, 16, 12), outside = index(g, 12, 3);
		const mean = () => cells(g).filter((i) => g.roof[i] && g.type[i] === 0).reduce((s, i, _, a) => s + g.T[i] / a.length, 0);
		const before = mean();
		run(g, 60);
		close(mean(), before, 0.1);
		for (let k = 0; k < 600; k++) {
			g.step();
			close(g.T[yard], g.T[outside], 0.1);
			close(g.T[covered], g.balance, 0.2);
		}
	});

	it("leaves everything below it untouched by sun, cooling, slider and time of day", () => {
		const covered = (par) => {
			const g = world(par, 280);
			g.roof.fill(1);
			g.ground.forEach((_, i) => (g.ground[i] = 250 + ((i * 37) % 60)));
			run(g, 5);
			return g;
		};
		const dark = covered({ sun: 0, cool: 10, outdoor: 0 });
		for (const par of [{ sun: 120, cool: 120, outdoor: 40 }, { sun: 20, cool: 10, outdoor: -40, day: 5 }])
			assert.deepEqual(state(covered(par)), state(dark));
	});

	for (const [momentum, sky] of [[true, true], [false, true], [true, false]]) {
		it(`keeps the heat in ground and air under a roof, momentum ${momentum}, day and night ${sky}`, () => {
			const g = world({ momentum, sky }, 270, 32), share = (GROUND * P0) / (R * T0);
			g.roof.fill(1);
			for (const i of cells(g)) g.ground[i] = 200 + ((i * 37) % 200);
			const heat = () => cells(g).reduce((s, i) => s + g.U[i] + share * g.ground[i], 0), before = heat();
			run(g, 60);
			close(heat() / before, 1, 1e-5);
		});
	}

	it("covers a rectangle from any corner, clamped to the grid, but never the outdoor air", () => {
		const g = world({}, 300, 16), inside = (x, y) => x >= 5 && x <= 8 && y >= 2 && y <= 9;
		airRing(g);
		for (const [ax, ay, bx, by] of [[5, 2, 8, 9], [8.9, 9.9, 5.1, 2.1], [5, 9, 8, 2]]) {
			g.roof.fill(0);
			g.cover(ax, ay, bx, by, true);
			for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) assert.equal(g.roof[index(g, x, y)], inside(x, y) ? 1 : 0);
		}
		g.cover(-50, -50, 99, 99, true);
		for (const i of cells(g)) assert.equal(g.roof[i], g.type[i] === AIR ? 0 : 1);
		g.cover(3, 3, 3, 3, false);
		assert.equal(g.roof[index(g, 3, 3)], 0);
		assert.equal(g.roof[index(g, 4, 3)], 1);
	});

	it("acts only while day and night are on, and without exchange changes nothing below it", () => {
		const g = world({ ...HOUSE, soak: 0 }, 290, 16), covered = index(g, 4, 4), open = index(g, 12, 12);
		g.cover(2, 2, 9, 9, true);
		run(g, 3);
		const before = g.ground[open];
		assert.equal(g.ground[covered], 290);
		assert.notEqual(before, 290);
		g.par.sky = false;
		run(g, 1);
		assert.equal(g.ground[open], before);
		g.par.sky = true;
		run(g, 1);
		assert.equal(g.ground[covered], 290);
		assert.notEqual(g.ground[open], before);
	});
});

describe("held ground", () => {
	const DARK = { sky: false };

	for (const [start, t] of [[300, 400], [300, 150]]) for (const density of [0.1, 1, 5])
		it(`draws gas from ${start} to ${t} K at density ${density}, never past it and without changing itself`, () => {
			const g = world({ ...DARK, soak: 3 }, start);
			for (const i of cells(g)) {
				g.n[i] *= density;
				g.U[i] *= density;
			}
			g.held.fill(1);
			g.ground.fill(t);
			let last = start;
			for (let k = 0; k < 600; k++) {
				g.step();
				const now = g.T[index(g, 4, 4)];
				assert.ok(Math.abs(t - now) <= Math.abs(t - last) + 1e-3 && (t - now) * (t - start) > -0.1, `${now}`);
				last = now;
			}
			close(last, t, 0.1);
			for (const i of cells(g)) assert.equal(g.ground[i], t);
		});

	it("ignores sun, sky and roofs", () => {
		const held = (par, roofed) => {
			const g = world(par, 280);
			g.held.fill(1);
			g.ground.forEach((_, i) => (g.ground[i] = 250 + ((i * 37) % 60)));
			if (roofed) g.roof.fill(1);
			run(g, 5);
			return state(g);
		};
		const plain = held({ sun: 0, cool: 10 });
		assert.deepEqual(held({ sun: 120, cool: 120, outdoor: 40 }), plain);
		assert.deepEqual(held({ sun: 120 }, true), plain);
	});

	it("is set and released by the brush only below it, never at the outdoor edge", () => {
		const g = world(DARK, 300, 16);
		airRing(g);
		g.holdBrush(3, 8, 400, true);
		for (const i of cells(g)) {
			const x = (i % g.W) - 0.5, y = ((i / g.W) | 0) - 0.5, inside = Math.hypot(x - 3, y - 8) < 5 && g.type[i] !== AIR;
			assert.equal(g.held[i], inside ? 1 : 0);
			assert.equal(g.ground[i], inside ? 400 : 300);
		}
		run(g, 1);
		const i = index(g, 3, 8);
		assert.equal(g.ground[i], 400);
		g.holdBrush(3, 8, 0, false);
		assert.ok(g.held.every((v) => v === 0));
		assert.equal(g.ground[i], 400);
		run(g, 1);
		assert.ok(g.ground[i] < 390);
	});

	it("does nothing at exchange 0", () => {
		const g = world({ ...DARK, soak: 0 }, 300);
		g.held.fill(1);
		g.ground.fill(500);
		run(g, 2);
		for (const i of cells(g)) close(g.T[i], 300, 1e-3);
	});
});

describe("outdoor air at the edge", () => {
	it("follows the open ground beside it at constant pressure", () => {
		const g = world(HOUSE, 270, 32), edge = index(g, 0, 16), middle = index(g, 16, 16);
		airRing(g);
		let worst = 0;
		for (let k = 0; k < 1800; k++) {
			g.step();
			worst = Math.max(worst, Math.abs(g.T[edge] - g.T[middle]));
		}
		assert.ok(worst < 0.05, `${worst}`);
		close(R * g.U[edge], P0, 1e-3);
		const mass = cells(g).reduce((s, i) => s + g.n[i], 0);
		assert.ok(Math.abs(mass / (g.mass0 + g.massIn - g.massOut) - 1) < 1e-6);
	});
});

describe("extremes", () => {
	const extremes = [];
	for (const momentum of [true, false]) for (const length of [5, 120]) for (const [sun, cool, outdoor] of [[120, 10, 40], [0, 120, -40], [120, 120, 0]])
		extremes.push({ momentum, day: length, sun, cool, outdoor });
	for (const par of extremes) {
		it(`stays finite and above ${T_MIN} K at ${JSON.stringify(par)}`, () => {
			const g = world(par, 300, 16);
			airRing(g);
			g.cover(8, 0, 15, 15, true);
			for (const i of cells(g)) {
				g.ground[i] = i % 2 ? 50 : 5000;
				g.held[i] = i % 3 ? 0 : 1;
				if (g.type[i]) continue;
				const scale = [0.001, 1, 10][i % 3];
				g.n[i] *= scale;
				g.U[i] *= scale;
			}
			run(g, 3);
			for (const i of cells(g)) {
				for (const a of state(g)) assert.ok(Number.isFinite(a[i]));
				assert.ok(g.ground[i] >= T_MIN && g.n[i] >= 0);
				if (g.n[i] > 1e-5) assert.ok(g.T[i] > T_MIN - 1, `${g.T[i]}`);
			}
		});
	}
});

describe("allocation", () => {
	it("steps day and night without heap numbers", () => {
		v8.setFlagsFromString("--expose-gc");
		const gc = vm.runInNewContext("gc"), g = world(HOUSE, 270, 64);
		airRing(g);
		run(g, 3);
		let least = Infinity;
		for (let k = 0; k < 8; k++) {
			gc();
			const before = process.memoryUsage().heapUsed;
			for (let n = 0; n < 100; n++) g.step();
			least = Math.min(least, process.memoryUsage().heapUsed - before);
		}
		assert.equal(Math.round(least / 100 / 16), 0);
	});
});
