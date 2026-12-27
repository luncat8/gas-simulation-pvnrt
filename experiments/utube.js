// owns: U-tube equalisation diagnostics at the scene's native grid
// edit for: barrier opening, level metric and force overrides

const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");

const N = Number(process.argv[2] || 64), par = {};
let maxTicks = 7200;
for (const arg of process.argv.slice(3)) {
	const [key, raw] = arg.split("="), value = raw === "true" ? true : raw === "false" ? false : Number(raw);
	if (key === "maxTicks") maxTicks = value;
	else par[key] = value;
}

const g = new Water(N, { ...DEFAULTS });
loadScene(g, "utube");
// Diagnostic overrides are explicit experiment settings, not scene presets.
Object.assign(g.par, par);
g.markSolid();
const s = N / 64, xL = Math.round(N * 0.25), xR = Math.round(N * 0.75);
const index = (x, y) => (y + 1) * g.W + x + 1;
const column = (x) => {
	let sum = 0;
	for (let y = 0; y < N; y++) {
		const i = index(x, y);
		if (!g.solid[i]) sum += g.fillSurface.fill[i];
	}
	return sum;
};
const difference = () => Math.abs(column(xR) - column(xL));
for (let k = 0; k < 120; k++) g.step();
const initial = difference(), volume = g.volume;
for (let y = 0; y < N; y++)
	for (let x = Math.round(32 * s); x < Math.round(33 * s); x++) g.fric[index(x, y)] = 0;
g.markSolid();

let first = -1, sustained = -1, near = 0, at10 = NaN, maxSub = 1, maxSpeed = 0, finite = true;
for (let k = 1; k <= maxTicks; k++) {
	g.step();
	maxSub = Math.max(maxSub, g.sub);
	maxSpeed = Math.max(maxSpeed, g.sMax);
	finite = finite && [g.T, g.p, g.u, g.v, g.fillSurface.fill].every((a) => a.every(Number.isFinite));
	if (k === 600) at10 = difference();
	if (difference() <= 2 * s) {
		if (first < 0) first = k;
		if (++near >= 60 && sustained < 0) sustained = k;
	} else near = 0;
	if (sustained >= 0) break;
}

const report = (key, value) => console.log(`utube_${key}=${value}`);
report("grid", N);
report("gforce", g.par.gForce);
report("initial_difference_cells", initial.toFixed(6));
report("difference_10s_cells", Number.isNaN(at10) ? "n/a" : at10.toFixed(6));
report("difference_10s_ratio", Number.isNaN(at10) ? "n/a" : (at10 / initial).toFixed(6));
report("first_equal_ticks", first);
report("sustained_equal_ticks", sustained);
report("volume_drift", (g.volume - volume).toFixed(6));
report("smax", g.sMax.toFixed(6));
report("max_speed", maxSpeed.toFixed(6));
report("max_substeps", maxSub);
report("finite", finite);
