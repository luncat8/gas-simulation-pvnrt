// Find which fix removes the local grid-scale checkerboard without killing convection.
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const N = 64, W = N + 2, idx = (x, y) => (y + 1) * W + x + 1;

// Local high-frequency residual of T: deviation from the 4-neighbour average (isolates checkerboard).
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

// ---- candidate fixes installed as prototype patches ----
const origStep = Water.prototype.step;
const origSmooth = Water.prototype.smoothBuoyancy;

function install(opts) {
	Water.prototype.step = function () {
		origStep.call(this);
		const { N, W, solid, T, u, v } = this;
		if (opts.tSmooth) {
			// gentle [1,2,1] blend on T, one pass, weight w
			const w = opts.tSmooth, buf = this.q; // reuse q scratch (unused mid-tick here)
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
					T[i] = T[i] + w * (s / k - T[i]);
				}
		}
		if (opts.vSmooth) {
			const w = opts.vSmooth;
			for (const arr of [u, v]) {
				const buf = arr === u ? this.fx : this.fy;
				for (let y = 1; y <= N; y++)
					for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
						if (solid[i] || (arr === u && (x === N || solid[i + 1])) || (arr === v && (y === N || solid[i + W]))) continue;
						const c = arr[i]; let s = 2 * c, k = 2;
						if (x > 1 && !solid[i - 1]) { s += arr[i - 1]; k++; }
						if (x < N && !solid[i + 1]) { s += arr[i + 1]; k++; }
						buf[i] = s / k;
					}
				for (let y = 1; y <= N; y++)
					for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
						if (solid[i] || (arr === u && (x === N || solid[i + 1])) || (arr === v && (y === N || solid[i + W]))) continue;
						const c = buf[i]; let s = 2 * c, k = 2;
						if (y > 1 && !solid[i - W]) { s += buf[i - W]; k++; }
						if (y < N && !solid[i + W]) { s += buf[i + W]; k++; }
						arr[i] = c + w * (s / k - c);
					}
			}
		}
	};
	Water.prototype.smoothBuoyancy = function () {
		if (!opts.blur) return;
		origSmooth.call(this);
	};
}

function trial(name, opts, par) {
	install(opts);
	const g = new Water(N, { ...DEFAULTS, depletion: 0, ...par });
	loadScene(g, "vertical");
	let peakCb = 0; const samples = [];
	for (let k = 0; k < 800; k++) {
		g.step();
		const cb = cbEnergy(g, 5, 20, 55, 62); // left/hot region near heater
		if (cb > peakCb) peakCb = cb;
		if (k % 200 === 0 || k === 799) {
			const fc = floorCeil(g);
			samples.push(`t=${k} sMax=${g.sMax.toFixed(3)} cb=${cb.toFixed(3)} floor=${fc.floor.toFixed(1)} ceil=${fc.ceil.toFixed(1)}`);
		}
	}
	console.log(`\n[${name}] blur=${opts.blur} tSmooth=${opts.tSmooth} vSmooth=${opts.vSmooth}`);
	console.log("  " + samples.join("\n  "));
	console.log(`  peak local cb over run = ${peakCb.toFixed(3)}  (lower = cleaner; want < ~0.3)`);
}

const base = { momentum: true, gravity: true };
trial("current (blur only)", { blur: true }, base);
trial("+ T smooth 0.15", { blur: true, tSmooth: 0.15 }, base);
trial("+ T smooth 0.30", { blur: true, tSmooth: 0.30 }, base);
trial("+ V smooth 0.15", { blur: true, vSmooth: 0.15 }, base);
trial("+ V smooth 0.30", { blur: true, vSmooth: 0.30 }, base);
trial("+ T smooth 0.2 + V smooth 0.2", { blur: true, tSmooth: 0.2, vSmooth: 0.2 }, base);
