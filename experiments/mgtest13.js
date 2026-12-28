// scratch: same scene, one/few ticks, jacobi vs multigrid, field by field
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, Pressure } = load("water");

function clone(src) { // deep copy of the solver via constructing identical fresh state? not needed for tick 1
	return null;
}
const mk = (pressure) => { const g = new Water(64, { ...DEFAULTS, pressure }); loadScene(g, "works"); return g; };
for (const pressure of ["jacobi", "multigrid"]) {
	const g = mk(pressure);
	g.step();
	console.log(`${pressure} tick1: divMax=${g.divMax.toExponential(2)} sMax=${g.sMax.toFixed(3)} vol=${g.volume.toFixed(3)} tMean=${g.tMean.toFixed(2)}`);
}
// instrument inside the first substep both solvers see: capture post-projection div directly
for (const pressure of ["jacobi", "multigrid"]) {
	const g = mk(pressure);
	const inputs = [];
	const orig = Pressure.prototype.solve;
	if (pressure === "multigrid") {
		Pressure.prototype.solve = function (par, domain, solid, rhs, p) {
			inputs.push({ domain: domain.slice(), solid: solid.slice(), rhs: rhs.slice() });
			return orig.apply(this, arguments);
		};
	}
	g.sub = 1; g.dt = 1 / 60;
	g.step();
	Pressure.prototype.solve = orig;
	if (inputs.length) {
		const { domain, solid, rhs } = inputs[0];
		// residual of the POST state? We can't see post here; instead solve from zero and report residual again
		const press = new Pressure(64);
		const cold = new Float32Array(g.p.length);
		press.solve({ surface: "fill" }, domain, solid, rhs, cold);
		console.log(`${pressure}: capture ok, rhs rms=${Math.hypot(...Array.from(rhs)).toExponential(2)}`);
	}
}
// tick-by-tick div for both, first 20 ticks
const a = mk("jacobi"), b = mk("multigrid");
for (let k = 0; k < 20; k++) {
	a.step(); b.step();
	console.log(`tick ${k}: jacobi div=${a.divMax.toExponential(2)} s=${a.sMax.toFixed(2)} | mg div=${b.divMax.toExponential(2)} s=${b.sMax.toFixed(2)}`);
}
