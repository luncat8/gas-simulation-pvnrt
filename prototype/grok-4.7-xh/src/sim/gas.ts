/**
 * Overdamped ideal-gas lattice.
 *
 * PV = nRT with V_cell = 1 and R = 1, so P = n·T is derived, never stored, never clamped.
 * Mass and internal energy u = n·T move together. A snapshot of (n, T) feeds every edge,
 * then deltas are applied — no sweep-order bias, no in-place oscillation.
 *
 * GPU port:
 *   - Structure of arrays maps onto storage buffers / textures (n, T, friction, heat, flags).
 *   - `edgeMassFlux` is pure. A compute shader can recompute it per cell from neighbor
 *     samples (no atomics, exact conservation) or scatter into dn/du (small drift ok).
 *   - Min/max for color can use `sampleProbes` (fixed taps) instead of a full reduction.
 *   - Mobility is exp(−friction), a branch-light per-cell kernel.
 *   - CPU path is conservative. A GPU port may drift slightly (fp16, atomics).
 */
import { mulberry32, writeScaledNoise } from "./noise";

export const R_GAS = 1;
export const T_MIN = 1;
export const T_RESERVOIR = 500;
export const N_RESERVOIR = 3;
export const P_RESERVOIR = N_RESERVOIR * T_RESERVOIR; // 1500
export const OCCUPIED = 1e-4;

/** Fraction of source-cell mass allowed out one edge per substep. */
export const CAP_FRAC = 0.05;
/** Pressure-drive rate (1/s). Split across SUBSTEPS so each substep stays under-relaxed. */
export const ALPHA = 16;
export const SUBSTEPS = 2;
export const MOB_MIN = 1e-4;
/** High enough to feel acceleration, low enough that 4-neighbor outflow cannot overshoot. */
export const MOB_MAX = 1.45;
export const BRUSH_RADIUS = 5;

export const DT = 1 / 60;
export const MAX_FRAME_DT = 0.1;
export const MAX_ACC = 0.25;
export const MAX_STEPS = 4;

const MAZE_WALL = 6.2;
const MAZE_PATH = -0.45;
const MAZE_ACCEL = -1.2;

export type ViewMode =
  | "pressure"
  | "speed"
  | "direction"
  | "friction"
  | "temperature"
  | "heat";

export type SceneId = "noise" | "flat" | "maze";

export type PaintAction = "source" | "sink" | "clear" | "up" | "down" | "none";

export type SimParams = {
  depletion: number;
  frictionEnabled: boolean;
  frictionRate: number;
  heatEnabled: boolean;
  heatRate: number;
  tracers: boolean;
};

export const FLAG_NONE = 0;
export const FLAG_SRC = 1;
export const FLAG_SNK = 2;

/**
 * Signed mass transferred from A to B this substep.
 * Proportional to ΔP, scaled by the slower cell's mobility (blocks a wall edge),
 * capped at 0.05·n upstream, and mono-limited so one edge cannot cross equilibrium.
 * min() is the GPU-friendly transmissibility: one compare, no division.
 */
export function edgeMassFlux(
  nA: number,
  tA: number,
  nB: number,
  tB: number,
  mobA: number,
  mobB: number,
  alphaDt: number,
): number {
  if (tA < T_MIN) tA = T_MIN;
  if (tB < T_MIN) tB = T_MIN;
  const dP = nA * tA - nB * tB;
  if (dP === 0) return 0;
  const mob = mobA < mobB ? mobA : mobB;
  if (mob < 1e-8) return 0;
  if (dP > 0) {
    if (nA <= 0) return 0;
    const drive = dP / tA;
    let f = mob * alphaDt * drive;
    const mono = 0.49 * drive;
    if (f > mono) f = mono;
    const cap = CAP_FRAC * nA;
    if (f > cap) f = cap;
    return f > 0 ? f : 0;
  }
  if (nB <= 0) return 0;
  const drive = -dP / tB;
  let f = mob * alphaDt * drive;
  const mono = 0.49 * drive;
  if (f > mono) f = mono;
  const cap = CAP_FRAC * nB;
  if (f > cap) f = cap;
  return f > 0 ? -f : 0;
}

export function brushFor(mode: ViewMode): number {
  if (mode === "pressure") return 0;
  if (mode === "temperature" || mode === "friction" || mode === "heat") return BRUSH_RADIUS;
  return -1;
}

export class GasSim {
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly midIndex: number;

