// owns: automated checks of flow tracer streak lengths
// edit for: tracer tail caps, directions and grid scaling

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../experiments/load.js");

const { Particles, TICK, mulberry32 } = load("root");

// A uniform velocity field: every face carries the same speed, so the bilinear read is exact everywhere.
function flow(N, vx, vy) {
	const W = N + 2, size = W * W;
	return {
		N, W,
		u: new Float32Array(size).fill(vx),
		v: new Float32Array(size).fill(vy),
		type: new Uint8Array(size),
		solid: new Uint8Array(size),
	};
}

function stepped(N, vx, vy) {
	const p = new Particles(mulberry32(7));
	p.wait.fill(0); // every tracer leaves on this step, whatever its usual stagger
	p.step(flow(N, vx, vy), TICK, []);
	return p;
}

const tail = (p, k) => [p.x[k] - p.tail[2 * k], p.y[k] - p.tail[2 * k + 1]];
const lengths = (p) => {
	const out = [];
	for (let k = 0; k < p.x.length; k++) {
		const [dx, dy] = tail(p, k);
		out.push(Math.sqrt(dx * dx + dy * dy));
	}
	return out;
};

describe("tracer streaks", () => {
	it("caps a fast tail at four cells on the 64 grid, however fast the gas moves", () => {
		for (const [vx, vy] of [[1000, 0], [0, -1000], [600, 800]]) {
			const p = stepped(64, vx, vy);
			for (const len of lengths(p)) assert.ok(len <= 4.02, `tail ${len} for ${vx},${vy}`); // cap plus the still-gas dot offset
			const [dx, dy] = tail(p, 0);
			assert.ok(vx === 0 || vy === 0 || Math.abs(dx / vx - dy / vy) < 0.001, `tail direction ${dx},${dy} for ${vx},${vy}`);
		}
	});

	it("scales the cap with the grid, so the fraction of the view stays the same", () => {
		const p = stepped(256, 1000, 0);
		for (const len of lengths(p)) assert.ok(len > 15 && len <= 16.04, `tail ${len} at 256`);
	});

	it("leaves a moderate tail at its 0.1 s of travel", () => {
		const p = stepped(64, 10, 0);
		for (const len of lengths(p)) assert.ok(len > 0.99 && len < 1.02, `tail ${len}`);
		assert.ok(tail(p, 0)[0] > 0); // behind a tracer moving right
	});

	it("still shows still gas as a dot", () => {
		const p = stepped(64, 0, 0);
		for (const len of lengths(p)) assert.ok(Math.abs(len - 0.01) < 1e-4, `tail ${len}`);
	});
});
