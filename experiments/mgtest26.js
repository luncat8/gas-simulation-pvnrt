// scratch: works 128² five s to thirty s — stability and cost at the plan's target grid
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
function run(pressure, grid, ticks) {
	const g = new Water(grid, { ...DEFAULTS, pressure: "jacobi" });
	loadScene(g, "works");
	g.par.pressure = pressure;
	const s = grid / 64, W = g.W, idx = (x, y) => (y + 1) * W + x + 1;
	let peak = 0, hill600 = null, firstOverflow = -1;
	const t0 = process.hrtime.bigint();
	for (let k = 1; k <= ticks; k++) {
		g.step();
		peak = Math.max(peak, g.divMax);
		const wet = g.fillSurface.wet;
		if (k === 600) { let top = null; for (let y = 0; y < grid && top === null; y++) for (let x = 3 * s; x <= 18 * s; x++) if (wet[idx(x, y)]) { top = y; break; } hill600 = top; }
		if (firstOverflow < 0) { for (let y = 0; y <= 32 * s; y++) for (let x = 22 * s; x <= 41 * s; x++) if (wet[idx(x, y)]) { firstOverflow = k; break; } }
	}
	const ms = Number(process.hrtime.bigint() - t0) / 1e6 / ticks;
	const wet = g.fillSurface.wet; let rightTop = null; for (let y = 0; y < grid && rightTop === null; y++) if (wet[idx(Math.round(53 * s), y)]) rightTop = y;
	console.log(`${pressure.padEnd(9)} ${grid}: div10s=${g.divMax.toExponential(2)} peak=${peak.toExponential(2)} sMax=${g.sMax.toFixed(2)} vol=${g.volume.toFixed(1)} hill600=${hill600} firstOverflow=${firstOverflow} tick=${ms.toFixed(2)}ms`);
}
run("jacobi", 128, 1200);
run("multigrid", 128, 1200);