  readonly n: Float32Array;
  readonly T: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly friction: Float32Array;
  readonly heat: Float32Array;
  readonly flags: Uint8Array;

  /** Scratch. Filled, never reallocated, inside the step. */
  readonly dn: Float32Array;
  readonly du: Float32Array;
  readonly mob: Float32Array;

  readonly sourceList: Uint32Array;
  readonly sinkList: Uint32Array;
  sourceCount = 0;
  sinkCount = 0;
  listsDirty = true;

  readonly probes: Uint32Array;
  readonly histMaxP = new Float32Array(180);
  readonly histMidP = new Float32Array(180);
  histCount = 0;
  histCursor = 0;

  readonly tracerCap = 700;
  readonly tracerX: Float32Array;
  readonly tracerY: Float32Array;
  readonly tracerLife: Float32Array;
  tracerCount: number;

  params: SimParams = {
    depletion: 0.1,
    frictionEnabled: true,
    frictionRate: 1,
    heatEnabled: true,
    heatRate: 1,
    tracers: false,
  };

  simTime = 0;
  steps = 0;
  clamps = 0;
  totalMass = 0;
  meanT = 300;
  maxP = 0;
  minP = 0;
  meanSpeed = 0;
  maxSpeed = 0;
  occupied = 0;

  rawPMin = 0;
  rawPMax = 1;
  rawTMin = 280;
  rawTMax = 560;
  rawSMin = 0;
  rawSMax = 0.1;
  rawFMin = -1;
  rawFMax = 1;
  rawHMin = -1;
  rawHMax = 1;

  viewPMin = 0;
  viewPMax = 1;
  viewTMin = 280;
  viewTMax = 560;
  viewSMin = 0;
  viewSMax = 0.1;
  viewFMag = 1;
  viewHMag = 1;

  probePMin = 0;
  probePMax = 0;

  private rangeSnap = true;
  private frictionDirty = true;
  private mobKey = Number.NaN;
  private hash = 0x12345678;
  private noiseScratch: Float32Array;

  constructor(width: number, height: number) {
    this.width = width | 0;
    this.height = height | 0;
    this.size = this.width * this.height;
    this.midIndex = ((this.height >> 1) * this.width + (this.width >> 1)) | 0;

    this.n = new Float32Array(this.size);
    this.T = new Float32Array(this.size);
    this.vx = new Float32Array(this.size);
    this.vy = new Float32Array(this.size);
    this.friction = new Float32Array(this.size);
    this.heat = new Float32Array(this.size);
    this.flags = new Uint8Array(this.size);
    this.dn = new Float32Array(this.size);
    this.du = new Float32Array(this.size);
    this.mob = new Float32Array(this.size);
    this.sourceList = new Uint32Array(this.size);
    this.sinkList = new Uint32Array(this.size);
    this.probes = new Uint32Array(48);
    this.tracerX = new Float32Array(this.tracerCap);
    this.tracerY = new Float32Array(this.tracerCap);
    this.tracerLife = new Float32Array(this.tracerCap);
    this.tracerCount = Math.min(this.tracerCap, Math.max(240, this.width * 5));
    this.noiseScratch = new Float32Array(this.size);
    this.T.fill(300);
    this.mob.fill(1);
    this.histMaxP.fill(NaN);
    this.histMidP.fill(NaN);
    this.initProbes();
  }

  private initProbes(): void {
    const n = this.probes.length;
    for (let k = 0; k < n; k++) {
      // Stratified taps — the GPU-style reduction. Not used for the CPU color range.
      const i = Math.min(this.size - 1, Math.floor((k + 0.5) * this.size / n));
      this.probes[k] = i;
    }
  }

  private nextRand(): number {
    let x = this.hash | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.hash = x >>> 0;
    return (x >>> 0) / 4294967296;
  }

  rebuildLists(): void {
    let sc = 0;
    let kc = 0;
    const flags = this.flags;
    const src = this.sourceList;
    const snk = this.sinkList;
    for (let i = 0; i < this.size; i++) {
      const f = flags[i];
      if (f === FLAG_SRC) src[sc++] = i;
      else if (f === FLAG_SNK) snk[kc++] = i;
    }
    this.sourceCount = sc;
    this.sinkCount = kc;
    this.listsDirty = false;
  }

  /** Call after writing `friction` from outside the painter. */
  touchFriction(): void {
    this.frictionDirty = true;
    this.mobKey = Number.NaN;
  }

