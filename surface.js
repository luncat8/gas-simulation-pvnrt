// owns: free water surface as one level per connected water component: volumes, levels, wet cells, volume exchange
// edit for: level rule, component split/merge on relabel, source/sink/drain exchange

// Row y spans [y, y + 1] from the top of the grid and water fills from the bottom up to its level, so a
// cell's submerged share is clamp(y + 1 - level, 0, 1). A sliver below WET_MIN is float residue, not water.
const WET_MIN = 1e-6;
const RELABEL_MAX_ITERS = 24;
// A region's volume jumps by whole rows at integer row boundaries (water spilling over a divider);
// a target inside the jump cannot be represented and the solve snaps to the boundary row instead.
const GAP_TOL = 1e-3;

/** One level per connected water body. Chambers connected only above the water level keep separate levels. */
class FreeSurface {
	constructor(N, W, fluid, solid, temperature) {
		this.N = N;
		this.W = W;
		this.fluid = fluid; // static cavities (owned by Water, used by velocity solver)
		this.solid = solid;
		this.temperature = temperature; // accessor: the solver swaps its T buffers every tick
		this.heatOld = new Float64Array(W * W); // shares before a relabel, for the heat hand-over
		this.heatSum = new Float64Array(W * W + 2);
		this.heatMass = new Float64Array(W * W + 2);
		this.siteTemp = new Float64Array(W * W + 2);
		this.siteSet = new Uint32Array(W * W + 2);
		this.siteStamp = 0;
		// Spills of one relabel, one slot per donor: the receiver cell and the overflow temperature.
		// The pending list holds the donors of the current fixpoint iteration only.
		this.pendingBody = new Int32Array(W * W + 2);
		this.pendingExcess = new Float64Array(W * W + 2);
		this.pendingProbe = new Float64Array(W * W + 2);
		this.pendingCount = 0;
		this.donorSlot = new Int32Array(W * W);
		this.donorStamp = new Uint32Array(W * W);
		this.relabelStamp = 0;
		this.spillSite = new Int32Array(W * W + 2);
		this.spillTemp = new Float64Array(W * W + 2);
		this.spillAmt = new Float64Array(W * W + 2);
		this.spillDonor = new Int32Array(W * W + 2);
		this.spillInHeat = new Float64Array(W * W + 2);
		this.spillOutHeat = new Float64Array(W * W + 2);
		this.gainHeat = new Float64Array(W * W + 2);
		this.lossHeat = new Float64Array(W * W + 2);
		this.bodyAdj = new Float64Array(W * W + 2);
		this.bodyVolHeat = new Float64Array(W * W + 2);
		this.spillCount = 0;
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
		this.body2 = new Int32Array(W * W);
		this.seed = new Int32Array(W * W);
		this.seed2 = new Int32Array(W * W);
		this.wet = new Uint8Array(W * W);
		this.prevWet = new Uint8Array(W * W);
		this.stack = new Int32Array(W * W);
		this.regionSeen = new Uint32Array(W * W); // stamp counters: avoids an O(N^2) clear per flood
		this.spillSeen = new Uint32Array(W * W);
		this.regionStamp = 0;
		this.spillStamp = 0;
		this.cavOf = new Int32Array(W * W);
		this.cavCount = new Int32Array(W * W);
		this.mergeVol = new Float64Array(W * W);
		this.bodies = 0;
		this.inflow = 0;
		this.outflow = 0;
		this.lastIters = 0;
		this.componentMode = false;
		this.exactVols = f(); // scratch: one-shot exact volumes for a tick's source/sink pass
		this.entryBody = new Int32Array(W * W); // snapshot of body labels at an exact-volume entry
		this.addedByBody = new Float64Array(W * W + 2);
		this.takenByBody = new Float64Array(W * W + 2);
		this.seen = new Uint8Array(W * W + 2);
		this.drySeeds = new Int32Array(W * W);
	}

	/** Shares under the current (wet, body, level) triple. This is what volume transfers read. */
	capture() {
		const { N, W, wet, body, level, prevFrac } = this;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				const b = wet[i] ? body[i] : 0;
				prevFrac[i] = b ? Math.min(1, Math.max(0, y + 1 - level[b])) : 0;
			}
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

