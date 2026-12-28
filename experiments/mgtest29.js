// scratch: where does Pressure.solve spend its time at 256²?
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, Pressure } = load("water");
const g = new Water(256, { ...DEFAULTS, pressure: "multigrid" });
loadScene(g, "noise");
g.par.pressure = "multigrid";
for (let k = 0; k < 20; k++) g.step();
const t = { loadFine: 0n, buildCoarse: 0n, vcycle: 0n, copyback: 0n, solveCalls: 0n };
const proto = Pressure.prototype;
const orig = { loadFine: proto.loadFine, buildCoarse: proto.buildCoarse, vcycle: proto.vcycle };
proto.loadFine = function (...a) { const t0 = process.hrtime.bigint(); const r = orig.loadFine.apply(this, a); t.loadFine += process.hrtime.bigint() - t0; return r; };
proto.buildCoarse = function (...a) { const t0 = process.hrtime.bigint(); const r = orig.buildCoarse.apply(this, a); t.buildCoarse += process.hrtime.bigint() - t0; return r; };
proto.vcycle = function (...a) { const t0 = process.hrtime.bigint(); const r = orig.vcycle.apply(this, a); t.vcycle += process.hrtime.bigint() - t0; return r; };
const origSolve = proto.solve;
proto.solve = function (...a) { const t0 = process.hrtime.bigint(); const r = origSolve.apply(this, a); t.solveCalls += process.hrtime.bigint() - t0; return r; };
for (let k = 0; k < 30; k++) g.step();
const ms = (ns) => (Number(ns) / 1e6 / 30).toFixed(2);
console.log(`per solve: loadFine=${ms(t.loadFine)}ms buildCoarse=${ms(t.buildCoarse)}ms vcycle=${ms(t.vcycle)}ms total=${ms(t.solveCalls)}ms`);
proto.loadFine = orig.loadFine; proto.buildCoarse = orig.buildCoarse; proto.vcycle = orig.vcycle; proto.solve = origSolve;
