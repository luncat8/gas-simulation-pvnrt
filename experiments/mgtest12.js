// scratch: A-norm error of jacobi-16 vs V-cycle on the captured projection, from zero and from warm p
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, Pressure } = load("water");

const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
const inputs = [];
const orig = Pressure.prototype.solve;
Pressure.prototype.solve = function (par, domain, solid, rhs, p) {
	inputs.push({ domain: domain.slice(), solid: solid.slice(), rhs: rhs.slice(), warm: p.slice() });
	return orig.apply(this, arguments);
};
g.step();
Pressure.prototype.solve = orig;
// capture a few more ticks for warm-start cases
for (let k = 0; k < 4; k++) g.step();
const { domain, solid, rhs, warm } = inputs[0];
const N = 64, W = N + 2;

// explicit A (1030 unknowns)
const unknown = [];
const idx = (x, y) => (y + 1) * W + x + 1;
for (let y = 1; y <= N; y++) for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) if (domain[i] && !solid[i]) unknown.push(i);
const id = new Int32Array(W * W).fill(-1);
unknown.forEach((i, k) => (id[i] = k));
const m = unknown.length;
const A = Array.from({ length: m }, () => new Float64Array(m));
const Dirichlet = new Float32Array(W * W);
for (const i of unknown) {
	const x = i % W, y = (i / W) | 0;
	const d = 1e-4;
	for (const j of [i - 1, i + 1, i - W, i + W]) {
		if (solid[j]) continue;
		if (domain[j]) { A[id[i]][id[j]] -= 1; }
		else Dirichlet[i] += 1;
	}
	A[id[i]][id[i]] = d + Dirichlet[i] + (A[id[i]][id[i]] * 0 + 0) + [id[i - 1] >= 0 ? 1 : 0, 0, 0, 0].reduce((s) => s, 0);
}
// fix diag properly: REG + dirichlet + number of domain neighbours
for (const i of unknown) {
	const a = id[i];
	let cnt = 0;
	for (const j of [i - 1, i + 1, i - W, i + W]) if (domain[j] && !solid[j]) cnt++;
	A[a][a] = 1e-4 + Dirichlet[i] + cnt;
}
const b = new Float64Array(m);
for (const i of unknown) b[id[i]] = -rhs[i];
// dense solve
for (let col = 0; col < m; col++) {
	let piv = col;
	for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
	[A[col], A[piv]] = [A[piv], A[col]];
	[b[col], b[piv]] = [b[piv], b[col]];
	for (let r = col + 1; r < m; r++) {
		const fac = A[r][col] / A[col][col];
		if (fac === 0) continue;
		for (let c2 = col; c2 < m; c2++) A[r][c2] -= fac * A[col][c2];
		b[r] -= fac * b[col];
	}
}
const eTrue = new Float64Array(m);
for (let r = m - 1; r >= 0; r--) {
	let s = b[r];
	for (let c2 = r + 1; c2 < m; c2++) s -= A[r][c2] * eTrue[c2];
	eTrue[r] = s / A[r][r];
}

const aNorm = (pField) => {
	const v = new Float64Array(m);
	for (let k = 0; k < m; k++) v[k] = eTrue[k] - pField[unknown[k]];
	let s = 0;
	for (const a of unknown) {
		const ia = id[a];
		let row = A[ia][ia] * v[ia];
		for (const j of [a - 1, a + 1, a - W, a + W]) if (domain[j] && !solid[j]) row += A[ia][id[j]] * v[id[j]];
		s += v[ia] * row;
	}
	return Math.sqrt(s);
};

function jacobiRun(startP, sweeps) {
	// the shipped Jacobi operator, applied to a copy of startP
	const p = startP.slice();
	const p1 = new Float32Array(W * W);
	let cur = p, next = p1;
	for (let k = 0; k < sweeps; k++) {
		for (let y = 1; y <= N; y++) for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
		if (solid[i] || !domain[i]) { next[i] = 0; continue; }
			let neighbours = 0, total = 0;
			if (x > 1 && !solid[i - 1] && domain[i - 1]) { total += cur[i - 1]; neighbours++; }
			else if (x > 1 && !solid[i - 1]) neighbours++;
			if (x < N && !solid[i + 1] && domain[i + 1]) { total += cur[i + 1]; neighbours++; }
			else if (x < N && !solid[i + 1]) neighbours++;
			if (y > 1 && !solid[i - W] && domain[i - W]) { total += cur[i - W]; neighbours++; }
			else if (y > 1 && !solid[i - W]) neighbours++;
			if (y < N && !solid[i + W] && domain[i + W]) { total += cur[i + W]; neighbours++; }
			else if (y < N && !solid[i + W]) neighbours++;
			next[i] = neighbours ? (total - rhs[i]) / (neighbours + 1e-4) : 0;
		}
		const swap = cur; cur = next; next = swap;
	}
	return cur;
}

function mgRun(startP, cycles) {
	const press = new Pressure(N);
	const p = startP.slice();
	for (let k = 0; k < cycles; k++) press.solve({ surface: "fill" }, domain, solid, rhs, p);
	return p;
}

const cold = new Float32Array(W * W);
console.log("A-norm error, from zero:");
console.log("  jacobi 16:", aNorm(jacobiRun(cold, 16)).toExponential(3));
console.log("  jacobi  4:", aNorm(jacobiRun(cold, 4)).toExponential(3));
console.log("  mg 1 cycle:", aNorm(mgRun(cold, 1)).toExponential(3));
console.log("  mg 2 cycles:", aNorm(mgRun(cold, 2)).toExponential(3));
console.log("  mg 4 cycles:", aNorm(mgRun(cold, 4)).toExponential(3));
console.log("A-norm error, from warm (pre-fix) p:");
console.log("  jacobi 16:", aNorm(jacobiRun(warm, 16)).toExponential(3));
console.log("  mg 1 cycle:", aNorm(mgRun(warm, 1)).toExponential(3));
console.log("  mg 2 cycles:", aNorm(mgRun(warm, 2)).toExponential(3));
