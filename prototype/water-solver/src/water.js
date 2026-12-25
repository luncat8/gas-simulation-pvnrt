// owns: incompressible water solver on a staggered grid, friction, source recirculation, brushes
// edit for: passes, constants, brush behavior

// Top-view incompressible water on the same staggered grid as gas.js. Density is 1, there is no
// PV = nRT and no coupling of temperature to flow: temperature is a passive dye (colour only).
// `w[i]` is the water amount per cell (the conserved quantity and, for a thin layer, the head);
// it never dries out, so there are no dry cells and no vacuum branches. The flow is driven by
// the gradient of `w`, throttled by a friction map, optionally carrying inertia. Each non-source
// cell sheds a little water to the SOURCE (depletion -> source), which re-injects the same total,
// so total water is kept and the source's current equals the sum of all cell depletions.

const TICK = 1 / 60; // fixed step, s
const SOURCE = 1;
const SOLID = 3;
const WALL = 2000; // 1/s of friction, times the rate, that is a solid wall
const ISO = 1 / 12; // side-row weight that makes the gradient direction-neutral (9-point)
const DRAG = 0.5; // 1/s, background drag so sloshing in a closed box dies out
const VISCOSITY = 0.5; // cells^2/s
const SHEAR = 0.35; // extra viscosity where velocity changes sharply (shocks, jets)
const BOOST = 60; // cells/s, speed at which negative friction stops accelerating
const CFL = 0.55; // max cells a parcel may cross per substep, unstable from about 0.6
const MAX_SUB = 16; // beyond this the simulation slows instead of going unstable
const EMPTY = 1e-9; // floor; the domain is full so w never actually reaches it
const SPREAD = 0.15; // cells^2 of head diffusion per substep, sets the no-momentum substep count
const SPREAD_MAX = 0.22; // same for any face, flickers from 0.28
const OPEN = 5; // 1/s, resistance of a cell without friction; the friction map adds to it
const SLOWDOWN = 15; // scales all resistance: too slow for real water, but affordable
const BRUSH = 4; // brush radius, cells
const WIDE_BRUSH = 10; // brush radius for friction and dye, cells
const MIN_FRIC = -30; // 1/s, strongest pump
const WALL_FLOOR = WALL * 2; // friction the Wall tool paints; clearly above the derived wall

class Water {
	constructor(N, par) {
		this.N = N;
		this.W = N + 2; // row stride: N cells plus a ghost cell on each side
		this.par = par;
		const f = () => new Float32Array(this.W * this.W);
		this.w = f(); // water amount (head proxy)
		this.T = f(); // passive dye temperature, K
		this.u = f();
		this.v = f();
		this.u1 = f();
		this.v1 = f();
		this.fx = f();
		this.fy = f();
		this.fTx = f(); // dye carried by the x flux
		this.fTy = f();
		this.out = f(); // fraction of the cell that leaves this substep
		this.p = f(); // head (== w), for the passes and the views
		this.fric = f(); // friction map, 1/s; negative accelerates (pump)
		this.type = new Uint8Array(this.W * this.W); // 0 | SOURCE | SOLID
		this.solid = new Uint8Array(this.W * this.W);
		// Statistics of the last substep
		this.wMin = par.head0;
		this.wMax = par.head0;
		this.wMean = par.head0;
		this.tMin = par.dye0;
		this.tMax = par.dye0;
		this.sMax = 0; // max speed, cells/s
		this.mass = 0;
		this.sourceCurrent = 0; // drained per second, == re-injected
		this.time = 0;
		this.dt = 0;
		this.hasSource = false;
		this.nSource = 0;
		this.reset();
	}

	/** Empty box of uniform water at rest: no source, walls, or painted maps. */
	reset() {
		for (const a of [this.fric, this.type]) a.fill(0);
		this.settle();
	}

	/** Start again with uniform water and dye at rest. What was painted stays, and so does the source. */
	settle(T = this.par.dye0) {
		this.w.fill(this.par.head0);
		this.T.fill(T);
		this.p.fill(this.par.head0);
		for (const a of [this.u, this.v, this.u1, this.v1, this.fx, this.fy, this.fTx, this.fTy, this.out]) a.fill(0);
		this.time = 0;
		this.sMax = 0;
		this.markSolid();
	}

