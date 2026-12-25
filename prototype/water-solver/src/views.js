// owns: colour views of the water grid (head, speed, direction, friction, dye, source), auto colour range, legend
// edit for: view list, palette, range smoothing, legend text

const RAMP = makeRamp([[0.02, 0.03, 0.12], [0.05, 0.25, 0.5], [0.1, 0.6, 0.7], [0.6, 0.85, 0.7], [0.98, 0.95, 0.6]], 256);
const GREY = [0.35, 0.35, 0.38];
const GOLD = [1, 0.8, 0.2];
const INK = [0.05, 0.05, 0.07];
const RANGE_RELAX = 0.05; // per frame, how fast a shrinking range follows the data
const SPEED_FULL = 10; // cells/s that paints the direction view at full brightness

// `value` samples a scalar field at cell index i; `fixed` pins the range; `hue` and `category` are painted directly.
const VIEWS = {
	head: { label: "head", value: (w, i) => w.w[i] },
	speed: { label: "speed", value: (w, i) => Math.hypot(0.5 * (w.u[i] + w.u[i - 1]), 0.5 * (w.v[i] + w.v[i - w.W])) },
	friction: { label: "friction", value: (w, i) => w.fric[i], fixed: [-30, 60] },
	dye: { label: "dye", value: (w, i) => w.T[i] },
	direction: { label: "direction", hue: true },
	source: { label: "source", category: true },
};

function makeRamp(stops, n) {
	const out = new Uint8Array(n * 3);
	for (let k = 0; k < n; k++) {
		const f = (k / (n - 1)) * (stops.length - 1);
		const j = Math.min(stops.length - 2, Math.floor(f)), t = f - j;
		for (let c = 0; c < 3; c++) out[k * 3 + c] = 255 * (stops[j][c] * (1 - t) + stops[j + 1][c] * t);
	}
	return out;
}

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

// Hue channel of a full-saturation colour wheel, h in [0, 1).
function hueChannel(h, k) {
	return clamp01(Math.abs(((h + k) % 1) * 6 - 3) - 1);
}

class ViewPanel {
	constructor(canvas, legend, n) {
		this.canvas = canvas;
		this.legend = legend;
		this.n = n;
		canvas.width = n;
		canvas.height = n;
		this.ctx = canvas.getContext("2d");
		this.img = this.ctx.createImageData(n, n);
		this.vals = new Float32Array(n * n);
		this.grey = new Uint8Array(n * n);
		this.key = "head";
		this.lo = 0;
		this.hi = 1;
		this.fresh = true;
		this.frames = 0;
	}

	setView(key) {
		this.key = key;
		this.fresh = true;
	}

	draw(water) {
		const view = VIEWS[this.key];
		if (view.hue) this.paintHue(water);
		else if (view.category) this.paintCategory(water);
		else this.paintScalar(water, view);
		this.ctx.putImageData(this.img, 0, 0);
		if (this.frames++ % 10 === 0) this.updateLegend(view);
	}

	paintScalar(water, view) {
		this.sample(water, view);
		const { n, vals, grey, lo, hi, img } = this;
		const data = img.data, span = Math.max(hi - lo, 1e-9);
		for (let k = 0; k < n * n; k++) {
			const c = grey[k] ? null : ((clamp01((vals[k] - lo) / span) * 255) | 0) * 3;
			const r = c === null ? GREY[0] * 255 : RAMP[c];
			const g = c === null ? GREY[1] * 255 : RAMP[c + 1];
			const b = c === null ? GREY[2] * 255 : RAMP[c + 2];
			data[4 * k] = r; data[4 * k + 1] = g; data[4 * k + 2] = b; data[4 * k + 3] = 255;
		}
	}

	// Min and max over water cells only, then the range follows them with grow-fast, shrink-slow smoothing.
	sample(water, view) {
		const { N, W, solid, type } = water;
		const { n, vals, grey } = this;
		let lo = Infinity, hi = -Infinity;
		for (let y = 1; y <= N; y++)
			for (let x = 1; x <= N; x++) {
				const i = y * W + x, k = (y - 1) * n + (x - 1);
				const v = view.value(water, i);
				vals[k] = v;
				grey[k] = solid[i];
				if (solid[i] || type[i] === SOURCE) continue; // the hub's pile would hide the flow
				if (v < lo) lo = v;
				if (v > hi) hi = v;
			}
		if (view.fixed) { this.lo = view.fixed[0]; this.hi = view.fixed[1]; return; }
		if (lo > hi) { lo = 0; hi = 1; }
		this.smooth(lo, hi);
	}

	smooth(lo, hi) {
		if (this.fresh) { this.lo = lo; this.hi = hi; this.fresh = false; return; }
		this.hi = hi > this.hi ? hi : this.hi + (hi - this.hi) * RANGE_RELAX;
		this.lo = lo < this.lo ? lo : this.lo + (lo - this.lo) * RANGE_RELAX;
	}

	paintHue(water) {
		const { N, W, u, v, solid } = water;
		const data = this.img.data, n = this.n;
		for (let y = 1; y <= N; y++)
			for (let x = 1; x <= N; x++) {
				const i = y * W + x, k = (y - 1) * n + (x - 1);
				const ux = 0.5 * (u[i] + u[i - 1]), vy = 0.5 * (v[i] + v[i - W]);
				const speed = Math.hypot(ux, vy);
				const h = (Math.atan2(vy, ux) / (2 * Math.PI) + 1) % 1;
				const b = solid[i] ? 0 : clamp01(speed / SPEED_FULL);
				data[4 * k] = 255 * b * hueChannel(h, 0);
				data[4 * k + 1] = 255 * b * hueChannel(h, 2 / 3);
				data[4 * k + 2] = 255 * b * hueChannel(h, 1 / 3);
				data[4 * k + 3] = 255;
				if (solid[i]) { data[4 * k] = 255 * GREY[0]; data[4 * k + 1] = 255 * GREY[1]; data[4 * k + 2] = 255 * GREY[2]; }
			}
	}

	paintCategory(water) {
		const { N, W, type, solid } = water;
		const data = this.img.data, n = this.n;
		for (let y = 1; y <= N; y++)
			for (let x = 1; x <= N; x++) {
				const i = y * W + x, k = (y - 1) * n + (x - 1);
				const c = solid[i] ? GREY : type[i] === SOURCE ? GOLD : INK;
				data[4 * k] = 255 * c[0]; data[4 * k + 1] = 255 * c[1]; data[4 * k + 2] = 255 * c[2]; data[4 * k + 3] = 255;
			}
	}

	updateLegend(view) {
		if (view.category || view.hue) { this.legend.textContent = view.label; return; }
		this.legend.textContent = `${view.label}  ${this.lo.toFixed(2)} … ${this.hi.toFixed(2)}`;
	}
}
