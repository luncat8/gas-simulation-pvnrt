// scratch: sweep cost by level at 256²
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, Pressure } = load("water");
const g = new Water(256, { ...DEFAULTS, pressure: "multigrid" });
loadScene(g, "noise");
g.par.pressure = "multigrid";
for (let k = 0; k < 20; k++) g.step();
const perLevel = new Map();
const proto = Pressure.prototype;
const origSweep = proto.sweep;
proto.sweep = function (L, nSweeps) {
	const t0 = process.hrtime.bigint();
	const r = origSweep.apply(this, [L, nSweeps]);
	const key = L.n;
	perLevel.set(key, (perLevel.get(key) || 0n) + (process.hrtime.bigint() - t0));
	return r;
};
const origSolve = proto.solve;
let solveNs = 0n, solves = 0;
proto.solve = function (...a) { const t0 = process.hrtime.bigint(); const r = origSolve.apply(this, a); solveNs += process.hrtime.bigint() - t0; solves++; return r; };
for (let k = 0; k < 30; k++) g.step();
console.log("solves:", solves, "per solve:", (Number(solveNs) / 1e6 / solves).toFixed(2), "ms");
for (const [n, ns] of [...perLevel.entries()].sort((a, b) => a[0] - b[0])) console.log(`sweep n=${n}: ${(Number(ns) / 1e6 / 30).toFixed(2)} ms/step`);
proto.sweep = origSweep; proto.solve = origSolve;