	/** Derived walls, including the ghost rim; called after edits and before every tick. */
	markSolid() {
		const { solid, type, fric, par } = this;
		const wall = par.fricOn && par.fricRate > 0 ? WALL / par.fricRate : Infinity;
		let has = false, n = 0;
		for (let i = 0; i < solid.length; i++) {
			solid[i] = type[i] === SOLID || fric[i] >= wall ? 1 : 0;
			if (type[i] === SOURCE) { has = true; n++; }
		}
		this.hasSource = has;
		this.nSource = n;
	}

	/** Advance one tick. Allocates nothing. */
	step() {
		this.markSolid();
		const speed = this.sMax;
		const longest = this.par.momentum
			? (speed > 0 ? CFL / speed : TICK)
			: (SPREAD * SLOWDOWN * OPEN) / Math.max(speed, 1e-3);
		const sub = Math.min(MAX_SUB, Math.max(1, Math.ceil(TICK / longest)));
		this.dt = this.par.momentum ? Math.min(TICK / sub, longest) : TICK / sub;
		for (let k = 0; k < sub; k++) {
			this.outflow();
			this.flux(this.u, this.fx, this.fTx, 1);
			this.flux(this.v, this.fy, this.fTy, this.W);
			this.cells();
			if (this.par.momentum) {
				this.velocity(this.u, this.v, this.u1, 1, this.W);
				this.velocity(this.v, this.u, this.v1, this.W, 1);
			} else {
				this.seep(this.u1, 1, this.W);
				this.seep(this.v1, this.W, 1);
			}
			let t = this.u; this.u = this.u1; this.u1 = t;
			t = this.v; this.v = this.v1; this.v1 = t;
		}
		this.time += sub * this.dt;
	}

