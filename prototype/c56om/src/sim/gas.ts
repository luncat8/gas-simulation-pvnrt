// 2D ideal gas on a staggered grid. CPU solver, written as GPU-style passes.
//
//   cell i         n[i] moles, U[i] = n*T heat content     P = nRT/V = R*U  (V = 1 L, P in kPa)
//   face i | i+1   u[i]   face i | i+W   v[i]              velocities sit between cells, cells/s
//
// Pressure pushes the faces, faces carry gas. Friction acts on the face, so it throttles the flow
// itself, and there is no odd/even decoupling that would make pressure flicker. With momentum off the
// faces forget their speed and only seep down the pressure gradient; everything else is the same.
//
// GPU port: outflow, flux, cells and velocity (or seep) are one compute pass each. A pass reads neighbours but
// writes only index i, and never reads neighbours of a buffer it writes, so cell order cannot matter
// (no sweep bias). The ghost rim is clamp-to-edge sampling. The min/max values at the end of cells()
// are the only reductions; they pick the substep count and the colour range, so a sparse readback of
// a few cells with a safety margin can replace them.

export const R = 8.314; // J/(mol K) = kPa L/(mol K)
export const TICK = 1 / 60; // fixed step, s
export const P0 = 101.3; // kPa
export const T0 = 300; // K
export const T_MIN = 50; // K. Cooling stops here: a real gas would liquefy and PV = nRT would not hold
export const SOURCE = 1;
export const SINK = 2;
export const BRUSH = 5; // brush radius, cells
export const WALL = 2000; // 1/s of friction, times the rate: a cell this rough is a solid wall
// The friction brush may not paint stronger acceleration than this. It is as strong as the map's
// peak (next to walls, thousands), and the time step cannot follow an acceleration like that.
export const MIN_FRICTION = -30; // 1/s

const CFL = 0.55; // max cells a sound wave may cross per substep, unstable from about 0.6
const MAX_SUB = 16; // beyond this the simulation slows down instead of going unstable
const EMPTY = 1e-12; // mol, treated as vacuum
export const OCCUPIED = 1e-5; // mol, cells thinner than this do not affect the displayed range
const ISO = 1 / 12; // side-row weight that makes the pressure gradient direction-neutral (9-point)
const DRAG = 0.5; // 1/s, background drag so sloshing in a closed box dies out
const VISCOSITY = 0.5; // cells^2/s
const SHEAR = 0.35; // extra viscosity where velocity changes sharply (shocks, jets)
const BULK = 0.03; // damping of compression waves
const CONDUCTION = 0.1; // heat diffusion, cells^2/s
const BOOST = 60; // cells/s, speed at which negative friction stops accelerating

// Momentum off: the pressure gradient alone sets the velocity, as in gas seeping through a porous
// bed. Pressure then spreads by diffusion, which an explicit step can only follow up to a limit.
const OPEN = 5; // 1/s, resistance of a cell without friction. The friction map adds to it
const SLOWDOWN = 15; // scales all resistance: too slow for the real gas, but affordable, and ratios stay
const SPREAD = 0.15; // cells^2 of pressure diffusion per substep in open gas, sets the substep count
const SPREAD_MAX = 0.22; // the same for any face (hot gas, negative friction), flickers from 0.28

export interface Params {
  momentum: boolean; // off: gas has no inertia, velocity follows the pressure gradient at once
  depletion: number; // 1/s, gas lost by every cell
  srcP: number; // kPa held by source cells
  srcT: number; // K of injected gas
  fricOn: boolean;
  fricRate: number; // multiplier of the friction map
  heatOn: boolean;
  heatRate: number; // multiplier of the heat map
}

