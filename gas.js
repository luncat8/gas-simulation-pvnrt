// owns: ideal gas solver on a staggered grid, ground, day and night, physical constants, brushes and roofs
// edit for: solver passes, constants, brush behavior

// 2D ideal gas on a staggered grid. CPU solver, written as GPU-style passes.
//
//   cell i         n[i] moles, U[i] = n*T heat content     P = nRT/V = R*U  (V = 1 L, P in kPa)
//   face i | i+1   u[i]   face i | i+W   v[i]              velocities sit between cells, cells/s
//
// Pressure pushes the faces, faces carry gas. Friction acts on the face, so it throttles the flow
// itself, and there is no odd/even decoupling that would make pressure flicker. With momentum off the
// faces forget their speed and only seep down the pressure gradient; everything else is the same.
//
// GPU port: ground, outflow, flux, cells and velocity (or seep) are one compute pass each. A pass reads neighbours but
// writes only index i, and never reads neighbours of a buffer it writes, so cell order cannot matter
// (no sweep bias). The ghost rim is clamp-to-edge sampling. The min/max values at the end of cells()
// are the only reductions; they pick the substep count and the colour range, so a sparse readback of
// a few cells with a safety margin can replace them.

const R = 8.314; // J/(mol K) = kPa L/(mol K)
const P0 = 101.3; // kPa
const EMPTY = 1e-12; // mol, treated as vacuum
const OCCUPIED = 1e-5; // mol, cells thinner than this do not affect the displayed range
const ISO = 1 / 12; // side-row weight that makes the pressure gradient direction-neutral (9-point)
const VISCOSITY = 0.5; // cells^2/s
const SHEAR = 0.35; // extra viscosity where velocity changes sharply (shocks, jets)
const BULK = 0.03; // damping of compression waves
const BUOYANCY = 20; // cells/s^2 at the 64 grid of gravity on the v faces, scaled by 64 / N. Scale height R * T / BUOYANCY
const WALL_CONDUCTION = 0.1; // heat transfer through a wall face, independent of gas mixing
const CV = 2.5 * R; // J/(mol K), two-atom gas
const GROUND = 2; // heat held by the ground of a cell, in multiples of its air at P0, T0
const GROUND_N = (GROUND * P0) / (R * T0); // the same as moles of gas

// Momentum off: the pressure gradient alone sets the velocity, as in gas seeping through a porous
// bed. Pressure then spreads by diffusion, which an explicit step can only follow up to a limit.
const OPEN = 5; // 1/s, resistance of a cell without friction. The friction map adds to it
const SLOWDOWN = 15; // scales all resistance: too slow for the real gas, but affordable, and ratios stay
const SPREAD = 0.15; // cells^2 of pressure diffusion per substep in open gas, sets the substep count
const SPREAD_MAX = 0.22; // the same for any face (hot gas, negative friction), flickers from 0.28

class Gas {
	static CFL = 0.55; // max cells a sound wave may cross per substep, unstable from about 0.6
	// Statistics of the last substep. Pressure skips pinned cells, the others skip vacuum.
	pMin = P0;
	pMax = P0;
	pMean = P0;
	pDev = 0; // standard deviation
	tMin = T0;
	tMax = T0;
	tMean = T0; // of the gas outside sources and sinks, by mass
	sMax = 0;
	gMin = T0; // of the ground, walls left out
	gMax = T0;
	// Bookkeeping
	mass = 0;
	mass0 = 0;
	massIn = 0;
	massOut = 0;
	time = 0;
	phase = 0; // time of day, 0 sunrise, 0.25 noon, 0.5 sunset
	sub = 0;

	hottest = T0;
	dt = 0; // substep, s. A field because passing a float to a function allocates

