// scratch: time series for both solvers, 64 and 128 grid
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");

function run(label, scene, pressure, grid, ticks) {
	const g = new Water(grid, { ...DEFAULTS, pressure: "jacobi" });
	loadScene(g, scene);
	g.par.pressure = pressure;
	let sMaxPeak = 0, divPeak = 0, nan = false;
	const t0 = process.hrtime.bigint();
	for (let k = 1; k <= ticks; k++) {
		g.step();
		sMaxPeak = Math.max(sMaxPeak, g.sMax); divPeak = Math.max(divPeak, g.divMax);
		if (k === 60 || k === 120 || k === 240 || k === ticks)
			console.log(`${label.padEnd(26)} t=${(k / 60).toFixed(0)}s div=${g.divMax.toExponential(2)} s=${g.sMax.toFixed(2)} vol=${g.volume.toFixed(1)}`);
		if (!Number.isFinite(g.volume) || !Number.isFinite(g.sMax)) { nan = true; break; }
	}
	const ms = Number(process.hrtime.bigint() - t0) / 1e6 / ticks;
	console.log(`${label.padEnd(26)} PEAK div=${divPeak.toExponential(2)} sPeak=${sMaxPeak.toFixed(2)} vol0=${g.volume0.toFixed(0)} vol=${g.volume.toFixed(2)} tick=${ms.toFixed(2)}ms${nan ? " NaN!" : ""}`);
}
run("works 64 jacobi", "works", "jacobi", 64, 300);
run("works 64 multigrid", "works", "multigrid", 64, 300);
run("works 128 jacobi", "works", "jacobi", 128, 300);
run("works 128 multigrid", "works", "multigrid", 128, 300);
run("tank 64 jacobi", "tank", "jacobi", 64, 300);
run("tank 64 multigrid", "tank", "multigrid", 64, 300);
run("noise 64 jacobi", "noise", "jacobi", 64, 300);
run("noise 64 multigrid", "noise", "multigrid", 64, 300);
run("maze 64 jacobi", "maze", "jacobi", 64, 300);
run("maze 64 multigrid", "maze", "multigrid", 64, 300);
