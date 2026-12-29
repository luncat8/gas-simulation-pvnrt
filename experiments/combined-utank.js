// owns: combined U-tank balance diagnostics: levels, chamber gas pressure/temperature and conservation
// edit for: heated-chamber setup, level metric and run length

const { load } = require("./load.js");
const {
	CombinedSolver, COMBINED_DEFAULTS, COMBINED_SCENES, loadCombinedScene, P0, R, T0,
	SURFACE_PRESSURE_GAIN, GRAVITY,
} = load("combined");

const N = Number(process.argv[2] || 64);
let ticks = 7200;
const par = {};
for (const arg of process.argv.slice(3)) {
	const [key, raw] = arg.split("=");
	const value = raw === "true" ? true : raw === "false" ? false : Number(raw);
	if (key === "ticks") ticks = value;
	else par[key] = value;
}
const heatK = par.heatK || 0;

const g = new CombinedSolver(N, { ...COMBINED_DEFAULTS });
loadCombinedScene(g, "utube", COMBINED_SCENES);

const { W } = g, s = N / 64;
const idx = (x, y) => (y + 1) * W + x + 1;
const divider = Math.round(32 * s);
const fill = g.water.fillSurface.fill;

// Heat the left chamber's trapped gas to a uniform temperature at constant moles: pressure rises,
// volume has nowhere to go until the water surface moves.
if (heatK) {
	for (let y = 0; y < N; y++)
		for (let x = 0; x < divider; x++) {
			const i = idx(x, y);
			if (g.water.solid[i] || fill[i] > 1e-3 || g.gas.n[i] <= 0) continue;
			g.gas.T[i] = heatK;
			g.gas.U[i] = g.gas.n[i] * heatK;
			g.gas.p[i] = R * g.gas.U[i];
		}
	g.gas.hottest = Math.max(g.gas.hottest, heatK);
}

function column(x) {
	let sum = 0;
	for (let y = 0; y < N; y++) {
		const i = idx(x, y);
		if (!g.water.solid[i]) sum += fill[i];
	}
	return sum;
}
function chamber(x0, x1) {
	let p = 0, t = 0, n = 0, gasCells = 0, water = 0;
	for (let y = 0; y < N; y++)
		for (let x = x0; x < x1; x++) {
			const i = idx(x, y);
			if (g.water.solid[i]) continue;
			water += fill[i];
			if (fill[i] <= 1e-3 && g.gas.n[i] > 0) {
				p += g.gas.p[i];
				t += g.gas.T[i] * g.gas.n[i];
				n += g.gas.n[i];
				gasCells++;
			}
		}
	return {
		pMean: gasCells ? p / gasCells : 0,
		tMean: n ? t / n : 0,
		gasCells,
		water,
	};
}
const xL = Math.round(16 * s), xR = Math.round(48 * s);
const pocketP = (x) => P0 + g.surfacePressure[idx(x, 1)] / SURFACE_PRESSURE_GAIN;
const balanceKpaPerCell = ((GRAVITY * 64) / N) * (g.par.gForce ?? 1) / SURFACE_PRESSURE_GAIN;
const snap = (label) => {
	const L = chamber(1, divider), Rr = chamber(divider + 1, N - 1);
	const cL = column(xL), cR = column(xR);
	const pkL = pocketP(xL), pkR = pocketP(xR);
	const residual = (pkL - pkR) - balanceKpaPerCell * (cR - cL);
	console.log(
		`${label} t=${(g.time || 0).toFixed(1)} colL=${cL.toFixed(2)} colR=${cR.toFixed(2)} ` +
		`diff=${(cR - cL).toFixed(2)} pL=${L.pMean.toFixed(2)} pR=${Rr.pMean.toFixed(2)} ` +
		`dp=${(L.pMean - Rr.pMean).toFixed(2)} pkL=${pkL.toFixed(2)} pkR=${pkR.toFixed(2)} ` +
		`residual=${residual.toFixed(2)} TL=${L.tMean.toFixed(1)} TR=${Rr.tMean.toFixed(1)} ` +
		`gasCellsL=${L.gasCells} gasCellsR=${Rr.gasCells} vol=${g.volume.toFixed(2)} gasMass=${g.gas.mass.toFixed(4)} ` +
		`sMaxW=${g.water.sMax.toFixed(3)} sMaxG=${g.gas.sMax.toFixed(3)} subW=${g.water.sub} subG=${g.gas.sub}`,
	);
	return { L, Rr, cL, cR, pkL, pkR, residual };
};

const v0 = g.volume, m0 = g.gas.mass;
g.updateSurfacePressure();
snap("start");
let finite = true, maxSpeed = 0;
for (let k = 1; k <= ticks; k++) {
	g.step();
	maxSpeed = Math.max(maxSpeed, g.water.sMax, g.gas.sMax);
	if (k % 600 === 0) {
		finite = finite && [g.T, g.p, g.u, g.v, g.gas.n, g.gas.U, g.water.T, fill].every((a) => a.every(Number.isFinite));
		snap(`t${k}`);
	}
}
const end = snap("end");
console.log(`volume_drift=${(g.volume - v0).toFixed(6)} gas_mass_drift=${(g.gas.mass - m0).toFixed(8)}`);
console.log(`finite=${finite} max_speed=${maxSpeed.toFixed(3)} final_diff_cells=${Math.abs(end.cR - end.cL).toFixed(3)}`);
console.log(`final_dp_kpa=${(end.L.pMean - end.Rr.pMean).toFixed(3)} final_pocket_dp_kpa=${(end.pkL - end.pkR).toFixed(3)}`);
console.log(`balance_kpa_per_cell=${balanceKpaPerCell.toFixed(3)} final_residual_kpa=${end.residual.toFixed(3)} p0=${P0} t0=${T0}`);
