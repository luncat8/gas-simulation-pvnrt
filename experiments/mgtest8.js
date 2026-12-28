// scratch: hand-trace one coarse correction on a 4x4 grid
const { load } = require("./load.js");
const { Pressure } = load("water");
const N = 4, W = 6;
const domain = new Uint8Array(W * W).fill(0), solid = new Uint8Array(W * W), rhs = new Float32Array(W * W);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) domain[(y + 1) * W + x + 1] = 1;
const press = new Pressure(N);
const p = new Float32Array(W * W);
press.solve({ surface: "fill" }, domain, solid, rhs, p); // build structure; f == rhs == 0, p stays 0
const L = press.levels[0], C = press.levels[1];
console.log("L n", L.n, "C n", C.n, "L unknowns", L.unknowns, "C unknowns", C.unknowns);
// overwrite f with a smooth mode, p = 0
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) L.f[y * N + x] = Math.sin(x) + Math.cos(y);
L.p.fill(0);
console.log("f:"); for (let y = 0; y < N; y++) console.log(Array.from(L.f.slice(y * N, y * N + N)).map((v) => v.toFixed(3)).join(" "));
console.log("diag:"); for (let y = 0; y < N; y++) console.log(Array.from(L.diag.slice(y * N, y * N + N)).map((v) => v.toFixed(3)).join(" "));
const res = () => {
	let s = 0;
	for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
		const i = y * N + x;
		const ap = L.diag[i] * L.p[i] - (x > 0 ? L.fx[i - 1] * L.p[i - 1] : 0) - (x + 1 < N ? L.fx[i] * L.p[i + 1] : 0) - (y > 0 ? L.fy[i - N] * L.p[i - N] : 0) - (y + 1 < N ? L.fy[i] * L.p[i + N] : 0);
		s += (L.f[i] - ap) ** 2;
	}
	return Math.sqrt(s);
};
console.log("res before:", res().toExponential(3));
press.sweep(L, 2);
console.log("res after 2 pre sweeps:", res().toExponential(3));
// manual restriction
C.p.fill(0);
C.f.fill(0);
for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 2; cx++) {
	const c = cy * 2 + cx;
	let sum = 0;
	for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
		const x = 2 * cx + dx, y = 2 * cy + dy, i = y * N + x;
		const ap = L.diag[i] * L.p[i] - (x > 0 ? L.fx[i - 1] * L.p[i - 1] : 0) - (x + 1 < N ? L.fx[i] * L.p[i + 1] : 0) - (y > 0 ? L.fy[i - N] * L.p[i - N] : 0) - (y + 1 < N ? L.fy[i] * L.p[i + N] : 0);
		sum += L.f[i] - ap;
	}
	C.f[c] = sum;
}
console.log("coarse rhs C.f:", Array.from(C.f).map((v) => v.toFixed(3)).join(" "));
console.log("C diag:", Array.from(C.diag).map((v) => v.toFixed(3)).join(" "), "C fx:", Array.from(C.fx).join(" "), "C fy:", Array.from(C.fy).join(" "), "C ndom:", Array.from(C.ndom).join(" "), "C dw:", Array.from(C.dw).join(" "), "C mask:", Array.from(C.mask).join(" "));
// manual coarse solve (exact-ish, 60 sweeps)
press.sweep(C, 60);
console.log("coarse correction e:", Array.from(C.p).map((v) => v.toFixed(3)).join(" "));
// prolongation
for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 2; cx++) {
	const e = C.p[cy * 2 + cx];
	for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) L.p[(2 * cy + dy) * N + 2 * cx + dx] += e;
}
console.log("res after prolongation:", res().toExponential(3));
press.sweep(L, 1);
console.log("res after post sweep:", res().toExponential(3));
