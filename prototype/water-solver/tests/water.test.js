// owns: automated invariants of the water solver (conservation, dry cells, recirculation, symmetry, walls, stability)
// edit for: test thresholds, new invariants

const { test } = require("node:test");
const assert = require("node:assert");
const { Water, SOURCE, SOLID, WALL_FLOOR } = require("../src/water.js");

function par(over) {
	return Object.assign(
		{ momentum: true, fricOn: true, fricRate: 1, deplete: 0, conduct: 0.1, dye0: 300, head0: 1.0 },
		over || {}
	);
}
function make(N, over) { return new Water(N, par(over)); }

function totalW(w) {
	let s = 0;
	const { N, W } = w;
	for (let y = 1; y <= N; y++) for (let i = y * W + 1, e = i + N; i < e; i++) s += w.w[i];
	return s;
}
function minW(w) {
	let m = Infinity;
	const { N, W } = w;
	for (let y = 1; y <= N; y++) for (let i = y * W + 1, e = i + N; i < e; i++)
		if (!w.solid[i] && w.w[i] < m) m = w.w[i];
	return m;
}
function allFinite(w) {
	const { N, W } = w;
	for (let y = 1; y <= N; y++) for (let i = y * W + 1, e = i + N; i < e; i++)
		if (!Number.isFinite(w.w[i]) || !Number.isFinite(w.T[i])) return false;
	return true;
}

test("no source: depletion is inert, water is conserved", () => {
	const w = make(64, { deplete: 0.1 });
	const m0 = totalW(w);
	for (let k = 0; k < 600; k++) w.step();
	assert.ok(Math.abs(totalW(w) - m0) < 1e-6 * Math.max(1, m0), "mass drift without source");
});

test("with source: recirculation keeps total water", () => {
	const w = make(64);
	w.sourceBrush(32, 32, true);
	w.par.deplete = 0.05;
	const m0 = totalW(w);
	for (let k = 0; k < 600; k++) w.step();
	assert.ok(Math.abs(totalW(w) - m0) < 1e-3 * Math.max(1, m0), "mass drift with source");
	assert.ok(w.sourceCurrent > 0, "source carries a current");
});

test("source current equals sum of all cell depletions", () => {
	const w = make(64);
	w.sourceBrush(32, 32, true);
	w.par.deplete = 0.07;
	const orig = w.cells;
	let checks = 0;
	// Depletion is taken from the post-flux water of each cell, inside cells(); check every call.
	w.cells = function () {
		const { N, W, w: h, fx, fy, type, dt } = this;
		let expected = 0;
		if (this.hasSource) for (let y = 1; y <= N; y++) for (let i = y * W + 1, e = i + N; i < e; i++) {
			if (type[i] === SOLID || type[i] === SOURCE) continue;
			const m = h[i] - ((fx[i] - fx[i - 1]) + (fy[i] - fy[i - W]));
			expected += this.par.deplete * m * dt;
		}
		orig.call(this);
		const got = this.sourceCurrent * dt;
		assert.ok(Math.abs(got - expected) < 1e-7 * Math.max(1, Math.abs(expected)), `source current ${got} vs ${expected}`);
		checks++;
	};
	for (let k = 0; k < 5; k++) w.step();
	assert.ok(checks > 0, "cells() was exercised");
});

test("no dry cells: water stays positive everywhere", () => {
	const w = make(64);
	w.sourceBrush(32, 32, true);
	w.par.deplete = 0.1;
	for (let k = 0; k < 600; k++) w.step();
	assert.ok(minW(w) > 0, "every non-solid cell holds water");
	assert.ok(allFinite(w), "no NaN");
});

test("symmetry: a centred source yields a symmetric field", () => {
	const N = 63; // odd, so a cell sits on the axis
	const w = make(N, { momentum: false, deplete: 0.03 });
	w.sourceBrush(N / 2, N / 2, true); // domain centre
	for (let k = 0; k < 30; k++) w.step();
	const { W } = w;
	for (let y = 1; y <= N; y++) for (let x = 1; x <= N; x++) {
		const a = w.w[y * W + x], b = w.w[y * W + (N + 1 - x)];
		assert.ok(Math.abs(a - b) < 1e-9, `left-right symmetry at (${x},${y})`);
		const c = w.w[x * W + y], d = w.w[(N + 1 - x) * W + y];
		assert.ok(Math.abs(c - d) < 1e-9, `up-down symmetry at (${x},${y})`);
	}
});

test("walls block flow: no flux crosses a solid face", () => {
	const N = 64;
	const w = make(N);
	// vertical wall at column 20 (solid cells), source on the left
	const { W } = w;
	for (let y = 1; y <= N; y++) for (let i = y * W + 20 + 1; i < y * W + 21 + 1; i++) w.fric[i] = WALL_FLOOR;
	w.markSolid();
	w.sourceBrush(10, 32, true);
	w.par.deplete = 0.05;
	for (let k = 0; k < 200; k++) w.step();
	let maxCross = 0;
	for (let i = 0; i < w.fx.length; i++) {
		if (w.solid[i] || w.solid[i + 1]) maxCross = Math.max(maxCross, Math.abs(w.fx[i]));
		if (w.solid[i] || w.solid[i + W]) maxCross = Math.max(maxCross, Math.abs(w.fy[i]));
	}
	assert.ok(maxCross === 0, "no flux through solid faces");
});

test("stability: 256 grid, both momentum modes, no NaN", () => {
	for (const momentum of [true, false]) {
		const w = make(256, { momentum, deplete: 0.02 });
		w.sourceBrush(128, 128, true);
		for (let k = 0; k < 60; k++) w.step();
		assert.ok(allFinite(w), "finite after 256-grid run");
		assert.ok(w.sMax < 1e4, "speed bounded");
		assert.ok(minW(w) >= 0, "no negative water");
	}
});
