// Locate the checkerboard: find max adjacent T difference, print a patch over time, and the local velocity.
const { load } = require("./load.js");
const { Water, T0, DEFAULTS, loadScene } = load("water");

function locate(N, par, ticks) {
	const g = new Water(N, { ...DEFAULTS, ...par });
	loadScene(g, "vertical");
	const W = N + 2;
	const findMax = () => {
		let m = 0, mi = 0;
		for (let y = 2; y <= N - 1; y++)
			for (let x = 2, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (g.solid[i] || g.solid[i + 1] || g.solid[i + W]) continue;
				const d = Math.max(Math.abs(g.T[i] - g.T[i + 1]), Math.abs(g.T[i] - g.T[i + W]));
				if (d > m) { m = d; mi = i; }
			}
		return { m, mi };
	};
	const printPatch = (cx, cy, r = 3) => {
		let s = `\n   y\\x`;
		for (let x = cx - r; x <= cx + r; x++) s += `\t${x}`;
		for (let y = cy - r; y <= cy + r; y++) {
			s += `\n${y}\t`;
			for (let x = cx - r; x <= cx + r; x++) {
				const i = (y + 1) * W + x + 1;
				s += `\t${(g.solid[i] ? "W" : g.T[i].toFixed(0))}`;
			}
		}
		return s;
	};
	console.log(`\n=== N=${N} momentum=${par.momentum} gravity=${par.gravity} fricOn=${par.fricOn} fricRate=${par.fricRate} conduct=${par.conduct}`);
	for (let k = 0; k <= ticks; k += 20) {
		if (k > 0) for (let j = 0; j < 20; j++) g.step();
		const { m, mi } = findMax();
		if (m === 0) { console.log(`\nt=${k} maxAdj=0`); continue; }
		const cx = mi % W - 1, cy = (mi / W | 0) - 1;
		console.log(`\nt=${k} maxAdj=${m.toFixed(1)} at (${cx},${cy})  T=${g.T[mi].toFixed(1)} v=${g.v[mi].toFixed(3)} u=${g.u[mi].toFixed(3)}`);
		console.log(printPatch(cx, cy, 3));
	}
}

locate(64, { momentum: true, gravity: true, depletion: 0, conduct: 0.1, viscosity: 0.05, fricOn: true, fricRate: 1 }, 200);
