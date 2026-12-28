// scratch: dump the captured projection inputs and trace the V-cycle stage by stage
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
// build arrays via a full solve from zero, then replay the stages manually with instrumentation
const p0 = new Float32Array(W * W);
press.solve(par, domain, solid, rhs, p0);
const L = press.levels[0];
const resOf = (level) => {
	let s = 0, c = 0;
	const { n, mask, f, fx, fy, diag } = level, pp = level.p;
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const i = y * n + x;
		if (!mask[i]) continue;
		const ap = pp[i] * diag[i] - (x > 0 ? fx[i - 1] * pp[i - 1] : 0) - (x + 1 < n ? fx[i] * pp[i + 1] : 0) - (y > 0 ? fy[i - n] * pp[i - n] : 0) - (y + 1 < n ? fy[i] * pp[i + n] : 0);
		s += (f[i] - ap) ** 2; c++;
	}
	return Math.sqrt(s / c);
};
console.log("levels unknowns:", press.levels.map((l) => l.unknowns).join(","));
console.log("res after full vcycle:", resOf(L).toExponential(3));

// replay from zero with instrumentation on a FRESH Pressure
const press2 = new Pressure(N);
press2.loadFine(press2.levels[0], domain, solid, rhs, p0, W, true);
for (let l = 1; l < press2.levels.length; l++) press2.buildCoarse(press2.levels[l], press2.levels[l - 1]);
const L2 = press2.levels[0], C = press2.levels[1];
console.log("res at 0 (before pre):", resOf(L2).toExponential(3));
press2.sweep(L2, 2);
console.log("res after 2 pre sweeps:", resOf(L2).toExponential(3));
// restrict
C.p.fill(0); C.f.fill(0);
const fn = L2.n, cn = C.n;
for (let cy = 0, c = 0; cy < cn; cy++)
	for (let cx = 0; cx < cn; cx++, c++) {
		if (!C.mask[c]) continue;
		const x0 = 2 * cx, y0 = 2 * cy;
		let sum = 0;
		for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
			const x = x0 + dx, y = y0 + dy;
			if (x >= fn || y >= fn) continue;
			const i = y * fn + x;
			if (!L2.mask[i]) continue;
			const ap = L2.diag[i] * L2.p[i] - (x > 0 ? L2.fx[i - 1] * L2.p[i - 1] : 0) - (x + 1 < fn ? L2.fx[i] * L2.p[i + 1] : 0) - (y > 0 ? L2.fy[i - fn] * L2.p[i - fn] : 0) - (y + 1 < fn ? L2.fy[i] * L2.p[i + fn] : 0);
			sum += L2.f[i] - ap;
		}
		C.f[c] = sum;
	}
// solve coarse exactly-ish: many sweeps on level1 only (recursion handles the rest)
console.log("coarse f rms before solve:", Math.sqrt(C.f.reduce((s, v) => s + v * v, 0) / C.n / C.n).toExponential(3));
press2.vcycle(1);
console.log("res after coarse vcycle (before prolongation):", resOf(L2).toExponential(3));
for (let cy = 0, c = 0; cy < cn; cy++)
	for (let cx = 0; cx < cn; cx++, c++) {
		if (!C.mask[c]) continue;
		const e = C.p[c];
		const x0 = 2 * cx, y0 = 2 * cy;
		for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
			const x = x0 + dx, y = y0 + dy;
			if (x >= fn || y >= fn) continue;
			const i = y * fn + x;
			if (L2.mask[i]) L2.p[i] += e;
		}
	}
console.log("res after prolongation:", resOf(L2).toExponential(3));
press2.sweep(L2, 1);
console.log("res after post sweep:", resOf(L2).toExponential(3));