export class Gas {
  readonly N: number;
  readonly W: number; // row stride: N cells plus a ghost cell on each side
  readonly n: Float32Array;
  readonly U: Float32Array;
  readonly T: Float32Array;
  u: Float32Array;
  v: Float32Array;
  readonly fric: Float32Array; // friction map, 1/s, negative accelerates
  readonly heat: Float32Array; // heater/cooler map, K/s
  readonly type: Uint8Array; // 0 | SOURCE | SINK
  readonly drained: Float32Array; // mol each sink cell has swallowed; whoever reads it zeroes it
  readonly drainedU: Float32Array; // and the heat that came with it, so drainedU/drained is its temperature
  par: Params;

  // Statistics of the last substep. Pressure skips pinned cells, the others skip vacuum.
  pMin = P0;
  pMax = P0;
  pMean = P0;
  pDev = 0; // standard deviation
  tMin = T0;
  tMax = T0;
  tMean = T0; // of the gas outside sources and sinks, by mass
  sMax = 0;
  // Bookkeeping
  mass = 0;
  mass0 = 0;
  massIn = 0;
  massOut = 0;
  time = 0;
  sub = 0;

  private hottest = T0;
  private dt = 0; // substep, s. A field because passing a float to a function allocates
  private readonly p: Float32Array; // pressure plus compression damping
  private readonly out: Float32Array; // fraction of the cell that leaves this substep
  private readonly fx: Float32Array; // moles through right / bottom face
  private readonly fy: Float32Array;
  private readonly gx: Float32Array; // heat through right / bottom face
  private readonly gy: Float32Array;
  private u1: Float32Array;
  private v1: Float32Array;

  constructor(N: number, par: Params) {
    this.N = N;
    this.W = N + 2;
    this.par = par;
    const f = () => new Float32Array(this.W * this.W);
    this.n = f();
    this.U = f();
    this.T = f();
    this.p = f();
    this.out = f();
    this.u = f();
    this.v = f();
    this.u1 = f();
    this.v1 = f();
    this.fx = f();
    this.fy = f();
    this.gx = f();
    this.gy = f();
    this.fric = f();
    this.heat = f();
    this.type = new Uint8Array(this.W * this.W);
    this.drained = f();
    this.drainedU = f();
    this.reset();
  }

  /** Uniform gas at rest, no sources, flat maps. */
  reset(P = P0, T = T0) {
    this.n.fill(P / (R * T));
    this.T.fill(T);
    this.U.fill(P / R);
    this.p.fill(P);
    for (const a of [this.u, this.v, this.u1, this.v1, this.fric, this.heat, this.drained, this.drainedU]) a.fill(0);
    this.type.fill(0);
    this.pMin = this.pMax = this.pMean = P;
    this.pDev = 0;
    this.tMin = this.tMax = this.tMean = this.hottest = T;
    this.sMax = this.massIn = this.massOut = this.time = 0;
    this.mass = this.mass0 = this.n[0] * this.N * this.N;
  }

  /** Value on the friction map from which a cell is a solid wall, at the current settings. */
  get wall() {
    const { fricOn, fricRate } = this.par;
    return fricOn && fricRate > 0 ? WALL / fricRate : Infinity;
  }

  /** Advance one tick. Allocates nothing. */
  step() {
    // Stability depends on temperature only, never on pressure: c2 is the speed of sound squared.
    const c2 = R * Math.max(this.hottest, this.par.srcT), { momentum } = this.par;
    const longest = momentum ? CFL / Math.sqrt(c2) : (SPREAD * SLOWDOWN * OPEN) / c2;
    const sub = Math.min(MAX_SUB, Math.ceil(TICK / longest));
    // Without momentum the limit on each face takes over from here, so time need not slow down.
    this.dt = momentum ? Math.min(TICK / sub, longest) : TICK / sub;
    for (let k = 0; k < sub; k++) {
      this.outflow();
      this.flux(this.u, this.fx, this.gx, 1);
      this.flux(this.v, this.fy, this.gy, this.W);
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
    }
    this.sub = sub;
    this.time += sub * this.dt;
  }

