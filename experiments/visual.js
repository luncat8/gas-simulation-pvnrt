// Visual patch at steady state: current vs T-smooth, to judge the real checkerboard by eye.
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2, idx = (x, y) => (y + 1) * W + x + 1;

function patch(g) {
	let s = `   y\\x`;
	for (let x = 5; x <= 18; x++) s += `\t${x}`;
	for (let y = 54; y <= 63; y++) {
		s += `\n${y}\t`;
		for (let x = 5; x <= 18; x++) {
			const i = idx(x, y);
			s += `${(g.solid[i] ? "WW" : g.T[i].toFixed(0))}\t`;
		}
	}
	return s;
}

function run(label, tSmooth) {
	const g = new Water(N, { ...DEFAULTS, depletion: 0, momentum: true, gravity: true });
	if (tSmooth) {
		const orig = Water.prototype.step;
		Water.prototype.step = function () {
			orig.call(this);
			const { N, W, solid, T } = this, w = tSmooth, buf = this.q;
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
	loadScene(g, "vertical");
	for (let k = 0; k < 600; k++) g.step();
	console.log(`\n===== ${label} (t=600) sMax=${g.sMax.toFixed(3)} =====` + patch(g));
}

run("CURRENT (no T smooth)", 0);
run("T smooth 0.15", 0.15);
run("T smooth 0.08", 0.08);
