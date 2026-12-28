// scratch: when does 128² works blow up, and is upwelling at 128² equally violent?
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
function run(scene, grid, ticks) {
	const g = new Water(grid, { ...DEFAULTS, pressure: "jacobi" });
	loadScene(g, scene);
	g.par.pressure = "jacobi";
	for (let k = 1; k <= ticks; k++) {
		g.step();
		if (k % 60 === 0) console.log(`${scene}@${grid} t=${(k / 60).toFixed(0)}s div=${g.divMax.toExponential(2)} s=${g.sMax.toFixed(2)} tMean=${g.tMean.toFixed(1)} tMax=${g.tMax.toFixed(1)} vol=${g.volume.toFixed(0)}`);
	}
}
run("works", 128, 600);
run("upwelling", 128, 600);
