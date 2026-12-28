// scratch: isolate the V-cycle on a synthetic masked operator
const { load } = require("./load.js");
const { Pressure } = load("water");

const N = 32, W = N + 2;
const idx = (x, y) => (y + 1) * W + x + 1;
// pseudo-random rhs (deterministic)
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
const rhs = new Float32Array(W * W);
const domain = new Uint8Array(W * W);
const solid = new Uint8Array(W * W);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
	const i = idx(x, y);
	// mask a blob: interior convex
	const cx = x - N / 2, cy = y - N / 2;
	domain[i] = (cx * cx + cy * cy) < (N / 2.6) * (N / 2.6) ? 1 : 0;
	// punch two solid blocks
	if (x > 9 && x < 13 && y > 12 && y < 20) { solid[i] = 1; domain[i] = 0; }
	if (x > 20 && x < 24 && y > 8 && y < 14) { solid[i] = 1; domain[i] = 0; }
	rhs[i] = domain[i] ? rnd() : 0;
}

function residualNorm(L) { // after solve, L holds p; compute r = f - A p using the level arrays
	let max = 0, sum = 0, count = 0;
	const { n, mask, p, diag, fx, fy, f } = L;
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const i = y * n + x;
		if (!mask[i]) continue;
		let a = f[i] * -1 * -1; // keep f as stored (= -rhs)
		const ap = diag[i] * p[i]
			- (x > 0 ? fx[i - 1] * p[i - 1] : 0)
			- (x + 1 < n ? fx[i] * p[i + 1] : 0)
			- (y > 0 ? fy[i - n] * p[i - n] : 0)
			- (y + 1 < n ? fy[i] * p[i + n] : 0);
		const r = f[i] - ap;
		max = Math.max(max, Math.abs(r));
		sum += r * r; count++;
	}
	return { max, rms: Math.sqrt(sum / count) };
}

const p = new Float32Array(W * W);
const press = new Pressure(N);
const out = press.solve({ surface: "fill" }, domain, solid, rhs, p);
const L0 = press.levels[0];
console.log("after 1 V-cycle:", residualNorm(L0), "p_max", Math.max(...L0.p.map(Math.abs)));
console.log("levels unknowns:", press.levels.map((l) => l.unknowns).join(","));

// more cycles
for (let k = 0; k < 5; k++) press.solve({ surface: "fill" }, domain, solid, rhs, p);
console.log("after 6 V-cycles:", residualNorm(press.levels[0]));
