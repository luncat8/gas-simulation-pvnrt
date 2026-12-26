// Compare: smoothing the projected velocity BEFORE it advects T (conserves T exactly) vs T smoothing.
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2, idx = (x, y) => (y + 1) * W + x + 1;

function cbEnergy(g, x0, x1, y0, y1) {
	let e = 0, n = 0;
	for (let y = y0; y <= y1; y++)
		for (let x = x0; x <= x1; x++) {
			const i = idx(x, y);
			if (g.solid[i]) continue;
			const lap = 0.25 * (g.T[i - 1] + g.T[i + 1] + g.T[i - W] + g.T[i + W]);
			e += Math.abs(g.T[i] - lap); n++;
		}
	return e / n;
}
const floorCeil = (g) => {
	let f = 0, fc = 0, c = 0, cc = 0;
	for (let x = 1; x <= N; x++) { f += g.T[idx(x, N - 2)]; fc++; c += g.T[idx(x, 2)]; cc++; }
	return { floor: f / fc, ceil: c / cc };
};

const origStep = Water.prototype.step;
function install(opts) {
	Water.prototype.step = function () {
		// re-run the original but with velocity smoothing injected between project and transport
		const self = this;
		const origProject = this.project;
		// wrap project to smooth its output before it is used for advection/transport
		if (opts.vBefore) {
			this.project = function () {
				origProject.call(self);
				const { N, W, solid, u, v } = self, w = opts.vBefore;
				for (const arr of [u, v]) {
					const buf = arr === u ? self.fx : self.fy;
					for (let y = 1; y <= N; y++)
						for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
							if (solid[i]) continue;
							const c = arr[i]; let s = 2 * c, k = 2;
							if (x > 1 && !solid[i - 1]) { s += arr[i - 1]; k++; }
							if (x < N && !solid[i + 1]) { s += arr[i + 1]; k++; }
							buf[i] = s / k;
						}
					for (let y = 1; y <= N; y++)
						for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
							if (solid[i]) continue;
							const c = buf[i]; let s = 2 * c, k = 2;
							if (y > 1 && !solid[i - W]) { s += buf[i - W]; k++; }
							if (y < N && !solid[i + W]) { s += buf[i + W]; k++; }
							arr[i] = c + w * (s / k - c);
						}
				}
			};
		}
		origStep.call(self);
		this.project = origProject; // restore (harmless)
		if (opts.tSmooth) {
			const { N, W, solid, T } = this, w = opts.tSmooth, buf = this.q;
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
		}
	};
}

function trial(name, opts) {
	install(opts);
	const g = new Water(N, { ...DEFAULTS, depletion: 0, momentum: true, gravity: true });
	loadScene(g, "vertical");
	let peakCb = 0; const samples = [];
	for (let k = 0; k < 800; k++) {
		g.step();
		const cb = cbEnergy(g, 5, 20, 55, 62);
		if (cb > peakCb) peakCb = cb;
		if (k % 200 === 0 || k === 799) {
			const fc = floorCeil(g);
			samples.push(`t=${k} sMax=${g.sMax.toFixed(3)} cb=${cb.toFixed(3)} floor=${fc.floor.toFixed(1)} ceil=${fc.ceil.toFixed(1)}`);
		}
	}
	console.log(`\n[${name}] vBefore=${opts.vBefore} tSmooth=${opts.tSmooth}`);
	console.log("  " + samples.join("\n  "));
	console.log(`  peak local cb = ${peakCb.toFixed(3)}`);
}

trial("vBefore 0.15", { vBefore: 0.15 });
trial("vBefore 0.30", { vBefore: 0.30 });
trial("vBefore 0.15 + tSmooth 0.1", { vBefore: 0.15, tSmooth: 0.1 });
trial("tSmooth 0.15 (ref)", { tSmooth: 0.15 });
