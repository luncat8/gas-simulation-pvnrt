// Tune the anti-alias weight: kill the startup checkerboard (bulk high-freq residual) without killing convection.
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2, idx = (x, y) => (y + 1) * W + x + 1;

function bulkCb(g) { // high-freq residual in the bulk (no heater/cooler step), pure checkerboard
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
const bulkSpread = (g) => { // how much the bulk has mixed (max-min in bulk)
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
		const { N, W, solid, T } = this, buf = this.q;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const c = T[i]; let s = 2 * c, k = 2;
				if (x > 1 && !solid[i - 1]) { s += T[i - 1]; k++; }
				if (x < N && !solid[i + 1]) { s += T[i + 1]; k++; }
				buf[i] = s / k;
			}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const c = buf[i]; let s = 2 * c, k = 2;
				if (y > 1 && !solid[i - W]) { s += buf[i - W]; k++; }
				if (y < N && !solid[i + W]) { s += buf[i + W]; k++; }
				T[i] = c + w * (s / k - c);
			}
	};
}

function trial(name, w) {
	withSmooth(w);
	const g = new Water(N, { ...DEFAULTS, depletion: 0, momentum: true, gravity: true });
	loadScene(g, "vertical");
	const start = [];
	for (let k = 0; k < 60; k++) { g.step(); if (k === 2 || k === 10 || k === 30 || k === 59) start.push(`t${k}:bulkCb=${bulkCb(g).toFixed(3)}`); }
	for (let k = 60; k < 600; k++) g.step();
	console.log(`[w=${w}] startup ${start.join(" ")} | steady sMax=${g.sMax.toFixed(3)} bulkSpread=${bulkSpread(g).toFixed(1)}`);
}

trial("0.00", 0);
trial("0.03", 0.03);
trial("0.05", 0.05);
trial("0.08", 0.08);
trial("0.12", 0.12);
