// owns: the water solver's free surface: one level per connected water body, its volume and wet cells, and the source/sink exchange
// edit for: the level rule, body merge/split on relabel, source/sink/drain exchange

// Row y spans [y, y + 1] from the top of the grid and a body fills from the bottom of the space it holds up to its
// level, so a cell's share of water is clamp(y + 1 - level, 0, 1). A sliver under WET_MIN is float residue, not
// water.
const WET_MIN = 1e-6;
// A body's footprint grows upward while its water does not fit: each pass claims the cells it reaches under the
// new level and re-levels. The scenes settle in one pass, a spill over a divider takes two or three.
const LEVEL_PASSES = 6;
// A map edit or a split re-derives the bodies from the wet cells. Two passes settle the usual edit.
const RELABEL_PASSES = 8;

/** The water of one solver as bodies: masses of water that share one level, each on a footprint of cells it fills.
 *  A body only reaches cells it can get to under water, so two chambers joined above the level keep separate
 *  levels until one rises over the join; the spill then joins them into one body at one level. */
class FreeSurface {
	constructor(N, W, fluid, solid) {
		this.N = N;
		this.W = W;
		this.fluid = fluid; // static cavities, owned by Water: a body never leaves the cavity it sits in
		this.solid = solid;
		const cells = W * W;
		this.volume = new Float64Array(cells); // water in a body, in cells
		this.level = new Float64Array(cells); // the body's surface, a row coordinate from the top
		this.seed = new Int32Array(cells); // its deepest cell: where its water starts from
		this.capacity = new Float64Array(cells); // water a static cavity holds, per cavity id
		this.cavitySeed = new Int32Array(cells); // deepest cell of a cavity
		this.body = new Int32Array(cells); // body label per cell: the footprint of the body, 0 for free space
		this.alive = new Uint8Array(cells);
		this.wet = new Uint8Array(cells);
		this.prevWet = new Uint8Array(cells);
		this.share = new Float64Array(cells); // submerged fraction per cell: what the paint, the probe and the transfer read
		this.drain = new Float64Array(cells);
		this.gain = new Float64Array(cells);
		this.loss = new Float64Array(cells);
		this.x0 = new Int32Array(cells); // footprint box of a body, the limits of every scan over it
		this.x1 = new Int32Array(cells);
		this.y0 = new Int32Array(cells);
		this.y1 = new Int32Array(cells);
		this.stack = new Int32Array(cells);
		this.seen = new Uint32Array(cells);
		this.region = new Int32Array(cells);
		this.rowCnt = new Int32Array(N);
		this.groupStamp = new Uint32Array(cells);
		this.groupBody = new Int32Array(cells);
		this.cavities = 0;
		this.bodies = 0;
		this.rowLo = 0;
		this.rowHi = 0;
		this.blocked = false;
		this.inflow = 0;
		this.outflow = 0;
		this.passes = 0;
		this.stamp = 0;
	}

	/** Cavity size and deepest cell of every cavity: the space a body can fill and where its water collects. */
	measure(cavities) {
		const { N, W, fluid, capacity, cavitySeed } = this;
		this.cavities = cavities;
		capacity.fill(0);
		for (let y = 0; y < N; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
				const c = fluid[i];
				if (!c) continue;
				capacity[c]++;
				cavitySeed[c] = i;
			}
	}

	/** After a relabel of the cavities: keep the water that is there, or start every cavity full. */
	relabel(cavities, keep) {
		this.measure(cavities);
		if (keep) this.relabelBodies();
		else this.fillAll();
	}

