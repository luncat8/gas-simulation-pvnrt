// scratch: projection share of a liquid tick at 128² and 256², by solver
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
for (const N of [128, 256]) for (const solver of ["jacobi", "multigrid"]) {
	const g = new Water(N, { ...DEFAULTS, pressure: solver });
	loadScene(g, "noise");
	g.par.pressure = solver;
	for (let k = 0; k < 30; k++) g.step(); // settle into the working regime
	const proj = Water.prototype.project;
	let projNs = 0n;
	Water.prototype.project = function (...a) { const t0 = process.hrtime.bigint(); proj.apply(this, a); projNs += process.hrtime.bigint() - t0; };
	const t0 = process.hrtime.bigint();
	for (let k = 0; k < 60; k++) g.step();
	const totalMs = Number(process.hrtime.bigint() - t0) / 1e6;
	Water.prototype.project = proj;
	const projMs = Number(projNs) / 1e6;
	console.log(`${N}² ${solver.padEnd(9)} tick=${(totalMs / 60).toFixed(2)}ms project=${(projMs / 60).toFixed(2)}ms share=${((projMs / (totalMs * 1e6)) * 100).toFixed(0)}% proj/tick_jacobi`);
}
