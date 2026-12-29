// owns: incompressible water solver, liquid profiles and active surface allocation, brushes and ground exchange
// edit for: solver passes, profile wiring, numerical constants and water boundary behavior

// Full-domain 2D liquid. Density is one; p is a signed projection potential, not PV = nRT.
// Cell i has T and p; u[i] is the right face and v[i] the bottom face, in cells/s.
// Every pass reads a snapshot and writes reusable typed arrays, so cell order cannot bias a pass.

const MAX_SPEED = 30;
// Jacobi sweeps on this grid: 16 costs ~30% less than 32 and leaves the same divergence (6e-3 at 256).
// Red-black SOR converged in fewer sweeps but cost more per sweep and blew up below eight.
const PRESSURE_ITERS = 16;
const GRAVITY = 10; // cells/s^2 at the 64 grid of gravity on the v faces, scaled by 64 / N. The projection settles it into a depth pressure
// Boussinesq gain: a temperature anomaly of T0 changes the downward pull by twice gravity.
// Hot cells rise and cold cells sink; a uniform temperature still has no buoyancy perturbation.
const BETA = 2;
const MAX_DEPLETION_RATE = 0.05;
const MAX_SOURCE_CURRENT = 8;
const MAX_FLOW = 40;

class Water {
	static CFL = 0.45;
	static ANTIALIAS = 0.125; // deadbeat damping of the 2D checker mode, without reversing its sign
	liquid = true;
	profile = "full";
	pMin = 0;
	pMax = 0;
	pMean = 0;
	pDev = 0;
	tMin = T0;
	tMax = T0;
	tMean = T0;
	gMin = T0;
	gMax = T0;
	sMax = 0;
	divMax = 0;
	sourceCurrent = 0;
	sinkCurrent = 0;
	correction = 0;
	sourceCount = 0;
	sinkCount = 0;
	bodyDirty = true;
	bodyObjects = 0;
	bodyStamp = 0;
	labelSurface = false; // surface mode the labels were made in
	volume = 0;
	volume0 = 0;
	volumeIn = 0;
	volumeOut = 0;
	buoyRef = T0; // mean fluid temperature, the reference the Boussinesq buoyancy deviates from
	// Aliases keep the shared run/status code from needing a second state model.
	mass = 0;
	mass0 = 0;
	massIn = 0;
	massOut = 0;
	time = 0;
	sub = 0;
	dt = 0;

	constructor(N, par) {
		this.N = N;
		this.W = N + 2;
		this.par = par;
		const f = () => new Float32Array(this.W * this.W);
		this.T = f();
		this.T1 = f();
		this.p = f();
		this.p1 = f();
		this.u = f();
		this.v = f();
		this.u1 = f();
		this.v1 = f();
		this.fx = f();
		this.fy = f();
		this.rhs = f();
		this.deplete = f();
		this.q = f();
		this.qs = f(); // scalar source/sink rates, separate from the velocity flow `q` under a free surface
		this.fric = f();
		this.ground = f();
		this.held = new Uint8Array(this.W * this.W);
		this.roof = new Uint8Array(this.W * this.W);
		this.type = new Uint8Array(this.W * this.W);
		this.solid = new Uint8Array(this.W * this.W);
		this.drained = f();
		this.drainedT = f();
			// Temperature snapshot for Boussinesq buoyancy: frozen at the start of each tick so the buoyancy
			// responds to real, persistent gradients but not to the T perturbations the current tick's velocity
			// advects — without this lag the feedback loop (velocity → T advection → buoyancy → velocity)
			// amplifies numerical noise in an isothermal box into spurious convection. It is then spatially
			// low-passed (smoothBuoyancy) so the grid-scale checkerboard it would otherwise drive never forms.
			this.buoyT = f();
			this.buoyB = f(); // scratch for the buoyancy blur
		// Object grouping scratch: sized once so a tick never allocates.
		this.fluid = new Int32Array(this.W * this.W);
		// Per-body scratch for the closed-body temperature correction. A source in one
		// disconnected body must not disable the correction in another body.
		this.transportDiv = f();
		this.transportCount = new Int32Array(this.W * this.W);
		this.transportHasQ = new Uint8Array(this.W * this.W);
		this.bodySinkHeat = new Float64Array(this.W * this.W); // per-body sink heat rate for the distributed surface sink
		this.bodySrcHeat = new Float64Array(this.W * this.W);
		this.transportShare = new Float64Array(this.W * this.W);
		this.srcGroup = new Int32Array(this.W * this.W);
		this.sinkGroup = new Int32Array(this.W * this.W);
		this.srcSize = new Int32Array(this.W * this.W);
		this.sinkSize = new Int32Array(this.W * this.W);
		this.srcSeen = new Uint8Array(this.W * this.W);
		this.sinkSeen = new Uint8Array(this.W * this.W);
		this.bodyIn = new Float32Array(this.W * this.W);
		this.bodyOut = new Float32Array(this.W * this.W);
		this.stack = new Int32Array(this.W * this.W);
		this.levelSurface = null;
		this.fillSurface = null;
		this.surfaces = null;
		this.surfacePressure = null; // combined mode only: surface Dirichlet deviation in potential/s, null keeps p = 0 air
		this.pressure = new Pressure(N);
		this.waterView = new WaterView(N);
		this.setSurfaceMode(par.surface || false);
		this.reset();
	}

	/** Select the surface representation before any labels or scene levels are built. */
	setSurfaceMode(mode) {
		const surface = mode === "full" ? false : mode || false;
		this.profile = surface === "fill" ? "fill" : surface ? "level" : "full";
		if (surface === "fill") {
			if (!this.fillSurface) this.fillSurface = new FractionalSurface(this.N, this.W, this.fluid, this.solid);
			this.levelSurface = null;
			this.surfaces = this.fillSurface;
		} else {
			if (!this.levelSurface) this.levelSurface = new FreeSurface(this.N, this.W, this.fluid, this.solid, () => this.T);
			this.fillSurface = null;
			this.surfaces = this.levelSurface;
		}
		this.par.surface = surface;
		this.wet = this.surfaces.wet;
		this.labelSurface = null;
		this.bodyDirty = true;
	}

