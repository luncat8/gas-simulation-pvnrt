// owns: the free-surface look — one drawn surface edge per column, volume-weighted smoothing, and the droplet pass for detached water
// edit for: smoothing taps, droplet shape, streak rule

// A partial cell is not a step. The fill path draws the boundary at the column's smoothed surface edge
// instead of blending each cell toward air on its own: a hill reads as one line, the crossing row as a
// slope, and a thin film above the line stays faint but visible (it is real water; the friction and
// temperature views are for it). Nothing here writes to the solver: heights, droplets and pixels only.

const SURFACE_FILM_FADE = 0.35; // coverage of a film cell above the line, as a fraction of its fill
const DROP_ALPHA = 1.4;         // droplet coverage per unit fill
const DROP_MIN = 0.12;          // a thin film still reads as a speck, never as nothing
const SKY_TINT = 0.6;           // how far a fast drop is brightened toward the sky
const STREAK_ALPHA = 0.5;       // half coverage for the one-cell streak in the motion direction

// packed ABGR, like view.js; duplicated so this file stands alone as a classic script
const wvPack = (r, g, b) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const WV_AIR = wvPack(91, 100, 112);
const wvLerp = (a, b, t) => a + (b - a) * t;
const wvMix = (a, b, t) => wvPack(
	Math.round(wvLerp(a & 255, b & 255, t)),
	Math.round(wvLerp((a >> 8) & 255, (b >> 8) & 255, t)),
	Math.round(wvLerp((a >> 16) & 255, (b >> 16) & 255, t)));
/** Blend `color` toward the air colour by `f`, without the f >= 1 fast path. */
const wvBlendAir = (color, f) => f >= 1 ? color : wvMix(color, WV_AIR, 1 - f);

class WaterView {
	constructor(N) {
		this.N = N;
		this.h = new Float32Array(N);      // drawn surface edge per column, cells from the top (fraction inside the film row)
		this.raw = new Float32Array(N);    // the unsmoothed edge the taps read
		this.vol = new Float32Array(N);    // water volume per column: the smoothing weight
		this.wall = new Uint8Array(N);     // 1 when every cell of the column is solid (a divider)
		this.drops = new Int32Array(N * N);
		this.dropCount = 0;
	}

	/** One pass over the grid: per-column edges and smoothing; resets the droplet list. */
	surface(g) {
		const { N, W } = g, fill = g.fillSurface, fa = fill.fill, bulk = fill.bulk, wet = fill.wet, solid = g.solid, detached = fill.detached;
		const { h, raw, vol, wall } = this;
		for (let x = 0; x < N; x++) {
			const j = x + 1;
			let wallCol = 1, firstBulk = -1, firstWet = -1, sum = 0;
			for (let y = 0; y < N; y++) {
				const i = (y + 1) * W + j;
				if (!solid[i]) wallCol = 0;
				if (detached[i]) continue; // droplets ride above the body; they are drawn by the spray pass, not by the line
				const f = fa[i];
				sum += f;
				if (firstWet < 0 && wet[i]) firstWet = y;
				if (firstBulk < 0 && bulk[i]) firstBulk = y;
			}
			wall[x] = wallCol;
			vol[x] = sum;
			// the edge sits inside the film row above the body's first bulk cell: b - fill[b-1].
			// a film with no bulk below edges inside itself the same way; an empty column sits at the bottom edge.
			const b = firstBulk >= 0 ? firstBulk : firstWet >= 0 ? firstWet + 1 : N;
			const film = b > 0 && b <= N ? fa[b * W + j] : 0; // cell row b-1
			raw[x] = b - film;
		}
		// 3-tap volume-weighted average: an empty column (weight 0) cannot drag a neighbour down,
		// and a tap over a wall repeats this column (flat extrapolation), like the pressure sweep.
		for (let x = 0; x < N; x++) {
			if (vol[x] === 0) { h[x] = raw[x]; continue; } // a column with no water is air top to bottom
			const l = x > 0 && !wall[x - 1] ? x - 1 : x, r = x + 1 < N && !wall[x + 1] ? x + 1 : x;
			const wl = vol[l], wc = vol[x], wr = vol[r], w = wl + wc + wr;
			h[x] = w > 0 ? (wl * raw[l] + wc * raw[x] + wr * raw[r]) / w : raw[x];
		}
		this.dropCount = 0;
		return this;
	}

	/** Register a detached cell; the painters call this during their cell loop. */
	collect(i) {
		if (this.dropCount < this.drops.length) this.drops[this.dropCount++] = i;
	}

	/** The fill-path pixel for a field colour: full body below the line, a slope on the crossing row, faint film above it. r is the 0-based pixel row. */
	surfacePixel(color, f, r, x) {
		const cov = r + 1 - this.h[x];
		if (cov >= 1) return color;
		if (cov <= 0) return f > 0 ? wvBlendAir(color, f * SURFACE_FILM_FADE) : WV_AIR;
		return wvBlendAir(color, cov);
	}

	/** Droplets: sky-brightened blobs at fill-proportional coverage, half-coverage streak in the motion direction. */
	spray(g, px) {
		const { N, W } = g, fill = g.fillSurface, fa = fill.fill, { u, v } = g, fall = fill.fallSpeed;
		for (let d = 0; d < this.dropCount; d++) {
			const i = this.drops[d];
			const x = (i % W) - 1, y = Math.floor(i / W) - 1, o = y * N + x;
			const f = fa[i];
			const a = u[i] + u[i - 1], b = v[i] + v[i - W];
			const t = Math.min(1, Math.sqrt(a * a + b * b) / fall);
			const alpha = Math.min(1, Math.max(DROP_MIN, DROP_ALPHA * f));
			const body = wvMix(px[o], WV_AIR, SKY_TINT * t);
			px[o] = wvMix(WV_AIR, body, alpha);
			const fv = v[i] + v[i - W];
			if (Math.abs(fv) > fall * 0.5) {
				const sy = Math.min(N - 1, Math.max(0, y + (fv > 0 ? 1 : -1)));
				px[sy * N + x] = wvMix(px[sy * N + x], body, STREAK_ALPHA);
			}
		}
		this.dropCount = 0;
	}
}
