// owns: automated checks of Clock and RunHistory on node:test
// edit for: clock timing, history merging and gaps

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../experiments/load.js");

const { TICK, RunHistory, Clock } = load("root");

const near = (actual, expected, digits = 1) => {
	const eps = Math.pow(10, -digits) / 2;
	assert.ok(Math.abs(actual - expected) < eps, `${actual} not close to ${expected} (digits=${digits})`);
};

function frames(speed, tickMs) {
	const clock = new Clock(), counts = [];
	let time = 0;
	for (let k = 0; k < 600; k++) {
		const interval = TICK + (k % 2 ? -1e-4 : 1e-4);
		counts.push(clock.advance(interval, speed, 14, () => (time += tickMs), () => time));
	}
	return counts;
}

describe("clock", () => {
	for (const speed of [1, 2, 4]) {
		it(`runs ${speed} ticks in every frame when they fit, despite jitter`, () => {
			assert.deepEqual(new Set(frames(speed, 1)), new Set([speed]));
		});
	}

	it("runs slower rather than overrun the frame budget", () => {
		assert.deepEqual(new Set(frames(4, 5)), new Set([3]));
		assert.deepEqual(new Set(frames(1, 30)), new Set([1]));
	});

	it("keeps real time on a 30 Hz screen", () => {
		const clock = new Clock();
		let ticks = 0;
		for (let k = 0; k < 30; k++) ticks += clock.advance(1 / 30, 1, 14, () => {}, () => 0);
		near(ticks * TICK, 1, 1);
	});
});

describe("history", () => {
	it("keeps the whole run, with its extremes, in a fixed number of columns", () => {
		const history = new RunHistory(1, 64);
		for (let k = 0; k < 10_000; k++) history.push(k, [k === 1234 ? 99 : k % 2]);
		assert.ok(history.length <= 64);
		assert.equal(history.time[history.length - 1], 9999);
		const columns = Array.from({ length: history.length }, (_, k) => k);
		assert.equal(Math.max(...columns.map((k) => history.max(0, k))), 99);
		for (const k of columns) assert.ok(history.max(0, k) - history.min(0, k) >= 1);
		near(history.mean(0, 0), 0.5, 1);
	});

	it("leaves a gap where there is no reading", () => {
		const history = new RunHistory(2, 8);
		history.push(0, [1, NaN]);
		history.push(1, [2, 3]);
		assert.ok(Number.isNaN(history.mean(1, 0)));
		assert.equal(history.mean(1, 1), 3);
		history.erase(1);
		assert.ok(Number.isNaN(history.mean(1, 1)));
		assert.equal(history.mean(0, 1), 2);
	});
});