	constructor(N, par) {
		this.N = N;
		this.W = N + 2; // row stride: N cells plus a ghost cell on each side
		this.par = par;
		const f = () => new Float32Array(this.W * this.W);
		this.n = f();
		this.U = f();
		this.T = f();
		this.p = f(); // pressure plus compression damping
		this.out = f(); // fraction of the cell that leaves this substep
		this.u = f();
		this.v = f();
		this.u1 = f();
		this.v1 = f();
		this.fx = f(); // moles through right / bottom face
		this.fy = f();
		this.gx = f(); // heat through right / bottom face
		this.gy = f();
		this.fric = f(); // friction map, 1/s, negative accelerates
		this.ground = f(); // temperature of the ground, K
		this.held = new Uint8Array(this.W * this.W); // 1 = the ground keeps its temperature, whatever the air does
		this.roof = new Uint8Array(this.W * this.W); // 1 = no sun and no night sky, whatever the type below
		this.type = new Uint8Array(this.W * this.W); // 0 | SOURCE | SINK | SOLID | AIR
		this.solid = new Uint8Array(this.W * this.W);
		this.block = new Uint8Array(this.W * this.W); // solid walls plus the water boundary in combined mode
		this.surfaceFill = null;
		this.drained = f(); // mol each sink cell has swallowed; whoever reads it zeroes it
		this.drainedU = f(); // and the heat that came with it, so drainedU/drained is its temperature
		this.devices = new Devices(this);
		this.reset();
	}

	/** Empty box of uniform gas at rest: no sources, walls, roofs or devices, flat maps. */
	reset(P = P0, T = T0) {
		this.devices.clear();
		for (const a of [this.fric, this.type, this.roof, this.held]) a.fill(0);
		this.settle(P, T);
	}

	/** Start again with uniform gas at rest. What was built or painted stays, and so does held ground. */
	settle(P, T) {
		this.devices.settle();
		this.n.fill(P / (R * T));
		this.T.fill(T);
		this.U.fill(P / R);
		this.p.fill(P);
		for (const a of [this.u, this.v, this.u1, this.v1, this.drained, this.drainedU, this.out, this.fx, this.fy, this.gx, this.gy]) a.fill(0);
		for (let i = 0; i < this.ground.length; i++) if (!this.held[i]) this.ground[i] = T;
		this.phase = 0.25; // around noon the heat in ground and air is at its mean for the day
		this.markSolid();
		this.measureGround();
		this.pMin = this.pMax = this.pMean = P;
		this.pDev = 0;
		this.tMin = this.tMax = this.tMean = this.hottest = T;
		this.sMax = this.massIn = this.massOut = this.time = 0;
		this.sub = this.dt = 0;
		this.mass = this.mass0 = this.n[0] * this.N * this.N;
	}

	/** Value on the friction map from which a cell is a solid wall, at the current settings. */
	get wall() {
		const { fricOn, fricRate } = this.par;
		return fricOn && fricRate > 0 ? WALL / fricRate : Infinity;
	}

	/** Sun and outdoor slider now: what all free ground without a roof gets, K/s. */
	get daylight() {
		const { sun, outdoor, day } = this.par;
		return (sun * Math.PI * Math.max(0, Math.sin(2 * Math.PI * this.phase)) + outdoor) / day;
	}

	/** Temperature the outdoors settles around: a day of loss equals a day of sun and slider. */
	get balance() {
		const { sun, outdoor, cool } = this.par;
		return Math.max(T_MIN, T0 * (Math.max(0, sun + outdoor) / cool) ** 0.25);
	}

	/** Derived walls, including the ghost rim; called after edits and before every tick. */
	markSolid() {
		const { solid, type, fric, wall } = this;
		for (let i = 0; i < solid.length; i++) solid[i] = type[i] === SOLID || fric[i] >= wall ? 1 : 0;
		const fill = this.surfaceFill;
		for (let i = 0; i < solid.length; i++) this.block[i] = solid[i] || (fill && fill[i] > FILL_EPS) ? 1 : 0;
	}

	/** Advance one tick. Allocates nothing. */
	step() {
		this.markSolid();
		// Stability depends on temperature only, never on pressure: c2 is the speed of sound squared.
		const { momentum, sky, soak, srcT, airT } = this.par;
		const c2 = R * Math.max(this.hottest, srcT, this.devices.hot, this.gMax, sky ? 0 : airT);
		const longest = momentum ? Gas.CFL / Math.sqrt(c2) : (SPREAD * SLOWDOWN * OPEN) / c2;
		const sub = (this.sub = Math.min(MAX_SUB, Math.ceil(TICK / longest)));
		// Without momentum the limit on each face takes over from here, so time need not slow down.
		this.dt = momentum ? Math.min(TICK / sub, longest) : TICK / sub;
		if (sky || soak > 0) this.warmGround();
		for (let k = 0; k < sub; k++) {
			this.outflow();
			this.flux(this.u, this.fx, this.gx, 1);
			this.flux(this.v, this.fy, this.gy, this.W);
			this.devices.heat();
			this.cells();
			if (momentum) {
				this.velocity(this.u, this.v, this.u1, 1, this.W);
				this.velocity(this.v, this.u, this.v1, this.W, 1);
			} else {
				this.seep(this.u1, 1, this.W);
				this.seep(this.v1, this.W, 1);
			}
			let t = this.u;
			this.u = this.u1;
			this.u1 = t;
			t = this.v;
			this.v = this.v1;
			this.v1 = t;
			this.devices.blow();
		}
		this.time += sub * this.dt;
	}

