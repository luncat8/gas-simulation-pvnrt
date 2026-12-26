// owns: automated checks of gravity and buoyancy in the gas solver
// edit for: hydrostatic balance, convection through friction, hot and cold blobs

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../experiments/load.js");

const { Gas, R, T0, TICK, DEFAULTS, loadScene, BUOYANCY, VERTICAL_FRICTION } = load("root");

const index = (g, x, y) => (y + 1) * g.W + x + 1;
const cells = (g) => {
	const all = [];
	for (let y = 0; y < g.N; y++) for (let x = 0; x < g.N; x++) all.push(index(g, x, y));
	return all;
};
const run = (g, seconds) => { for (let k = 0; k < Math.round(seconds / TICK); k++) g.step(); };
const mean = (g, a, where) => where.reduce((s, i) => s + a[i], 0) / where.length;
const rows = (g, lo, hi) => cells(g).filter((i) => { const y = Math.floor(i / g.W) - 1; return y >= lo && y <= hi; });
const finite = (g) => [g.n, g.U, g.T, g.u, g.v].every((a) => a.every(Number.isFinite));
const massError = (g) => Math.abs(g.mass - (g.mass0 + g.massIn - g.massOut)) / Math.max(g.mass0, g.massIn);

function box(par = {}) {
	return new Gas(64, { ...DEFAULTS, depletion: 0, conduct: 0, soak: 0, ...par });
}

// Ratio of the band means 9 cells inside the walls against the isothermal column of the same span.
function stratify(g) {
	const top = mean(g, g.p, rows(g, 2, 6)), bottom = mean(g, g.p, rows(g, g.N - 7, g.N - 3));
	const height = (R * T0) / (((BUOYANCY * 64) / g.N) * (g.par.gForce ?? 1));
	return { ratio: bottom / top, expected: Math.exp((g.N - 9) / height) };
}

// Constant-pressure blob: half the density at double temperature, or the reverse. p is untouched, so
// with gravity off nothing moves at all and the control shift is exactly zero.
function blob(g, x, y, radius, hot) {
	for (const i of cells(g)) {
		const cx = (i % g.W) - 0.5, cy = Math.floor(i / g.W) - 0.5;
		if ((cx - x) ** 2 + (cy - y) ** 2 < radius ** 2) {
			g.T[i] = hot ? 600 : 150;
			g.n[i] *= hot ? 0.5 : 2;
			g.U[i] = g.n[i] * g.T[i];
			g.p[i] = R * g.U[i];
		}
	}
}

// First moment of the heat above T0: where the thermal anomaly sits, in cells from the top. The
// background settles isothermally, so only the anomaly contributes and the shift is the blob's travel.
function heatCentre(g) {
	let num = 0, den = 0;
	for (const i of cells(g)) {
		const y = Math.floor(i / g.W) - 0.5, e = g.n[i] * (g.T[i] - T0);
		num += e * y;
		den += e;
	}
	return num / den;
}

function blobShift(momentum, gravity, hot, seconds, extra = {}, settle = 8) {
	const g = box({ gravity, momentum, ...extra });
	g.fric.fill(VERTICAL_FRICTION);
	run(g, settle);
	blob(g, 32, 40, 12, hot);
	const before = heatCentre(g);
	run(g, seconds);
	return heatCentre(g) - before;
}

describe("hydrostatic balance", () => {
	for (const [momentum, seconds, digits, speed, mass] of [[true, 30, 0.01, 0.02, 1e-6], [false, 80, 0.02, 0.05, 1e-4]]) {
		it(`settles a closed box to the pressure of an isothermal column, momentum ${momentum}`, () => {
			const g = box({ gravity: true, momentum });
			run(g, seconds);
			const { ratio, expected } = stratify(g);
			assert.ok(Math.abs(ratio / expected - 1) < digits, `ratio ${ratio} vs ${expected}`);
			assert.ok(g.sMax < speed, `sMax ${g.sMax}`);
			assert.ok(g.tMax - g.tMin < 0.5, `temperature spread ${g.tMax - g.tMin}`);
			// Real fluxes keep float32 rounding the settled state: the drift stays at a few ppm and
			// does not grow (4e-6 at 80 s and at 160 s alike), a leak would.
			assert.ok(massError(g) < mass, `mass error ${massError(g)}`);
		});
	}

	it("rests in the same state for both passes, so a momentum switch does not jolt it", () => {
		const g = box({ gravity: true });
		run(g, 30);
		const n = [...g.n], U = [...g.U];
		g.par.momentum = false;
		run(g, 5);
		assert.ok(g.sMax < 0.1, `seep sMax ${g.sMax}`);
		g.par.momentum = true;
		run(g, 5);
		assert.ok(g.sMax < 0.1, `velocity sMax ${g.sMax}`);
		assert.ok(massError(g) < 1e-4, `mass error ${massError(g)}`);
		assert.ok(Math.abs(g.mass / g.mass0 - 1) < 1e-4);
		for (const i of cells(g)) {
			assert.ok(Math.abs(g.n[i] - n[i]) < 0.05 * n[i], `density drifted at ${i}`);
			assert.ok(Math.abs(g.U[i] - U[i]) < 0.05 * U[i], `heat drifted at ${i}`);
		}
	});
});