	/** Start a reset with fresh surface bookkeeping, so no previous scene's labels or heat hand-over leaks in. */
	resetSurface() {
		const surface = this.par.surface === "full" ? false : this.par.surface || false;
		this.profile = surface === "fill" ? "fill" : surface ? "level" : "full";
		this.par.surface = surface;
		const fill = surface === "fill";
		if (fill) {
			this.fillSurface = new FractionalSurface(this.N, this.W, this.fluid, this.solid);
			this.levelSurface = null;
			this.surfaces = this.fillSurface;
		} else {
			this.levelSurface = new FreeSurface(this.N, this.W, this.fluid, this.solid, () => this.T);
			this.fillSurface = null;
			this.surfaces = this.levelSurface;
		}
		this.wet = this.surfaces.wet;
		this.labelSurface = null;
		this.bodyDirty = true;
	}

	/** Empty full box at uniform temperature and rest. */
	reset() {
		for (const a of [this.fric, this.type, this.roof, this.held]) a.fill(0);
		this.resetSurface();
		this.settle(T0);
	}

	/** Restart the fluid while retaining painted maps and held ground. */
	settle(P = T0, T) {
		if (T === undefined) T = P;
		this.T.fill(T);
		this.T1.fill(T);
		this.buoyT.fill(T);
		for (const a of [
			this.p, this.p1, this.u, this.v, this.u1, this.v1, this.fx, this.fy, this.rhs,
			this.deplete, this.q, this.qs, this.drained, this.drainedT, this.buoyB,
			this.transportDiv, this.transportCount, this.transportHasQ, this.bodySinkHeat,
			this.bodySrcHeat, this.transportShare, this.srcGroup, this.sinkGroup, this.srcSize,
			this.sinkSize, this.srcSeen, this.sinkSeen, this.bodyIn, this.bodyOut, this.stack,
		]) a.fill(0);
		for (let i = 0; i < this.ground.length; i++) if (!this.held[i]) this.ground[i] = T;
		this.markSolid();
		this.measureGround();
		this.pMin = this.pMax = this.pMean = this.pDev = 0;
		this.tMin = this.tMax = this.tMean = T;
		this.buoyRef = T;
		this.sMax = this.divMax = this.sourceCurrent = this.sinkCurrent = this.correction = this.time = 0;
		this.sub = 0;
		this.dt = 0;
		this.labelObjects(true);
		this.volume = this.volume0 = this.surfaces.totalVolume();
		this.volumeIn = this.volumeOut = 0;
		this.mass = this.mass0 = this.volume;
		this.massIn = this.massOut = 0;
	}

	get wall() {
		const { fricOn, fricRate } = this.par;
		return fricOn && fricRate > 0 ? WALL / fricRate : Infinity;
	}

	markSolid() {
		const { solid, type, fric, wall } = this;
		let changed = 0, objects = 0, stamp = 0;
		for (let i = 0; i < solid.length; i++) {
			const walled = type[i] === SOLID || fric[i] >= wall ? 1 : 0;
			if (solid[i] !== walled) {
				solid[i] = walled;
				changed++;
			}
			if (type[i] === SOURCE || type[i] === SINK) {
				objects++;
				stamp = (stamp * 31 + i) | 0;
			}
		}
		// Objects do not move between ticks: only a new wall or a painted object needs a new label pass.
		if (changed || objects !== this.bodyObjects || stamp !== this.bodyStamp || this.labelSurface !== (this.par.surface || false)) this.bodyDirty = true;
		this.bodyObjects = objects;
		this.bodyStamp = stamp;
		// Painting, statistics and the probe read `wet`, so it has to follow the walls at once.
		if (this.bodyDirty) this.labelObjects();
	}

	/** Advance one fixed tick without allocating. */
	step() {
		this.markSolid();
		if (this.par.surface === "fill") {
			if (this.fillSurface.labelsDirty) this.fillSurface.refreshLabels();
			this.fillSurface.updateDetached();
			this.fillSurface.capture();
		}
		this.closeFaces(this.u, 1);
		this.closeFaces(this.v, this.W);
		this.prepareDepletion();
		this.warmGround();
		// Snapshot the temperature for Boussinesq buoyancy and compute its mean. The snapshot is frozen
		// for the whole tick, so buoyancy responds to real, persistent gradients but not to the T
		// perturbations this tick's velocity advects — breaking the feedback loop that would otherwise
		// amplify numerical noise in an isothermal box into spurious convection.
		const { buoyT, wet, T } = this;
		let sum = 0, count = 0;
		for (let y = 1; y <= this.N; y++)
			for (let i = y * this.W + 1, e = i + this.N; i < e; i++) if (wet[i]) { buoyT[i] = T[i]; sum += T[i]; count++; }
		this.buoyRef = count ? sum / count : T0;
		this.smoothBuoyancy();
		const diffusion = Math.max(this.par.viscosity || 0, this.par.conduct || 0);
		let longest = Water.CFL / Math.max(this.sMax, 0.001);
		if (diffusion > 0) longest = Math.min(longest, 0.2 / diffusion);
		const sub = (this.sub = Math.max(1, Math.min(MAX_SUB, Math.ceil(TICK / longest))));
		this.dt = TICK / sub;
		for (let k = 0; k < sub; k++) {
			this.advectVelocity();
			this.forces();
			let a = this.u;
			this.project();
			this.u = this.u1;
			this.u1 = a;
			a = this.v;
			this.v = this.v1;
			this.v1 = a;
			if (this.par.surface === "fill") this.fillSurface.transport(this.fillSurface.rawU, this.fillSurface.rawV, this.dt);
			this.transportTemperature();
			a = this.T;
			this.T = this.T1;
			this.T1 = a;
		}
		// Flow rates do not change within a tick, so the volume of a tick is counted once.
		if (this.par.surface) this.exchangeVolume();
		else {
			this.volumeIn += this.sourceCurrent * TICK;
			this.volumeOut += this.sinkCurrent * TICK;
		}
		// Upwind advection of a sharp thermal front seeds a wavelength-2 (checkerboard)
		// temperature oscillation. This conservative exchange damps that mode without
		// reversing it; gravity-off liquid keeps its original passive-scalar behavior.
		if (this.par.gravity && Water.ANTIALIAS > 0) this.antiAliasT(Water.ANTIALIAS);
		// Thin free-surface films have little heat capacity, so the un-limited upwind transport above can
		// create new temperature extrema there. Clamp them into the neighbour range, conserving heat.
		this.limitThinFilmT();
		this.time += sub * this.dt;
		this.mass = this.volume;
		this.mass0 = this.volume0;
		this.massIn = this.volumeIn;
		this.massOut = this.volumeOut;
		this.statistics();
	}

