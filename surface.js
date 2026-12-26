// owns: free water surface as one level per connected body: volumes, levels, wet cells, volume exchange
// edit for: level rule, volume transfer on relabel, source/sink/drain exchange

// Row y spans [y, y + 1] from the top of the grid and water fills from the bottom up to its level, so a
// cell's submerged share is clamp(y + 1 - level, 0, 1). A sliver below WET_MIN is float residue, not water.
const WET_MIN = 1e-6;

/** One level per body of water. A body is a connected cavity as Water labels it; the air above the level is part of it. */
class FreeSurface {
	constructor(N, W, fluid, solid) {
		this.N = N;
		this.W = W;
		this.fluid = fluid;
		this.solid = solid;
		const f = () => new Float64Array(W * W);
		this.volume = f();
		this.level = f();
		this.capacity = f();
		this.prevFrac = f();
		this.drain = f();
		this.x0 = f();
		this.x1 = f();
		this.y0 = f();
		this.y1 = f();
		this.wet = new Uint8Array(W * W);
		this.bodies = 0;
		this.inflow = 0;
		this.outflow = 0;
	}

	/** Remember each cell's submerged share under the labels that are about to be replaced. */
	capture() {
		const { N, W, prevFrac } = this;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) prevFrac[i] = this.fraction(i, y);
	}

	/** Bodies of a new labelling: capacity and bounding box of each. */
	measure(bodies) {
		const { N, W, fluid, capacity, x0, x1, y0, y1 } = this;
		this.bodies = bodies;
		for (let b = 1; b <= bodies; b++) {
			capacity[b] = 0;
			x0[b] = y0[b] = N;
			x1[b] = y1[b] = -1;
		}
		for (let y = 0; y < N; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
				const b = fluid[i];
				if (!b) continue;
				capacity[b]++;
				x0[b] = Math.min(x0[b], x);
				x1[b] = Math.max(x1[b], x);
				y0[b] = Math.min(y0[b], y);
				y1[b] = Math.max(y1[b], y);
			}
	}

	/** After a relabel: the bodies keep their water, or every body starts full. */
	relabel(bodies, transfer) {
		this.measure(bodies);
		if (transfer) this.transfer();
		else this.fillAll();
		this.refresh();
	}

	/** Each body keeps the water its cells held. A wall through water hands its share to what remains, in proportion to the water left in each body. */
	transfer() {
		const { N, W, fluid, solid, prevFrac, volume, bodies } = this;
		if (!bodies) return;
		let lost = 0, kept = 0;
		for (let b = 1; b <= bodies; b++) volume[b] = 0;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				if (solid[i]) lost += prevFrac[i];
				else volume[fluid[i]] += prevFrac[i];
			}
		for (let b = 1; b <= bodies; b++) kept += volume[b];
		for (let b = 1; b <= bodies; b++) volume[b] = kept > 0 ? volume[b] * (1 + lost / kept) : lost / bodies;
	}

	fillAll() {
		for (let b = 1; b <= this.bodies; b++) this.volume[b] = this.capacity[b];
	}

	/** Levels and wet cells of every body from its volume. */
	refresh() {
		this.wet.fill(0);
		for (let b = 1; b <= this.bodies; b++) this.place(b, this.volume[b]);
	}

	/** Set body b's volume, clamped to what its cells hold, and derive its level and wet cells. */
	place(b, amount) {
		this.volume[b] = Math.max(0, Math.min(this.capacity[b], amount));
		this.level[b] = this.levelOf(b);
		this.paintWet(b);
	}

	/** Volume body b holds when its level sits at row `row`: every cell of that row and below. */
	volumeBelow(b, row) {
		let sum = 0;
		for (let y = Math.max(row, this.y0[b]); y <= this.y1[b]; y++) sum += this.rowWidth(b, y);
		return sum;
	}

	/** Level of body b, walking up from its bottom row until the volume is used up inside one row. */
	levelOf(b) {
		const target = this.volume[b];
		let below = 0;
		for (let y = this.y1[b]; y >= this.y0[b]; y--) {
			const w = this.rowWidth(b, y);
			if (!w) continue;
			if (below + w >= target) return y + 1 - (target - below) / w;
			below += w;
		}
		return this.y0[b];
	}

	rowWidth(b, y) {
		const { W, fluid } = this;
		let n = 0;
		for (let x = this.x0[b], i = (y + 1) * W + x + 1, e = this.x1[b]; x <= e; x++, i++) if (fluid[i] === b) n++;
		return n;
	}

	paintWet(b) {
		const { W, fluid, wet } = this, level = this.level[b];
		for (let y = this.y0[b]; y <= this.y1[b]; y++)
			for (let x = this.x0[b], i = (y + 1) * W + x + 1, e = this.x1[b]; x <= e; x++, i++)
				if (fluid[i] === b) wet[i] = y + 1 - level > WET_MIN ? 1 : 0;
	}

	/** Share of cell i in row y under the level of its body, 0 to 1. */
	fraction(i, y) {
		const b = this.fluid[i];
		if (!b) return 0;
		return Math.min(1, Math.max(0, y + 1 - this.level[b]));
	}

	/** One tick of volume. Each source group adds `rate`, each sink group takes `rate` and the ambient drain takes from wet cells. A body accepts only what fits and gives only what it holds. */
	exchange(bodyIn, bodyOut, rate, deplete) {
		const { N, W, fluid, wet, drain, volume, capacity, bodies } = this;
		for (let b = 1; b <= bodies; b++) drain[b] = 0;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) if (wet[i]) drain[fluid[i]] += deplete[i];
		this.inflow = this.outflow = 0;
		for (let b = 1; b <= bodies; b++) {
			const before = volume[b];
			const added = Math.min(bodyIn[b] * rate * TICK, capacity[b] - before);
			const taken = Math.min((bodyOut[b] * rate + drain[b]) * TICK, before + added);
			this.inflow += added;
			this.outflow += taken;
			if (added || taken) this.place(b, before + added - taken);
		}
	}

	totalVolume() {
		let sum = 0;
		for (let b = 1; b <= this.bodies; b++) sum += this.volume[b];
		return sum;
	}
}