	// Pass 1: fraction leaving each cell. Sources are reservoirs and skip it.
	outflow() {
		const { N, W, u, v, out, type, solid, dt } = this;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (solid[i] || type[i] === SOURCE) { out[i] = 0; continue; }
				const r = i === e - 1 || solid[i + 1] ? 0 : u[i], l = i === e - N || solid[i - 1] ? 0 : u[i - 1];
				const b = y === N || solid[i + W] ? 0 : v[i], t = y === 1 || solid[i - W] ? 0 : v[i - W];
				out[i] = dt * (((r > 0 ? r : 0) - (l < 0 ? l : 0)) + ((b > 0 ? b : 0) - (t < 0 ? t : 0)));
			}
	}

	// Pass 2, once per axis (s = index step along it): water and dye crossing each face. The upstream
	// cell pays, so what leaves one cell enters the next and nothing is lost. Second order (van Leer
	// limiter) keeps dye fronts sharp; at least 10% of the donor stays, so w cannot go negative.
	flux(vel, f, fT, s) {
		const { N, W, w, T, out, solid, par, dt } = this;
		const cond = Math.max(0, Math.min(par.conduct, 0.2 / dt)) * dt;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const edge = s === 1 ? i === e - 1 : y === N, j = i + s;
				if (edge) { f[i] = fT[i] = 0; continue; }
				if (solid[i] || solid[j]) { f[i] = fT[i] = 0; continue; }
				const a = vel[i], fwd = a >= 0;
				const d = fwd ? i : i + s; // donor
				const q = fwd ? i + s : i; // receiver
				const o = fwd ? i - s : i + s + s; // upstream of donor
				const wd = w[d], wq = w[q], wo = w[o], td = T[d], tq = T[q], to = T[o];
				const c = out[d], h = c < 0.9 ? 0.5 * (1 - c) * (1 - c) : 0;
				const kn = (wd - wo) * (wq - wd), kt = (td - to) * (tq - td);
				const m = a * dt * (c > 0.9 ? 0.9 / c : 1) * (wd + (h * (kn + Math.abs(kn))) / (wq - wo + 1e-30));
				f[i] = m;
				fT[i] = m * (td + (h * (kt + Math.abs(kt))) / (tq - to + 1e-30))
					+ cond * (wd < wq ? wd : wq) * (fwd ? td - tq : tq - td);
			}
	}

	// Pass 3: apply fluxes, depletion -> source, source recirculation, walls. `w` is the head for the
	// views and the next velocity pass. Statistics skip walls.
	cells() {
		const { N, W, w, T, p, u, v, fx, fy, fTx, fTy, solid, type, par, dt } = this;
		const hasSrc = this.hasSource, deplete = par.deplete;
		let drain = 0, drainT = 0, mass = 0;
		let pLo = Infinity, pHi = 0, tLo = Infinity, tHi = 0, wSum = 0, nFree = 0, s2 = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				let m = w[i] - ((fx[i] - fx[i - 1]) + (fy[i] - fy[i - W]));
				let h = T[i] * w[i] - ((fTx[i] - fTx[i - 1]) + (fTy[i] - fTy[i - W]));
				const k = type[i];
				if (k === SOLID) {
					if (m < EMPTY) { m = 0; h = 0; }
				} else if (k !== SOURCE && hasSrc && deplete > 0) {
					const d = deplete * m * dt; // shed to the source, carrying its local dye
					m -= d; h -= d * (m > 0 ? h / m : 0);
					drain += d; drainT += d * (m > 0 ? h / m : 0);
				}
				if (m < 0) m = 0; if (h < 0) h = 0;
				const t = m > 0 ? h / m : 0;
				w[i] = m; T[i] = t; p[i] = m;
				mass += m;
				if (!solid[i]) {
					if (m > 0) { wSum += m; nFree++; if (m < pLo) pLo = m; if (m > pHi) pHi = m; }
					if (t < tLo) tLo = t; if (t > tHi) tHi = t;
					const ur = u[i], ul = u[i - 1], vb = v[i], vt = v[i - W];
					const sp = (ur - ul) * (ur - ul) + (vb - vt) * (vb - vt);
					if (sp > s2) s2 = sp;
				}
			}
		// Recirculate: the source re-injects exactly what every cell shed, keeping total water.
		if (hasSrc && this.nSource > 0) {
			const add = drain / this.nSource, addT = drainT / this.nSource;
			for (let i = 0; i < type.length; i++) {
				if (type[i] !== SOURCE) continue;
				const wb = w[i];
				w[i] += add; T[i] = (T[i] * wb + addT) / w[i]; p[i] = w[i]; mass += add;
			}
		}
		this.rim(w); this.rim(T); this.rim(p);
		if (nFree) {
			this.wMin = pLo; this.wMax = pHi; this.wMean = wSum / nFree;
			this.tMin = tLo; this.tMax = tHi;
		}
		this.sMax = 0.5 * Math.sqrt(s2);
		this.mass = mass;
		this.sourceCurrent = hasSrc ? drain / dt : 0;
	}

	// Pass 4, once per axis: a = velocity along the axis (step s), c = velocity across it (step t).
	// Everything that opposes motion goes in the denominator, so no friction or speed blows up.
	// Viscosity is isotropic, which keeps round jets round. Faces of a wall never move.
	velocity(a, c, next, s, t) {
		const { N, W, w, p, fric, solid, par, dt } = this;
		const kf = par.fricOn ? 0.5 * par.fricRate : 0;
		const mid = 1 - 2 * ISO, half = 0.5 * dt, ib = 1 / (BOOST * BOOST);
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const j = i + s;
				if (solid[i] || solid[j]) { next[i] = 0; continue; }
				const a0 = a[i], am = a[i - s], ap = a[j], tm = a[i - t], tp = a[i + t];
				const c0 = c[i], c1 = c[j], c2 = c[i - t], c3 = c[j - t];
				const cr = 0.25 * ((c0 + c1) + (c2 + c3)), v2 = a0 * a0 + cr * cr;
				const lo = solid[i - t] | solid[j - t], hi = solid[i + t] | solid[j + t];
				const p0 = p[i] - p[j], n0 = w[i] + w[j];
				const push = mid * p0 + ISO * ((lo ? p0 : p[i - t] - p[j - t]) + (hi ? p0 : p[i + t] - p[j + t]));
				const inertia = mid * n0 + ISO * ((lo ? n0 : w[i - t] + w[j - t]) + (hi ? n0 : w[i + t] + w[j + t]));
				const d1 = a0 - am, d2 = ap - a0, d3 = a0 - tm, d4 = tp - a0;
				const d5 = (c1 - c0) + (c3 - c2), d6 = (c0 - c2) + (c1 - c3);
				const nu = VISCOSITY + half * v2
					+ SHEAR * Math.sqrt((d1 * d1 + d2 * d2) + (d3 * d3 + d4 * d4) + 0.5 * (d5 * d5 + d6 * d6));
				let gain = (2 * push) / (inertia + EMPTY)
					- 0.5 * (a0 * (ap - am) + cr * (tp - tm))
					+ nu * ((am + ap) + (tm + tp));
				let loss = 4 * nu + DRAG;
				const k = kf * (fric[i] + fric[j]);
				if (k >= 0) loss += k;
				else if (v2 * ib < 1) gain -= k * a0 * (1 - v2 * ib); // pump, fades out at BOOST
				next[i] = (a0 + dt * gain) / (1 + dt * loss);
			}
		this.close(next, s, t);
	}

	// Pass 4 without momentum: every face moves at the speed where push and resistance balance.
	seep(next, s, t) {
		const { N, W, w, p, fric, solid, par, dt } = this;
		const kf = par.fricOn ? 0.5 * par.fricRate : 0;
		const mid = 1 - 2 * ISO, least = dt / SPREAD_MAX;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const j = i + s;
				if (solid[i] || solid[j]) { next[i] = 0; continue; }
				const lo = solid[i - t] | solid[j - t], hi = solid[i + t] | solid[j + t];
				const p0 = p[i] - p[j], n0 = w[i] + w[j], sum = p[i] + p[j];
				const push = mid * p0 + ISO * ((lo ? p0 : p[i - t] - p[j - t]) + (hi ? p0 : p[i + t] - p[j + t]));
				const inertia = mid * n0 + ISO * ((lo ? n0 : w[i - t] + w[j - t]) + (hi ? n0 : w[i + t] + w[j + t]));
				const resist = 0.5 * SLOWDOWN * (OPEN + kf * (fric[i] + fric[j])) * inertia;
				const total = mid * sum + ISO * ((lo ? sum : p[i - t] + p[j - t]) + (hi ? sum : p[i + t] + p[j + t]));
				const floor = 0.5 * least * total;
				next[i] = push / ((resist > floor ? resist : floor) + EMPTY);
			}
		this.close(next, s, t);
	}

	// Closed box: nothing passes the edge, water slides along it.
	close(next, s, t) {
		const { N } = this;
		for (let k = 1; k <= N; k++) {
			next[N * s + k * t] = 0;
			next[k * t] = 0;
			next[k * s] = next[k * s + t];
			next[k * s + (N + 1) * t] = next[k * s + N * t];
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

	// ---- editing, called between ticks. x, y are cells from the top-left corner ----

	clearCells() {
		for (let i = 0; i < this.type.length; i++) if (this.type[i] === SOURCE) this.type[i] = 0;
		this.markSolid();
	}

	/** Add dT to the dye under the brush. */
	heatBrush(x, y, dT) {
		this.brush(x, y, (i, w) => { this.T[i] = Math.max(0, this.T[i] + dT * w); }, WIDE_BRUSH);
	}

	/** Paint a wall (friction above the derived wall threshold) or clear it under the brush. */
	wallBrush(x, y, on) {
		this.brush(x, y, (i) => { this.fric[i] = on ? WALL_FLOOR : 0; });
		this.markSolid();
	}

	/** Add to the friction map under the brush, clamped at the pump floor. */
	mapBrush(x, y, amount) {
		this.brush(x, y, (i, w) => { this.fric[i] = Math.max(MIN_FRIC, this.fric[i] + amount * w); }, WIDE_BRUSH);
	}

	/** Add to the water amount (head) under the brush; never below the floor. */
	waterBrush(x, y, amount) {
		this.brush(x, y, (i, w) => { this.w[i] = Math.max(EMPTY, this.w[i] + amount * w); this.p[i] = this.w[i]; });
	}

	/** Place or clear the SOURCE cell under the brush. */
	sourceBrush(x, y, on) {
		this.brush(x, y, (i) => {
			if (on) this.type[i] = SOURCE;
			else if (this.type[i] === SOURCE) this.type[i] = 0;
		});
		this.markSolid();
	}

	brush(x, y, apply, r = BRUSH) {
		const { N, W } = this;
		for (let cy = Math.max(0, Math.floor(y - r)); cy < Math.min(N, y + r); cy++)
			for (let cx = Math.max(0, Math.floor(x - r)); cx < Math.min(N, x + r); cx++) {
				const dx = cx + 0.5 - x, dy = cy + 0.5 - y;
				const w = 1 - (dx * dx + dy * dy) / (r * r);
				if (w > 0) apply((cy + 1) * W + cx + 1, w);
			}
	}
}

if (typeof module !== "undefined" && module.exports) {
	module.exports = { Water, SOURCE, SOLID, WALL, WALL_FLOOR, TICK, BRUSH };
}
