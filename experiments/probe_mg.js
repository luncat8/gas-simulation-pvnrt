// scratch: does the multigrid V-cycle converge where Jacobi does not?
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");

function run(label, par, ticks, scene = "works") {
	const g = new Water(64, { ...DEFAULTS, pressure: "jacobi", ...par });
	loadScene(g, scene);
	g.par.pressure = par.pressure ?? "jacobi";
	console.log(`\n== ${label} (${scene}, ${par.pressure}) ==`);
	console.log("tick  time   divMax   sMax   vol     hillTop");
	const W = g.W, idx = (x, y) => (y + 1) * W + x + 1;
	const wet = g.fillSurface.wet;
	const hillTop = () => { for (let y = 0; y < g.N; y++) { const i = idx(10, y); if (!g.solid[i] && wet[i]) return y; } return g.N; };
	for (let k = 0; k <= ticks; k++) {
		if (k % 120 === 0) console.log(`${String(k).padStart(4)}  ${g.time.toFixed(1)}  ${g.divMax.toExponential(2)}  ${g.sMax.toFixed(2).padStart(6)}  ${g.volume.toFixed(0).padStart(6)}  ${String(hillTop()).padStart(6)}`);
		g.step();
	}
}

run("works jacobi", { pressure: "jacobi" }, 600);
run("works multigrid", { pressure: "multigrid" }, 600);
run("upwelling multigrid", { pressure: "multigrid" }, 600, "upwelling");
run("utube multigrid", { pressure: "multigrid" }, 600, "utube");
