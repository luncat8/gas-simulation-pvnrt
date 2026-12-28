// scratch: does one V-cycle remove a coarse-scale error mode?
const { load } = require("./load.js");
const { Pressure } = load("water");
const N = 16, W = N + 2;
const idx = (x, y) => (y + 1) * W + x + 1;
const domain = new Uint8Array(W * W), solid = new Uint8Array(W * W);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) domain[idx(x, y)] = 1;
const zero = new Float32Array(W * W);

// Solve A p = f exactly-ish for a smooth f, then measure one V-cycle's error reduction on a coarse mode.
const press = new Pressure(N);
press.solve({ surface: "full" }, domain, solid, zero, zero.slice()); // builds level 0 with p=0; f=0 -> nothing to solve; use it for structure only
const L = press.levels[0];
// Give the level a smooth rhs directly: f = sin(x) component-wise (a coarse mode)
const n = L.n;
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) L.f[y * n + x] = Math.sin(x * 0.4) + Math.cos(y * 0.3);
L.p.fill(0);
// fresh residual
const resOf = () => {
	let s = 0;
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const i = y * n + x;
		const ap = L.diag[i] * L.p[i] - (x > 0 ? L.fx[i - 1] * L.p[i - 1] : 0) - (x + 1 < n ? L.fx[i] * L.p[i + 1] : 0) - (y > 0 ? L.fy[i - n] * L.p[i - n] : 0) - (y + 1 < n ? L.fy[i] * L.p[i + n] : 0);
		s += (L.f[i] - ap) ** 2;
	}
	return Math.sqrt(s / n);
};
console.log("res before:", resOf().toExponential(3));
// pre-smooth only (like vcycle does before restriction)
press.sweep(L, 2);
console.log("res after 2 pre sweeps:", resOf().toExponential(3));
// now do the restriction + coarse solve manually via a full vcycle from here: simplest — call vcycle(0) with fresh L state is hard; instead zero p, f stays, and call vcycle(0)
