// Trace row 59 and the heater strip over consecutive ticks, plus local velocity, to see the period of the checkerboard.
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");

const N = 64, W = N + 2;
const g = new Water(N, { ...DEFAULTS, momentum: true, gravity: true, depletion: 0, conduct: 0.1, viscosity: 0.05, fricOn: true, fricRate: 1 });
loadScene(g, "vertical");
// warm up
for (let k = 0; k < 60; k++) g.step();

// patch around the heater strip top: rows 58..63, x 6..15
const rows = [58, 59, 60, 61, 62, 63];
for (let t = 0; t < 8; t++) {
	let s = `\nt=${t}  T (rows ${rows.join(",")}) x=6..15:\n`;
	for (const y of rows) {
		s += `${y}\t`;
		for (let x = 6; x <= 15; x++) {
			const i = (y + 1) * W + x + 1;
			s += `${g.solid[i] ? "WW" : g.T[i].toFixed(0).padStart(3)} `;
		}
		s += "\n";
	}
	s += `  u faces row 59 (below cells 59): y=59 f(x)=u[(59)*W+x+1]\n\t`;
	for (let x = 6; x <= 15; x++) { const i = (58 + 1) * W + x + 1; s += `${g.u[i].toFixed(2).padStart(4)} `; }
	s += `\n  v faces row 62->63 region (v at y=62): y=62 f(x)=v[(62)*W+x+1]\n\t`;
	for (let x = 6; x <= 15; x++) { const i = (61) * W + x + 1; s += `${g.v[i].toFixed(2).padStart(4)} `; }
	console.log(s);
	g.step();
}
