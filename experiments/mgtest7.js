// scratch: residual rate with smooth vs random rhs
const { load } = require("./load.js");
const { Pressure } = load("water");

function bench(label, rhsFn) {
	const N = 64, W = N + 2;
	const idx = (x, y) => (y + 1) * W + x + 1;
	const domain = new Uint8Array(W * W), solid = new Uint8Array(W * W), rhs = new Float32Array(W * W);
	for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) domain[idx(x, y)] = 1;
	for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) rhs[idx(x, y)] = rhsFn(x, y);
	let mean = 0; for (let i = 0; i < rhs.length; i++) mean += rhs[i]; mean /= N * N;
	for (let i = 0; i < rhs.length; i++) rhs[i] -= mean;
	const press = new Pressure(N);
	let seed = 999;
	const p = new Float32Array(W * W);
	press.solve({ surface: "fill" }, domain, solid, rhs, p);
	const L = press.levels[0];
	const res = () => {
		let s = 0;
		const { n, mask, f, fx, fy, diag } = L, pp = L.p;
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
			const i = y * n + x;
			if (!mask[i]) continue;
			const ap = pp[i] * diag[i] - (x > 0 ? fx[i - 1] * pp[i - 1] : 0) - (x + 1 < n ? fx[i] * pp[i + 1] : 0) - (y > 0 ? fy[i - n] * pp[i - n] : 0) - (y + 1 < n ? fy[i] * pp[i + n] : 0);
			s += (f[i] - ap) ** 2;
		}
		return Math.sqrt(s / n);
	};
	let r0 = res();
	console.log(`${label}: after 1 V-cycle ${r0.toExponential(2)}`);
	for (let k = 2; k <= 6; k++) {
		press.solve({ surface: "fill" }, domain, solid, rhs, p);
		console.log(`${label}: after ${k} V-cycles ${res().toExponential(2)}`);
	}
}
bench("smooth sin/cos", (x, y) => Math.sin(x * 0.08) * 3 + Math.cos(y * 0.06) * 2);
bench("random", (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return (s - Math.floor(s)) - 0.5; });
