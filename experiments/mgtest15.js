// scratch: decisive A/B/C/D — which pressure solution makes the projection leave the smallest divergence?
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, Pressure } = load("water");
const DEFAULT_SOLVE = Pressure.prototype.solve;

const mk = (p) => { const g = new Water(64, { ...DEFAULTS, pressure: p }); loadScene(g, "works"); g.par.pressure = p; return g; };

function denseSolve(g, domain, solid, rhs, p) {
	const W = g.W, N = g.N;
	const unknown = [], id = new Int32Array(W * W).fill(-1);
	for (let y = 1; y <= N; y++) for (let i = y * W + 1, e = i + N; i < e; i++) if (domain[i] && !solid[i]) { id[i] = unknown.length; unknown.push(i); }
	const m = unknown.length;
	const A = Array.from({ length: m }, () => new Float64Array(m));
	for (const i of unknown) {
		const a = id[i], x = i % W, y = (i / W) | 0;
		let cnt = 0, dw = 0;
		for (const j of [i - 1, i + 1, i - W, i + W]) {
			if (solid[j]) continue;
			if (domain[j]) { A[a][id[j]] -= 1; cnt++; } else dw++;
		}
		A[a][a] = cnt + dw + 1e-4;
	}
	const b = new Float64Array(m);
	for (const i of unknown) b[id[i]] = -rhs[i];
	for (let col = 0; col < m; col++) {
		let piv = col;
		for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
		const t = A[col]; A[col] = A[piv]; A[piv] = t;
		const tb = b[col]; b[col] = b[piv]; b[piv] = tb;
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
	for (let i = 0; i < W * W; i++) p[i] = 0;
	for (let k = 0; k < m; k++) p[unknown[k]] = eTrue[k];
}

function fine16(g, domain, solid, rhs, p) {
	// 16 damped Jacobi sweeps (omega 0.8) on the fine operator only, from the warm start — like Jacobi but 16 passes, no hierarchy
	const W = g.W, N = g.N;
	const ps = new Float32Array(W * W);
	for (let k = 0; k < 16; k++) {
		for (let y = 1; y <= N; y++) for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
			if (solid[i] || !domain[i]) { ps[i] = 0; continue; }
			let total = 0, active = 0;
			for (const j of [i - 1, i + 1, i - W, i + W]) {
				if (solid[j]) continue;
				if (domain[j]) { total += p[j]; active++; } else active++; // fill mode: open non-domain face, p = 0
			}
			ps[i] = 0.2 * p[i] + 0.8 * (total - rhs[i]) / (active + 1e-4);
		}
		p.set(ps);
	}
	for (let i = 0; i < W * W; i++) if (solid[i] || !domain[i]) p[i] = 0;
}

function runWithSolve(label, impl, ticks = 4) {
	const g = mk("multigrid"); // par.pressure must be "multigrid" for water.js to call Pressure.solve
	const orig = Pressure.prototype.solve;
	Pressure.prototype.solve = function (par, domain, solid, rhs, p) { return impl(g, par, domain, solid, rhs, p); };
	const out = [];
	for (let k = 0; k < ticks; k++) { g.step(); out.push(`div=${g.divMax.toExponential(2)} s=${g.sMax.toFixed(2)} vol=${g.volume.toFixed(1)}`); }
	Pressure.prototype.solve = orig;
	console.log(label, out.join(" | "));
}
const press = new Pressure(64);
runWithSolve("B mg          ", (g, par, domain, solid, rhs, p) => DEFAULT_SOLVE.call(press, par, domain, solid, rhs, p));
runWithSolve("C dense       ", (g, par, domain, solid, rhs, p) => denseSolve(g, domain, solid, rhs, p));
runWithSolve("D fine-16 damp", (g, par, domain, solid, rhs, p) => fine16(g, domain, solid, rhs, p));
// plain jacobi, no monkeypatch
{ const g = mk("jacobi"); const out = []; for (let k = 0; k < 4; k++) { g.step(); out.push(`div=${g.divMax.toExponential(2)} s=${g.sMax.toFixed(2)} vol=${g.volume.toFixed(1)}`); } console.log("A jacobi-16   ", out.join(" | ")); }