	/** Every cavity full: the full-domain state a scene starts in and the surface-off state. */
	fillAll() {
		const { N, W, capacity, cavitySeed, body } = this;
		body.fill(0);
		this.alive.fill(0);
		this.wet.fill(0);
		this.share.fill(0);
		this.bodies = 0;
		for (let c = 1; c <= this.cavities; c++) {
			if (!capacity[c]) continue;
			const b = this.addBody(cavitySeed[c]);
			for (let y = 0; y < N; y++)
				for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
					if (this.fluid[i] !== c) continue;
					body[i] = b;
					this.claim(b, x, y);
				}
			this.volume[b] = capacity[c];
			this.solveBody(b);
		}
	}

	/** Bodies across a map edit and across a split: the wet cells of the map become the bodies, each holding the
	 *  water its cells carry. A wall painted through water hands the share it displaced to what remains. */
	relabelBodies() {
		const { N, W, solid, wet, share, body } = this;
		let lost = 0;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				if (solid[i]) {
					lost += share[i];
					share[i] = 0;
					wet[i] = 0;
					body[i] = 0;
				} else if (share[i] <= WET_MIN) {
					share[i] = 0;
					wet[i] = 0;
				}
			}
		for (let pass = 1; pass <= RELABEL_PASSES; pass++) {
			this.prevWet.set(wet);
			const n = this.labelBodies();
			this.passes = pass;
			if (!n) return;
			if (lost > 0) this.shareLost(n, lost);
			lost = 0;
			this.solveBodies();
			if (this.sameWet()) return;
		}
	}

	/** Water that a new wall displaced goes to the bodies that are left, in proportion to their volume. */
	shareLost(n, lost) {
		const { volume } = this;
		let kept = 0;
		for (let b = 1; b <= n; b++) kept += volume[b];
		if (kept <= 0) {
			for (let b = 1; b <= n; b++) volume[b] = lost / n;
			return;
		}
		const scale = 1 + lost / kept;
		for (let b = 1; b <= n; b++) volume[b] = Math.min(volume[b] * scale, this.capacityOf(this.seed[b]));
	}

	/** Bodies of the current wet cells, each seeded at its deepest cell and starting on the cells it covers. */
	labelBodies() {
		const { N, W, solid, wet, body, share, stack, seed, volume, alive, level } = this;
		body.fill(0);
		alive.fill(0);
		let count = 0;
		for (let y = 0; y < N; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
				if (body[i] || solid[i] || !wet[i]) continue;
				const b = ++count;
				alive[b] = 1;
				let deepest = i, deepestRow = y, total = 0, top = 0;
				let bx0 = x, bx1 = x, by0 = y, by1 = y;
				body[i] = b;
				stack[top++] = i;
				while (top > 0) {
					const c = stack[--top], cx = (c % W) - 1, cy = ((c / W) | 0) - 1;
					total += share[c];
					if (cy > deepestRow) {
						deepestRow = cy;
						deepest = c;
					}
					if (cx < bx0) bx0 = cx;
					if (cx > bx1) bx1 = cx;
					if (cy > by1) by1 = cy;
					if (cx > 0 && !body[c - 1] && wet[c - 1]) {
						body[c - 1] = b;
						stack[top++] = c - 1;
					}
					if (cx < N - 1 && !body[c + 1] && wet[c + 1]) {
						body[c + 1] = b;
						stack[top++] = c + 1;
					}
					if (cy > 0 && !body[c - W] && wet[c - W]) {
						body[c - W] = b;
						stack[top++] = c - W;
					}
					if (cy < N - 1 && !body[c + W] && wet[c + W]) {
						body[c + W] = b;
						stack[top++] = c + W;
					}
				}
				this.x0[b] = bx0;
				this.x1[b] = bx1;
				this.y0[b] = by0;
				this.y1[b] = by1;
				seed[b] = deepest;
				level[b] = deepestRow + 1;
				volume[b] = Math.min(total, this.capacityOf(deepest));
			}
		this.bodies = count;
		return count;
	}

	sameWet() {
		const { N, W, wet, prevWet } = this;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) if (wet[i] !== prevWet[i]) return false;
		return true;
	}

	/** Widen the box of a body to take in one more cell. */
	claim(b, x, y) {
		if (x < this.x0[b]) this.x0[b] = x;
		if (x > this.x1[b]) this.x1[b] = x;
		if (y < this.y0[b]) this.y0[b] = y;
		if (y > this.y1[b]) this.y1[b] = y;
	}

	addBody(cell) {
		const b = ++this.bodies;
		const x = (cell % this.W) - 1, y = ((cell / this.W) | 0) - 1;
		this.alive[b] = 1;
		this.seed[b] = cell;
		this.volume[b] = 0;
		this.level[b] = y + 1;
		this.x0[b] = this.x1[b] = x;
		this.y0[b] = this.y1[b] = y;
		return b;
	}

	capacityOf(cell) {
		const c = this.fluid[cell];
		return c ? this.capacity[c] : 0;
	}

	solveBodies() {
		for (let b = 1; b <= this.bodies; b++) if (this.alive[b]) this.solveBody(b);
	}

	/** Level of a body from its volume over its footprint, and the footprint it needs for that volume. */
	solveBody(b) {
		const target = this.volume[b];
		let level = this.level[b];
		this.blocked = false;
		for (let pass = 0; pass < LEVEL_PASSES; pass++) {
			const added = this.scan(b, level);
			const next = this.levelFor(target);
			const settled = Math.abs(next - level) < 1e-9;
			level = this.level[b] = next;
			if (settled && !added) break;
		}
		this.paint(b, level);
	}

	/** One walk of a body's footprint: how many of its cells sit on each row, and the free cells it already reaches
	 *  under `level`, which join it. Water on the move claims its space this way: sideways at the same level, then up
	 *  over a divider and down into the space beyond. */
	scan(b, level) {
		const { N, W, solid, body, alive, stack, seen, rowCnt } = this;
		const stamp = ++this.stamp;
		const x0 = this.x0[b], x1 = this.x1[b], y0 = this.y0[b], y1 = this.y1[b];
		let top = 0, added = 0, lo = y1 + 1, hi = y0 - 1;
		let bx0 = x0, bx1 = x1, by0 = y0, by1 = y1;
		for (let y = y0; y <= y1; y++) {
			let n = 0;
			for (let x = x0, i = (y + 1) * W + x + 1; x <= x1; x++, i++) {
				if (body[i] !== b) continue;
				n++;
				seen[i] = stamp;
				stack[top++] = i;
			}
			rowCnt[y] = n;
			if (!n) continue;
			if (y < lo) lo = y;
			if (y > hi) hi = y;
		}
		this.rowLo = lo;
		this.rowHi = hi;
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			for (let k = 0; k < 4; k++) {
				let j, jy;
				if (k === 0) {
					if (cx <= 1) continue;
					j = c - 1;
					jy = cy;
				} else if (k === 1) {
					if (cx >= N) continue;
					j = c + 1;
					jy = cy;
				} else if (k === 2) {
					if (cy <= 0) continue;
					j = c - W;
					jy = cy - 1;
				} else {
					if (cy >= N - 1) continue;
					j = c + W;
					jy = cy + 1;
				}
				if (seen[j] === stamp || solid[j] || jy + 1 <= level) continue;
				const owner = body[j];
				if (owner === b) continue;
				if (owner && alive[owner]) {
					this.blocked = true;
					continue;
				}
				seen[j] = stamp;
				body[j] = b;
				added++;
				const jx = (j % W) - 1;
				if (jx < bx0) bx0 = jx;
				if (jx > bx1) bx1 = jx;
				if (jy < by0) by0 = jy;
				if (jy > by1) by1 = jy;
				stack[top++] = j;
			}
		}
		this.x0[b] = bx0;
		this.x1[b] = bx1;
		this.y0[b] = by0;
		this.y1[b] = by1;
		return added;
	}

	/** Level at which the footprint holds `target` cells, walking up from its bottom row. */
	levelFor(target) {
		const { rowCnt } = this, lo = this.rowLo, hi = this.rowHi;
		if (hi < lo) return lo + 1;
		let below = 0, topW = 1;
		for (let y = hi; y >= lo; y--) {
			const w = rowCnt[y];
			if (!w) continue;
			if (below + w >= target) return y + 1 - (target - below) / w;
			below += w;
			topW = w;
		}
		return lo - (target - below) / topW;
	}

	/** Write the body's water: its footprint under its level, everything above it air. */
	paint(b, level) {
		const { W, body, share, wet } = this;
		for (let y = this.y0[b]; y <= this.y1[b]; y++)
			for (let x = this.x0[b], i = (y + 1) * W + x + 1, e = this.x1[b]; x <= e; x++, i++) {
				if (body[i] !== b) continue;
				const s = y + 1 - level;
				share[i] = s > 1 ? 1 : s > 0 ? s : 0;
				wet[i] = share[i] > WET_MIN ? 1 : 0;
			}
	}

	/** Set a body's volume, clamped to what its cavity holds, and re-level it. */
	place(b, amount) {
		this.volume[b] = Math.max(0, Math.min(this.capacityOf(this.seed[b]), amount));
		this.solveBody(b);
	}

	/** Body that water poured at `cell` joins: what its own column lands in, or a new body at the bottom of that pocket. */
	bodyAt(cell) {
		const own = this.body[cell];
		if (own && this.alive[own]) return own;
		const { N, W, solid, wet, body, stack, seen } = this;
		let i = cell, y = ((cell / W) | 0) - 1;
		while (y < N - 1 && !solid[i + W] && !wet[i + W]) {
			i += W;
			y++;
		}
		if (y < N - 1 && wet[i + W]) return body[i + W];
		const stamp = ++this.stamp;
		let top = 0, deepest = i, deepestRow = y;
		seen[i] = stamp;
		stack[top++] = i;
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			if (cy > deepestRow && !body[c]) {
				deepestRow = cy;
				deepest = c;
			}
			if (cx > 1 && seen[c - 1] !== stamp && !solid[c - 1] && !wet[c - 1]) {
				seen[c - 1] = stamp;
				stack[top++] = c - 1;
			}
			if (cx < N && seen[c + 1] !== stamp && !solid[c + 1] && !wet[c + 1]) {
				seen[c + 1] = stamp;
				stack[top++] = c + 1;
			}
			if (cy > 0 && seen[c - W] !== stamp && !solid[c - W] && !wet[c - W]) {
				seen[c - W] = stamp;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && seen[c + W] !== stamp && !solid[c + W] && !wet[c + W]) {
				seen[c + W] = stamp;
				stack[top++] = c + W;
			}
		}
		return this.addBody(deepest);
	}

	/** Scene setup: the water at `cell` has its level at `row`, everything it can reach below it water. A `row` past
	 *  the grid leaves that space empty. Bodies that held water there are replaced, so a scene can state each of its
	 *  chambers in turn. A cell above the level falls down its own column to the water it describes. */
	setLevelAt(cell, row) {
		if (row >= this.N) {
			this.emptyAt(cell);
			return;
		}
		const { N, W, solid, body, share, wet, stack, seen, region } = this;
		let start = cell, sy = ((cell / W) | 0) - 1;
		while (sy + 1 <= row && sy < N - 1 && !solid[start + W]) {
			start += W;
			sy++;
		}
		if (sy + 1 <= row) return;
		const stamp = ++this.stamp;
		let top = 0, count = 0, deepest = start, deepestRow = sy, amount = 0;
		seen[start] = stamp;
		stack[top++] = start;
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			const s = cy + 1 - row;
			amount += s > 1 ? 1 : s;
			if (cy > deepestRow) {
				deepestRow = cy;
				deepest = c;
			}
			region[count++] = c;
			if (cx > 1 && seen[c - 1] !== stamp && !solid[c - 1] && cy + 1 > row) {
				seen[c - 1] = stamp;
				stack[top++] = c - 1;
			}
			if (cx < N && seen[c + 1] !== stamp && !solid[c + 1] && cy + 1 > row) {
				seen[c + 1] = stamp;
				stack[top++] = c + 1;
			}
			if (cy > row && seen[c - W] !== stamp && !solid[c - W]) {
				seen[c - W] = stamp;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && seen[c + W] !== stamp && !solid[c + W]) {
				seen[c + W] = stamp;
				stack[top++] = c + W;
			}
		}
		for (let k = 0; k < count; k++) this.drop(body[region[k]]);
		const b = this.addBody(deepest);
		for (let k = 0; k < count; k++) {
			const i = region[k], x = (i % W) - 1, y = ((i / W) | 0) - 1;
			body[i] = b;
			this.claim(b, x, y);
			share[i] = 0;
			wet[i] = 0;
		}
		this.place(b, amount);
	}

	/** Scene setup: leave the space at `cell` empty, replacing the water that held it. */
	emptyAt(cell) {
		const { N, W, solid, wet, body } = this;
		const own = body[cell];
		if (own && this.alive[own]) return this.drop(own);
		let i = cell, y = ((cell / W) | 0) - 1;
		while (y < N - 1 && !solid[i + W]) {
			i += W;
			y++;
			if (wet[i]) return this.drop(body[i]);
		}
	}

	/** Remove a body: a scene edit or a merge replaced its water. */
	drop(b) {
		if (!b || !this.alive[b]) return;
		this.alive[b] = 0;
		this.volume[b] = 0;
		for (let y = this.y0[b]; y <= this.y1[b]; y++)
			for (let x = this.x0[b], i = (y + 1) * this.W + x + 1, e = this.x1[b]; x <= e; x++, i++)
				if (this.body[i] === b) {
					this.body[i] = 0;
					this.share[i] = 0;
					this.wet[i] = 0;
				}
	}

	/** One tick of volume. Each source group adds its rate to the body its water lands in, each sink group and the
	 *  ambient drain take from the body that holds the cell. Only what fits and what is there is moved. */
	exchange(rate, deplete, srcGroup, sinkGroup, srcSize, sinkSize) {
		const { N, W, wet, body, drain, gain, loss, volume, groupStamp, groupBody } = this;
		const amount = Math.max(0, rate) * TICK;
		this.inflow = 0;
		this.outflow = 0;
		for (let b = 1; b <= this.bodies; b++) {
			drain[b] = 0;
			gain[b] = 0;
			loss[b] = 0;
		}
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) if (wet[i]) drain[body[i]] += deplete[i];
		if (srcGroup && srcSize) {
			const stamp = ++this.stamp;
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const g = srcGroup[i];
					if (!g || groupStamp[g] === stamp) continue;
					groupStamp[g] = stamp;
					const known = groupBody[g];
					const b = known && this.alive[known] && volume[known] > WET_MIN ? known : this.bodyAt(i);
					groupBody[g] = b;
					gain[b] += amount;
				}
		}
		if (sinkGroup && sinkSize) {
			const stamp = ++this.stamp;
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const g = sinkGroup[i];
					if (!g || groupStamp[g] === stamp) continue;
					groupStamp[g] = stamp;
					if (wet[i] && body[i]) loss[body[i]] += amount;
				}
		}
		let changed = false;
		for (let b = 1; b <= this.bodies; b++) {
			if (!this.alive[b]) continue;
			const before = volume[b];
			const added = Math.min(gain[b], Math.max(0, this.capacityOf(this.seed[b]) - before));
			const taken = Math.min(loss[b] + drain[b] * TICK, before + added);
			if (!added && !taken) continue;
			this.inflow += added;
			this.outflow += taken;
			const row = Math.floor(this.level[b]);
			this.place(b, before + added - taken);
			if (this.blocked || Math.floor(this.level[b]) !== row) changed = true;
		}
		// A body that reached another one, or left a row behind, needs its bodies re-derived from the water map.
		if (changed) this.relabelBodies();
	}

	/** Bodies that hold water now, for the status line. */
	liveCount() {
		let n = 0;
		for (let b = 1; b <= this.bodies; b++) if (this.alive[b]) n++;
		return n;
	}

	totalVolume() {
		let sum = 0;
		for (let b = 1; b <= this.bodies; b++) if (this.alive[b]) sum += this.volume[b];
		return sum;
	}

	/** Share of a cell under the water, 0 to 1: the probe reads it in the surface row. */
	fraction(i) {
		return this.share[i];
	}
}
