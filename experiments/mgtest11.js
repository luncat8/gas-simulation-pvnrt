// scratch: dense solve of the captured coarse problem; is the V-cycle's e garbage?
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, Pressure } = load("water");

const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
const inputs = [];
const orig = Pressure.prototype.solve;
Pressure.prototype.solve = function (par, domain, solid, rhs, p) {
	inputs.push({ domain: domain.slice(), solid: solid.slice(), rhs: rhs.slice() });
	return orig.apply(this, arguments);
};
g.step();
Pressure.prototype.solve = orig;
const { domain, solid, rhs } = inputs[0];
const N = 64, W = N + 2;
const par = { surface: "fill" };

const press = new Pressure(N);
press.loadFine(press.levels[0], domain, solid, rhs, new Float32Array(W * W), W, true);
for (let l = 1; l < press.levels.length; l++) press.buildCoarse(press.levels[l], press.levels[l - 1]);
const L = press.levels[0], C = press.levels[1];
press.sweep(L, 2); // pre-sweeps, as vcycle does

// restriction (same math as vcycle)
C.p.fill(0); C.f.fill(0);
const fn = L.n, cn = C.n;
for (let cy = 0, c = 0; cy < cn; cy++)
	for (let cx = 0; cx < cn; cx++, c++) {
		if (!C.mask[c]) continue;
		const x0 = 2 * cx, y0 = 2 * cy;
		let sum = 0;
		for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
			const x = x0 + dx, y = y0 + dy;
			if (x >= fn || y >= fn) continue;
			const i = y * fn + x;
			if (!L.mask[i]) continue;
			const ap = L.diag[i] * L.p[i] - (x > 0 ? L.fx[i - 1] * L.p[i - 1] : 0) - (x + 1 < fn ? L.fx[i] * L.p[i + 1] : 0) - (y > 0 ? L.fy[i - fn] * L.p[i - fn] : 0) - (y + 1 < fn ? L.fy[i] * L.p[i + fn] : 0);
			sum += L.f[i] - ap;
		}
		C.f[c] = sum;
	}

// dense solve of C: unknowns = mask cells
const unk = [];
for (let i = 0; i < C.n * C.n; i++) if (C.mask[i]) unk.push(i);
const m = unk.length, id = new Int32Array(C.n * C.n).fill(-1);
unk.forEach((i, k) => (id[i] = k));
const A = Array.from({ length: m }, () => new Float64Array(m));
const b = new Float64Array(m);
for (let k = 0; k < m; k++) {
	const i = unk[k], x = i % C.n, y = (i / C.n) | 0;
	A[k][k] = C.diag[i];
	const nb = [[1, 0, "fx", i], [-1, 0, "fx", i - 1], [0, 1, "fy", i], [0, -1, "fy", i - C.n]];
	const nbr = [i + 1, i - 1, i + C.n, i - C.n];
	const w = [x + 1 < C.n ? C.fx[i] : 0, x > 0 ? C.fx[i - 1] : 0, y + 1 < C.n ? C.fy[i] : 0, y > 0 ? C.fy[i - C.n] : 0];
	for (let q = 0; q < 4; q++) {
		const j = nbr[q];
		if (w[q] && C.mask[j]) A[k][id[j]] -= w[q];
	}
	b[k] = C.f[i];
}
// Gaussian elimination with partial pivot
for (let col = 0; col < m; col++) {
	let piv = col;
	for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
	[A[col], A[piv]] = [A[piv], A[col]];
	[b[col], b[piv]] = [b[piv], b[col]];
	for (let r = col + 1; r < m; r++) {
		const fac = A[r][col] / A[col][col];
		for (let c2 = col; c2 < m; c2++) A[r][c2] -= fac * A[col][c2];
		b[r] -= fac * b[col];
	}
}
const e = new Float64Array(m);
for (let r = m - 1; r >= 0; r--) {
	let s = b[r];
	for (let c2 = r + 1; c2 < m; c2++) s -= A[r][c2] * e[c2];
	e[r] = s / A[r][r];
}
console.log("coarse system size:", m);
const denseE = new Float32Array(C.n * C.n);
unk.forEach((i, k) => (denseE[i] = e[k]));

const prolongAndResidual = (eArr) => {
	// apply the correction on a COPY of L.p
	const saved = L.p.slice();
	for (let cy = 0, c = 0; cy < cn; cy++)
		for (let cx = 0; cx < cn; cx++, c++) {
			if (!C.mask[c]) continue;
			const ee = eArr[c];
			const x0 = 2 * cx, y0 = 2 * cy;
			for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
				const x = x0 + dx, y = y0 + dy;
				if (x >= fn || y >= fn) continue;
				const i = y * fn + x;
				if (L.mask[i]) L.p[i] += ee;
			}
		}
	let s = 0, cnt = 0;
	for (let y = 0; y < fn; y++) for (let x = 0; x < fn; x++) {
		const i = y * fn + x;
		if (!L.mask[i]) continue;
		const ap = L.diag[i] * L.p[i] - (x > 0 ? L.fx[i - 1] * L.p[i - 1] : 0) - (x + 1 < fn ? L.fx[i] * L.p[i + 1] : 0) - (y > 0 ? L.fy[i - fn] * L.p[i - fn] : 0) - (y + 1 < fn ? L.fy[i] * L.p[i + fn] : 0);
		const r = L.f[i] - ap;
		s += r * r; cnt++;
	}
	L.p.set(saved);
	return Math.sqrt(s / cnt);
};
console.log("residual after restriction-solve-prolongation, DENSE coarse solve:", prolongAndResidual(denseE).toExponential(3));

// now the vcycle coarse solution
C.p.fill(0);
press.vcycle(1);
console.log("residual with vcycle(1) coarse solve:", prolongAndResidual(C.p).toExponential(3));
console.log("coarse |e| dense vs vcycle:", Math.sqrt(denseE.reduce((s, v) => s + v * v, 0) / m).toExponential(3), Math.sqrt(C.p.reduce((s, v) => s + v * v, 0) / m).toExponential(3));