describe("buoyant blobs", () => {
	for (const momentum of [true, false]) {
		const seconds = momentum ? 5 : 90, margin = momentum ? 5 : 1.5;
		it(`carries hot gas up and cold gas down through friction 1 against the controls, momentum ${momentum}`, () => {
			const hot = blobShift(momentum, true, true, seconds), cold = blobShift(momentum, true, false, seconds);
			const hotStill = blobShift(momentum, false, true, seconds), coldStill = blobShift(momentum, false, false, seconds);
			assert.ok(hot < -margin, `hot shift ${hot}`);
			assert.ok(cold > margin, `cold shift ${cold}`);
			assert.ok(Math.abs(hotStill) < 1e-6, `hot control ${hotStill}`);
			assert.ok(Math.abs(coldStill) < 1e-6, `cold control ${coldStill}`);
		});
	}
});

describe("gForce and buoyancy controls", () => {
	it("disables gravity and buoyancy when gForce is 0", () => {
		const hot = blobShift(true, true, true, 5, { gForce: 0, buoyancy: 4 });
		assert.ok(Math.abs(hot) < 1e-6, `hot shift with gForce 0: ${hot}`);
	});

	it("keeps hydrostatic pressure and cancels thermal buoyancy when buoyancy is 0", () => {
		for (const momentum of [true, false]) {
			const settle = momentum ? 30 : 80, seconds = momentum ? 5 : 20;
			const hot = blobShift(momentum, true, true, seconds, { buoyancy: 0 }, settle);
			const cold = blobShift(momentum, true, false, seconds, { buoyancy: 0 }, settle);
			assert.ok(Math.abs(hot) < 0.5, `hot shift buoyancy=0 momentum=${momentum}: ${hot}`);
			assert.ok(Math.abs(cold) < 0.5, `cold shift buoyancy=0 momentum=${momentum}: ${cold}`);
		}
		const g = box({ gravity: true, buoyancy: 0 });
		run(g, 30);
		const { ratio, expected } = stratify(g);
		assert.ok(Math.abs(ratio / expected - 1) < 0.01, `ratio ${ratio} vs ${expected}`);
	});

	it("drives stronger convection as buoyancy increases from 1 to 2", () => {
		const hot1 = blobShift(true, true, true, 3, { buoyancy: 1 });
		const hot2 = blobShift(true, true, true, 3, { buoyancy: 2 });
		assert.ok(hot2 < hot1 - 1, `hot2 ${hot2} should rise faster than hot1 ${hot1}`);
	});

	it("defaults gas to gForce 1.5 and buoyancy 2", () => {
		assert.equal(DEFAULTS.gForce, 1.5);
		assert.equal(DEFAULTS.buoyancy, 2);
	});
});

describe("vertical scene", () => {
	it("keeps turning through its flat friction, the floor band ending hotter than the ceiling band", () => {
		const g = new Gas(64, { ...DEFAULTS });
		loadScene(g, "vertical");
		assert.equal(g.par.gravity, true);
		assert.equal(g.par.depletion, 0);
		run(g, 20);
		assert.ok(g.sMax > 1, `sMax ${g.sMax}`);
		const floor = mean(g, g.T, rows(g, g.N - 8, g.N - 2)), ceiling = mean(g, g.T, rows(g, 1, 7));
		assert.ok(floor > ceiling + 15, `floor ${floor} ceiling ${ceiling}`);
	});

	it("does not keep moving without gravity", () => {
		const g = new Gas(64, { ...DEFAULTS });
		loadScene(g, "vertical");
		g.par.gravity = false;
		run(g, 20);
		assert.ok(g.sMax < 0.1, `sMax ${g.sMax}`);
	});

	it("creeps and stays finite with momentum off", () => {
		const g = new Gas(64, { ...DEFAULTS, momentum: false });
		loadScene(g, "vertical");
		run(g, 20);
		const floor = mean(g, g.T, rows(g, g.N - 8, g.N - 2)), ceiling = mean(g, g.T, rows(g, 1, 7));
		assert.ok(floor > ceiling, `floor ${floor} ceiling ${ceiling}`);
		assert.ok(finite(g));
	});
});

describe("extreme settings with gravity", () => {
	const extremes = [
		{ srcP: 1e7, srcT: 1e6, depletion: 1, fricRate: 100, soak: 100 },
		{ momentum: false, srcP: 1e9, srcT: 50 },
	];
	for (const par of extremes) {
		it(`stays finite and positive with ${JSON.stringify(par)}`, () => {
			const g = new Gas(64, { ...DEFAULTS, gravity: true });
			loadScene(g, "noise");
			Object.assign(g.par, par);
			for (let k = 0; k < 10; k++) {
				g.heatBrush(32, 32, 1e5);
				g.mapBrush(g.fric, 16, 16, -20);
			}
			run(g, 3);
			for (const i of cells(g)) {
				for (const a of [g.n, g.U, g.T, g.u, g.v]) assert.ok(Number.isFinite(a[i]));
				assert.ok(g.n[i] >= 0);
			}
			assert.ok(g.time > 0.1);
			assert.ok(massError(g) < 1e-4, `mass error ${massError(g)}`);
		});
	}
});
