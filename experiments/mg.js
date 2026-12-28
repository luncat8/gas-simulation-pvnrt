// owns: the two pressure solvers side by side on the stress scenes
// edit for: grids, ticks, blocks. Run: node experiments/mg.js <grid>
// One line per key, mg_<solver>_<scene>_<key>=value; <grid> defaults to 64.

const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");

const N = Number(process.argv[2] || 64);
const TICKS = 1200; // 20 s at 60 ticks/s: the 10 s hill sample and the overflow land inside it
const BLOCKS = 10, BLOCK = TICKS / BLOCKS;
const REPORT_AT = 600; // 10 s: hill_top_10s is read here
const report = (key, value) => console.log(`${key}=${typeof value === "number" ? Number(value.toPrecision(5)) : value}`);

function wetOf(g) { return g.fillSurface ? g.fillSurface.wet : g.wet; }
function firstWetRow(g, x0, x1, ymax) {
	const { W } = g, wet = wetOf(g);
	for (let y = 0; y <= ymax; y++) for (let x = x0; x <= x1; x++) if (wet[(y + 1) * W + x + 1]) return y;
	return -1;
}
function topWetRow(g, x0, x1) {
	const { W } = g, wet = wetOf(g);
	let sum = 0, cols = 0;
	for (let x = x0; x <= x1; x++) {
		for (let y = 0; y < g.N; y++) if (wet[(y + 1) * W + x + 1]) { sum += y; cols++; break; }
	}
	return cols ? sum / cols : NaN;
}

for (const scene of ["works", "noise", "maze"]) for (const solver of ["jacobi", "multigrid"]) {
	const key = `mg_${solver}_${scene}`;
	const g = new Water(N, { ...DEFAULTS, pressure: "jacobi" });
	loadScene(g, scene);
	g.par.pressure = solver; // a user setting, not scene-local: applied the way the header applies it
	g.statistics();
	const volStart = g.volume;
	const s = Math.max(1, Math.round(N / 64));
	const chamber = (a, b) => [a * s, b * s];
	const [mx0, mx1] = chamber(22, 41), [rx0, rx1] = chamber(44, 61), [lx0, lx1] = chamber(3, 18);
	const crest = 32 * s;
	let utubeStart = NaN, firstOverflow = -1, divPeak = 0, sPeak = 0, best = Infinity, nan = false, hill10s = NaN;
	for (let block = 0; block < BLOCKS; block++) {
		const t0 = process.hrtime.bigint();
		for (let k = 0; k < BLOCK; k++) {
			g.step();
			const tick = block * BLOCK + k + 1;
			if (g.divMax > divPeak) divPeak = g.divMax;
			if (g.sMax > sPeak) sPeak = g.sMax;
			if (scene === "works") {
				if (tick === 1) utubeStart = topWetRow(g, rx0, rx1) - topWetRow(g, mx0, mx1);
				if (tick === REPORT_AT) hill10s = firstWetRow(g, lx0, lx1, g.N - 1);
				if (firstOverflow < 0 && firstWetRow(g, mx0, mx1, crest) >= 0) firstOverflow = tick;
			}
			if (!Number.isFinite(g.volume) || !Number.isFinite(g.sMax)) { nan = true; break; }
		}
		const ms = Number(process.hrtime.bigint() - t0) / 1e6 / BLOCK;
		if (ms < best) best = ms;
		if (nan) break;
	}
	g.statistics();
	report(`${key}_tick_ms`, best);
	report(`${key}_divMax`, g.divMax);
	report(`${key}_divMaxPeak`, divPeak);
	report(`${key}_sMaxPeak`, sPeak);
	report(`${key}_vol_drift`, g.volume - volStart);
	if (scene === "works") {
		report(`${key}_hill_top_10s`, hill10s);
		report(`${key}_first_overflow`, firstOverflow);
		const utubeEnd = topWetRow(g, rx0, rx1) - topWetRow(g, mx0, mx1);
		report(`${key}_utube_gap_start`, utubeStart);
		report(`${key}_utube_gap_end`, utubeEnd);
		report(`${key}_utube_ratio`, Number.isFinite(utubeStart) && utubeStart !== 0 ? utubeEnd / utubeStart : NaN);
	}
	if (nan) report(`${key}_nan`, 1);
}
