// owns: automated checks of heaters, blowers, shared faces and allocation
// edit for: power limits, energy, device order, momentum

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("vm");
const v8 = require("v8");
const { load } = require("../experiments/load.js");
const { house64 } = require("../experiments/house.js");

const { Gas, TICK, CV, SOLID, AIR, DEFAULTS } = load("root");

const index = (g, x, y) => (y + 1) * g.W + x + 1;
const ticks = (g, seconds) => { for (let k = 0; k < Math.round(seconds / TICK); k++) g.step(); };
const gas = (N = 17, par = {}) => new Gas(N, { ...DEFAULTS, depletion: 0, conduct: 0, soak: 0, ...par });
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} not close to ${b}`);

function speed(g, i) {
	const x = 0.5 * (g.u[i] + g.u[i - 1]), y = 0.5 * (g.v[i] + g.v[i - g.W]);
	return Math.sqrt(x * x + y * y);
}

describe("heaters", () => {
	for (const target of [250, 350]) for (const power of [0, 1, 100, 2000]) {
		it(`limits ${power} W without passing ${target} K and accounts for the energy`, () => {
			const g = gas(1), i = index(g, 0, 0), before = g.U[i];
			g.devices.rebuild([{ kind: "heater", cell: i, target, power }]);
			let top = 300, bottom = 300;
			for (let k = 0; k < 600; k++) {
				g.step();
				top = Math.max(top, g.T[i]);
				bottom = Math.min(bottom, g.T[i]);
			}
			if (target > 300) assert.ok(top <= target + 1e-4);
			else assert.ok(bottom >= target - 1e-4);
			near(g.devices.usedAt(i), Math.abs(g.U[i] - before) * CV, 1e-5);
			assert.ok(g.devices.usedAt(i) <= power * g.time + 1e-8);
			if (!power) assert.equal(g.T[i], 300);
		});
	}

	it("includes the hottest heater target in the substep limit", () => {
		const g = gas(8, { srcT: 100, airT: 100 });
		g.reset(101.3, 100);
		g.devices.rebuild([{ kind: "heater", cell: index(g, 4, 4), target: 1000, power: 0 }]);
		g.step();
		assert.ok(g.sub >= 2);
	});

	it("preserves counters when an existing device is edited and clears them on reset", () => {
		const g = gas(1), i = index(g, 0, 0);
		g.devices.rebuild([{ kind: "heater", cell: i, target: 350, power: 100 }]);
		ticks(g, 0.1);
		const used = g.devices.usedAt(i);
		g.devices.rebuild([{ kind: "heater", cell: i, target: 340, power: 50 }]);
		assert.equal(g.devices.usedAt(i), used);
		g.reset();
		assert.equal(g.devices.count, 0);
		assert.equal(g.devices.usedAt(i), 0);
	});
});

describe("blowers", () => {
	it("reaches the same speed and power in all four cardinal directions", () => {
		const results = [0, 90, 180, 270].map((angle) => {
			const g = gas(), i = index(g, 8, 8);
			g.devices.rebuild([{ kind: "blower", cell: i, angle, speed: 10, power: 100 }]);
			ticks(g, 1);
			return [speed(g, i), g.devices.usedAt(i) / g.time];
		});
		for (const [s, p] of results) {
			assert.ok(s > 8 && s <= 10.01, `speed ${s}`);
			assert.ok(p > 0 && p <= 100);
			assert.ok(Math.abs(s / results[0][0] - 1) < 0.01, `${s} vs ${results[0][0]}`);
			assert.ok(Math.abs(p / results[0][1] - 1) < 0.01, `${p} vs ${results[0][1]}`);
		}
	});

	it("is within 1% in steady power at 30 and 45 degrees", () => {
		const result = (angle) => {
			const g = gas(64), i = index(g, 32, 32);
			g.devices.rebuild([{ kind: "blower", cell: i, angle, speed: 10, power: 100 }]);
			ticks(g, 10);
			const before = g.devices.usedAt(i);
			ticks(g, 0.5);
			return [g.sMax, (g.devices.usedAt(i) - before) / 0.5];
		};
		const [s0, p0] = result(0);
		assert.ok(s0 >= 9.7 && s0 <= 10.01);
		assert.ok(p0 > 77 && p0 < 79);
		for (const angle of [30, 45]) {
			const [s, p] = result(angle);
			assert.ok(s >= 9.7 && s <= 10.01, `${angle}: ${s}`);
			assert.ok(Math.abs(p / p0 - 1) < 0.01, `${angle}: ${p} vs ${p0}`);
		}
	});

	it("uses exactly its limit at low power and stays below target", () => {
		const g = gas(), i = index(g, 8, 8);
		g.devices.rebuild([{ kind: "blower", cell: i, angle: 0, speed: 10, power: 1 }]);
		ticks(g, 1);
		assert.ok(speed(g, i) < 10);
		near(g.devices.usedAt(i), g.time, 1e-8);
	});

	it("stops a headwind before accelerating, and leaves a faster face alone", () => {
		const g = gas(), i = index(g, 8, 8);
		g.devices.rebuild([{ kind: "blower", cell: i, angle: 0, speed: 10, power: 1 }]);
		g.dt = TICK;
		g.u[i] = -5;
		g.u[i - 1] = 15;
		g.devices.blow();
		assert.ok(g.u[i] > -5 && g.u[i] < 0);
		assert.equal(g.u[i - 1], 15);
		assert.ok(g.devices.usedAt(i) > 0);
	});

	it("shares faces in a stable order and splits their energy by power", () => {
		const a = { kind: "blower", cell: 0, angle: 0, speed: 10, power: 100 };
		const b = { kind: "blower", cell: 0, angle: 0, speed: 10, power: 200 };
		const run = (reverse) => {
			const g = gas();
			a.cell = index(g, 7, 8);
			b.cell = index(g, 8, 8);
			g.devices.rebuild(reverse ? [b, a] : [a, b]);
			ticks(g, 2);
			return g;
		};
		const first = run(false), second = run(true);
		for (const key of ["n", "U", "u", "v"]) assert.deepEqual(first[key], second[key]);
		assert.equal(first.devices.usedAt(a.cell), second.devices.usedAt(a.cell));
		assert.equal(first.devices.usedAt(b.cell), second.devices.usedAt(b.cell));
		const split = gas();
		a.cell = index(split, 7, 8);
		b.cell = index(split, 8, 8);
		split.devices.rebuild([a, b]);
		split.dt = TICK;
		split.devices.blow();
		near(split.devices.usedAt(b.cell), 2 * split.devices.usedAt(a.cell), 1e-8);
	});

	it("does nothing with momentum off and does not push through walls", () => {
		const g = gas(17, { momentum: false }), i = index(g, 8, 8);
		g.devices.rebuild([{ kind: "blower", cell: i, angle: 0, speed: 10, power: 100 }]);
		ticks(g, 1);
		assert.equal(g.devices.usedAt(i), 0);
		assert.equal(speed(g, i), 0);
		const w = gas(), j = index(w, 8, 8);
		w.type[j + 1] = SOLID;
		w.markSolid();
		w.devices.rebuild([{ kind: "blower", cell: j, angle: 0, speed: 10, power: 100 }]);
		w.dt = TICK;
		w.devices.blow();
		assert.equal(w.u[j], 0);
		assert.ok(w.u[j - 1] > 0);
	});
});

describe("allocation", () => {
	it("steps all features without heap numbers", () => {
		v8.setFlagsFromString("--expose-gc");
		const gc = vm.runInNewContext("gc"), g = gas(64, { conduct: 3, airT: 270 });
		house64(g, SOLID, AIR);
		assert.equal(g.devices.heaters.length, 4);
		assert.equal(g.devices.blowers.length, 8);
		ticks(g, 2);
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
