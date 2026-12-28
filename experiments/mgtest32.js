const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
// still tank, full profile, gravity — the shape of the existing hydrostatic test
for (const solver of ["jacobi", "multigrid"]) {
	const g = new Water(32, { ...DEFAULTS, depletion: 0, pressure: solver });
	for (let k = 0; k < 400; k++) g.step();
	console.log(`still-box ${solver.padEnd(9)} div=${g.divMax.toExponential(2)} sMax=${g.sMax.toExponential(2)} vol=${g.volume}`);
}
// level-profile tank 16² still, 3600 ticks
for (const solver of ["jacobi", "multigrid"]) {
	const g = new Water(16, { ...DEFAULTS, surface: true, depletion: 0, gravity: true, pressure: solver });
	g.setLevel((6 + 1) * g.W + 1, 6);
	const volume = g.volume, t0 = process.hrtime.bigint();
	for (let k = 0; k < 3600; k++) g.step();
	console.log(`still-level-tank ${solver.padEnd(9)} div=${g.divMax.toExponential(2)} sMax=${g.sMax.toExponential(2)} dVol=${g.volume - volume} dt=${Number(process.hrtime.bigint() - t0) / 1e6}ms`);
}
