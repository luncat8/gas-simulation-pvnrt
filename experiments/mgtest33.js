const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
for (const solver of ["jacobi", "multigrid"]) {
	const g = new Water(64, { ...DEFAULTS, pressure: solver });
	loadScene(g, "vertical");
	g.par.pressure = solver;
	for (let k = 0; k < 600; k++) g.step();
	console.log(`vertical ${solver.padEnd(9)} div=${g.divMax.toExponential(2)} sMax=${g.sMax.toFixed(2)}`);
	for (let k = 0; k < 1200; k++) g.step();
	console.log(`vertical ${solver.padEnd(9)} div@1800=${g.divMax.toExponential(2)} sMax=${g.sMax.toFixed(2)}`);
}
// noise at 64 drives one pass and stays smooth: check a single tick's divMax at the start
for (const solver of ["jacobi", "multigrid"]) {
	const g = new Water(64, { ...DEFAULTS, pressure: solver });
	loadScene(g, "noise");
	g.par.pressure = solver;
	let worst = 0;
	for (let k = 0; k < 120; k++) { g.step(); if (k >= 60) worst = Math.max(worst, g.divMax); }
	console.log(`noise ${solver.padEnd(9)} worst div over ticks 60-120=${worst.toExponential(2)}`);
}
