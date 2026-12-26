// Conservative (Laplacian / explicit-diffusion) temperature anti-alias.
// T_new[i] = T[i] + w * sum_{fluid nb}(T[nb]-T[i])  -> sum is EXACTLY conserved
// because every fluid-fluid edge is counted twice with opposite signs.
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2, idx = (x, y) => (y + 1) * W + x + 1;
const sumT = (g) => { let s = 0; for (let i = 0; i < g.T.length; i++) s += g.T[i]; return s; };

function bulkCb(g) {
	let e = 0, n = 0;
	for (let y = 18; y <= 46; y++)
		for (let x = 18; x <= 54; x++) {
			const i = idx(x, y);
			if (g.solid[i]) continue;
			const lap = 0.25 * (g.T[i - 1] + g.T[i + 1] + g.T[i - W] + g.T[i + W]);
			e += Math.abs(g.T[i] - lap); n++;
		}
	return e / n;
}
const bulkSpread = (g) => {
	let lo = 1e9, hi = -1e9;
	for (let y = 18; y <= 46; y++)
		for (let x = 18; x <= 54; x++) { const i = idx(x, y); if (g.solid[i]) continue; lo = Math.min(lo, g.T[i]); hi = Math.max(hi, g.T[i]); }
	return hi - lo;
};

const origStep = Water.prototype.step;
function withSmooth(w) {
	Water.prototype.step = function () {
		origStep.call(this);
		if (w <= 0) return;
		const { N, W, solid, T } = this;
		for (let y = 1; y <= N; y++) {
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (solid[i]) continue;
				let d = 0;
				if (x > 1 && !solid[i - 1]) d += T[i - 1] - T[i];
				if (x < N && !solid[i + 1]) d += T[i + 1] - T[i];
				if (y > 1 && !solid[i - W]) d += T[i - W] - T[i];
				if (y < N && !solid[i + W]) d += T[i + W] - T[i];
				T[i] += w * d;
			}
		}
	};
}

function trial(name, w, doConserveCheck) {
	withSmooth(w);
	const g = new Water(N, { ...DEFAULTS, depletion: 0, momentum: true, gravity: true });
	loadScene(g, "vertical");
	const s0 = sumT(g);
	const start = [];
	for (let k = 0; k < 60; k++) { g.step(); if (k === 2 || k === 10 || k === 30 || k === 59) start.push(`t${k}:${bulkCb(g).toFixed(3)}`); }
	for (let k = 60; k < 600; k++) g.step();
	const drift = Math.abs(sumT(g) / s0 - 1);
	console.log(`[w=${w}] startup bulkCb ${start.join(" ")} | steady sMax=${g.sMax.toFixed(3)} spread=${bulkSpread(g).toFixed(1)} drift=${drift.toExponential(2)}`);
}

trial("0.00", 0);
trial("0.02", 0.02);
trial("0.03", 0.03);
trial("0.04", 0.04);
trial("0.05", 0.05);