	/** Recompute water components from current wet cells, solving each body over its seed region.
	 *  Volume is carried exactly across splits, merges and wall edits; converges in a few iterations.
	 *  `exactVols` (when given) sets the entry volumes outright instead of reading cell shares. */
	relabelComponents(fromPrevFrac = false, exactVols = null) {
		const { N, W, solid, wet, prevFrac, body, prevWet, volume, level, capacity } = this;
		if (exactVols) this.entryBody.set(body);
		if (fromPrevFrac)
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++)
					wet[i] = !solid[i] && prevFrac[i] > WET_MIN ? 1 : 0;
		let lost = 0;
		if (fromPrevFrac)
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) if (solid[i]) lost += prevFrac[i];

		this.spillCount = 0;
		this.relabelStamp++;
		let iters = 0;
		for (iters = 1; iters <= RELABEL_MAX_ITERS; iters++) {
			prevWet.set(wet);
			if (!(iters === 1 && (fromPrevFrac || exactVols))) this.capture();
			if (iters === 1) this.heatOld.set(prevFrac);
			let n = this.labelWetComponents(wet, body, this.seed);
			this.bodies = n;
			if (!n) {
				wet.fill(0);
				prevFrac.fill(0);
				this.lastIters = iters;
				return;
			}
			for (let b = 1; b <= n; b++) {
				volume[b] = 0;
				capacity[b] = 0;
			}
			{
				let kept = 0;
				for (let y = 0; y < N; y++)
					for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
						const b = body[i];
						if (!b) continue;
						volume[b] += prevFrac[i];
						kept += prevFrac[i];
					}
				if (iters === 1 && exactVols)
					for (let b = 1; b <= n; b++) {
						const e = this.entryBody[this.seed[b]];
						if (e) volume[b] = exactVols[e];
					}
				if (lost > 0) {
					for (let b = 1; b <= n; b++) volume[b] = kept > 0 ? volume[b] * (1 + lost / kept) : lost / n;
					lost = 0;
				}
			}
			this.measureCapacities(n);

			// Pass 1: solve each body. A region's volume jumps by whole rows at integer row boundaries
			// (water spilling over a divider); a target inside the jump is filled to the boundary and
			// the excess is handed to the deepest reachable region downstream.
			this.pendingCount = 0;
			for (let b = 1; b <= n; b++) {
				if (volume[b] > capacity[b]) volume[b] = capacity[b];
				const probe = this.bisectLevel(this.seed[b], volume[b]);
				const v = this.regionVolume(this.seed[b], probe);
				if (v - volume[b] <= GAP_TOL) {
					level[b] = probe;
					continue;
				}
				const s = Math.ceil(probe - 1e-9);
				const filled = this.regionVolume(this.seed[b], s);
				this.pendingBody[this.pendingCount] = b;
				this.pendingExcess[this.pendingCount] = volume[b] - filled;
				this.pendingProbe[this.pendingCount] = probe;
				this.pendingCount++;
				volume[b] = filled;
				level[b] = s;
			}
			// Pass 2: a spill seeds the deepest reachable chamber, or joins the body already filling it.
			// A receiver itself full at the boundary merges with its upstream body: both sit at the brim,
			// so a common level below the boundary exists and the merged solve is exact.
			for (let k = 0; k < this.pendingCount; k++) {
				const up = this.pendingBody[k], excess = this.pendingExcess[k], probe = this.pendingProbe[k];
				const slot = this.spillSlot(this.seed[up]), tSpill = this.surfaceTemperature(up);
				const cell = this.spillReceiver(this.seed[up], level[up], probe);
				if (cell < 0) {
					volume[up] += excess; // no downstream chamber exists; the excess stays in the body
					level[up] = this.bisectLevel(this.seed[up], volume[up]);
					continue;
				}
				let target = 0;
				for (let b = 1; b <= n; b++) if (this.seed[b] === cell) { target = b; break; }
				if (!target) {
					n++;
					target = n;
					this.seed[target] = cell;
					volume[target] = 0;
					level[target] = this.N;
				}
				const combined = volume[target] + excess;
				const lv = this.bisectLevel(this.seed[target], combined);
				if (this.regionVolume(this.seed[target], lv) - combined > GAP_TOL) {
					volume[up] += combined;
					volume[target] = 0;
					this.seed[target] = -1;
					level[up] = this.bisectLevel(this.seed[up], volume[up]);
					continue;
				}
				volume[target] = combined;
				level[target] = lv;
				this.spillSite[slot] = cell;
				this.spillTemp[slot] = tSpill;
				this.spillAmt[slot] = excess;
				this.spillDonor[slot] = this.seed[up];
			}
			this.measureCapacities(n);
			for (let b = 1; b <= n; b++) if (this.seed[b] >= 0 && volume[b] > this.capacity[b]) volume[b] = this.capacity[b];
			wet.fill(0);
			for (let b = 1; b <= n; b++) if (this.seed[b] >= 0 && volume[b] > 0) this.regionPaint(this.seed[b], level[b], wet);
			this.closeRelabel(n);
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
		this.carryHeat();
		this.lastIters = Math.min(iters, RELABEL_MAX_ITERS);
	}

	/** Slot of the donor seeded at `donorCell` in this relabel's spill records; a donor keeps one slot. */
	spillSlot(donorCell) {
		if (this.donorStamp[donorCell] !== this.relabelStamp) {
			this.donorStamp[donorCell] = this.relabelStamp;
			this.donorSlot[donorCell] = this.spillCount;
			this.spillSite[this.spillCount] = -1;
			this.spillCount++;
		}
		return this.donorSlot[donorCell];
	}

	/** Temperature of the water that leaves body b over its crest: the share-weighted mean of its top wet row
	 *  cells beside the crest (a solid neighbour with an exposed top), else the whole top row mean.
	 *  Water spills at the crest, not from the far end of the surface row. */
	surfaceTemperature(b) {
		const { N, W, body, heatOld, solid } = this, T = this.temperature();
		let top = N;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++)
				if (top === N && body[i] === b && heatOld[i] > WET_MIN) top = y;
		if (top === N) return NaN;
		let heat = 0, mass = 0;
		for (let i = (top + 1) * W + 1, e = i + N; i < e; i++) {
			if (body[i] !== b || heatOld[i] <= WET_MIN) continue;
			const side = solid[i - 1] ? i - 1 : solid[i + 1] ? i + 1 : -1;
			if (side >= 0 && !solid[side - W]) {
				heat += T[i] * heatOld[i];
				mass += heatOld[i];
			}
		}
		if (mass > 0) return heat / mass;
		heat = 0;
		mass = 0;
		for (let i = (top + 1) * W + 1, e = i + N; i < e; i++)
			if (body[i] === b && heatOld[i] > WET_MIN) {
				heat += T[i] * heatOld[i];
				mass += heatOld[i];
			}
		return heat / mass;
	}

	/** Heat hand-over at the end of a relabel. Water that a cell gains arrives at the temperature of its body:
	 *  the overflow temperature where a spill landed, else the body's mean before the relabel. Water a cell
	 *  loses leaves at the cell's own temperature. The hand-over itself creates no heat: gains and losses are
	 *  balanced by a uniform adjustment per body, leaving only spill transfers (donor debited, receiver
	 *  credited the spilled heat) as net heat movement. New heat from a source enters in the solver's
	 *  transport pass, not here. */
	carryHeat() {
		const { N, W, prevFrac, body, heatOld, heatSum, heatMass, siteTemp, siteSet, spillInHeat, spillOutHeat, gainHeat, lossHeat, bodyAdj, bodyVolHeat } = this, T = this.temperature();
		const n = this.bodies, stamp = ++this.siteStamp;
		heatSum.fill(0, 0, n + 1);
		heatMass.fill(0, 0, n + 1);
		spillInHeat.fill(0, 0, n + 1);
		spillOutHeat.fill(0, 0, n + 1);
		gainHeat.fill(0, 0, n + 1);
		lossHeat.fill(0, 0, n + 1);
		bodyVolHeat.fill(0, 0, n + 1);
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				const k = body[i];
				if (!k) continue;
				bodyVolHeat[k] += prevFrac[i];
				if (heatOld[i] > WET_MIN) {
					heatSum[k] += T[i] * heatOld[i];
					heatMass[k] += heatOld[i];
				}
			}
		for (let k = 0; k < this.spillCount; k++) {
			const site = this.spillSite[k];
			const b = site >= 0 ? body[site] : 0;
			if (!b || !Number.isFinite(this.spillTemp[k])) continue;
			siteTemp[b] = this.spillTemp[k];
			siteSet[b] = stamp;
			const heat = this.spillTemp[k] * this.spillAmt[k];
			spillInHeat[b] += heat;
			const donor = body[this.spillDonor[k]];
			if (donor) spillOutHeat[donor] += heat;
		}
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				const k = body[i];
				if (!k) continue;
				const gain = prevFrac[i] - heatOld[i];
				if (gain > 0) {
					const tIn = siteSet[k] === stamp ? siteTemp[k] : heatMass[k] > 0 ? heatSum[k] / heatMass[k] : T[i];
					T[i] = (T[i] * heatOld[i] + tIn * gain) / prevFrac[i];
					gainHeat[k] += gain * tIn;
				} else if (gain < 0) lossHeat[k] -= gain * T[i];
			}
		for (let k = 1; k <= n; k++) bodyAdj[k] = bodyVolHeat[k] >= 1 ? (spillInHeat[k] - spillOutHeat[k] - gainHeat[k] + lossHeat[k]) / bodyVolHeat[k] : 0;
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				const k = body[i];
				if (k && prevFrac[i] > 0) T[i] += bodyAdj[k];
			}
	}

	/** Lock in the painted wet set: final components, merged volumes by seed containment, levels, shares.
	 *  Regions of preliminary bodies that meet under water become one body; the volumes of the merged
	 *  bodies add by construction, so a merge never creates or loses water. */
	closeRelabel(preliminary) {
		const { N, W, wet, prevFrac, body, body2, seed, seed2, volume, level, mergeVol } = this;
		const nF = this.labelWetComponents(wet, body2, seed2);
		this.bodies = nF;
		if (!nF) {
			prevFrac.fill(0);
			body.set(body2);
			seed.set(seed2);
			return;
		}
		for (let k = 1; k <= nF; k++) mergeVol[k] = 0;
		// A final body made of a single preliminary body keeps that body's solved level; only real merges re-solve.
		const mergeCount = this.mergeCount || (this.mergeCount = new Int32Array(this.bodies + 2));
		const mergeOwner = this.mergeOwner || (this.mergeOwner = new Int32Array(this.bodies + 2));
		mergeCount.fill(0);
		for (let b = 1; b <= preliminary; b++) {
			if (seed[b] < 0) continue;
			const k = body2[seed[b]];
			mergeVol[k] += volume[b];
			mergeCount[k]++;
			mergeOwner[k] = b;
		}
		for (let k = 1; k <= nF; k++) {
			volume[k] = mergeVol[k];
			level[k] = mergeCount[k] === 1 && volume[mergeOwner[k]] === mergeVol[k] ? level[mergeOwner[k]] : this.bisectLevel(seed2[k], volume[k]);
		}
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				const k = wet[i] ? body2[i] : 0;
				prevFrac[i] = k ? Math.min(1, Math.max(0, y + 1 - level[k])) : 0;
			}
		body.set(body2);
		seed.set(seed2);
	}

	/** 4-neighbour flood fill over `wet` into `bodyDst`; records each component's deepest cell in `seedDst`. */
	labelWetComponents(wet, bodyDst, seedDst) {
		const { N, W, solid, stack } = this;
		bodyDst.fill(0);
		let count = 0;
		for (let y = 0; y < N; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
				if (!wet[i] || solid[i] || bodyDst[i]) continue;
				const id = ++count;
				let top = 0;
				bodyDst[i] = id;
				let deepest = i;
				stack[top++] = i;
				while (top > 0) {
					const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
					if (cy > ((deepest / W) | 0) - 1) deepest = c;
					if (cx > 1 && wet[c - 1] && !solid[c - 1] && !bodyDst[c - 1]) {
						bodyDst[c - 1] = id;
						stack[top++] = c - 1;
					}
					if (cx < N && wet[c + 1] && !solid[c + 1] && !bodyDst[c + 1]) {
						bodyDst[c + 1] = id;
						stack[top++] = c + 1;
					}
					if (cy > 0 && wet[c - W] && !solid[c - W] && !bodyDst[c - W]) {
						bodyDst[c - W] = id;
						stack[top++] = c - W;
					}
					if (cy < N - 1 && wet[c + W] && !solid[c + W] && !bodyDst[c + W]) {
						bodyDst[c + W] = id;
						stack[top++] = c + W;
					}
				}
				seedDst[id] = deepest;
			}
		return count;
	}

	/** Volume of the region reachable from `seedCell` through non-solid cells whose row satisfies y + 1 > L. */
	regionVolume(seedCell, L) {
		const { N, W, solid, regionSeen, stack } = this;
		const stamp = ++this.regionStamp;
		let top = 0, sum = 0;
		stack[top++] = seedCell;
		regionSeen[seedCell] = stamp;
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			const share = cy + 1 - L;
			if (share <= 0) continue;
			sum += Math.min(1, share);
			if (cx > 1 && !solid[c - 1] && regionSeen[c - 1] !== stamp) {
				regionSeen[c - 1] = stamp;
				stack[top++] = c - 1;
			}
			if (cx < N && !solid[c + 1] && regionSeen[c + 1] !== stamp) {
				regionSeen[c + 1] = stamp;
				stack[top++] = c + 1;
			}
			if (cy > 0 && !solid[c - W] && regionSeen[c - W] !== stamp) {
				regionSeen[c - W] = stamp;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && !solid[c + W] && regionSeen[c + W] !== stamp) {
				regionSeen[c + W] = stamp;
				stack[top++] = c + W;
			}
		}
		return sum;
	}

	/** Mark the region reachable from `seedCell` through non-solid cells whose row satisfies y + 1 > L. */
	regionPaint(seedCell, L, wet) {
		const { N, W, solid, regionSeen, stack } = this;
		const stamp = ++this.regionStamp;
		let top = 0;
		stack[top++] = seedCell;
		regionSeen[seedCell] = stamp;
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			if (cy + 1 - L <= 0) continue;
			wet[c] = 1;
			if (cx > 1 && !solid[c - 1] && regionSeen[c - 1] !== stamp) {
				regionSeen[c - 1] = stamp;
				stack[top++] = c - 1;
			}
			if (cx < N && !solid[c + 1] && regionSeen[c + 1] !== stamp) {
				regionSeen[c + 1] = stamp;
				stack[top++] = c + 1;
			}
			if (cy > 0 && !solid[c - W] && regionSeen[c - W] !== stamp) {
				regionSeen[c - W] = stamp;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && !solid[c + W] && regionSeen[c + W] !== stamp) {
				regionSeen[c + W] = stamp;
				stack[top++] = c + W;
			}
		}
	}

	/** Deepest cell reachable from the spill point at `probe` that upstream's fill at `sLevel` does not cover. */
	spillReceiver(seedUp, sLevel, probe) {
		const { N, W, solid, regionSeen, spillSeen, stack } = this;
		const stamp = ++this.regionStamp, spillStamp = ++this.spillStamp;
		let top = 0;
		stack[top++] = seedUp;
		regionSeen[seedUp] = stamp;
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			if (cy + 1 - sLevel <= 0) continue;
			spillSeen[c] = spillStamp;
			if (cx > 1 && !solid[c - 1] && regionSeen[c - 1] !== stamp) {
				regionSeen[c - 1] = stamp;
				stack[top++] = c - 1;
			}
			if (cx < N && !solid[c + 1] && regionSeen[c + 1] !== stamp) {
				regionSeen[c + 1] = stamp;
				stack[top++] = c + 1;
			}
			if (cy > 0 && !solid[c - W] && regionSeen[c - W] !== stamp) {
				regionSeen[c - W] = stamp;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && !solid[c + W] && regionSeen[c + W] !== stamp) {
				regionSeen[c + W] = stamp;
				stack[top++] = c + W;
			}
		}
		// Seed the search from the brim surface: neighbours of the filled region that are not part of it.
		const stamp2 = ++this.regionStamp;
		top = 0;
		let deepest = -1, deepestRow = -1;
		for (let y = 0; y < N; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < N; x++, i++) {
				if (spillSeen[i] !== spillStamp) continue;
				const left = i - 1, right = i + 1, up = i - W, down = i + W;
				const seeds = [left, right, up, down];
				for (const j of seeds) {
					const jx = j % W;
					const jy = ((j / W) | 0) - 1;
					if (jx < 1 || jx > N || jy < 0 || jy >= N) continue;
					if (solid[j] || spillSeen[j] === spillStamp || regionSeen[j] === stamp2) continue;
					if (jy + 1 - probe <= 0) continue;
					regionSeen[j] = stamp2;
					stack[top++] = j;
				}
			}
		while (top > 0) {
			const c = stack[--top], cx = c % W, cy = ((c / W) | 0) - 1;
			if (cy + 1 - probe <= 0) continue;
			if (cy > deepestRow) {
				deepestRow = cy;
				deepest = c;
			}
			if (cx > 1 && !solid[c - 1] && regionSeen[c - 1] !== stamp2 && spillSeen[c - 1] !== spillStamp) {
				regionSeen[c - 1] = stamp2;
				stack[top++] = c - 1;
			}
			if (cx < N && !solid[c + 1] && regionSeen[c + 1] !== stamp2 && spillSeen[c + 1] !== spillStamp) {
				regionSeen[c + 1] = stamp2;
				stack[top++] = c + 1;
			}
			if (cy > 0 && !solid[c - W] && regionSeen[c - W] !== stamp2 && spillSeen[c - W] !== spillStamp) {
				regionSeen[c - W] = stamp2;
				stack[top++] = c - W;
			}
			if (cy < N - 1 && !solid[c + W] && regionSeen[c + W] !== stamp2 && spillSeen[c + W] !== spillStamp) {
				regionSeen[c + W] = stamp2;
				stack[top++] = c + W;
			}
		}
		return deepest;
	}

	/** Level at which the region below it holds exactly `target` (volume is monotone in L). */
	bisectLevel(seedCell, target) {
		if (target <= 0) return this.N;
		// Inside a row the region is fixed and the volume is linear in L: pin one row with cheap halvings,
		// jump with a secant step and refine once. Anything inexact falls back to plain bisection.
		let lo = 0, hi = this.N;
		for (let k = 0; k < 8; k++) {
			const mid = 0.5 * (lo + hi);
			if (this.regionVolume(seedCell, mid) >= target) lo = mid;
			else hi = mid;
		}
		const m1 = 0.5 * (lo + hi);
		const v1 = this.regionVolume(seedCell, m1);
		const delta = Math.min(1e-3, hi - lo);
		const m2 = m1 - delta;
		const v2 = this.regionVolume(seedCell, m2);
		const slope = (v2 - v1) / delta;
		if (slope > 0) {
			const L = m1 + (v1 - target) / slope;
			if (L >= 0 && L <= this.N && Math.abs(L - m1) <= 1) {
				const vL = this.regionVolume(seedCell, L);
				const L2 = L + (vL - target) / slope;
				if (L2 >= 0 && L2 <= this.N && Math.abs(L2 - L) <= 1e-6) {
					const vL2 = this.regionVolume(seedCell, L2);
					if (Math.abs(vL2 - target) <= 1e-9 * Math.max(1, Math.abs(target))) {
						const near = Math.round(L2);
						if (near >= 0 && near <= this.N && Math.abs(L2 - near) < 1e-9 && this.regionVolume(seedCell, near) === target) return near;
						return L2;
					}
				}
			}
		}
		for (let k = 8; k < 45; k++) {
			const mid = 0.5 * (lo + hi);
			if (this.regionVolume(seedCell, mid) >= target) lo = mid;
			else hi = mid;
		}
		const L = 0.5 * (lo + hi);
		// A level inside a row boundary is exact for integer targets; snapping keeps the whole-body books exact.
		const near = Math.round(L);
		if (near >= 0 && near <= this.N && Math.abs(L - near) < 1e-9 && this.regionVolume(seedCell, near) === target) return near;
		return L;
	}
	/** Capacities as cavity sizes, an upper bound no region can exceed. O(N^2). */
	measureCapacities(n) {
		const { N, W, fluid, capacity, cavOf, cavCount, seed } = this;
		for (let k = 1; k <= n; k++) cavOf[k] = 0;
		cavCount.fill(0);
		// Identify each body's cavity by its seed cell: cells of a body created mid-relabel are not in `body` yet.
		for (let k = 1; k <= n; k++) {
			const s = seed[k];
			if (s >= 0 && fluid[s]) cavOf[k] = fluid[s];
		}
		for (let y = 0; y < N; y++)
			for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
				const c = fluid[i];
				if (c) cavCount[c]++;
			}
		for (let k = 1; k <= n; k++) capacity[k] = cavOf[k] ? cavCount[cavOf[k]] : 0;
	}

	fillAll() {
		for (let b = 1; b <= this.bodies; b++) this.volume[b] = this.capacity[b];
	}

	/** Levels and wet cells of every body from its volume. */
	refresh() {
		this.wet.fill(0);
		for (let b = 1; b <= this.bodies; b++) this.place(b, this.volume[b]);
	}

	/** Set body b's volume, clamped to what its cavity holds, and derive its level and wet cells. */
	place(b, amount) {
		if (!this.componentMode) {
			this.volume[b] = Math.max(0, Math.min(this.capacity[b], amount));
			this.level[b] = this.levelOfBody(b);
			this.paintWet(b);
			return;
		}
		const n = this.bodies;
		const ev = this.exactVols;
		for (let k = 1; k <= n; k++) ev[k] = this.volume[k];
		ev[b] = Math.max(0, Math.min(this.capacity[b], amount));
		this.relabelComponents(false, ev);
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

	/** Put the water level of the body holding `cell` at row `row`: rows from there down are water. */
	setLevelAt(cell, row) {
		const { N, W, solid, wet, body, volume, level } = this;
		if (solid[cell]) return;
		if (!this.componentMode) {
			const b = this.fluid[cell];
			if (!b) return;
			this.volume[b] = this.volumeBelow(b, row);
			this.level[b] = this.levelOfBody(b);
			this.paintWet(b);
			return;
		}
		const b = body[cell];
		if (!b) return;
		// The volume whose region ends inside row `row`; every body counts its own cells only.
		this.place(b, this.regionVolume(this.seed[b], row));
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

		const { addedByBody, takenByBody, seen, drySeeds } = this;
		addedByBody.fill(0, 0, bodies + 1);
		takenByBody.fill(0, 0, bodies + 1);
		let newWet = false, dryCount = 0;

		if (srcGroup && srcSize) {
			seen.fill(0, 0, srcSize.length);
			for (let y = 0; y < N; y++)
				for (let i = (y + 1) * W + 1, e = i + N; i < e; i++) {
					const g = srcGroup[i];
					if (!g || seen[g]) continue;
					seen[g] = 1;
					const b = body[i];
					if (b) {
						addedByBody[b] += rate * TICK;
					} else {
						drySeeds[dryCount++] = i;
						newWet = true;
					}
				}
		}

		if (sinkGroup && sinkSize) {
			seen.fill(0, 0, sinkSize.length);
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
		let changed = newWet;
		const exactVols = this.exactVols;
		for (let b = 1; b <= bodies; b++) {
			const before = volume[b];
			const added = Math.min(addedByBody[b], Math.max(0, capacity[b] - before));
			const taken = Math.min(takenByBody[b] + drain[b] * TICK, before + added);
			exactVols[b] = before + added - taken;
			this.inflow += added;
			this.outflow += taken;
			if (added || taken) changed = true;
		}
		if (newWet) {
			for (let k = 0; k < dryCount; k++) {
				const cell = drySeeds[k], amount = Math.min(1, rate * TICK);
				this.inflow += amount;
				wet[cell] = 1;
				this.prevFrac[cell] = amount;
			}
			this.relabelComponents(true, changed ? exactVols : null);
			return;
		}
		if (changed) this.relabelComponents(false, exactVols);
	}

	totalVolume() {
		let sum = 0;
		for (let b = 1; b <= this.bodies; b++) sum += this.volume[b];
		return sum;
	}
}