  // Pass 1: volume fraction leaving each cell. Sources are reservoirs and never run dry.
  private outflow() {
    const { N, W, u, v, out, type, dt } = this;
    for (let y = 1; y <= N; y++)
      for (let i = y * W + 1, e = i + N; i < e; i++) {
        const r = u[i], l = u[i - 1], b = v[i], t = v[i - W];
        out[i] = type[i] === SOURCE ? 0
          : dt * (((r > 0 ? r : 0) - (l < 0 ? l : 0)) + ((b > 0 ? b : 0) - (t < 0 ? t : 0)));
      }
  }

  // Pass 2, once per axis (s = index step along it): gas crossing each face, and the heat it carries.
  // The upstream cell pays, so what leaves one cell enters the next and nothing is lost. Second order
  // (van Leer limiter) to keep temperature fronts sharp; at least 10% stays, so n cannot go negative.
  private flux(vel: Float32Array, f: Float32Array, g: Float32Array, s: number) {
    const { N, W, n, T, out, dt } = this;
    const cond = CONDUCTION * dt;
    for (let y = 1; y <= N; y++)
      for (let i = y * W + 1, e = i + N; i < e; i++) {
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

  // Pass 3: apply fluxes, depletion, heaters, sources and sinks. T = U/n is the mass-weighted mix.
  // Walls take part in all of it but are left out of the statistics.
  private cells() {
    const { N, W, n, U, T, p, u, v, fx, fy, gx, gy, fric, heat, type, drained, drainedU, par, dt, wall } = this;
    const keep = Math.exp(-par.depletion * dt);
    const q = par.heatOn ? par.heatRate * dt : 0;
    const srcU = par.srcP / R, damp = par.momentum ? BULK / dt : 0; // no inertia, no waves to damp
    const srcN = Math.fround(srcU / par.srcT); // as stored, or the mass balance would slowly drift
    let pLo = Infinity, pHi = 0, tLo = Infinity, tHi = 0, hot = 0, s2 = 0, mass = 0, add = 0, lost = 0;
    let free = 0, sumN = 0, sumP = 0, sumP2 = 0;
    for (let y = 1; y <= N; y++)
      for (let i = y * W + 1, e = i + N; i < e; i++) {
        let m = n[i] - ((fx[i] - fx[i - 1]) + (fy[i] - fy[i - W]));
        let h = U[i] - ((gx[i] - gx[i - 1]) + (gy[i] - gy[i - W]));
        const k = type[i], ur = u[i], ul = u[i - 1], vb = v[i], vt = v[i - W];
        let stress = 0;
        if (k === 0) {
          const kept = m * keep;
          lost += m - kept;
          m = kept;
          h = h * keep + m * q * heat[i];
          if (h < m * T_MIN) h = m * T_MIN;
          if (m < EMPTY) m = h = 0;
          stress = m * damp * ((ur - ul) + (vb - vt));
          if (fric[i] < wall) {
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
        } else {
          lost += m;
          drained[i] += m;
          drainedU[i] += h;
          m = h = 0;
        }
        const t = m > 0 ? h / m : 0;
        n[i] = m;
        U[i] = h;
        T[i] = t;
        p[i] = R * h - stress;
        mass += m;
        if (t > hot) hot = t;
        if (m > OCCUPIED && fric[i] < wall) {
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
  // Faces of a wall never move, so nothing gets through it.
  private velocity(a: Float32Array, c: Float32Array, next: Float32Array, s: number, t: number) {
    const { N, W, n, p, fric, par, dt, wall } = this;
    const kf = par.fricOn ? 0.5 * par.fricRate : 0;
    const mid = 1 - 2 * ISO, half = 0.5 * dt, ib = 1 / (BOOST * BOOST);
    for (let y = 1; y <= N; y++)
      for (let i = y * W + 1, e = i + N; i < e; i++) {
        const j = i + s;
        if (fric[i] >= wall || fric[j] >= wall) {
          next[i] = 0;
          continue;
        }
        const a0 = a[i], am = a[i - s], ap = a[j], tm = a[i - t], tp = a[i + t];
        const c0 = c[i], c1 = c[j], c2 = c[i - t], c3 = c[j - t];
        const cr = 0.25 * ((c0 + c1) + (c2 + c3)), v2 = a0 * a0 + cr * cr;

        const push = mid * (p[i] - p[j]) + ISO * ((p[i - t] - p[j - t]) + (p[i + t] - p[j + t]));
        const inertia = mid * (n[i] + n[j]) + ISO * ((n[i - t] + n[j - t]) + (n[i + t] + n[j + t]));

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
        else if (v2 * ib < 1) gain -= k * a0 * (1 - v2 * ib); // acceleration field, fades out at BOOST
        next[i] = (a0 + dt * gain) / (1 + dt * loss);
      }
    this.close(next, s, t);
  }

  // Pass 4 without momentum: every face moves at the speed where push and resistance balance.
  private seep(next: Float32Array, s: number, t: number) {
    const { N, W, n, p, fric, par, dt, wall } = this;
    const kf = par.fricOn ? 0.5 * par.fricRate : 0;
    const mid = 1 - 2 * ISO, least = dt / SPREAD_MAX;
    for (let y = 1; y <= N; y++)
      for (let i = y * W + 1, e = i + N; i < e; i++) {
        const j = i + s;
        if (fric[i] >= wall || fric[j] >= wall) {
          next[i] = 0;
          continue;
        }
        const push = mid * (p[i] - p[j]) + ISO * ((p[i - t] - p[j - t]) + (p[i + t] - p[j + t]));
        const inertia = mid * (n[i] + n[j]) + ISO * ((n[i - t] + n[j - t]) + (n[i + t] + n[j + t]));
        const resist = 0.5 * SLOWDOWN * (OPEN + kf * (fric[i] + fric[j])) * inertia;
        // P/n is the speed of sound squared, so this floor caps the diffusion per substep.
        const total = mid * (p[i] + p[j]) + ISO * ((p[i - t] + p[j - t]) + (p[i + t] + p[j + t]));
        const floor = 0.5 * least * total;
        next[i] = push / ((resist > floor ? resist : floor) + EMPTY);
      }
    this.close(next, s, t);
  }

  // Closed box: nothing passes the edge, gas slides along it.
  private close(next: Float32Array, s: number, t: number) {
    const { N } = this;
    for (let k = 1; k <= N; k++) {
      next[N * s + k * t] = 0;
      next[k * s] = next[k * s + t];
      next[k * s + (N + 1) * t] = next[k * s + N * t];
    }
  }

  private rim(a: Float32Array) {
    const { N, W } = this;
    for (let k = 1; k <= N; k++) {
      a[k] = a[W + k];
      a[(N + 1) * W + k] = a[N * W + k];
      a[k * W] = a[k * W + 1];
      a[k * W + N + 1] = a[k * W + N];
    }
  }

  // ---- editing, called between ticks. x, y are in cells from the top left corner ----

  /** Add dT kelvin to the gas under the brush. */
  heatBrush(x: number, y: number, dT: number) {
    const { n, T, U } = this;
    this.brush(x, y, (i, w) => {
      if (n[i] <= 0) return;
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
  mapBrush(map: Float32Array, x: number, y: number, amount: number, floor = -Infinity) {
    this.brush(x, y, (i, w) => {
      map[i] = Math.max(Math.min(map[i], floor), map[i] + amount * w);
    });
  }

  private brush(x: number, y: number, apply: (i: number, weight: number) => void) {
    const { N, W } = this, r = BRUSH;
    for (let cy = Math.max(0, Math.floor(y - r)); cy < Math.min(N, y + r); cy++)
      for (let cx = Math.max(0, Math.floor(x - r)); cx < Math.min(N, x + r); cx++) {
        const dx = cx + 0.5 - x, dy = cy + 0.5 - y;
        const w = 1 - (dx * dx + dy * dy) / (r * r);
        if (w > 0) apply((cy + 1) * W + cx + 1, w);
      }
  }
}