	// Ground pass, once per tick and on cell i only. Free ground takes sun and sky, then trades heat with the air:
	// what one gives, the other gets. Held ground is the limit of endless heat, so it only gives. Sun and loss count
	// for ground and air together, so the ground takes 1 + 1 / GROUND times as much and passes the rest on.
	// Loss and exchange are implicit: no temperature, no amount of gas and no length of a day can make them overshoot.
	warmGround() {
		const { N, W, par, n, U, T, ground, held, roof, type, block } = this, time = this.sub * this.dt;
		const fill = this.surfaceFill;
		if (par.sky) this.phase = (this.phase + time / par.day) % 1;
		const both = par.sky ? (1 + 1 / GROUND) * time : 0;
		const open = both * this.daylight, loss = (both * par.cool) / (par.day * T0 ** 4);
		const soak = par.soak * time, share = 1 / GROUND_N;
		let lo = Infinity, hi = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (fill && fill[i] > FILL_EPS) continue;
				const m = n[i], k = type[i], give = held[i] ? 0 : share;
				let g = ground[i];
				if (give && !roof[i]) {
					g += open;
					if (g > T_MIN) g /= 1 + loss * g * g * g;
					if (g < T_MIN) g = T_MIN;
				}
				if (m > 0 && (k === 0 || k === AIR)) {
					const x = (soak * (m * g - U[i])) / (1 + soak + soak * give * m);
					g -= x * give;
					U[i] += x;
					T[i] = U[i] / m;
				}
				ground[i] = g;
				if (block[i]) continue;
				if (g < lo) lo = g;
				if (g > hi) hi = g;
			}
		this.rim(T);
		if (hi) {
			this.gMin = lo;
			this.gMax = hi;
		}
	}

	// Pass 1: volume fraction leaving each cell. Sources and outdoor air are reservoirs.
	outflow() {
		const { N, W, u, v, out, type, solid: block, dt } = this;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (block[i] || type[i] === SOURCE || type[i] === AIR) {
					out[i] = 0;
					continue;
				}
				const r = i === e - 1 || block[i + 1] ? 0 : u[i], l = i === e - N || block[i - 1] ? 0 : u[i - 1];
				const b = y === N || block[i + W] ? 0 : v[i], t = y === 1 || block[i - W] ? 0 : v[i - W];
				out[i] = dt * (((r > 0 ? r : 0) - (l < 0 ? l : 0)) + ((b > 0 ? b : 0) - (t < 0 ? t : 0)));
			}
	}

	// Pass 2, once per axis (s = index step along it): gas crossing each face, and the heat it carries.
	// The upstream cell pays, so what leaves one cell enters the next and nothing is lost. Second order
	// (van Leer limiter) to keep temperature fronts sharp; at least 10% stays, so n cannot go negative.
	flux(vel, f, g, s) {
		const { N, W, n, T, out, solid, block, par, dt } = this;
		const cond = Math.max(0, Math.min(par.conduct, 0.2 / dt)) * dt, wallCond = WALL_CONDUCTION * dt;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const edge = s === 1 ? i === e - 1 : y === N, j = i + s;
				if (edge) {
					f[i] = g[i] = 0;
					continue;
				}
				if (block[i] || block[j]) {
					f[i] = 0;
					g[i] = solid[i] || solid[j] ? wallCond * (n[i] < n[j] ? n[i] : n[j]) * (T[i] - T[j]) : 0;
					continue;
				}
				const a = vel[i], fwd = a >= 0;
				const d = fwd ? i : i + s; // donor
				const q = fwd ? i + s : i; // receiver
				const o = fwd ? i - s : i + s + s; // upstream of donor
				const nd = n[d], nq = n[q], no = n[o], td = T[d], tq = T[q], to = T[o];
				const c = out[d], w = c < 0.9 ? 1 - c : 0, h = 0.5 * w * w;
				const kn = (nd - no) * (nq - nd), kt = (td - to) * (tq - td);
				const m = a * dt * (c > 0.9 ? 0.9 / c : 1) * (nd + (h * (kn + Math.abs(kn))) / (nq - no + 1e-30));
				f[i] = m;
				g[i] = m * (td + (h * (kt + Math.abs(kt))) / (tq - to + 1e-30))
					+ cond * (nd < nq ? nd : nq) * (fwd ? td - tq : tq - td);
			}
	}

	// Pass 3: apply fluxes, depletion, sources and sinks. T = U/n is the mass-weighted mix.
	// Walls take part in all of it but are left out of the statistics.
	cells() {
		const { N, W, n, U, T, p, u, v, fx, fy, gx, gy, solid, block, type, drained, drainedU, par, dt } = this;
		const fill = this.surfaceFill;
		const keep = Math.exp(-par.depletion * dt);
		const srcU = par.srcP / R, damp = par.momentum ? BULK / dt : 0; // no inertia, no waves to damp
		const srcN = Math.fround(srcU / par.srcT); // as stored, or the mass balance would slowly drift
		const airU = Math.fround(par.airP / R);
		let pLo = Infinity, pHi = 0, tLo = Infinity, tHi = 0, hot = 0, s2 = 0, mass = 0, add = 0, lost = 0;
		let free = 0, sumN = 0, sumP = 0, sumP2 = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				let m = n[i] - ((fx[i] - fx[i - 1]) + (fy[i] - fy[i - W]));
				let h = U[i] - ((gx[i] - gx[i - 1]) + (gy[i] - gy[i - W]));
				if (fill && fill[i] > FILL_EPS) {
					n[i] = m;
					U[i] = h;
					T[i] = m > 0 ? h / m : 0;
					p[i] = R * h;
					mass += m;
					continue;
				}
				const k = type[i], ur = u[i], ul = u[i - 1], vb = v[i], vt = v[i - W];
				let stress = 0;
				if (k === 0) {
					const kept = m * keep;
					lost += m - kept;
					m = kept;
					h = h * keep;
					if (h < m * T_MIN) h = m * T_MIN;
					if (m < EMPTY) m = h = 0;
					stress = m * damp * ((ur - ul) + (vb - vt));
					if (!block[i]) {
						const P = R * h;
						if (P < pLo) pLo = P;
						if (P > pHi) pHi = P;
						sumN += m;
						sumP += P;
						sumP2 += P * P;
						free++;
					}
				} else if (k === SOURCE) {
					add += srcN - m;
					m = srcN;
					h = srcU;
				} else if (k === AIR) {
					if (!par.sky) T[i] = par.airT; // with day and night on, its own ground has set it
					const airN = Math.fround(airU / T[i]);
					add += airN - m;
					m = airN;
					h = airU;
				} else if (k === SOLID) {
					if (h < m * T_MIN) h = m * T_MIN;
					if (m < EMPTY) m = h = 0;
				} else if (k === SINK) {
					lost += m;
					drained[i] += m;
					drainedU[i] += h;
					m = h = 0;
				}
				const t = k === AIR ? T[i] : m > 0 ? h / m : 0;
				n[i] = m;
				U[i] = h;
				T[i] = t;
				p[i] = R * h - stress;
				mass += m;
				if (t > hot) hot = t;
				if (m > OCCUPIED && !block[i]) {
					if (t < tLo) tLo = t;
					if (t > tHi) tHi = t;
					const a = ur + ul, b = vb + vt, w = a * a + b * b;
					if (w > s2) s2 = w;
				}
			}
		this.rim(n);
		this.rim(T);
		this.rim(p);
		if (free) {
			this.pMin = pLo;
			this.pMax = pHi;
			this.pMean = sumP / free;
			this.pDev = Math.sqrt(Math.max(0, sumP2 / free - this.pMean * this.pMean));
			if (sumN > 0) this.tMean = sumP / (R * sumN);
		}
		if (tHi >= tLo) {
			this.tMin = tLo;
			this.tMax = tHi;
		}
		this.hottest = hot;
		this.sMax = 0.5 * Math.sqrt(s2);
		this.mass = mass;
		this.massIn += add;
		this.massOut += lost;
	}

	// Pass 4, once per axis: a = velocity along the axis (index step s), c = velocity across it (step t).
	// Everything that opposes motion goes into the denominator, so no friction or speed can make it blow
	// up. Viscosity is isotropic instead of upwind per axis: that is what keeps round jets round.
	// Faces of a wall never move, so nothing gets through it. Gravity joins the push on the vertical
	// axis: `gForce` scales it, and `buoyancy` scales the thermal deviation around tMean (1 = natural
	// ideal gas, 0 = cancels thermal buoyancy while keeping hydrostatic pressure).
	velocity(a, c, next, s, t) {
		const { N, W, n, U, p, fric, block, par, dt } = this;
		const kf = par.fricOn ? 0.5 * par.fricRate : 0;
		const mid = 1 - 2 * ISO, half = 0.5 * dt, ib = 1 / (BOOST * BOOST);
		const base = s === W && par.gravity ? ((BUOYANCY * 64) / N) * (par.gForce ?? 1) : 0;
		const extra = base ? (par.buoyancy ?? 1) - 1 : 0;
		const tRef = this.tMean > T_MIN ? this.tMean : T_MIN;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const j = i + s;
				if (block[i] || block[j]) {
					next[i] = 0;
					continue;
				}
				const a0 = a[i], am = a[i - s], ap = a[j], tm = a[i - t], tp = a[i + t];
				const c0 = c[i], c1 = c[j], c2 = c[i - t], c3 = c[j - t];
				const cr = 0.25 * ((c0 + c1) + (c2 + c3)), v2 = a0 * a0 + cr * cr;

				const lo = block[i - t] | block[j - t], hi = block[i + t] | block[j + t];
				const p0 = p[i] - p[j], n0 = n[i] + n[j];
				const push = mid * p0 + ISO * ((lo ? p0 : p[i - t] - p[j - t]) + (hi ? p0 : p[i + t] - p[j + t]));
				const inertia = mid * n0 + ISO * ((lo ? n0 : n[i - t] + n[j - t]) + (hi ? n0 : n[i + t] + n[j + t]));

				const d1 = a0 - am, d2 = ap - a0, d3 = a0 - tm, d4 = tp - a0;
				const d5 = (c1 - c0) + (c3 - c2), d6 = (c0 - c2) + (c1 - c3);
				const nu = VISCOSITY + half * v2
					+ SHEAR * Math.sqrt((d1 * d1 + d2 * d2) + (d3 * d3 + d4 * d4) + 0.5 * (d5 * d5 + d6 * d6));

				const body = extra ? base * (1 - extra * (n0 > 0 ? (U[i] + U[j]) / (n0 * tRef) - 1 : 0)) : base;
				let gain = (2 * push) / (inertia + EMPTY) + body
					- 0.5 * (a0 * (ap - am) + cr * (tp - tm))
					+ nu * ((am + ap) + (tm + tp));
				let loss = 4 * nu + DRAG;
				const k = kf * (fric[i] + fric[j]);
				if (k >= 0) loss += k;
				else if (v2 * ib < 1) gain -= k * a0 * (1 - v2 * ib); // acceleration field, fades out at BOOST
				next[i] = (a0 + dt * gain) / (1 + dt * loss);
			}
		this.close(next, s, t);
	}

	// Pass 4 without momentum: every face moves at the speed where push and resistance balance.
	// The body force enters as the push it is worth, 0.5 * inertia * body, the inverse of the momentum
	// pass gain, so both passes share one hydrostatic balance and a settled box never jolts on a switch.
	seep(next, s, t) {
		const { N, W, n, U, p, fric, block, par, dt } = this;
		const kf = par.fricOn ? 0.5 * par.fricRate : 0;
		const mid = 1 - 2 * ISO, least = dt / SPREAD_MAX;
		const base = s === W && par.gravity ? ((BUOYANCY * 64) / N) * (par.gForce ?? 1) : 0;
		const extra = base ? (par.buoyancy ?? 1) - 1 : 0;
		const tRef = this.tMean > T_MIN ? this.tMean : T_MIN;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				const j = i + s;
				if (block[i] || block[j]) {
					next[i] = 0;
					continue;
				}
				const lo = block[i - t] | block[j - t], hi = block[i + t] | block[j + t];
				const p0 = p[i] - p[j], n0 = n[i] + n[j], sum = p[i] + p[j];
				const push = mid * p0 + ISO * ((lo ? p0 : p[i - t] - p[j - t]) + (hi ? p0 : p[i + t] - p[j + t]));
				const inertia = mid * n0 + ISO * ((lo ? n0 : n[i - t] + n[j - t]) + (hi ? n0 : n[i + t] + n[j + t]));
				const resist = 0.5 * SLOWDOWN * (OPEN + kf * (fric[i] + fric[j])) * inertia;
				// P/n is the speed of sound squared, so this floor caps the diffusion per substep.
				const total = mid * sum + ISO * ((lo ? sum : p[i - t] + p[j - t]) + (hi ? sum : p[i + t] + p[j + t]));
				const floor = 0.5 * least * total;
				const body = extra ? base * (1 - extra * (n0 > 0 ? (U[i] + U[j]) / (n0 * tRef) - 1 : 0)) : base;
				next[i] = (push + 0.5 * inertia * body) / ((resist > floor ? resist : floor) + EMPTY);
			}
		this.close(next, s, t);
	}

	// Closed box: nothing passes the edge, gas slides along it.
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

	// ---- editing, called between ticks. x, y are in cells from the top left corner ----

	clearCells() {
		for (let i = 0; i < this.type.length; i++) if (this.type[i] === SOURCE || this.type[i] === SINK) this.type[i] = 0;
		this.markSolid();
	}

	/** Range of the ground, walls left out. The ground pass keeps it while running; edits have to ask. */
	measureGround() {
		const { N, W, ground, type } = this;
		let lo = Infinity, hi = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) {
				if (type[i] === SOLID) continue;
				lo = Math.min(lo, ground[i]);
				hi = Math.max(hi, ground[i]);
			}
		if (!hi) return;
		this.gMin = lo;
		this.gMax = hi;
	}

	/** Hold the ground under the brush at t kelvin, or let it go. Outdoor air stays free. */
	holdBrush(x, y, t, on) {
		this.brush(x, y, (i) => {
			if (this.type[i] === AIR) return;
			this.held[i] = on ? 1 : 0;
			if (on) this.ground[i] = Math.max(T_MIN, t);
		});
	}

	/** Put a roof over a rectangle of cells, corners included, or take it away. Outdoor air stays open. */
	cover(x0, y0, x1, y1, on) {
		const { N, W, roof, type } = this, clamp = (v) => Math.max(0, Math.min(N - 1, Math.floor(v)));
		const left = clamp(Math.min(x0, x1)), right = clamp(Math.max(x0, x1)), bottom = clamp(Math.max(y0, y1));
		for (let y = clamp(Math.min(y0, y1)); y <= bottom; y++)
			for (let i = (y + 1) * W + left + 1, e = i + right - left; i <= e; i++) roof[i] = on && type[i] !== AIR ? 1 : 0;
	}

	/** Add dT kelvin to the gas under the brush. */
	heatBrush(x, y, dT) {
		this.markSolid();
		const { n, T, U, solid, type } = this;
		const fill = this.surfaceFill;
		this.brush(x, y, (i, w) => {
			if (n[i] <= 0 || solid[i] || type[i] === AIR || (fill && fill[i] > FILL_EPS)) return;
			const t = Math.max(T_MIN, T[i] + dT * w);
			T[i] = t;
			U[i] = n[i] * t;
			this.hottest = Math.max(this.hottest, t);
			// Keep the displayed range right while paused.
			this.tMin = Math.min(this.tMin, t);
			this.tMax = Math.max(this.tMax, t);
			this.pMin = Math.min(this.pMin, R * U[i]);
			this.pMax = Math.max(this.pMax, R * U[i]);
		});
	}

	/** Add to a map under the brush, without pushing values below `floor`. */
	mapBrush(map, x, y, amount, floor = -Infinity) {
		this.brush(x, y, (i, w) => {
			map[i] = Math.max(Math.min(map[i], floor), map[i] + amount * w);
		});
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
