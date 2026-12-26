// Isolated checkerboard metric: amplitude of the (-1)^(x+y) alternating component, and a tiny patch trace.
const { load } = require("./load.js");
const { Water, T0, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2;

function checkerAmp(g) {
	// amplitude of the alternating component = |sum over cells of (-1)^(x+y) T| / cellCount
	let s = 0, n = 0;
	for (let y = 1; y <= N; y++)
		for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
			if (g.solid[i]) continue;
			s += ((x + y) % 2 === 0 ? 1 : -1) * g.T[i];
			n++;
		}
	return Math.abs(s) / n;
}

function run(label, par, ticks) {
	const g = new Water(N, { ...DEFAULTS, depletion: 0, ...par });
	loadScene(g, "vertical");
	console.log(`\n=== ${label} (momentum=${par.momentum} gForce=${par.gForce ?? 1} buoyancy=${par.buoyancy ?? 1})`);
	for (let k = 0; k <= ticks; k += 40) {
		const a = checkerAmp(g);
		console.log(`t=${k}\tcheckerAmp=${a.toFixed(3)}\tsMax=${g.sMax.toFixed(3)}\tfloor~${g.tMax.toFixed(0)}`);
		for (let j = 0; j < 40; j++) g.step();
	}
}

run("default, momentum ON", { momentum: true, gravity: true }, 600);
run("default, momentum OFF", { momentum: false, gravity: true }, 600);

// with smoothing disabled, to see the before/after
{
	const g = new Water(N, { ...DEFAULTS, depletion: 0, momentum: true, gravity: true });
	g.smoothBuoyancy = function () {}; // disable the blur
	loadScene(g, "vertical");
	console.log(`\n=== smoothing DISABLED (baseline for comparison), momentum ON`);
	for (let k = 0; k <= 600; k += 40) {
		const a = checkerAmp(g);
		console.log(`t=${k}\tcheckerAmp=${a.toFixed(3)}\tsMax=${g.sMax.toFixed(3)}\tfloor~${g.tMax.toFixed(0)}`);
		for (let j = 0; j < 40; j++) g.step();
	}
}
