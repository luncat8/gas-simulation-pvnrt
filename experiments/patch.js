// Tick-by-tick patch near the heater strip: does the localized alternating band still flicker? Smoothing on vs off.
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2;

function patch(g, cx, cy, r = 3) {
	let s = `\n   y\\x`;
	for (let x = cx - r; x <= cx + r; x++) s += `\t${x}`;
	for (let y = cy - r; y <= cy + r; y++) {
		s += `\n${y}\t`;
		for (let x = cx - r; x <= cx + r; x++) {
			const i = (y + 1) * W + x + 1;
			s += `${(g.solid[i] ? "WW" : g.T[i].toFixed(0))}\t`;
		}
	}
	return s;
}

function run(label, par, disableSmooth, ticks) {
	const g = new Water(N, { ...DEFAULTS, depletion: 0, ...par });
	if (disableSmooth) g.smoothBuoyancy = function () {};
	loadScene(g, "vertical");
	console.log(`\n=== ${label}`);
	// heater strip is at bottom row y=62 (left half x 8..31). Trace rows 57..62 near x=6..15.
	for (let t = 0; t <= ticks; t++) {
		if (t % 5 === 0) console.log(`\nt=${t}` + patch(g, 10, 60, 4));
		g.step();
	}
}

run("NEW code (smoothing ON), momentum ON", { momentum: true, gravity: true }, false, 60);
