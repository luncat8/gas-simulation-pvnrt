// scratch: capture the exact rhs/domain the projection sees, compare jacobi vs multigrid residual
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, Pressure } = load("water");

const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
// capture inputs of the first projection call
const inputs = [];
const orig = Pressure.prototype.solve;
Pressure.prototype.solve = function (par, domain, solid, rhs, p) {
	inputs.push({ domain: domain.slice(), solid: solid.slice(), rhs: rhs.slice(), wetBody: g.fillSurface.body.slice(), bulk: g.fillSurface.bulk.slice() });
	return orig.apply(this, arguments);
};
g.step();
Pressure.prototype.solve = orig;
console.log("project calls in one tick:", inputs.length);
const cap = inputs[0];
const N = 64, W = N + 2;

// rebuild the A used by the solve at level 0, on the captured mask
function levelResidual(par, domain, solid, rhs, pArr) {
	const press = new Pressure(N);
	// copy rhs exactly as the projection produced it (post compatibility fix) and solve from zero
	const out = pArr.slice();
	const res0 = (() => { // residual at p=0
		let s = 0, c = 0;
		for (let i = 0; i < rhs.length; i++) if (domain[i] && !solid[i]) { s += rhs[i] * rhs[i]; c++; }
		return Math.sqrt(s / c);
	})();
	press.solve(par, domain, solid, rhs, out);
	// recompute residual using level arrays (matches the operator exactly)
	const L = press.levels[0];
	let s = 0, c = 0;
	for (let y = 0, j = 0; y < N; y++)
		for (let x = 0; x < N; x++, j++) {
			const i = y * N + x;
			if (!L.mask[i]) continue;
			const ap = L.p[i] * L.diag[i] - (x > 0 ? L.fx[i - 1] * L.p[i - 1] : 0) - (x + 1 < N ? L.fx[i] * L.p[i + 1] : 0) - (y > 0 ? L.fy[i - N] * L.p[i - N] : 0) - (y + 1 < N ? L.fy[i] * L.p[i + N] : 0);
			const r = L.f[i] - ap;
			s += r * r; c++;
		}
	return { res0, res: Math.sqrt(s / c) };
}
const par = { surface: "fill" };
const domain = cap.domain, solid = cap.solid, rhs = cap.rhs;
const cold = new Float32Array(W * W);
const { res0, res } = levelResidual(par, domain, solid, rhs, cold);
console.log("residual at p=0:", res0.toExponential(3), " -> after 1 V-cycle:", res.toExponential(3));

// how big is the RHS checkerboard component?
let cb = 0, low = 0, all = 0, mean = 0, n = 0;
for (let y = 1; y <= N; y++) for (let x = 1, i = y * W + 1; x <= N; x++, i++) {
	if (!domain[i] || solid[i]) continue;
	all += rhs[i] * rhs[i]; n++;
	cb += ((x + y) % 2 === 0 ? 1 : -1) * rhs[i];
	mean += rhs[i];
}
console.log("rms rhs:", Math.sqrt(all / n).toExponential(3), "checker amp:", Math.abs(cb) / n, "mean:", mean / n);
