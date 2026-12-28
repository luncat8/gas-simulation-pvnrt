// scratch: TRUE A/B with post-loadScene override
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const mk = (p) => { const g = new Water(64, { ...DEFAULTS, pressure: p }); loadScene(g, "works"); g.par.pressure = p; return g; };
const a = mk("jacobi"), b = mk("multigrid");
for (let k = 0; k <= 12; k++) {
	if (k > 0) { a.step(); b.step(); }
	console.log(`tick ${String(k).padStart(2)}: jacobi div=${a.divMax.toExponential(2)} s=${a.sMax.toFixed(2)} vol=${a.volume.toFixed(1)} | mg div=${b.divMax.toExponential(2)} s=${b.sMax.toFixed(2)} vol=${b.volume.toFixed(1)}`);
}
// field-level diff at tick 0: are the velocity increments actually different?
const c = mk("multigrid"), d = mk("jacobi");
c.step(); d.step();
let maxDu = 0, maxDv = 0, maxDp = 0, maxDf = 0;
for (let i = 0; i < c.u.length; i++) { maxDu = Math.max(maxDu, Math.abs(c.u[i] - d.u[i])); maxDv = Math.max(maxDv, Math.abs(c.v[i] - d.v[i])); maxDp = Math.max(maxDp, Math.abs(c.p[i] - d.p[i])); maxDf = Math.max(maxDf, Math.abs(c.fillSurface.fill[i] - d.fillSurface.fill[i])); }
console.log(`tick0 diff: u=${maxDu.toExponential(2)} v=${maxDv.toExponential(2)} p=${maxDp.toExponential(2)} fill=${maxDf.toExponential(2)}`);