  updateMobility(): void {
    const enabled = this.params.frictionEnabled;
    const rate = enabled ? this.params.frictionRate : 0;
    if (!this.frictionDirty && rate === this.mobKey) return;
    const mob = this.mob;
    const friction = this.friction;
    const size = this.size;
    if (!enabled) {
      mob.fill(1);
    } else {
      for (let i = 0; i < size; i++) {
        let F = friction[i] * rate;
        if (F > 40) F = 40;
        else if (F < -20) F = -20;
        let m = Math.exp(-F);
        if (m > MOB_MAX) m = MOB_MAX;
        else if (m < MOB_MIN) m = MOB_MIN;
        mob[i] = m;
      }
    }
    this.mobKey = rate;
    this.frictionDirty = false;
  }

  /** GPU-friendly range estimate: a few dozen taps, no full-grid reduction. */
  sampleProbes(): void {
    const n = this.n;
    const T = this.T;
    const probes = this.probes;
    let mn = Infinity;
    let mx = -Infinity;
    for (let k = 0; k < probes.length; k++) {
      const i = probes[k];
      const P = n[i] * T[i];
      if (P < mn) mn = P;
      if (P > mx) mx = P;
    }
    this.probePMin = mn;
    this.probePMax = mx;
  }

  reduceRanges(): void {
    const n = this.n;
    const T = this.T;
    const vx = this.vx;
    const vy = this.vy;
    const friction = this.friction;
    const heat = this.heat;
    const size = this.size;
    let pMin = Infinity;
    let pMax = -Infinity;
    let tMin = Infinity;
    let tMax = -Infinity;
    let fMin = Infinity;
    let fMax = -Infinity;
    let hMin = Infinity;
    let hMax = -Infinity;
    let mass = 0;
    let tSum = 0;
    let occ = 0;
    let speedSum = 0;
    let s2Max = 0;
    for (let i = 0; i < size; i++) {
      const ni = n[i];
      const ti = T[i];
      const P = ni * ti;
      if (P < pMin) pMin = P;
      if (P > pMax) pMax = P;
      mass += ni;
      const v2 = vx[i] * vx[i] + vy[i] * vy[i];
      if (v2 > s2Max) s2Max = v2;
      speedSum += v2;
      if (ni > OCCUPIED) {
        if (ti < tMin) tMin = ti;
        if (ti > tMax) tMax = ti;
        tSum += ti;
        occ++;
      }
      const fv = friction[i];
      const hv = heat[i];
      if (fv < fMin) fMin = fv;
      if (fv > fMax) fMax = fv;
      if (hv < hMin) hMin = hv;
      if (hv > hMax) hMax = hv;
    }
    this.totalMass = mass;
    this.occupied = occ;
    this.meanT = occ > 0 ? tSum / occ : 300;
    this.meanSpeed = Math.sqrt(speedSum / size);
    this.minP = pMin;
    this.maxP = pMax;
    this.maxSpeed = Math.sqrt(s2Max);
    this.rawPMin = pMin;
    this.rawPMax = pMax;
    if (occ > 0) {
      this.rawTMin = tMin;
      this.rawTMax = tMax;
    } else {
      this.rawTMin = 280;
      this.rawTMax = 560;
    }
    this.rawSMin = 0;
    this.rawSMax = this.maxSpeed;
    this.rawFMin = fMin;
    this.rawFMax = fMax;
    this.rawHMin = hMin;
    this.rawHMax = hMax;
  }

  smoothRanges(dt: number): void {
    const snap = this.rangeSnap;
    const p = padRange(this.rawPMin, this.rawPMax, 40, false);
    const t = padRange(this.rawTMin, this.rawTMax, 16, true);
    const s = padRange(this.rawSMin, this.rawSMax, 0.08, false);
    const fMag = Math.max(Math.abs(this.rawFMin), Math.abs(this.rawFMax), 0.25);
    const hMag = Math.max(Math.abs(this.rawHMin), Math.abs(this.rawHMax), 1);
    this.viewPMin = easeBound(this.viewPMin, p.min, dt, snap, true);
    this.viewPMax = easeBound(this.viewPMax, p.max, dt, snap, false);
    this.viewTMin = easeBound(this.viewTMin, t.min, dt, snap, true);
    this.viewTMax = easeBound(this.viewTMax, t.max, dt, snap, false);
    this.viewSMin = easeBound(this.viewSMin, s.min, dt, snap, true);
    this.viewSMax = easeBound(this.viewSMax, s.max, dt, snap, false);
    this.viewFMag = easeBound(this.viewFMag, fMag, dt, snap, false);
    this.viewHMag = easeBound(this.viewHMag, hMag, dt, snap, false);
    if (this.viewPMax - this.viewPMin < 1e-4) this.viewPMax = this.viewPMin + 1e-4;
    if (this.viewTMax - this.viewTMin < 1e-4) this.viewTMax = this.viewTMin + 1e-4;
    if (this.viewSMax - this.viewSMin < 1e-6) this.viewSMax = this.viewSMin + 1e-6;
    this.rangeSnap = false;
  }

