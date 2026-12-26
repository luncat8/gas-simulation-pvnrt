// Diagnose: is the checkerboard sourced by the velocity field (u/v alternating) or only by T advection?
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2;

function amp(g, arr, strideIsX, sampleY) {
	// alternating component magnitude at a given row (x-faces for u, y-faces for v)
	let s = 0, n = 0;
	const y0 = sampleY, y1 = sampleY + 1;
	for (let x = 1; x <= N; x++) {
		let i;
		if (strideIsX) i = y0 * W + x + 1; // u face at row y0
		else i = y1 * W + x + 1; // v face at row y1 (between y0 and y1)
		if (g.solid[i]) continue;
		s += (x % 2 === 0 ? 1 : -1) * arr[i];
		n++;
	}
	return Math.abs(s) / n;
}
function tAmp(g, y) {
	let s = 0, n = 0;
	for (let x = 1; x <= N; x++) {
		const i = y * W + x + 1;
		if (g.solid[i]) continue;
		s += (x % 2 === 0 ? 1 : -1) * g.T[i]; n++;
	}
	return Math.abs(s) / n;
}

function run(label, par) {
	const g = new Water(N, { ...DEFAULTS, depletion: 0, ...par });
	loadScene(g, "vertical");
	console.log(`\n=== ${label}`);
	for (let k = 0; k <= 400; k += 40) {
		// sample around the plume: rows 30,45,58
		const rows = [30, 45, 58];
		let line = `t=${k}`;
		for (const y of rows) line += `\tT(y${y})=${tAmp(g, y).toFixed(3)} u(y${y})=${amp(g, g.u, true, y).toFixed(3)} v(y${y})=${amp(g, g.v, false, y).toFixed(3)}`;
		console.log(line);
		for (let j = 0; j < 40; j++) g.step();
	}
}

run("NEW (blur+faceavg), momentum ON", { momentum: true, gravity: true });

const g2 = new Water(N, { ...DEFAULTS, depletion: 0, momentum: true, gravity: true });
g2.smoothBuoyancy = function () {};
loadScene(g2, "vertical");
console.log(`\n=== no blur, momentum ON`);
for (let k = 0; k <= 400; k += 40) {
	const rows = [30, 45, 58];
	let line = `t=${k}`;
	for (const y of rows) line += `\tT(y${y})=${tAmp(g2, y).toFixed(3)} u(y${y})=${amp(g2, g2.u, true, y).toFixed(3)} v(y${y})=${amp(g2, g2.v, false, y).toFixed(3)}`;
	console.log(line);
	for (let j = 0; j < 40; j++) g2.step();
}
