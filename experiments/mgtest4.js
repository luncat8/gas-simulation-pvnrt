// scratch: dump level operators for the 8x8 case
const { load } = require("./load.js");
const { Pressure } = load("water");
const N = 8, W = N + 2;
const idx = (x, y) => (y + 1) * W + x + 1;
const domain = new Uint8Array(W * W), solid = new Uint8Array(W * W);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
	const i = idx(x, y);
	const cx = x - 4, cy = y - 4;
	domain[i] = (cx * cx + cy * cy) < (8 / 2.4) * (8 / 2.4) ? 1 : 0;
	if (x > 2 && x < 6 && y > 4) { solid[i] = 1; domain[i] = 0; }
}
const press = new Pressure(N);
press.solve({ surface: "fill" }, domain, solid, new Float32Array(W * W), new Float32Array(W * W));
const L0 = press.levels[0], L1 = press.levels[1], cn = 4;
console.log("level0 mask:");
for (let y = 0; y < N; y++) { let s = ""; for (let x = 0; x < N; x++) s += L0.mask[y * N + x] ? "1 " : ". "; console.log(s); }
console.log("level0 diag:"); for (let y = 0; y < N; y++) { let s = ""; for (let x = 0; x < N; x++) s += L0.diag[y * N + x].toFixed(1).padStart(5); console.log(s); }
console.log("level0 dw:"); for (let y = 0; y < N; y++) { let s = ""; for (let x = 0; x < N; x++) s += String(L0.dw[y * N + x]).padStart(2); console.log(s); }
console.log("level1 mask:"); for (let cy = 0; cy < cn; cy++) { let s = ""; for (let cx = 0; cx < cn; cx++) s += L1.mask[cy * cn + cx] ? "1 " : ". "; console.log(s); }
console.log("level1 diag:", Array.from(L1.diag).map((v) => v.toFixed(2)).join(" "));
console.log("level1 ndom:", Array.from(L1.ndom).join(" "));
console.log("level1 dw:", Array.from(L1.dw).join(" "));
console.log("level1 fx:", Array.from(L1.fx).join(" "));
console.log("level1 fy:", Array.from(L1.fy).join(" "));
