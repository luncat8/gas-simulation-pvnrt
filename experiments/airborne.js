// owns: airborne-water diagnostics in fill mode: how fast a detached drop falls, how much water is in flight
// edit for: the drop probe, the flight and hill metrics, the scene sweeps
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");

const N = Number(process.argv[2] || 64);
const report = (key, value) => console.log(`airborne_${key}=${value}`);

/** Wet cells with only air below, chained to the gap. Measured here, not read from the solver, so the
 *  same probe runs against a version that has no such flag. */
function mask(g) {
	const { N, W, solid, fill, wet } = g.fillSurface;
	const out = new Uint8Array(W * W);
	for (let y = N; y >= 1; y--)
		for (let i = y * W + 1, e = i + N; i < e; i++) out[i] = wet[i] && !solid[i + W] && (fill[i + W] <= 1e-3 || out[i + W]) ? 1 : 0;
	return out;
}

function flight(g) {
	const { N, W, fill } = g.fillSurface, m = mask(g);
	let volume = 0, cells = 0;
	for (let y = 1; y < N; y++)
		for (let i = y * W + 1, e = i + N; i < e; i++) if (m[i]) { volume += fill[i]; cells++; }
	return { volume, cells };
}

function upwelling(grid) {
	const g = new Water(grid, { ...DEFAULTS });
	loadScene(g, "upwelling");
	g.markSolid();
	const volume0 = g.fillSurface.totalVolume();
	let flightVolume = 0, flightCells = 0, flightTicks = 0, peak = 0, hill10 = 0;
	for (let k = 1; k <= 1800; k++) {
		g.step();
		peak = Math.max(peak, g.sMax);
		const f = flight(g);
		flightVolume = Math.max(flightVolume, f.volume);
		flightCells = Math.max(flightCells, f.cells);
		if (f.cells) flightTicks++;
		if (k === 600) {
			const { N, W, bulk } = g.fillSurface;
			let crest = N;
			for (let x = 1; x <= N; x++) for (let y = 1; y <= N; y++) if (bulk[y * W + x]) { crest = Math.min(crest, y); break; }
			hill10 = Math.round(0.55 * N) - crest;
		}
	}
	const tag = `upwelling${grid}`;
	report(`${tag}_hill_10s_cells`, hill10);
	report(`${tag}_flight_cells_max`, flightCells);
	report(`${tag}_flight_volume_max`, flightVolume.toFixed(3));
	report(`${tag}_flight_ticks`, flightTicks);
	report(`${tag}_smax`, peak.toFixed(3));
	report(`${tag}_volume_drift`, (g.fillSurface.totalVolume() - volume0).toFixed(3));
}

/** Drop a column of full cells into the empty U-tube chamber and time the fall to the floor. */
function drop(grid, cells) {
	const g = new Water(grid, { ...DEFAULTS });
	loadScene(g, "utube");
	g.par.fricRate = 1;
	g.markSolid();
	const { W, fill, wet } = g.fillSurface, x = Math.round(grid * 0.75), top = 3, floor = grid - 3;
	for (let y = top; y <= grid - 2; y++) { const i = y * W + x; if (!g.solid[i]) fill[i] = 0; }
	for (let k = 0; k < cells; k++) fill[(top + k) * W + x] = 1;
	g.fillSurface.labelsDirty = true;
	const volume0 = g.fillSurface.totalVolume();
	let landed = -1, last = top, peak = 0;
	for (let k = 1; k <= 1800; k++) {
		g.step();
		peak = Math.max(peak, g.sMax);
		let low = -1;
		for (let y = floor; y >= top; y--) if (wet[y * W + x]) { low = y; break; }
		if (low < 0) continue;
		last = low;
		if (low >= floor) { landed = k; break; }
	}
	const tag = `drop${grid}_${cells}cell`;
	report(`${tag}_landed_ticks`, landed);
	report(`${tag}_fall_cells_s`, landed > 0 ? ((floor - top + 1) / (landed / 60)).toFixed(2) : "n/a");
	report(`${tag}_smax`, peak.toFixed(3));
	report(`${tag}_volume_drift`, (g.fillSurface.totalVolume() - volume0).toFixed(3));
}

upwelling(N);
if (N === 64) { drop(N, 1); drop(N, 3); }
