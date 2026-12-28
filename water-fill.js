// owns: fractional free surface ("fill" mode): per-cell fill volume transported by face velocities, wet-body labels, source/sink/drain exchange
// edit for: fill transport rule, eps threshold, wet-body labelling

// Below FILL_EPS a cell is air: residue sloshing through the surface layer is not water yet, and wet
// labels (rebuilt only when a crossing happens) are what the pressure correction and body pairing read.
const FILL_EPS = 1e-3;
// Fall speed of detached water. A droplet is not connected to the pressurised body, so nothing balances
// its weight: it falls at its own terminal speed instead of the ~1.7 cells/s the openness scaling leaves.
// A free fall of h cells under per-cell gravity g = GRAVITY * 64 / N reaches sqrt(2 g h) ~ sqrt(N), so the
// cap rides the grid to keep the same fall in screen units; 26 is the fastest that still fits one substep
// (CFL 0.45 of a 1/60 s tick).
const FALL_SPEED = 16;
const FALL_SPEED_MAX = 26;
// A cell only counts as supported by the water below if that water is bulk: thinner than half a cell and
// it cannot carry the load (the face's openness scales the projected velocity to ~fill of it, so anything
// resting on a film creeps at a fraction of a cell per second and hangs in the air). The pressure domain
// (`bulk`) uses the same threshold; the still-tank surface, whose thin cells sit on full ones, is untouched.
const SUPPORT_FILL = 0.5;

/** Volume-fraction surface. Shares the FreeSurface interface Water calls (wet, body, prevFrac,
 *  capture/relabel, totalVolume, fraction, setLevelAt, exchange) so the solver swaps modes at
 *  labelObjects and nowhere else; transport() is the fill-only per-substep hook. */
class FractionalSurface {
	constructor(N, W, fluid, solid) {
		this.N = N;
		this.W = W;
		this.fluid = fluid; // static cavities (owned by Water)
		this.solid = solid;
		const f = () => new Float32Array(W * W);
		this.fill = f();
		this.fluxX = f();
		this.fluxY = f();
		this.rawU = f(); // projected velocities before openness scaling: fill transport reads these
		this.rawV = f();
		this.outTot = f();
		this.inTot = f();
		this.scaleOut = f();
		this.scaleIn = f();
		this.prevFrac = new Float64Array(W * W);
		this.wet = new Uint8Array(W * W);
		this.bulk = new Uint8Array(W * W); // pressure domain: bulk cells only, thin surface cells count as air there
		this.detached = new Uint8Array(W * W); // wet with only air below: free-falling, no pressure support
		this.fallSpeed = Math.min(FALL_SPEED_MAX, FALL_SPEED * Math.sqrt(N / 64));
		this.body = new Int32Array(W * W);
		this.volume = new Float64Array(W * W + 2);
		this.anchored = new Uint8Array(W * W + 2); // body touches air: its pressure needs no mean correction
		this.rhsSum = new Float64Array(W * W + 2);
		this.rhsCount = new Int32Array(W * W + 2);
		this.pSum = new Float64Array(W * W + 2);
		this.pCount = new Int32Array(W * W + 2);
		this.stack = new Int32Array(W * W);
		this.lostByCav = new Float64Array(W * W + 2);
		this.capByCav = new Float64Array(W * W + 2);
		this.bodies = 0;
		this.inflow = 0;
		this.outflow = 0;
		this.labelsDirty = true;
	}

	/** Shares at the start of the tick, for the solver's per-body scalar compensation. */
	capture() {
		this.prevFrac.set(this.fill);
	}

	totalVolume() {
		const { N, W, fill } = this;
		let sum = 0;
		for (let y = 1; y <= N; y++) for (let i = y * W + 1, e = i + N; i < e; i++) sum += fill[i];
		return sum;
	}

	/** Share of cell i under the water: the fill itself, in every row. */
	fraction(i) {
		return this.solid[i] ? 0 : Math.min(1, Math.max(0, this.fill[i]));
	}

