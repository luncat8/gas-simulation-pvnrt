// Cell-scale checkerboard probe: max adjacent T difference and a few traced cells over ticks.
const { load } = require("./load.js");
const { Water, TICK, T0, DEFAULTS, loadScene } = load("water");

function probe(N, par, ticks) {
	const g = new Water(N, { ...DEFAULTS, ...par });
	loadScene(g, "vertical");
	const W = N + 2;
	const idx = (x, y) => (y + 1) * W + x + 1;
	const maxAdj = () => {
		let m = 0, sum = 0, n = 0;
		for (let y = 2; y <= N - 1; y++)
			for (let x = 2, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (g.solid[i] || g.solid[i + 1] || g.solid[i + W]) continue;
				const d = Math.abs(g.T[i] - g.T[i + 1]);
				const d2 = Math.abs(g.T[i] - g.T[i + W]);
				const v = Math.max(d, d2);
				if (v > m) m = v;
				sum += v; n++;
			}
		return { m, mean: sum / n };
	};
	// trace two horizontally adjacent bulk cells
	const a = idx(32, 32), b = idx(33, 32), c = idx(32, 33);
	console.log(`\n=== N=${N} momentum=${par.momentum} gravity=${par.gravity} fricOn=${par.fricOn} fricRate=${par.fricRate} conduct=${par.conduct}`);
	console.log("t\tsMax\tmaxAdj\tmeanAdj\tT(a)\tT(b)\tT(c)\tu(a)\tv(a)");
	for (let k = 0; k <= ticks; k++) {
		if (k % 5 === 0) {
			const x = maxAdj();
			console.log(`${k}\t${g.sMax.toFixed(3)}\t${x.m.toFixed(2)}\t${x.mean.toFixed(2)}\t${g.T[a].toFixed(2)}\t${g.T[b].toFixed(2)}\t${g.T[c].toFixed(2)}\t${g.u[a].toFixed(3)}\t${g.v[a].toFixed(3)}`);
		}
		g.step();
	}
}

probe(64, { momentum: true, gravity: true, depletion: 0, conduct: 0.1, viscosity: 0.05, fricOn: true, fricRate: 1 }, 200);
