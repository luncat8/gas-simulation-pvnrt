// scratch: measure per-cycle residual reduction
const { load } = require("./load.js");
const { Pressure } = load("water");
const N = 32, W = N + 2;
const idx = (x, y) => (y + 1) * W + x + 1;
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
const rhs = new Float32Array(W * W);
const domain = new Uint8Array(W * W), solid = new Uint8Array(W * W);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
	const i = idx(x, y);
	const cx = x - N / 2, cy = y - N / 2;
	domain[i] = (cx * cx + cy * cy) < (N / 2.6) * (N / 2.6) ? 1 : 0;
	if (x > 9 && x < 13 && y > 12 && y < 20) { solid[i] = 1; domain[i] = 0; }
	if (x > 20 && x < 24 && y > 8 && y < 14) { solid[i] = 1; domain[i] = 0; }
	rhs[i] = domain[i] ? rnd() : 0;
}
const res = (L) => {
	let sum = 0, count = 0;
	const { n, mask, p, diag, fx, fy, f } = L;
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const i = y * n + x;
		if (!mask[i]) continue;
		const ap = diag[i] * p[i] - (x > 0 ? fx[i - 1] * p[i - 1] : 0) - (x + 1 < n ? fx[i] * p[i + 1] : 0) - (y > 0 ? fy[i - n] * p[i - n] : 0) - (y + 1 < n ? fy[i] * p[i + n] : 0);
		const r = f[i] - ap;
		sum += r * r; count++;
	}
	return Math.sqrt(sum / count);
};
// fresh solve starting from zero p each time: how much does ONE V-cycle reduce the residual?
for (const cycles of [1, 2, 3]) {
	const p = new Float32Array(W * W);
	const press = new Pressure(N);
	press.solve({ surface: "fill" }, domain, solid, rhs, p);
	const r1 = res(press.levels[0]);
	if (cycles > 1) {
		for (let k = 1; k < cycles; k++) press.solve({ surface: "fill" }, domain, solid, rhs, p);
	}
	console.log(`after ${cycles} solve() calls (each = 1 V-cycle + warm reload):`, res(press.levels[0]).toExponential(3));
}
// and what does pure Jacobi on the same operator do from zero?
{
	const p = new Float32Array(W * W);
	const press = new Pressure(N);
	press.solve({ surface: "fill" }, domain, solid, rhs, p);
	const L = press.levels[0];
	for (let pass = 0; pass < 20; pass++) {
		for (let s = 0; s < 4; s++) press.sweep(L, 1);
		process.stdout.write(`jacobi ${(pass + 1) * 4}: ${res(L).toExponential(3)}\n`);
	}
}
