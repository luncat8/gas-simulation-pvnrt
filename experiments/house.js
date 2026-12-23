// owns: deterministic house fixture for solver benchmarks and tests
// edit for: walls, outdoor ring, heater and blower counts

function house64(g, SOLID, AIR) {
	const index = (x, y) => (y + 1) * g.W + x + 1;
	g.par.depletion = 0;
	g.par.conduct = 3;
	g.par.soak = 0; // heaters and blowers alone
	g.par.airT = 270;
	g.reset(g.par.airP, g.par.airT);
	for (let k = 0; k < g.N; k++) {
		g.type[index(k, 0)] = AIR;
		g.type[index(k, g.N - 1)] = AIR;
		g.type[index(0, k)] = AIR;
		g.type[index(g.N - 1, k)] = AIR;
	}
	for (let k = 12; k <= 51; k++) {
		g.type[index(k, 12)] = SOLID;
		g.type[index(k, 51)] = SOLID;
		g.type[index(12, k)] = SOLID;
		g.type[index(51, k)] = SOLID;
		if (k < 29 || k > 34) g.type[index(32, k)] = SOLID;
	}
	g.type[index(32, 51)] = 0;
	const list = [];
	for (const [x, y] of [[20, 20], [24, 42], [42, 20], [42, 42]]) list.push({ kind: "heater", cell: index(x, y), target: 320, power: 1000 });
	for (const [k, [x, y]] of [[21, 20], [25, 42], [43, 20], [43, 42], [18, 28], [28, 28], [38, 28], [46, 28]].entries())
		list.push({ kind: "blower", cell: index(x, y), angle: k * 45, speed: 10, power: 100 });
	g.devices.rebuild(list);
	return g;
}

module.exports = { house64 };