	/** Wet cells with only air or thin films under them: a drop, a jet in flight, or a neck of film that
	 *  cannot carry its own load. Bottom-up so a chain of wet cells above the same gap shares the flag,
	 *  and a supported surface film (bulk water, fill > SUPPORT_FILL, below) never does — that film is
	 *  the pressurised body's boundary, and letting its velocity go unscaled is what pumps a still
	 *  tank's surface (findings: free surface). Once per tick: transport moves a cell by well under a
	 *  cell per tick. */
	updateDetached() {
		const { N, W, solid, fill, wet, detached } = this;
		for (let y = N; y >= 1; y--)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const below = i + W;
				detached[i] = y < N && wet[i] && !solid[below] && (fill[below] <= SUPPORT_FILL || detached[below]) ? 1 : 0;
			}
	}

	/** Wet-body labels, volumes and air anchoring from the current fill. Runs only on a crossing or an edit. */
	refreshLabels() {
		const { N, W, solid, fill, wet, body, volume, anchored, stack } = this;
		body.fill(0);
		wet.fill(0);
		let count = 0;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (solid[i] || fill[i] <= FILL_EPS || body[i]) continue;
				const id = ++count;
				anchored[id] = 0;
				volume[id] = 0;
				let top = 0;
				body[i] = id;
				stack[top++] = i;
				while (top > 0) {
					const c = stack[--top], cx = c % W, cy = (c / W) | 0;
					volume[id] += fill[c];
					if (fill[c] > 0.5) {
						if (cx > 1 && !solid[c - 1] && fill[c - 1] <= 0.5) anchored[id] = 1;
						if (cx < N && !solid[c + 1] && fill[c + 1] <= 0.5) anchored[id] = 1;
						if (cy > 1 && !solid[c - W] && fill[c - W] <= 0.5) anchored[id] = 1;
						if (cy < N && !solid[c + W] && fill[c + W] <= 0.5) anchored[id] = 1;
					}
					if (cx > 1 && !solid[c - 1] && !body[c - 1] && fill[c - 1] > FILL_EPS) { body[c - 1] = id; stack[top++] = c - 1; }
					if (cx < N && !solid[c + 1] && !body[c + 1] && fill[c + 1] > FILL_EPS) { body[c + 1] = id; stack[top++] = c + 1; }
					if (cy > 1 && !solid[c - W] && !body[c - W] && fill[c - W] > FILL_EPS) { body[c - W] = id; stack[top++] = c - W; }
					if (cy < N && !solid[c + W] && !body[c + W] && fill[c + W] > FILL_EPS) { body[c + W] = id; stack[top++] = c + W; }
				}
			}
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				wet[i] = !solid[i] && fill[i] > FILL_EPS ? 1 : 0;
				this.bulk[i] = !solid[i] && fill[i] > 0.5 ? 1 : 0;
			}
		this.bodies = count;
		this.labelsDirty = false;
	}

	/** After a cavity relabel: keep the fill (handing solid cells' share to their cavity) or start full. */
	relabel(bodies, transfer) {
		const { N, W, solid, fill, fluid } = this;
		if (!transfer) {
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) fill[i] = fluid[i] ? 1 : 0;
			this.refreshLabels();
			return;
		}
		this.lostByCav.fill(0, 0, bodies + 1);
		let lost = 0;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (!solid[i] || fill[i] <= 0) continue;
				let cav = 0;
				if (x > 1 && fluid[i - 1]) cav = fluid[i - 1];
				else if (x < N && fluid[i + 1]) cav = fluid[i + 1];
				else if (y > 1 && fluid[i - W]) cav = fluid[i - W];
				else if (y < N && fluid[i + W]) cav = fluid[i + W];
				if (cav) { this.lostByCav[cav] += fill[i]; lost += fill[i]; }
				fill[i] = 0;
			}
		if (lost > 0) {
			this.capByCav.fill(0, 0, bodies + 1);
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) if (fluid[i]) this.capByCav[fluid[i]] += 1 - fill[i];
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const cav = fluid[i];
					if (cav && this.lostByCav[cav] > 0 && this.capByCav[cav] > 0) fill[i] += this.lostByCav[cav] * (1 - fill[i]) / this.capByCav[cav];
				}
		}
		this.refreshLabels();
	}

	/** Fill the seed cell's cavity below `row` (fractional in the level row): the scene-start API. */
	setLevelAt(cell, row) {
		const { N, W, solid, fill, fluid } = this;
		if (solid[cell]) return;
		const cav = fluid[cell];
		if (!cav) return;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) if (fluid[i] === cav) fill[i] = Math.min(1, Math.max(0, y - row));
		this.refreshLabels();
	}

	/** One substep of conservative upwind fill transport by the projected velocities.
	 *  Fluxes are precomputed from the snapshot, then applied with per-cell joint limiting.
	 *  A flux carries the donor's covered share of the raw projected face velocity: the momentum
	 *  field is openness-scaled in project(), but volume crosses a face in proportion to the
	 *  donor cell's coverage of it, which is also what lets a front enter a dry cell at full speed.
	 *  Downward, a supported donor's coverage is boosted toward the face's openness: outside the
	 *  pressure domain its faces carry almost no velocity (openness scaling keeps gravity from
	 *  accumulating there), so plain donor weighting leaves a film hanging over a falling
	 *  surface for tens of seconds. The boost factor is bounded (at most 4x, at fill 0), so it
	 *  cannot amplify without limit as the film thins the way a coverage floor would. A detached
	 *  cell has a real fall velocity and needs no boost: plain coverage keeps it at `fallSpeed`. */
	transport(u, v, dt) {
		const { N, W, solid, fill, fluxX, fluxY, outTot, inTot, scaleOut, scaleIn, wet, detached } = this;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const right = i + 1;
				if (x === N || solid[i] || solid[right]) fluxX[i] = 0;
				else {
					const a = u[i];
					fluxX[i] = a >= 0 ? a * dt * fill[i] : a * dt * fill[right];
				}
				const down = i + W;
				if (y === N || solid[i] || solid[down]) fluxY[i] = 0;
				else {
					const a = v[i];
					const cover = detached[i] ? fill[i] : Math.min(1, fill[i] * (4 - 3 * fill[i]));
					fluxY[i] = a >= 0 ? a * dt * cover : a * dt * fill[down];
				}
			}
		for (let round = 0; round < 2; round++) {
			outTot.fill(0);
			inTot.fill(0);
			for (let y = 1; y <= N; y++)
				for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
					const fx = fluxX[i];
					if (fx > 0) { outTot[i] += fx; inTot[i + 1] += fx; }
					else if (fx < 0) { outTot[i + 1] -= fx; inTot[i] -= fx; }
					const fy = fluxY[i];
					if (fy > 0) { outTot[i] += fy; inTot[i + W] += fy; }
					else if (fy < 0) { outTot[i + W] -= fy; inTot[i] -= fy; }
				}
			// Limit the net change per cell, not each direction: through-flow in a full cell nets
			// to zero and passes, which is what lets a submerged source displace water. Two rounds
			// because a face's scale depends on both of its cells.
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const inn = inTot[i], out = outTot[i];
					scaleIn[i] = inn > 0 && inn - out > 1 - fill[i] ? Math.max(0, (1 - fill[i] + out) / inn) : 1;
					scaleOut[i] = out > 0 && out - inn > fill[i] ? Math.max(0, (fill[i] + inn) / out) : 1;
				}
			for (let y = 1; y <= N; y++)
				for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
					if (fluxX[i] > 0) fluxX[i] *= scaleOut[i] * scaleIn[i + 1];
					else if (fluxX[i] < 0) fluxX[i] *= scaleOut[i + 1] * scaleIn[i];
					if (fluxY[i] > 0) fluxY[i] *= scaleOut[i] * scaleIn[i + W];
					else if (fluxY[i] < 0) fluxY[i] *= scaleOut[i + W] * scaleIn[i];
				}
		}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const fx = fluxX[i];
				if (fx) { fill[i] -= fx; fill[i + 1] += fx; }
				const fy = fluxY[i];
				if (fy) { fill[i] -= fy; fill[i + W] += fy; }
			}
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const w = !solid[i] && fill[i] > FILL_EPS ? 1 : 0;
				if (w !== wet[i]) { wet[i] = w; this.labelsDirty = true; }
				const b = !solid[i] && fill[i] > 0.5 ? 1 : 0;
				// Crossing into bulk can anchor a body that was born thin (a tap in a dry room): its
				// labels were refreshed while it had no bulk cell, and stale anchored=0 makes the
				// compatibility mean cancel the body's rhs outright — a lone tap then caps at fill 1.
				if (b !== this.bulk[i]) { this.bulk[i] = b; this.labelsDirty = true; }
			}
	}

	/** One tick of explicit volume: source groups add, sink groups and ambient drain remove, each
	 *  cell capped by its capacity or content. Accepted amounts feed the volume books. */
	exchange(bodyIn, bodyOut, rate, deplete, srcGroup, sinkGroup, srcSize, sinkSize) {
		const { N, W, solid, fill, wet } = this;
		this.inflow = this.outflow = 0;
		const per = rate * TICK;
		if (srcGroup && per > 0)
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const g = srcGroup[i];
					if (!g || solid[i]) continue;
					const add = Math.min(per / srcSize[g], 1 - fill[i]);
					if (add > 0) { fill[i] += add; this.inflow += add; }
				}
		if (sinkGroup && per > 0)
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const g = sinkGroup[i];
					if (!g || solid[i]) continue;
					const take = Math.min(per / sinkSize[g], fill[i]);
					if (take > 0) { fill[i] -= take; this.outflow += take; }
				}
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (!deplete[i] || solid[i]) continue;
				const take = Math.min(deplete[i] * TICK, fill[i]);
				if (take > 0) { fill[i] -= take; this.outflow += take; }
			}
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const w = !solid[i] && fill[i] > FILL_EPS ? 1 : 0;
				if (w !== wet[i]) { wet[i] = w; this.labelsDirty = true; }
				const b = !solid[i] && fill[i] > 0.5 ? 1 : 0;
				if (b !== this.bulk[i]) { this.bulk[i] = b; this.labelsDirty = true; }
			}
	}
}