	/** Conservative diffusion with a convex neighbour blend: each fluid cell exchanges heat
	 *  symmetrically with its fluid neighbours, so the global sum is preserved. At w = 1/8 the
	 *  wavelength-2 mode is removed in one pass (1 - 8w = 0), rather than flipped to its opposite
	 *  sign on the next pass. The Jacobi scratch write keeps the pairwise exchanges cancelling. */
	antiAliasT(w) {
		const { N, W, solid, wet, par, T, T1 } = this, surf = par.surface;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (solid[i] || (surf && !wet[i])) { T1[i] = T[i]; continue; }
				let d = 0;
				if (x > 1 && !solid[i - 1] && (!surf || wet[i - 1])) d += T[i - 1] - T[i];
				if (x < N && !solid[i + 1] && (!surf || wet[i + 1])) d += T[i + 1] - T[i];
				if (y > 1 && !solid[i - W] && (!surf || wet[i - W])) d += T[i - W] - T[i];
				if (y < N && !solid[i + W] && (!surf || wet[i + W])) d += T[i + W] - T[i];
				T1[i] = T[i] + w * d;
			}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) T[i] = T1[i];
	}

	/** Conservative no-new-extremum limiter for thin free-surface cells. Upwind temperature transport has
	 *  no flux limiter, so a sharp thermal front can create new extrema where a thin film (a cell with little
	 *  water, fill <= SUPPORT_FILL) meets it; in a coupled two-phase model that flicker drives the surface.
	 *  Clamp each thin cell's temperature into the range of its fluid neighbours and hand the excess heat back
	 *  to those neighbours weighted by their fill, so the fluid's total heat is unchanged. Active only in
	 *  fill mode: the full and level profiles keep their own, already bounded, transport. */
	limitThinFilmT() {
		const { N, W, solid, wet, T } = this;
		if (this.par.surface !== "fill") return;
		const f = this.fillSurface.fill;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (solid[i] || !wet[i] || f[i] > SUPPORT_FILL) continue;
				const a = x > 1 && !solid[i - 1] && wet[i - 1] ? i - 1 : 0;
				const b = x < N && !solid[i + 1] && wet[i + 1] ? i + 1 : 0;
				const c = y > 1 && !solid[i - W] && wet[i - W] ? i - W : 0;
				const d = y < N && !solid[i + W] && wet[i + W] ? i + W : 0;
				let lo = Infinity, hi = -Infinity, wsum = 0;
				if (a) { lo = Math.min(lo, T[a]); hi = Math.max(hi, T[a]); wsum += f[a]; }
				if (b) { lo = Math.min(lo, T[b]); hi = Math.max(hi, T[b]); wsum += f[b]; }
				if (c) { lo = Math.min(lo, T[c]); hi = Math.max(hi, T[c]); wsum += f[c]; }
				if (d) { lo = Math.min(lo, T[d]); hi = Math.max(hi, T[d]); wsum += f[d]; }
				if (wsum <= 0) continue;
				let delta = 0;
				if (T[i] < lo) { delta = (lo - T[i]) * f[i]; T[i] = lo; }
				else if (T[i] > hi) { delta = (T[i] - hi) * f[i]; T[i] = hi; }
				if (delta <= 0) continue;
				// Hand the heat to the neighbours in proportion to their capacity (fill): each gains
				// `give` kelvin, which is `give * fill` of heat, so the total added equals `delta`.
				const give = delta / wsum;
				if (a) T[a] += give;
				if (b) T[b] += give;
				if (c) T[c] += give;
				if (d) T[d] += give;
			}
	}

	/** Objects and ambient depletion, each balanced inside the body of water it sits in.
	 *  With a free surface the velocity flow (`q`) pairs source and sink inside one wet body, while the
	 *  scalar rates (`qs`) follow the volume exchange: a source heats its cell toward `srcT` even when its
	 *  body has no sink yet, because the level rise is the outflow. Dry cells take no part in either.
	 *  In fill mode the velocity flow is the scalar rate itself, paired or not: the explicit fill
	 *  terms are the net injection, and the velocity divergence is what displaces water from a
	 *  submerged source cell. */
	prepareDepletion() {
		const { N, W, type, solid, wet, par, q, qs, deplete, fluid, srcGroup, sinkGroup, srcSize, sinkSize, bodyIn, bodyOut, srcSeen, sinkSeen } = this, surf = par.surface, fillMode = surf === "fill", bodyOf = this.surfaces.body;
		q.fill(0);
		qs.fill(0);
		deplete.fill(0);
		if (this.bodyDirty) this.labelObjects();
		const amount = Math.max(0, par.sinkSource ?? 0);
		const rate = Math.max(0, par.depletion || 0);
		const sinks = this.sinkCount, sources = this.sourceCount;
		// Water cannot be compressed: a body only moves what both of its sides can take, so a lone
		// source or sink stays still instead of pushing the whole box around.
		if (surf) {
			// Body ids move when levels split or merge, so the per-body source/sink counts are refreshed here.
			bodyIn.fill(0);
			bodyOut.fill(0);
			srcSeen.fill(0);
			sinkSeen.fill(0);
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const gs = srcGroup[i], go = sinkGroup[i];
					if (gs && !srcSeen[gs]) { srcSeen[gs] = 1; bodyIn[bodyOf[i]]++; }
					if (go && !sinkSeen[go]) { sinkSeen[go] = 1; bodyOut[bodyOf[i]]++; }
				}
			const scalar = Math.min(amount, MAX_FLOW);
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					if (!wet[i] || solid[i]) continue;
					const out = sinkGroup[i], into = srcGroup[i], b = bodyOf[i];
					if (out) {
						qs[i] -= scalar / sinkSize[out];
						q[i] -= (fillMode ? scalar : this.objectFlow(b, false)) / sinkSize[out];
					} else if (into) {
						qs[i] += scalar / srcSize[into];
						q[i] += (fillMode ? scalar : this.objectFlow(b, true)) / srcSize[into];
					}
				}
		} else if (sinks > 0 && sources > 0)
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const out = sinkGroup[i], into = srcGroup[i];
					if (out) { q[i] -= this.objectFlow(fluid[i], false) / sinkSize[out]; qs[i] = q[i]; }
					else if (into) { q[i] += this.objectFlow(fluid[i], true) / srcSize[into]; qs[i] = q[i]; }
				}
		// Ambient drain needs a source to refill it; without one, nothing is lost.
		if (!sources || rate === 0) {
			this.measureCurrents();
			return;
		}
		let total = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (solid[i] || (surf && !wet[i]) || type[i] === SOURCE || type[i] === SINK) continue;
				const d = Math.min(rate, MAX_DEPLETION_RATE);
				deplete[i] = d;
				total += d;
			}
		// Four times the per-cell source ceiling per source group keeps a big grid from draining like a jet.
		const cap = MAX_SOURCE_CURRENT * 4 * sources;
		const shrink = total > cap ? cap / total : 1;
		if (shrink < 1)
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) deplete[i] *= shrink;
		total *= shrink;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (surf && !wet[i]) continue;
				const into = srcGroup[i];
				if (into) {
					if (!surf) { q[i] += total / sources / srcSize[into]; qs[i] = q[i]; }
				} else if (!solid[i]) {
					q[i] -= surf ? 0 : deplete[i];
					if (surf) qs[i] -= deplete[i];
					else qs[i] = q[i];
				}
			}
		this.measureCurrents();
	}

	/** Label bodies and objects once per map change: a click or a wall, never a tick. A refill starts every body full. */
	labelObjects(refill = false) {
		this.bodyIn.fill(0);
		this.bodyOut.fill(0);
		this.surfaces = this.par.surface === "fill" ? this.fillSurface : this.levelSurface;
		this.wet = this.surfaces.wet;
		this.surfaces.capture();
		this.surfaces.relabel(this.labelFluid(), Boolean(this.par.surface) && !refill);
		this.labelSurface = this.par.surface || false;
		this.volume = this.mass = this.surfaces.totalVolume();
		// A click is one group, so a single clicked cell pulls as hard as a scene block.
		this.sinkCount = this.labelGroups(SINK, this.sinkGroup, this.sinkSize, this.bodyOut);
		this.sourceCount = this.labelGroups(SOURCE, this.srcGroup, this.srcSize, this.bodyIn);
		this.bodyDirty = false;
	}

	/** Flow one object group gets in the body it sits in: the weaker side sets the pace, capped. */
	objectFlow(body, isSource) {
		const into = this.bodyIn[body], out = this.bodyOut[body], pair = Math.min(into, out);
		if (pair <= 0) return 0;
		const amount = Math.max(0, this.par.sinkSource ?? 0);
		const capped = Math.min(1, MAX_FLOW / (amount * pair));
		return (amount * capped * pair) / (isSource ? into : out);
	}

	/** Label every connected body of free water, so objects can be balanced inside their own body. */
	labelFluid() {
		const { N, W, solid, fluid, stack } = this;
		fluid.fill(0);
		let bodies = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (fluid[i] || solid[i]) continue;
				const id = ++bodies;
				let top = 0;
				fluid[i] = id;
				stack[top++] = i;
				while (top > 0) {
					const c = stack[--top], x = c % W, row = (c / W) | 0;
					if (x > 1 && !fluid[c - 1] && !solid[c - 1]) {
						fluid[c - 1] = id;
						stack[top++] = c - 1;
					}
					if (x < N && !fluid[c + 1] && !solid[c + 1]) {
						fluid[c + 1] = id;
						stack[top++] = c + 1;
					}
					if (row > 1 && !fluid[c - W] && !solid[c - W]) {
						fluid[c - W] = id;
						stack[top++] = c - W;
					}
					if (row < N && !fluid[c + W] && !solid[c + W]) {
						fluid[c + W] = id;
						stack[top++] = c + W;
					}
				}
			}
		return bodies;
	}

	/** Source and sink volume of the tick, each body within its own capacity and content. */
	exchangeVolume() {
		const surfaces = this.surfaces, amount = Math.max(0, this.par.sinkSource ?? 0);
		surfaces.exchange(this.bodyIn, this.bodyOut, Math.min(amount, MAX_FLOW), this.deplete, this.srcGroup, this.sinkGroup, this.srcSize, this.sinkSize);
		this.volumeIn += surfaces.inflow;
		this.volumeOut += surfaces.outflow;
		this.sourceCurrent = surfaces.inflow / TICK;
		this.sinkCurrent = surfaces.outflow / TICK;
		if (this.par.surface === "fill") return;
		if (this.sourceCount) this.creditSourceHeat();
	}

	/** The transport source term adds the inflowing heat only beyond what the velocity divergence at the
	 *  source cells already carries out. The unpaired remainder (`qs - q` at the source cells, times their
	 *  temperature) is the rest of the inflow's absolute heat: spread it over the body here, once, after
	 *  the relabel hand-over has balanced the level change itself. */
	creditSourceHeat() {
		const { N, W, T, type, q, qs, bodySrcHeat } = this, surfaces = this.surfaces, bodyOf = surfaces.body;
		bodySrcHeat.fill(0);
		let any = false;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++)
				if (type[i] === SOURCE && qs[i] > q[i] && surfaces.wet[i]) {
					bodySrcHeat[bodyOf[i]] += (qs[i] - q[i]) * T[i] * TICK;
					any = true;
				}
		if (!any) return;
		for (let b = 1; b <= surfaces.bodies; b++) if (surfaces.volume[b] >= 1) bodySrcHeat[b] /= surfaces.volume[b];
		else bodySrcHeat[b] = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const k = bodyOf[i];
				if (k && surfaces.prevFrac[i] > 0 && bodySrcHeat[k]) T[i] += bodySrcHeat[k];
			}
	}

	/** Flood fill one object kind into `group`, writing each group's cell count into `size`. */
	labelGroups(kind, group, size, bodies) {
		const { N, W, type, solid, fluid, stack } = this;
		group.fill(0);
		size.fill(0);
		let groups = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (group[i] || solid[i] || type[i] !== kind) continue;
				const id = ++groups;
				let top = 0, count = 0;
				group[i] = id;
				stack[top++] = i;
				while (top > 0) {
					const c = stack[--top], x = c % W;
					count++;
					if (x > 1 && !group[c - 1] && !solid[c - 1] && type[c - 1] === kind) {
						group[c - 1] = id;
						stack[top++] = c - 1;
					}
					if (x < N && !group[c + 1] && !solid[c + 1] && type[c + 1] === kind) {
						group[c + 1] = id;
						stack[top++] = c + 1;
					}
					if (c > W && !group[c - W] && !solid[c - W] && type[c - W] === kind) {
						group[c - W] = id;
						stack[top++] = c - W;
					}
					if (c + W < group.length && !group[c + W] && !solid[c + W] && type[c + W] === kind) {
						group[c + W] = id;
						stack[top++] = c + W;
					}
				}
			size[id] = count;
			bodies[fluid[i]]++;
		}
		return groups;
	}

	/** Spatial low-pass of the frozen buoyancy snapshot. A separable [1,2,1] kernel annihilates the
	 * wavelength-2 (alternating cells) mode that upwind advection would otherwise turn into the flickering
	 * temperature checkerboard, while leaving the large-scale gradient that drives convection intact.
	 * Walls and the rim are clamped to the centre cell, so the blur never pulls wall values into the fluid. */
	smoothBuoyancy() {
		const { N, W, solid, wet, par, buoyT, buoyB } = this, surf = par.surface;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const c = buoyT[i];
				let w = 2, s = 2 * c;
				if (x > 1 && !solid[i - 1] && (!surf || wet[i - 1])) { w++; s += buoyT[i - 1]; }
				if (x < N && !solid[i + 1] && (!surf || wet[i + 1])) { w++; s += buoyT[i + 1]; }
				buoyB[i] = s / w;
			}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const c = buoyB[i];
				let w = 2, s = 2 * c;
				if (y > 1 && !solid[i - W] && (!surf || wet[i - W])) { w++; s += buoyB[i - W]; }
				if (y < N && !solid[i + W] && (!surf || wet[i + W])) { w++; s += buoyB[i + W]; }
				buoyT[i] = s / w;
			}
	}

	/** Split the finished q field into what enters and what leaves, for the status line. A surface reports the volume it accepted instead. */
	measureCurrents() {
		if (this.par.surface) return;
		const { N, W, q } = this;
		let inflow = 0, outflow = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const a = q[i];
				if (a > 0) inflow += a;
				else if (a < 0) outflow -= a;
			}
		this.sourceCurrent = inflow;
		this.sinkCurrent = outflow;
	}

	/** Upwind face advection; momentum off deliberately skips this pass. */
	advectVelocity() {
		const { N, W, u, v, u1, v1, solid, wet, par, dt } = this, surf = par.surface;
		this.closeFaces(u1, 1);
		this.closeFaces(v1, W);
		if (par.momentum === false) {
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					u1[i] = u[i];
					v1[i] = v[i];
				}
			return;
		}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const a = u[i], c = 0.25 * (v[i] + v[i - 1] + v[i - W] + v[i - 1 - W]);
				const left = x === 1 || solid[i - 1] || (surf && !wet[i - 1]) ? a : u[i - 1];
				const right = x === N || solid[i + 1] || (surf && !wet[i + 1]) ? a : u[i + 1];
				const up = y === 1 || solid[i - W] || (surf && !wet[i - W]) ? a : u[i - W];
				const down = y === N || solid[i + W] || (surf && !wet[i + W]) ? a : u[i + W];
				const dx = a >= 0 ? a - left : right - a;
				const dy = c >= 0 ? a - up : down - a;
				u1[i] = a - dt * (a * dx + c * dy);
				const b = v[i], d = 0.25 * (u[i] + u[i - 1] + u[i - W] + u[i - 1 - W]);
				const vl = x === 1 || solid[i - 1] || (surf && !wet[i - 1]) ? b : v[i - 1];
				const vr = x === N || solid[i + 1] || (surf && !wet[i + 1]) ? b : v[i + 1];
				const vu = y === 1 || solid[i - W] || (surf && !wet[i - W]) ? b : v[i - W];
				const vd = y === N || solid[i + W] || (surf && !wet[i + W]) ? b : v[i + W];
				const ddx = d >= 0 ? b - vl : vr - b;
				const ddy = b >= 0 ? b - vu : vd - b;
				v1[i] = b - dt * (d * ddx + b * ddy);
			}
		this.closeFaces(u1, 1);
		this.closeFaces(v1, W);
	}

	/** Implicit drag/pump and explicit viscosity on the predicted snapshot. Gravity pulls the v faces
	 * down; the projection then holds the uniform part as a pressure that grows with depth. The
	 * temperature-dependent part is Boussinesq buoyancy: hot cells get less downward pull and rise,
	 * cold cells sink, so a warmed-from-below box convects instead of sitting still. The buoyancy is
	 * relative to the domain mean, so a uniform temperature field (at any level) produces no buoyancy
	 * perturbation and the projection keeps the tank still — only a real spatial gradient drives flow.
	 * `gForce` scales the whole body force (hydrostatic and buoyant together); `buoyancy` scales only
	 * the Boussinesq coefficient, i.e. how strongly temperature modulates the pull. */
	forces() {
		const { N, W, u, v, u1, v1, buoyT, fric, solid, wet, par, dt } = this, surf = par.surface, fillMode = surf === "fill";
		const nu = Math.min(Math.max(0, par.viscosity || 0), 0.2 / dt);
		const kf = par.fricOn ? 0.5 * par.fricRate : 0;
		const base = par.gravity ? (GRAVITY * 64 / N) * (par.gForce ?? 1) : 0;
		const BETAeff = BETA * (par.buoyancy ?? 1);
		const ref = this.buoyRef;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const j = i + 1, a = u1[i];
				if (x === N || solid[i] || solid[j] || (surf && (!wet[i] || !wet[j]))) u[i] = 0;
				else {
					const left = x === 1 || solid[i - 1] || (surf && !wet[i - 1]) ? a : u1[i - 1];
					const right = x === N - 1 || solid[j + 1] || (surf && !wet[j + 1]) ? a : u1[j + 1];
					const up = y === 1 || solid[i - W] || (surf && !wet[i - W]) ? a : u1[i - W];
					const down = y === N || solid[i + W] || (surf && !wet[i + W]) ? a : u1[i + W];
					const k = kf * (fric[i] + fric[j]), drag = DRAG + k;
					let next = (a + dt * nu * (left + right + up + down - 4 * a)) / (1 + dt * Math.max(0, drag));
					if (k < 0) next += dt * -k * a * Math.max(0, 1 - (a * a) / (BOOST * BOOST));
					u[i] = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, next));
				}
				const b = i + W, c = v1[i];
				if (y === N || solid[i] || solid[b] || (surf && (fillMode ? !wet[i] && !wet[b] : !wet[i] || !wet[b]))) v[i] = 0;
				else {
					const left = x === 1 || solid[i - 1] || (surf && !wet[i - 1]) ? c : v1[i - 1];
					const right = x === N || solid[i + 1] || (surf && !wet[i + 1]) ? c : v1[i + 1];
					const up = y === 1 || solid[i - W] || (surf && !wet[i - W]) ? c : v1[i - W];
					const down = y === N - 1 || solid[b + W] || (surf && !wet[b + W]) ? c : v1[b + W];
					const k = kf * (fric[i] + fric[b]), drag = DRAG + k;
				// Boussinesq body force: the uniform part is the hydrostatic pull the projection
				// balances; the deviation from the mean temperature is the buoyancy that drives convection.
				// The face-average of the low-passed snapshot avoids a half-cell bias between the cells the
				// face sits between and keeps the checkerboard mode out of the velocity that drives it.
				const tFace = (buoyT[i] + buoyT[b]) * 0.5;
				const buo = base * (1 - BETAeff * (tFace - ref) / T0);
					let next = (c + dt * nu * (left + right + up + down - 4 * c) + dt * buo) / (1 + dt * Math.max(0, drag));
					if (k < 0) next += dt * -k * c * Math.max(0, 1 - (c * c) / (BOOST * BOOST));
					v[i] = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, next));
				}
			}
		this.closeFaces(u, 1);
		this.closeFaces(v, W);
	}

	/** Solve the symmetric pressure projection with a closed, no-through boundary. */
	project() {
		const { N, W, u, v, u1, v1, rhs, q, solid, wet, par } = this, surf = par.surface, fillMode = surf === "fill";
		const fillSurface = fillMode ? this.fillSurface : null;
		const domain = fillMode ? fillSurface.bulk : wet; // fill mode projects on bulk cells; thin surface cells are air to the pressure
		const ext = fillMode ? this.surfacePressure : null;
		const extGain = ext ? this.dt : 0; // boundary values are potential/s; the substep makes them potential
		let p = this.p, p1 = this.p1;
		let sum = 0, count = 0;
		if (fillMode) {
			fillSurface.rhsSum.fill(0, 0, fillSurface.bodies + 1);
			fillSurface.rhsCount.fill(0, 0, fillSurface.bodies + 1);
		}
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (solid[i] || (surf && !domain[i])) {
					rhs[i] = 0;
					continue;
				}
				const r = u[i] - u[i - 1] + v[i] - v[i - W] - q[i];
				rhs[i] = r;
				if (fillMode) {
					const b = fillSurface.body[i];
					if (b) { fillSurface.rhsSum[b] += r; fillSurface.rhsCount[b]++; }
				} else {
					sum += r;
					count++;
				}
			}
		const correction = (this.correction = !fillMode && count ? sum / count : 0);
		if (fillMode) {
			const { body, anchored, rhsSum, rhsCount } = fillSurface;
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const b = body[i];
					if (b && !anchored[b] && rhsCount[b] && domain[i]) rhs[i] -= rhsSum[b] / rhsCount[b];
				}
		} else
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) if (!solid[i] && (!surf || wet[i])) rhs[i] -= correction;
		if (par.pressure === "multigrid")
			// Warm-starts from `p` like the Jacobi path; the V-cycle converges further per tick on large grids.
			this.pressure.solve(par, domain, solid, rhs, p, ext, extGain);
		else {
			for (let k = 0; k < PRESSURE_ITERS; k++) {
				for (let y = 1; y <= N; y++)
					for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
						if (solid[i] || (surf && !domain[i])) {
							p1[i] = 0;
							continue;
						}
						let neighbours = 0, total = 0, active = 0;
						if (x > 1 && !solid[i - 1] && (!surf || domain[i - 1])) { total += p[i - 1]; active++; }
						else if (fillMode && x > 1 && !solid[i - 1]) { active++; if (ext) total += extGain * ext[i - 1]; }
						if (x < N && !solid[i + 1] && (!surf || domain[i + 1])) { total += p[i + 1]; active++; }
						else if (fillMode && x < N && !solid[i + 1]) { active++; if (ext) total += extGain * ext[i + 1]; }
						if (y > 1 && !solid[i - W] && (!surf || domain[i - W])) { total += p[i - W]; active++; }
						else if (fillMode && y > 1 && !solid[i - W]) { active++; if (ext) total += extGain * ext[i - W]; }
						if (y < N && !solid[i + W] && (!surf || domain[i + W])) { total += p[i + W]; active++; }
						else if (fillMode && y < N && !solid[i + W]) { active++; if (ext) total += extGain * ext[i + W]; }
						neighbours = active;
						p1[i] = neighbours ? (total - rhs[i]) / (neighbours + PRESSURE_REG) : 0;
					}
				const swap = p;
				p = p1;
				p1 = swap;
			}
			this.p = p;
			this.p1 = p1;
		}
		const pressure = p;
		if (fillMode) {
			const { body, anchored, pSum, pCount } = fillSurface;
			pSum.fill(0, 0, fillSurface.bodies + 1);
			pCount.fill(0, 0, fillSurface.bodies + 1);
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) if (domain[i] && body[i]) { pSum[body[i]] += pressure[i]; pCount[body[i]]++; }
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					const b = body[i];
					if (b && !anchored[b] && pCount[b] && domain[i]) pressure[i] -= pSum[b] / pCount[b];
				}
			// The face correction below reads the neighbour pressure across the surface: give every
			// non-domain cell its Dirichlet value there, so a high-pressure gas pushes its face down
			// (and a low-pressure one draws it up) exactly as the solve imposed it on the bulk cells.
			if (ext)
				for (let y = 1; y <= N; y++)
					for (let i = y * W + 1, e = i + N; i < e; i++) if (!solid[i] && !domain[i]) pressure[i] = extGain * ext[i];
		} else {
			let mean = 0, fluid = 0;
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) if (!solid[i] && (!surf || wet[i])) { mean += pressure[i]; fluid++; }
			mean = fluid ? mean / fluid : 0;
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) if (!solid[i] && (!surf || wet[i])) pressure[i] -= mean;
		}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const right = i + 1, down = i + W;
				if (fillMode) {
					const fillArr = fillSurface.fill;
					// Thin-to-thin faces scale by min(fill) instead of closing: a closed face patchworks the
					// surface film's velocity (and its temperature advection) against the bulk-touching faces.
					const openU = domain[i] && domain[right] ? Math.min(fillArr[i], fillArr[right]) : domain[i] ? fillArr[i] : domain[right] ? fillArr[right] : wet[i] && wet[right] ? Math.min(fillArr[i], fillArr[right]) : 0;
					const openV = domain[i] && domain[down] ? Math.min(fillArr[i], fillArr[down]) : domain[i] ? fillArr[i] : domain[down] ? fillArr[down] : 0;
					const rawU = x === N || solid[i] || solid[right] ? 0 : u[i] - (pressure[right] - pressure[i]);
					let rawV = y === N || solid[i] || solid[down] ? 0 : v[i] - (pressure[down] - pressure[i]);
					// A detached cell falling keeps the velocity gravity gave it: the projection cannot see it, so
					// scaling it by openness would cancel the fall every substep. Capped at fillSurface.fallSpeed.
					// Rising motion stays on the openness path: the projection still has to arbitrate the
					// plume's buoyancy, or detached crest cells keep their launch velocity and shatter into
					// cannon-fire spray (measured: frames at 10 s after detaching necks).
					const free = fillSurface.detached[i] === 1;
					if (free) rawV = Math.max(-fillSurface.fallSpeed, Math.min(fillSurface.fallSpeed, rawV));
					fillSurface.rawU[i] = rawU;
					fillSurface.rawV[i] = rawV;
					u1[i] = rawU * openU;
					v1[i] = free && rawV > 0 ? rawV : rawV * (openV || (wet[i] && wet[down] ? fillArr[i] : 0));
				} else {
					u1[i] = x === N || solid[i] || solid[right] || (surf && (!wet[i] || !wet[right])) ? 0 : u[i] - (pressure[right] - pressure[i]);
					v1[i] = y === N || solid[i] || solid[down] || (surf && (!wet[i] || !wet[down])) ? 0 : v[i] - (pressure[down] - pressure[i]);
				}
			}
		this.closeFaces(u1, 1);
		this.closeFaces(v1, W);
	}

	/** Conservative upwind temperature flux and external source/depletion mixing.
	 *  With a free surface only wet cells take part: a face to a dry cell is a boundary with no flux,
	 *  so heat neither enters from nor leaves through the space above the water. */
	transportTemperature() {
		const { N, W, T, T1, u, v, fx, fy, q, qs, rhs, type, solid, wet, par, dt, correction, fluid, bodySinkHeat, transportShare, bodyIn, bodyOut } = this, surf = par.surface, bodyOf = this.surfaces.body, prevFrac = this.surfaces.prevFrac;
		const conduct = Math.min(Math.max(0, par.conduct || 0), 0.2 / dt), srcT = par.srcT || T0;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const right = i + 1;
				if (x === N || solid[i] || solid[right] || (surf && (!wet[i] || !wet[right]))) fx[i] = 0;
				else {
					const a = u[i], donor = a >= 0 ? i : right;
					fx[i] = dt * (a * T[donor] + conduct * (T[i] - T[right]));
				}
				const down = i + W;
				if (y === N || solid[i] || solid[down] || (surf && (!wet[i] || !wet[down]))) fy[i] = 0;
				else {
					const a = v[i], donor = a >= 0 ? i : down;
					fy[i] = dt * (a * T[donor] + conduct * (T[i] - T[down]));
				}
			}
		// A closed body has no external volume flow. Remove the projection's small residual
		// divergence from the scalar update: otherwise a uniform T acquires checker noise and
		// strong buoyancy amplifies it. Accumulate per connected body: the mean correction keeps
		// each body's heat unchanged, and a source in one body cannot disable another body's fix.
		const { transportDiv, transportCount, transportHasQ } = this;
		transportDiv.fill(0);
		transportCount.fill(0);
		transportHasQ.fill(0);
		bodySinkHeat.fill(0);
		transportShare.fill(0);
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (solid[i] || (surf && !wet[i])) { rhs[i] = 0; continue; }
				const div = u[i] - u[i - 1] + v[i] - v[i - W];
				rhs[i] = dt * T[i] * div;
				const body = surf ? bodyOf[i] : fluid[i];
				transportDiv[body] += rhs[i];
				transportCount[body]++;
				if (qs[i] !== 0) transportHasQ[body] = 1;
				if (surf) {
					transportShare[body] += prevFrac[i];
					if (qs[i] < 0 && type[i] === SINK && !(bodyIn[body] && bodyOut[body])) bodySinkHeat[body] += -qs[i] * T[i];
				}
			}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (solid[i] || (surf && !wet[i])) {
					T1[i] = T[i];
					continue;
				}
				const left = x === 1 ? 0 : fx[i - 1], top = y === 1 ? 0 : fy[i - W];
				const body = surf ? bodyOf[i] : fluid[i], hasQ = transportHasQ[body] !== 0;
				const compensation = transportCount[body] ? transportDiv[body] / transportCount[body] : 0;
				// The projection removed the mean divergence, so that is the flow the cells actually see.
				// Under a surface the scalar rate is its own (see prepareDepletion). An unpaired sink has no
				// inflow velocity to balance a local removal term, so its heat removal is spread over its body.
				let qe, external;
				if (surf) {
					qe = qs[i];
					// A source cell's inflow heat is `qs*srcT`; the part already carried out by the velocity
					// divergence at the cell (`q`) is in the fluxes, so only the unpaired remainder mixes toward `srcT`.
					external = dt * (qe > 0 && type[i] === SOURCE ? qe * srcT + (q[i] - qe) * T[i] : qe * T[i]);
					if (qe < 0 && type[i] === SINK && bodySinkHeat[body] > 0) external = 0;
					if (bodySinkHeat[body] && transportShare[body] > 0) external -= dt * bodySinkHeat[body] / Math.max(transportShare[body], 1);
				} else {
					qe = hasQ ? q[i] - correction : 0;
					external = dt * qe * (qe > 0 && type[i] === SOURCE ? srcT : T[i]);
				}
				const closedCorrection = hasQ ? 0 : rhs[i] - compensation;
				T1[i] = Math.max(T_MIN, T[i] - (fx[i] - left) - (fy[i] - top) + external + closedCorrection);
				if (qe < 0 && type[i] === SINK) {
					const amount = -qe * dt;
					this.drained[i] += amount;
					this.drainedT[i] += amount * T[i];
				}
			}
		this.rim(T1);
	}

	/** Zero ghost faces and every face touching a wall or the closed outer edge. */
	closeFaces(a, s) {
		const { N, W, solid, wet, par } = this, surf = par.surface, fillMode = surf === "fill";
		for (let k = 0; k < W; k++) {
			a[k] = 0;
			a[(N + 1) * W + k] = 0;
		}
		for (let y = 0; y <= N + 1; y++) {
			a[y * W] = 0;
			a[y * W + N + 1] = 0;
		}
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const edge = s === 1 ? x === N : y === N;
				if (edge || solid[i] || solid[i + s] || (surf && (fillMode ? !wet[i] && !wet[i + s] : !wet[i] || !wet[i + s]))) a[i] = 0;
			}
	}

	rim(a) {
		const { N, W } = this;
		for (let k = 1; k <= N; k++) {
			a[k] = a[W + k];
			a[(N + 1) * W + k] = a[N * W + k];
			a[k * W] = a[k * W + 1];
			a[k * W + N + 1] = a[k * W + N];
		}
	}

	/** Exchange heat once per tick; held ground is an infinite reservoir. */
	warmGround() {
		const { N, W, T, ground, held, solid, wet, par } = this, rate = Math.max(0, par.soak || 0) * TICK, surf = par.surface;
		if (rate > 0)
			for (let y = 1; y <= N; y++)
				for (let i = y * W + 1, e = i + N; i < e; i++) {
					if (solid[i] || (surf && !wet[i])) continue;
					const exchange = rate * (ground[i] - T[i]) / (1 + rate);
					T[i] += exchange;
					if (!held[i]) ground[i] -= exchange;
				}
		this.rim(T);
		this.measureGround();
	}

	/** Statistics used by colour ranges, the probe and the divergence readout. */
	statistics() {
		const { N, W, T, p, u, v, q, wet } = this;
		let pLo = Infinity, pHi = -Infinity, tLo = Infinity, tHi = -Infinity;
		let sumP = 0, sumP2 = 0, sumT = 0, count = 0, divMax = 0, speed = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (!wet[i]) continue;
				const pv = p[i], tv = T[i];
				pLo = Math.min(pLo, pv); pHi = Math.max(pHi, pv);
				tLo = Math.min(tLo, tv); tHi = Math.max(tHi, tv);
				sumP += pv; sumP2 += pv * pv; sumT += tv; count++;
				const error = Math.abs(u[i] - u[i - 1] + v[i] - v[i - W] - q[i]);
				if (error > divMax) divMax = error;
				speed = Math.max(speed, Math.abs(u[i]), Math.abs(v[i]));
			}
		if (count) {
			this.pMin = pLo; this.pMax = pHi; this.pMean = sumP / count;
			this.pDev = Math.sqrt(Math.max(0, sumP2 / count - this.pMean * this.pMean));
			this.tMin = tLo; this.tMax = tHi; this.tMean = sumT / count;
		}
		this.sMax = speed;
		this.divMax = divMax;
		this.volume = this.surfaces.totalVolume();
		this.mass = this.volume;
	}

	/** Share of cell i under the water, 0 to 1: the probe reads it in the surface row. */
	submerged(i) {
		return this.surfaces.fraction(i, Math.floor(i / this.W) - 1);
	}

	/** Put the water level of the body holding `cell` at row `row`: rows from there down are water. */
	setLevel(cell, row) {
		if (this.par.surface) {
			this.surfaces.setLevelAt(cell, row);
			this.volume = this.mass = this.surfaces.totalVolume();
			return;
		}
		const b = this.fluid[cell];
		if (!b) return;
		this.surfaces.place(b, this.surfaces.volumeBelow(b, row));
		this.volume = this.mass = this.surfaces.totalVolume();
	}

	clearCells() {
		for (let i = 0; i < this.type.length; i++) if (this.type[i] === SOURCE || this.type[i] === SINK) this.type[i] = 0;
		this.markSolid();
	}

	measureGround() {
		const { N, W, ground, solid } = this;
		let lo = Infinity, hi = -Infinity;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (solid[i]) continue;
				lo = Math.min(lo, ground[i]);
				hi = Math.max(hi, ground[i]);
			}
		if (hi === -Infinity) lo = hi = T0;
		this.gMin = lo;
		this.gMax = hi;
	}

	holdBrush(x, y, t, on) {
		this.brush(x, y, (i) => {
			if (this.type[i] === AIR) return;
			this.held[i] = on ? 1 : 0;
			if (on) this.ground[i] = Math.max(T_MIN, t);
		});
	}

	cover(x0, y0, x1, y1, on) {
		const { N, W, roof, type } = this, clamp = (v) => Math.max(0, Math.min(N - 1, Math.floor(v)));
		const left = clamp(Math.min(x0, x1)), right = clamp(Math.max(x0, x1)), bottom = clamp(Math.max(y0, y1));
		for (let y = clamp(Math.min(y0, y1)); y <= bottom; y++)
			for (let i = (y + 1) * W + left + 1, e = i + right - left; i <= e; i++) roof[i] = on && type[i] !== AIR ? 1 : 0;
	}

	heatBrush(x, y, dT) {
		this.markSolid();
		const { T, solid } = this;
		this.brush(x, y, (i, w) => {
			if (solid[i] || (this.par.surface && !this.wet[i])) return;
			const t = Math.max(T_MIN, T[i] + dT * w);
			T[i] = t;
			this.tMin = Math.min(this.tMin, t);
			this.tMax = Math.max(this.tMax, t);
		});
	}

	mapBrush(map, x, y, amount, floor = -Infinity) {
		this.brush(x, y, (i, w) => { map[i] = Math.max(floor, map[i] + amount * w); });
	}

	brush(x, y, apply) {
		const { N, W } = this, r = BRUSH;
		for (let cy = Math.max(0, Math.floor(y - r)); cy < Math.min(N, y + r); cy++)
			for (let cx = Math.max(0, Math.floor(x - r)); cx < Math.min(N, x + r); cx++) {
				const dx = cx + 0.5 - x, dy = cy + 0.5 - y;
				const w = 1 - (dx * dx + dy * dy) / (r * r);
				if (w > 0) apply((cy + 1) * W + cx + 1, w);
			}
	}
}