  pushHistory(): void {
    const mid = this.n[this.midIndex] * this.T[this.midIndex];
    this.histMaxP[this.histCursor] = this.maxP;
    this.histMidP[this.histCursor] = mid;
    this.histCursor = (this.histCursor + 1) % this.histMaxP.length;
    if (this.histCount < this.histMaxP.length) this.histCount++;
  }

  clearHistory(): void {
    this.histMaxP.fill(NaN);
    this.histMidP.fill(NaN);
    this.histCount = 0;
    this.histCursor = 0;
  }

  /**
   * One fixed step. Internally split so each substep stays monotone.
   * No allocations: dn/du/vx/vy are filled and reused.
   */
  step(dt: number): void {
    this.updateMobility();
    const sub = dt / SUBSTEPS;
    for (let s = 0; s < SUBSTEPS; s++) this.substep(sub);
    this.reduceRanges();
    this.sampleProbes();
    this.steps += 1;
    this.simTime += dt;
  }

  private substep(dt: number): void {
    const w = this.width;
    const h = this.height;
    const n = this.n;
    const T = this.T;
    const dn = this.dn;
    const du = this.du;
    const vx = this.vx;
    const vy = this.vy;
    const mob = this.mob;
    const flags = this.flags;
    const heat = this.heat;
    const alphaDt = ALPHA * dt;
    const decay = Math.exp(-this.params.depletion * dt);
    const heatOn = this.params.heatEnabled;
    const heatRate = heatOn ? this.params.heatRate : 0;
    const size = this.size;

    dn.fill(0);
    du.fill(0);
    vx.fill(0);
    vy.fill(0);

    const invDt = 1 / dt;
    const capFrac = CAP_FRAC;
    // Inlined edge kernel — same math as edgeMassFlux, no call overhead.
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w - 1; x++) {
        const i = row + x;
        const j = i + 1;
        const mA = mob[i];
        const mB = mob[j];
        const m = mA < mB ? mA : mB;
        if (m < 1e-5) continue;
        let tA = T[i];
        let tB = T[j];
        if (tA < T_MIN) tA = T_MIN;
        if (tB < T_MIN) tB = T_MIN;
        const nA = n[i];
        const nB = n[j];
        const dP = nA * tA - nB * tB;
        if (dP === 0) continue;
        let f: number;
        let Ts: number;
        if (dP > 0) {
          if (nA <= 0) continue;
          const drive = dP / tA;
          f = m * alphaDt * drive;
          const mono = 0.49 * drive;
          if (f > mono) f = mono;
          const cap = capFrac * nA;
          if (f > cap) f = cap;
          if (f <= 0) continue;
          Ts = tA;
        } else {
          if (nB <= 0) continue;
          const drive = -dP / tB;
          f = m * alphaDt * drive;
          const mono = 0.49 * drive;
          if (f > mono) f = mono;
          const cap = capFrac * nB;
          if (f > cap) f = cap;
          if (f <= 0) continue;
          f = -f;
          Ts = tB;
        }
        const e = f * Ts;
        dn[i] -= f;
        dn[j] += f;
        du[i] -= e;
        du[j] += e;
        const rate = f * invDt;
        vx[i] += rate;
        vx[j] += rate;
      }
    }

    for (let y = 0; y < h - 1; y++) {
      const row = y * w;
      const rowS = row + w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const j = rowS + x;
        const mA = mob[i];
        const mB = mob[j];
        const m = mA < mB ? mA : mB;
        if (m < 1e-5) continue;
        let tA = T[i];
        let tB = T[j];
        if (tA < T_MIN) tA = T_MIN;
        if (tB < T_MIN) tB = T_MIN;
        const nA = n[i];
        const nB = n[j];
        const dP = nA * tA - nB * tB;
        if (dP === 0) continue;
        let f: number;
        let Ts: number;
        if (dP > 0) {
          if (nA <= 0) continue;
          const drive = dP / tA;
          f = m * alphaDt * drive;
          const mono = 0.49 * drive;
          if (f > mono) f = mono;
          const cap = capFrac * nA;
          if (f > cap) f = cap;
          if (f <= 0) continue;
          Ts = tA;
        } else {
          if (nB <= 0) continue;
          const drive = -dP / tB;
          f = m * alphaDt * drive;
          const mono = 0.49 * drive;
          if (f > mono) f = mono;
          const cap = capFrac * nB;
          if (f > cap) f = cap;
          if (f <= 0) continue;
          f = -f;
          Ts = tB;
        }
        const e = f * Ts;
        dn[i] -= f;
        dn[j] += f;
        du[i] -= e;
        du[j] += e;
        const rate = f * invDt;
        vy[i] += rate;
        vy[j] += rate;
      }
    }

    let clamps = 0;
    for (let i = 0; i < size; i++) {
      const n0 = n[i];
      const t0 = T[i] < T_MIN ? T_MIN : T[i];
      const inv = n0 > OCCUPIED ? 0.5 / n0 : 0;
      vx[i] *= inv;
      vy[i] *= inv;

      const flag = flags[i];
      if (flag === FLAG_SRC) {
        const Ts = t0;
        T[i] = Ts;
        n[i] = P_RESERVOIR / Ts;
        continue;
      }
      if (flag === FLAG_SNK) {
        n[i] = 0;
        T[i] = t0;
        continue;
      }

      let n1 = n0 + dn[i];
      let u1 = n0 * t0 + du[i];
      if (!(n1 >= 0) || n1 !== n1 || u1 !== u1) {
        n1 = 0;
        u1 = 0;
        clamps++;
      }
      n1 *= decay;
      u1 *= decay;
      if (n1 > OCCUPIED && heatRate !== 0) {
        u1 += n1 * heat[i] * heatRate * dt;
      }
      if (n1 <= OCCUPIED) {
        n[i] = 0;
        T[i] = t0;
      } else {
        let t1 = u1 / n1;
        if (!(t1 >= T_MIN)) {
          t1 = T_MIN;
          clamps++;
        }
        n[i] = n1;
        T[i] = t1;
      }
    }
    this.clamps += clamps;

    if (this.params.tracers) this.advectTracers(dt);
  }

  private advectTracers(dt: number): void {
    const w = this.width;
    const h = this.height;
    const vx = this.vx;
    const vy = this.vy;
    const px = this.tracerX;
    const py = this.tracerY;
    const life = this.tracerLife;
    const count = this.tracerCount;
    const xMax = w - 1.001;
    const yMax = h - 1.001;
    for (let i = 0; i < count; i++) {
      life[i] -= dt;
      let x = px[i];
      let y = py[i];
      if (life[i] <= 0 || x < 0 || y < 0 || x >= w - 1 || y >= h - 1) {
        this.respawnTracer(i);
        continue;
      }
      if (x > xMax) x = xMax;
      if (y > yMax) y = yMax;
      const x0 = x | 0;
      const y0 = y | 0;
      const tx = x - x0;
      const ty = y - y0;
      const i00 = y0 * w + x0;
      const vxs = (vx[i00] + (vx[i00 + 1] - vx[i00]) * tx) * (1 - ty)
        + (vx[i00 + w] + (vx[i00 + w + 1] - vx[i00 + w]) * tx) * ty;
      const vys = (vy[i00] + (vy[i00 + 1] - vy[i00]) * tx) * (1 - ty)
        + (vy[i00 + w] + (vy[i00 + w + 1] - vy[i00 + w]) * tx) * ty;
      px[i] = x + vxs * dt;
      py[i] = y + vys * dt;
    }
  }

  private respawnTracer(i: number): void {
    if (this.sourceCount > 0) {
      const s = this.sourceList[(this.nextRand() * this.sourceCount) | 0];
      this.tracerX[i] = (s % this.width) + this.nextRand();
      this.tracerY[i] = ((s / this.width) | 0) + this.nextRand();
    } else {
      this.tracerX[i] = this.nextRand() * (this.width - 1);
      this.tracerY[i] = this.nextRand() * (this.height - 1);
    }
    this.tracerLife[i] = 1.2 + this.nextRand() * 3.2;
  }

  resetTracers(): void {
    if (this.listsDirty) this.rebuildLists();
    for (let i = 0; i < this.tracerCap; i++) this.respawnTracer(i);
  }

  loadScene(scene: SceneId, seed: number): SimParams {
    const w = this.width;
    const h = this.height;
    this.flags.fill(0);
    this.vx.fill(0);
    this.vy.fill(0);
    this.dn.fill(0);
    this.du.fill(0);
    this.clamps = 0;
    this.steps = 0;
    this.simTime = 0;
    this.hash = (seed * 0x9e3779b9) >>> 0 || 1;

    if (scene === "flat") {
      this.n.fill(0.8);
      this.T.fill(320);
      this.friction.fill(0);
      this.heat.fill(0);
      this.params.depletion = 0.1;
      this.params.frictionEnabled = true;
      this.params.frictionRate = 1;
      this.params.heatEnabled = true;
      this.params.heatRate = 1;
    } else if (scene === "maze") {
      this.n.fill(0);
      this.T.fill(300);
      this.heat.fill(-1);
      this.carveMaze(seed);
      this.params.depletion = 0.12;
      this.params.frictionEnabled = true;
      this.params.frictionRate = 1;
      this.params.heatEnabled = true;
      this.params.heatRate = 34;
      this.placeMazePorts();
    } else {
      const period = Math.max(6, Math.round(w / 6));
      writeScaledNoise(this.friction, w, h, seed, -1.05, 2.35, period);
      writeScaledNoise(this.heat, w, h, seed + 17, -16, 26, period);
      writeScaledNoise(this.noiseScratch, w, h, seed + 41, 0, 1, period);
      const n = this.n;
      const T = this.T;
      const ns = this.noiseScratch;
      for (let i = 0; i < this.size; i++) {
        n[i] = 0.025 + 0.05 * ns[i];
        T[i] = 298 + 22 * ns[i];
      }
      const cy = h >> 1;
      const r = Math.min(10, Math.max(3, Math.round(h / 18)));
      for (let y = cy - r; y <= cy + r; y++) {
        if (y < 1 || y >= h - 1) continue;
        this.plantSource(2, y);
        this.plantSink(w - 3, y);
      }
      this.params.depletion = 0.1;
      this.params.frictionEnabled = true;
      this.params.frictionRate = 1;
      this.params.heatEnabled = true;
      this.params.heatRate = 1;
    }

    this.frictionDirty = true;
    this.listsDirty = true;
    this.rebuildLists();
    this.updateMobility();
    this.resetTracers();
    this.reduceRanges();
    this.sampleProbes();
    this.rangeSnap = true;
    this.smoothRanges(0);
    this.clearHistory();
    return { ...this.params };
  }

  fillFrictionNoise(seed: number): void {
    const period = Math.max(6, Math.round(this.width / 6));
    writeScaledNoise(this.friction, this.width, this.height, seed, -1.05, 2.35, period);
    this.frictionDirty = true;
  }

  fillFrictionFlat(value = 0): void {
    this.friction.fill(value);
    this.frictionDirty = true;
  }

  fillHeatNoise(seed: number): void {
    const period = Math.max(6, Math.round(this.width / 6));
    writeScaledNoise(this.heat, this.width, this.height, seed, -16, 26, period);
  }

  fillHeatFlat(value = 0): void {
    this.heat.fill(value);
  }

  paintPointer(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    mode: ViewMode,
    action: PaintAction,
    dt: number,
  ): void {
    if (action === "none") return;
    if (action === "source" || action === "sink" || action === "clear") {
      const flag = action === "source" ? FLAG_SRC : action === "sink" ? FLAG_SNK : FLAG_NONE;
      this.stampFlagLine(x0, y0, x1, y1, flag);
      return;
    }
    const radius = brushFor(mode);
    if (radius < 0) return;
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / 2));
    const dose = dt / steps;
    for (let s = 1; s <= steps; s++) {
      const u = s / steps;
      this.paintDisc(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, mode, action, dose, radius);
    }
  }

  private stampFlagLine(x0: number, y0: number, x1: number, y1: number, flag: number): void {
    let x = x0 | 0;
    let y = y0 | 0;
    const xEnd = x1 | 0;
    const yEnd = y1 | 0;
    const dx = Math.abs(xEnd - x);
    const dy = Math.abs(yEnd - y);
    const sx = x < xEnd ? 1 : -1;
    const sy = y < yEnd ? 1 : -1;
    let err = dx - dy;
    for (;;) {
      this.writeFlag(x, y, flag);
      if (x === xEnd && y === yEnd) break;
      const e2 = err << 1;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
    }
  }

  private writeFlag(x: number, y: number, flag: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = y * this.width + x;
    this.flags[i] = flag;
    if (flag === FLAG_SRC) {
      this.T[i] = T_RESERVOIR;
      this.n[i] = N_RESERVOIR;
    } else if (flag === FLAG_SNK) {
      this.n[i] = 0;
    }
    this.listsDirty = true;
  }

  private paintDisc(
    cx: number,
    cy: number,
    mode: ViewMode,
    action: PaintAction,
    dose: number,
    radius: number,
  ): void {
    const sign = action === "down" ? -1 : 1;
    const rate = mode === "temperature" ? 180 : mode === "friction" ? 2.2 : 36;
    const amount = sign * rate * dose;
    const w = this.width;
    const h = this.height;
    if (radius < 0.5) {
      this.addField(cx | 0, cy | 0, mode, amount);
      return;
    }
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(w - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(h - 1, Math.ceil(cy + radius));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const u = 1 - Math.sqrt(d2) / radius;
        const weight = u * u;
        this.addField(x, y, mode, amount * weight);
      }
    }
  }

  private addField(x: number, y: number, mode: ViewMode, delta: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = y * this.width + x;
    if (mode === "temperature") {
      let t = this.T[i] + delta;
      if (t < T_MIN) t = T_MIN;
      this.T[i] = t;
      if (this.flags[i] === FLAG_SRC) this.n[i] = P_RESERVOIR / t;
      return;
    }
    if (mode === "friction") {
      let v = this.friction[i] + delta;
      if (v > 12) v = 12;
      else if (v < -8) v = -8;
      this.friction[i] = v;
      this.frictionDirty = true;
      return;
    }
    if (mode === "heat") {
      let v = this.heat[i] + delta;
      if (v > 80) v = 80;
      else if (v < -80) v = -80;
      this.heat[i] = v;
    }
  }

  cellAt(x: number, y: number) {
    const i = y * this.width + x;
    const n = this.n[i];
    const T = this.T[i];
    const vx = this.vx[i];
    const vy = this.vy[i];
    const speed = Math.hypot(vx, vy);
    let ang = (Math.atan2(-vy, vx) * 180) / Math.PI;
    if (ang < 0) ang += 360;
    const flag = this.flags[i];
    return {
      i,
      n,
      T,
      P: n * R_GAS * T,
      vx,
      vy,
      speed,
      ang,
      friction: this.friction[i],
      heat: this.heat[i],
      mob: this.mob[i],
      flag,
    };
  }

  private plantSource(x: number, y: number): void {
    this.writeFlag(x, y, FLAG_SRC);
  }

  private plantSink(x: number, y: number): void {
    this.writeFlag(x, y, FLAG_SNK);
  }

  private carveMaze(seed: number): void {
    const N = this.width;
    const friction = this.friction;
    friction.fill(MAZE_WALL);
    // Bottom strip is a slow, high-friction direct lane — same reservoirs, worse arrival.
    const reserve = 7;
    const pitch = N >= 256 ? 10 : N >= 128 ? 8 : 6;
    const wallT = 2;
    const cols = Math.max(3, Math.floor((N - 4) / pitch));
    const rows = Math.max(3, Math.floor((this.height - reserve - 2) / pitch));
    const ox = Math.floor((N - cols * pitch) / 2);
    const oy = 2;
    const cw = pitch - wallT;
    const rng = mulberry32(seed >>> 0);

    const stamp = (x0: number, y0: number, rw: number, rh: number, v: number) => {
      const x1 = Math.min(this.width, x0 + rw);
      const y1 = Math.min(this.height, y0 + rh);
      for (let y = Math.max(0, y0); y < y1; y++) {
        const row = y * this.width;
        for (let x = Math.max(0, x0); x < x1; x++) friction[row + x] = v;
      }
    };

    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        stamp(ox + cx * pitch, oy + cy * pitch, cw, cw, MAZE_PATH);
      }
    }

    const seen = new Uint8Array(cols * rows);
    const stackX = new Int16Array(cols * rows);
    const stackY = new Int16Array(cols * rows);
    let sp = 0;
    seen[0] = 1;
    stackX[0] = 0;
    stackY[0] = 0;
    sp = 1;
    const dirs = [0, 1, 2, 3];

    while (sp > 0) {
      const x = stackX[sp - 1];
      const y = stackY[sp - 1];
      for (let i = 3; i > 0; i--) {
        const j = (rng() * (i + 1)) | 0;
        const tmp = dirs[i];
        dirs[i] = dirs[j];
        dirs[j] = tmp;
      }
      let moved = false;
      for (let k = 0; k < 4; k++) {
        const d = dirs[k];
        let nx = x;
        let ny = y;
        if (d === 0) nx = x + 1;
        else if (d === 1) nx = x - 1;
        else if (d === 2) ny = y + 1;
        else ny = y - 1;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const ni = ny * cols + nx;
        if (seen[ni]) continue;
        if (nx !== x) {
          const wx = ox + Math.min(x, nx) * pitch + cw;
          const wy = oy + y * pitch;
          stamp(wx, wy, wallT, cw, MAZE_PATH);
        } else {
          const wx = ox + x * pitch;
          const wy = oy + Math.min(y, ny) * pitch + cw;
          stamp(wx, wy, cw, wallT, MAZE_PATH);
        }
        seen[ni] = 1;
        stackX[sp] = nx;
        stackY[sp] = ny;
        sp++;
        moved = true;
        break;
      }
      if (!moved) sp--;
    }

    const pocket = mulberry32((seed ^ 0x51ed) >>> 0);
    for (let i = 0; i < this.size; i++) {
      if (friction[i] < 0 && pocket() < 0.06) friction[i] = MAZE_ACCEL;
    }

    // Remember geometry for port placement via fields the loader reads back.
    this.mazeOx = ox;
    this.mazeOy = oy;
    this.mazePitch = pitch;
    this.mazeCw = cw;
    this.mazeCols = cols;
    this.mazeRows = rows;
    this.carveSlowLane();
  }

  /** Straight high-friction route along the bottom, fed by its own reservoir pair. */
  private carveSlowLane(): void {
    const w = this.width;
    const h = this.height;
    const y0 = h - 5;
    const y1 = h - 2;
    for (let y = y0 - 1; y <= y1; y++) {
      if (y < 0 || y >= h) continue;
      for (let x = 0; x < w; x++) this.friction[y * w + x] = 8;
    }
    for (let y = y0; y <= y1; y++) {
      for (let x = 1; x < w - 1; x++) this.friction[y * w + x] = 2.35;
    }
  }

  private mazeOx = 0;
  private mazeOy = 0;
  private mazePitch = 5;
  private mazeCw = 4;
  private mazeCols = 1;
  private mazeRows = 1;

  private placeMazePorts(): void {
    const ox = this.mazeOx;
    const oy = this.mazeOy;
    const pitch = this.mazePitch;
    const cw = this.mazeCw;
    const cols = this.mazeCols;
    const rows = this.mazeRows;
    const sy = rows >> 1;
    const sx0 = ox + 1;
    const sy0 = oy + sy * pitch + 1;
    const ex0 = ox + (cols - 1) * pitch + Math.max(0, cw - 3);
    const ey0 = oy + (rows - 1) * pitch + Math.max(0, cw - 3);
    const span = Math.min(2, cw - 1);
    for (let dy = 0; dy < span; dy++) {
      for (let dx = 0; dx < span; dx++) {
        this.plantSource(sx0 + dx, sy0 + dy);
        this.plantSink(ex0 + dx, ey0 + dy);
      }
    }
    const laneY = this.height - 4;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        this.plantSource(2 + dx, laneY + dy);
        this.plantSink(this.width - 4 + dx, laneY + dy);
      }
    }
  }
}

function padRange(
  min: number,
  max: number,
  span: number,
  allowNegative: boolean,
): { min: number; max: number } {
  if (!isFinite(min) || !isFinite(max)) return { min: 0, max: span };
  if (max < min) {
    const t = min;
    min = max;
    max = t;
  }
  if (max - min >= span) return { min, max };
  if (!allowNegative && max <= span * 0.5 && min >= -1e-6) {
    return { min: 0, max: span };
  }
  const mid = 0.5 * (min + max);
  return { min: mid - span / 2, max: mid + span / 2 };
}

/** Grow the displayed bound quickly when the data exceeds it; shrink slowly. */
function easeBound(view: number, raw: number, dt: number, snap: boolean, isMin: boolean): number {
  if (snap || !isFinite(view)) return raw;
  const expanding = isMin ? raw < view : raw > view;
  const k = expanding ? 10 : 0.38;
  const a = 1 - Math.exp(-k * Math.max(0, dt));
  return view + (raw - view) * a;
}
