// owns: free water surface as one level per connected water component: volumes, levels, wet cells, volume exchange
// edit for: level rule, component split/merge on relabel, source/sink/drain exchange

// Row y spans [y, y + 1] from the top of the grid and water fills from the bottom up to its level, so a
// cell's submerged share is clamp(y + 1 - level, 0, 1). A sliver below WET_MIN is float residue, not water.
const WET_MIN = 1e-6;
const RELABEL_MAX_ITERS = 8;

/** One level per connected water body. Chambers connected only above the water level keep separate levels. */
class FreeSurface {
	constructor(N, W, fluid, solid) {
		this.N = N;
		this.W = W;
		this.fluid = fluid; // static cavities (owned by Water, used by velocity solver)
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
		this.body = new Int32Array(W * W);
		this.wet = new Uint8Array(W * W);
		this.prevWet = new Uint8Array(W * W);
		this.stack = new Int32Array(W * W);
		this.bodies = 0;
		this.inflow = 0;
		this.outflow = 0;
		this.lastIters = 0;
		this.componentMode = false;
	}

	/** Remember each cell's submerged share under the labels that are about to be replaced. */
	capture() {
		const { N, W, prevFrac } = this;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) prevFrac[i] = this.fraction(i, y);
	}

	/** Bodies of a cavity labelling (surface off or full-domain): capacity and bounding box of each. */
	measure(bodies) {
		const { N, W, fluid, body, capacity, x0, x1, y0, y1 } = this;
		this.bodies = bodies;
		for (let b = 1; b <= bodies; b++) {
			capacity[b] = 0;
			x0[b] = y0[b] = N;
			x1[b] = y1[b] = -1;
		}
		for (let y = 0; y < N; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
				const b = fluid[i];
				body[i] = b;
				if (!b) continue;
				capacity[b]++;
				x0[b] = Math.min(x0[b], x);
				x1[b] = Math.max(x1[b], x);
				y0[b] = Math.min(y0[b], y);
				y1[b] = Math.max(y1[b], y);
			}
	}

	/** After a cavity relabel: keep previous water (transfer) or start every body full. */
	relabel(bodies, transfer) {
		this.componentMode = transfer;
		if (!transfer) {
			this.measure(bodies);
			this.fillAll();
			this.refresh();
			this.lastIters = 0;
			return;
		}
		this.relabelComponents(true);
	}

	/** Recompute water components from current wet cells (or prevFrac when coming from a map edit).
	 *  Preserves volume across splits, merges, and wall edits; converges wet set in at most RELABEL_MAX_ITERS. */
	relabelComponents(fromPrevFrac = false) {
		const { N, W, solid, wet, prevWet, prevFrac, body, volume, level, capacity } = this;
		if (fromPrevFrac) {
			// Seed wet from cells that held water before the edit.
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++)
					wet[i] = !solid[i] && prevFrac[i] > WET_MIN ? 1 : 0;
		}

		let iters = 0;
		let lost = 0;
		if (fromPrevFrac) {
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++)
					if (solid[i]) lost += prevFrac[i];
		}

		for (iters = 1; iters <= RELABEL_MAX_ITERS; iters++) {
			prevWet.set(wet);
			if (!fromPrevFrac) this.capture();
			const nBodies = this.labelWetComponents();
			this.bodies = nBodies;

			if (!nBodies) {
				wet.fill(0);
				this.lastIters = iters;
				return;
			}

			// Volume of each component from previous submerged shares.
			let kept = 0;
			for (let b = 1; b <= nBodies; b++) {
				volume[b] = 0;
				capacity[b] = 0;
			}
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const b = body[i];
					if (!b) continue;
					volume[b] += prevFrac[i];
					kept += prevFrac[i];
				}
			if (fromPrevFrac && lost > 0) {
				for (let b = 1; b <= nBodies; b++)
					volume[b] = kept > 0 ? volume[b] * (1 + lost / kept) : lost / nBodies;
			}
			fromPrevFrac = false;
			lost = 0;

			// Compute capacity of each body's static cavity as upper bound.
			const { fluid } = this;
			const cavCap = new Int32Array(nBodies + 1);
			const bodyCav = new Int32Array(nBodies + 1);
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const b = body[i];
					if (b && !bodyCav[b]) bodyCav[b] = fluid[i];
				}
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const c = fluid[i];
					if (!c) continue;
					for (let b = 1; b <= nBodies; b++) if (bodyCav[b] === c) cavCap[b]++;
				}
			for (let b = 1; b <= nBodies; b++) capacity[b] = cavCap[b];

			// Solve level for each body over its current region, then expand underwater reachability.
			wet.fill(0);
			for (let b = 1; b <= nBodies; b++) {
				const L = this.levelOfBody(b);
				level[b] = L;
				this.expandWet(b, L);
			}

			let same = true;
			for (let y = 0; y < N && same; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					if (wet[i] !== prevWet[i]) {
						same = false;
						break;
					}
				}
			if (same) break;
		}
		this.lastIters = Math.min(iters, RELABEL_MAX_ITERS);
	}

	/** 4-neighbour flood fill over current `wet` cells into `this.body`. */
	labelWetComponents() {
		const { N, W, solid, wet, body, stack, x0, x1, y0, y1 } = this;
		body.fill(0);
		let count = 0;
		for (let y = 0; y < N; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
				if (!wet[i] || solid[i] || body[i]) continue;
				const id = ++count;
				let top = 0;
				body[i] = id;
				x0[id] = x1[id] = x;
				y0[id] = y1[id] = y;
				stack[top++] = i;
				while (top > 0) {
					const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
					const gx = cx - 1;
					if (gx < x0[id]) x0[id] = gx;
					if (gx > x1[id]) x1[id] = gx;
					if (cy < y0[id]) y0[id] = cy;
					if (cy > y1[id]) y1[id] = cy;
					if (cx > 1 && wet[c - 1] && !solid[c - 1] && !body[c - 1]) {
						body[c - 1] = id;
						stack[top++] = c - 1;
					}
					if (cx < N && wet[c + 1] && !solid[c + 1] && !body[c + 1]) {
						body[c + 1] = id;
						stack[top++] = c + 1;
					}
					if (cy > 0 && wet[c - W] && !solid[c - W] && !body[c - W]) {
						body[c - W] = id;
						stack[top++] = c - W;
					}
					if (cy < N - 1 && wet[c + W] && !solid[c + W] && !body[c + W]) {
						body[c + W] = id;
						stack[top++] = c + W;
					}
				}
			}
		return count;
	}

	/** Mark cells reachable from body `b` through non-solid cells at or below level `L`. */
	expandWet(b, L) {
		const { N, W, solid, body, wet, stack } = this;
		let top = 0;
		for (let y = this.y0[b]; y <= this.y1[b]; y++) {
			if (y + 1 - L <= WET_MIN) continue;
			for (let x = this.x0[b], i = (y + 1) * W + x + 1, e = this.x1[b]; x <= e; x++, i++) {
				if (body[i] === b && !wet[i]) {
					wet[i] = 1;
					stack[top++] = i;
				}
			}
		}
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			if (cy + 1 - L <= WET_MIN) continue;
			if (cx > 1 && !solid[c - 1] && !wet[c - 1]) {
				wet[c - 1] = 1;
				stack[top++] = c - 1;
			}
			if (cx < N && !solid[c + 1] && !wet[c + 1]) {
				wet[c + 1] = 1;
				stack[top++] = c + 1;
			}
			if (cy > 0 && !solid[c - W] && !wet[c - W] && cy - L > WET_MIN) {
				wet[c - W] = 1;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && !solid[c + W] && !wet[c + W]) {
				wet[c + W] = 1;
				stack[top++] = c + W;
			}
		}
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
		this.level[b] = this.levelOfBody(b);
		this.paintWet(b);
	}

	/** Volume body b holds when its level sits at row `row`: every cell of that row and below. */
	volumeBelow(b, row) {
		let sum = 0;
		for (let y = Math.max(row, this.y0[b]); y <= this.y1[b]; y++) sum += this.rowWidth(b, y);
		return sum;
	}

	/** Level of body b, walking up from its bottom row until the volume is used up inside one row. */
	levelOfBody(b) {
		const target = this.volume[b];
		let below = 0;
		let topW = 0;
		for (let y = this.y1[b]; y >= this.y0[b]; y--) {
			const w = this.rowWidth(b, y);
			if (!w) continue;
			topW = w;
			if (below + w >= target) return y + 1 - (target - below) / w;
			below += w;
		}
		return topW > 0 ? this.y0[b] - (target - below) / topW : this.y0[b];
	}

	/** Backward-compatible alias. */
	levelOf(b) {
		return this.levelOfBody(b);
	}

	rowWidth(b, y) {
		const { W, body } = this;
		let n = 0;
		for (let x = this.x0[b], i = (y + 1) * W + x + 1, e = this.x1[b]; x <= e; x++, i++) if (body[i] === b) n++;
		return n;
	}

	paintWet(b) {
		const { W, body, wet } = this, level = this.level[b];
		for (let y = this.y0[b]; y <= this.y1[b]; y++)
			for (let x = this.x0[b], i = (y + 1) * W + x + 1, e = this.x1[b]; x <= e; x++, i++)
				if (body[i] === b) wet[i] = y + 1 - level > WET_MIN ? 1 : 0;
		// Also mark cells immediately above y0[b] when level rises into a new row, so capture() keeps their share.
		const top = Math.max(0, Math.floor(level));
		for (let y = top; y < this.y0[b]; y++) {
			if (y + 1 - level <= WET_MIN) continue;
			for (let x = this.x0[b], i = (y + 1) * W + x + 1, e = this.x1[b]; x <= e; x++, i++)
				if (!this.solid[i] && !body[i] && body[i + W] === b) {
					body[i] = b;
					wet[i] = 1;
				}
		}
		if (top < this.y0[b]) this.y0[b] = top;
	}

	/** Share of cell i in row y under the level of its body, 0 to 1. */
	fraction(i, y) {
		const b = this.body[i];
		if (!b) return 0;
		return Math.min(1, Math.max(0, y + 1 - this.level[b]));
	}

	/** Seed a region reachable from `cell` at or below `row` and assign it a water body.
	 *  Used by scene setup so chambers connected only above `row` remain separate bodies. */
	setLevelAt(cell, row) {
		const { N, W, fluid, solid, wet, body, prevFrac, stack, x0, x1, y0, y1 } = this;
		if (solid[cell]) return;
		const cy0 = ((cell / W) | 0) - 1;
		this.capture();
		// Clear the existing water in the cavity containing `cell` so lowering its level doesn't leave old water above `row`.
		const oldCav = fluid[cell];
		const oldB = body[cell];
		if (row >= N) {
			if (oldB) {
				for (let y = y0[oldB]; y <= y1[oldB]; y++)
					for (let x = x0[oldB], i = (y + 1) * W + x + 1, e = x1[oldB]; x <= e; x++, i++)
						if (body[i] === oldB) {
							prevFrac[i] = 0;
							wet[i] = 0;
						}
				this.relabelComponents(true);
			}
			return;
		}
		if (oldB) {
			for (let y = y0[oldB]; y <= y1[oldB]; y++)
				for (let x = x0[oldB], i = (y + 1) * W + x + 1, e = x1[oldB]; x <= e; x++, i++)
					if (body[i] === oldB) {
						prevFrac[i] = 0;
						wet[i] = 0;
					}
		} else if (oldCav) {
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++)
					if (fluid[i] === oldCav) {
						prevFrac[i] = 0;
						wet[i] = 0;
					}
		}
		if (cy0 + 1 <= row) {
			// Caller passed a cell above the target level (e.g. top-left corner of a tank): fill the cavity below `row`.
			for (let y = Math.max(0, Math.floor(row)); y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++)
					if (fluid[i] === oldCav && !solid[i]) {
						wet[i] = 1;
						prevFrac[i] = Math.min(1, Math.max(0, y + 1 - row));
					}
			this.relabelComponents(true);
			return;
		}
		let top = 0;
		stack[top++] = cell;
		const seen = new Uint8Array(W * W);
		seen[cell] = 1;
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			if (cy + 1 <= row) continue;
			wet[c] = 1;
			prevFrac[c] = Math.min(1, Math.max(0, cy + 1 - row));
			if (cx > 1 && !solid[c - 1] && !seen[c - 1]) {
				seen[c - 1] = 1;
				stack[top++] = c - 1;
			}
			if (cx < N && !solid[c + 1] && !seen[c + 1]) {
				seen[c + 1] = 1;
				stack[top++] = c + 1;
			}
			if (cy > 0 && !solid[c - W] && !seen[c - W] && cy > row) {
				seen[c - W] = 1;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && !solid[c + W] && !seen[c + W]) {
				seen[c + W] = 1;
				stack[top++] = c + W;
			}
		}
		this.relabelComponents(true);
	}

	/** One tick of volume. Each source group adds `rate`, each sink group takes `rate` and the ambient drain takes from wet cells.
	 *  Uses water-component bodies when `componentMode` is active; triggers relabel if a level crosses a row boundary. */
	exchange(bodyIn, bodyOut, rate, deplete, srcGroup, sinkGroup, srcSize, sinkSize) {
		const { N, W, fluid, body, wet, drain, volume, capacity, bodies } = this;
		if (!this.componentMode) {
			// Legacy cavity mode (0.6.2 fallback)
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
			return;
		}

		// Count wet-body drain and map source/sink groups onto water bodies.
		for (let b = 1; b <= bodies; b++) drain[b] = 0;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) if (wet[i]) drain[body[i]] += deplete[i];

		const addedByBody = new Float64Array(bodies + 1);
		const takenByBody = new Float64Array(bodies + 1);
		let newWet = false;
		const drySeeds = [];

		if (srcGroup && srcSize) {
			const seen = new Uint8Array(srcSize.length);
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const g = srcGroup[i];
					if (!g || seen[g]) continue;
					seen[g] = 1;
					const b = body[i];
					if (b) {
						addedByBody[b] += rate * TICK;
					} else {
						drySeeds.push(i);
						newWet = true;
					}
				}
		}

		if (sinkGroup && sinkSize) {
			const seen = new Uint8Array(sinkSize.length);
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const g = sinkGroup[i];
					if (!g || seen[g]) continue;
					seen[g] = 1;
					const b = body[i];
					if (b) takenByBody[b] += rate * TICK;
				}
		}

		this.inflow = this.outflow = 0;
		let topologyChanged = newWet;
		for (let b = 1; b <= bodies; b++) {
			const before = volume[b];
			const oldRow = Math.floor(this.level[b]);
			const added = Math.min(addedByBody[b], Math.max(0, capacity[b] - before));
			const taken = Math.min(takenByBody[b] + drain[b] * TICK, before + added);
			this.inflow += added;
			this.outflow += taken;
			if (added || taken) {
				this.place(b, before + added - taken);
				if (Math.floor(this.level[b]) !== oldRow) topologyChanged = true;
			}
		}
		if (newWet) {
			this.capture();
			for (const cell of drySeeds) {
				const amount = Math.min(1, rate * TICK);
				this.inflow += amount;
				wet[cell] = 1;
				this.prevFrac[cell] = amount;
			}
			this.relabelComponents(true);
		} else if (topologyChanged) {
			this.relabelComponents(false);
		}
	}

	totalVolume() {
		let sum = 0;
		for (let b = 1; b <= this.bodies; b++) sum += this.volume[b];
		return sum;
	}
}
