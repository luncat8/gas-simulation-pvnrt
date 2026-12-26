// Metrics: checkerboard (maxAdj) should stay bounded; convection (sMax, floor-ceil mixing) should be real.
const { load } = require("./load.js");
const { Water, T0, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2;
const idx = (x, y) => (y + 1) * W + x + 1;

function maxAdj(g) {
	let m = 0;
	for (let y = 2; y <= N - 1; y++)
		for (let x = 2, i = y * W + 1, e = i + N; i < e; i++, x++) {
			if (g.solid[i] || g.solid[i + 1] || g.solid[i + W]) continue;
			const d = Math.max(Math.abs(g.T[i] - g.T[i + 1]), Math.abs(g.T[i] - g.T[i + W]));
			if (d > m) m = d;
		}
	return m;
}
const floorCeil = (g) => {
	let f = 0, fc = 0, c = 0, cc = 0;
	for (let x = 1; x <= N; x++) { f += g.T[idx(x, N - 2)]; fc++; c += g.T[idx(x, 2)]; cc++; }
	return { floor: f / fc, ceil: c / cc };
};

function run(label, par, ticks) {
	const g = new Water(N, { ...DEFAULTS, depletion: 0, ...par });
	loadScene(g, "vertical");
	let maxMaxAdj = 0;
	const samples = [];
	for (let k = 0; k < ticks; k++) {
		g.step();
		const ma = maxAdj(g);
		if (ma > maxMaxAdj) maxMaxAdj = ma;
		if (k % 100 === 0 || k === ticks - 1) {
			const fc = floorCeil(g);
			samples.push(`t=${k} sMax=${g.sMax.toFixed(3)} maxAdj=${ma.toFixed(1)} floor=${fc.floor.toFixed(1)} ceil=${fc.ceil.toFixed(1)}`);
		}
	}
	console.log(`\n[${label}] momentum=${par.momentum} gForce=${par.gForce} buoyancy=${par.buoyancy} fricOn=${par.fricOn} fricRate=${par.fricRate}`);
	console.log("  " + samples.join("\n  "));
	console.log(`  peak maxAdj over run = ${maxMaxAdj.toFixed(1)} (checkerboard amplitude; small = good)`);
}

const ticks = 1200;
run("default force, momentum ON", { momentum: true, gravity: true }, ticks);
run("default force, momentum OFF", { momentum: false, gravity: true }, ticks);
run("strong force, momentum OFF", { momentum: false, gravity: true, gForce: 2, buoyancy: 3 }, ticks);
run("strong force, momentum ON", { momentum: true, gravity: true, gForce: 2, buoyancy: 3 }, ticks);
