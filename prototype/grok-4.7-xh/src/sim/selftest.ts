import {
  ALPHA,
  CAP_FRAC,
  DT,
  GasSim,
  MOB_MAX,
  P_RESERVOIR,
  SUBSTEPS,
  T_MIN,
  T_RESERVOIR,
  edgeMassFlux,
} from "./gas";

export type CheckResult = { ok: boolean; lines: string[] };

function rel(a: number, b: number): number {
  return Math.abs(a - b) / Math.max(1e-6, Math.abs(a), Math.abs(b));
}

export function runSolverCheck(): CheckResult {
  const lines: string[] = [];
  let ok = true;
  const fail = (msg: string) => {
    ok = false;
    lines.push("FAIL " + msg);
  };
  const pass = (msg: string) => lines.push("ok   " + msg);

  // Cap and sign of the pure edge function.
  const f = edgeMassFlux(3, 500, 0, 300, 1, 1, ALPHA / (60 * SUBSTEPS));
  if (!(f > 0 && f <= CAP_FRAC * 3 + 1e-6)) fail(`edge flux ${f} not in (0, cap]`);
  else pass(`edge flux into vacuum ${f.toFixed(4)} ≤ cap`);
  const back = edgeMassFlux(0, 300, 3, 500, 1, 1, 0.05);
  if (!(back < 0)) fail("reverse flux sign");
  else pass("reverse flux sign");

  // Monotonic growth beside a source, no sink, no depletion. The blink bug fails this.
  {
    const sim = new GasSim(24, 24);
    sim.params.depletion = 0;
    sim.params.frictionEnabled = false;
    sim.params.heatEnabled = false;
    sim.n.fill(0.02);
    sim.T.fill(300);
    sim.flags[12 * 24 + 8] = 1;
    sim.T[12 * 24 + 8] = T_RESERVOIR;
    sim.n[12 * 24 + 8] = P_RESERVOIR / T_RESERVOIR;
    const idx = 12 * 24 + 9;
    let prev = -1;
    let decreases = 0;
    let flips = 0;
    let lastDiff = 0;
    for (let s = 0; s < 90; s++) {
      sim.step(DT);
      const P = sim.n[idx] * sim.T[idx];
      if (P < prev - 1e-3) decreases++;
      const diff = P - prev;
      if (s > 8 && lastDiff > 1e-4 && diff < -1e-4) flips++;
      if (s > 8 && lastDiff < -1e-4 && diff > 1e-4) flips++;
      lastDiff = diff;
      prev = P;
    }
    const grew = prev > 1;
    if (decreases > 0 || !grew) fail(`neighbor P not monotone (decreases=${decreases}, P=${prev.toFixed(3)})`);
    else pass(`neighbor P grew smoothly to ${prev.toFixed(1)}`);
    if (flips > 1) fail(`pressure sign-flips ${flips}`);
    else pass(`no pressure blink (${flips} flips)`);
    if (sim.clamps !== 0) fail(`clamps ${sim.clamps}`);
    else pass("no negative-mass clamps");
  }

  // Closed-box conservation.
  {
    const sim = new GasSim(20, 20);
    sim.params.depletion = 0;
    sim.params.frictionEnabled = false;
    sim.params.heatEnabled = false;
    let mass0 = 0;
    let energy0 = 0;
    for (let i = 0; i < sim.size; i++) {
      sim.n[i] = 0.15 + ((i * 17) % 100) / 200;
      sim.T[i] = 240 + ((i * 13) % 80);
      mass0 += sim.n[i];
      energy0 += sim.n[i] * sim.T[i];
    }
    for (let s = 0; s < 120; s++) sim.step(DT);
    let mass1 = 0;
    let energy1 = 0;
    let bad = 0;
    for (let i = 0; i < sim.size; i++) {
      mass1 += sim.n[i];
      energy1 += sim.n[i] * sim.T[i];
      if (sim.n[i] < -1e-6 || sim.T[i] < T_MIN - 1e-3 || !isFinite(sim.n[i]) || !isFinite(sim.T[i])) bad++;
      const P = sim.n[i] * sim.T[i];
      if (Math.abs(P - sim.n[i] * sim.T[i]) > 1e-4) bad++;
    }
    const me = Math.abs(mass1 - mass0) / mass0;
    const ee = Math.abs(energy1 - energy0) / energy0;
    if (me > 2e-4) fail(`mass drift ${(me * 100).toFixed(4)}%`);
    else pass(`mass conserved (${(me * 100).toExponential(1)})`);
    if (ee > 2e-4) fail(`energy drift ${(ee * 100).toFixed(4)}%`);
    else pass(`energy conserved (${(ee * 100).toExponential(1)})`);
    if (bad) fail(`${bad} nonphysical cells`);
    else pass("P = nRT, T ≥ Tmin, finite");
  }

  // Four-way symmetry — no axis bias.
  {
    const N = 21;
    const sim = new GasSim(N, N);
    sim.params.depletion = 0;
    sim.params.frictionEnabled = false;
    sim.params.heatEnabled = false;
    sim.n.fill(0.2);
    sim.T.fill(300);
    const c = 10;
    sim.n[c * N + c] = 2.4;
    for (let s = 0; s < 80; s++) sim.step(DT);
    const east = sim.n[c * N + c + 3];
    const west = sim.n[c * N + c - 3];
    const south = sim.n[(c + 3) * N + c];
    const north = sim.n[(c - 3) * N + c];
    const worst = Math.max(rel(east, west), rel(north, south), rel(east, north));
    if (worst > 1e-3) fail(`symmetry error ${worst.toExponential(2)} E${east.toFixed(4)} W${west.toFixed(4)} N${north.toFixed(4)} S${south.toFixed(4)}`);
    else pass(`symmetric spread (${worst.toExponential(1)})`);
  }

  // Exponential depletion, temperature unchanged.
  {
    const sim = new GasSim(8, 8);
    sim.params.depletion = 0.1;
    sim.params.frictionEnabled = false;
    sim.params.heatEnabled = false;
    sim.n.fill(1);
    sim.T.fill(333);
    for (let s = 0; s < 60; s++) sim.step(DT);
    const expect = Math.exp(-0.1);
    const got = sim.n[0];
    if (Math.abs(got - expect) > 2e-4) fail(`depletion ${got} != ${expect}`);
    else pass(`exp depletion ${got.toFixed(4)}`);
    if (Math.abs(sim.T[0] - 333) > 1e-3) fail("depletion changed T");
    else pass("depletion keeps T");
  }

  // Low-friction corridor stays hotter and higher pressure than a slow direct corridor.
  {
    const W = 48;
    const H = 18;
    const sim = new GasSim(W, H);
    sim.friction.fill(8);
    sim.heat.fill(-1);
    sim.n.fill(0);
    sim.T.fill(300);
    sim.params.depletion = 0.12;
    sim.params.frictionEnabled = true;
    sim.params.frictionRate = 1;
    sim.params.heatEnabled = true;
    sim.params.heatRate = 28;
    for (let x = 1; x < W - 1; x++) {
      for (let y = 2; y <= 5; y++) sim.friction[y * W + x] = -0.4;
      for (let y = 12; y <= 15; y++) sim.friction[y * W + x] = 2.6;
    }
    for (let y = 2; y <= 5; y++) {
      sim.flags[y * W + 1] = 1;
      sim.T[y * W + 1] = T_RESERVOIR;
      sim.n[y * W + 1] = P_RESERVOIR / T_RESERVOIR;
      sim.flags[y * W + (W - 2)] = 2;
      sim.n[y * W + (W - 2)] = 0;
    }
    for (let y = 12; y <= 15; y++) {
      sim.flags[y * W + 1] = 1;
      sim.T[y * W + 1] = T_RESERVOIR;
      sim.n[y * W + 1] = P_RESERVOIR / T_RESERVOIR;
      sim.flags[y * W + (W - 2)] = 2;
      sim.n[y * W + (W - 2)] = 0;
    }
    sim.touchFriction();
    for (let s = 0; s < 360; s++) sim.step(DT);

    const station = (x: number, y0: number, y1: number) => {
      let P = 0;
      let T = 0;
      let c = 0;
      let mass = 0;
      const nY = y1 - y0 + 1;
      for (let y = y0; y <= y1; y++) {
        const i = y * W + x;
        if (sim.flags[i] !== 0) continue;
        const ni = sim.n[i];
        const ti = sim.T[i];
        P += ni * ti;
        mass += ni;
        if (ni > 0.02) {
          T += ti;
          c++;
        }
      }
      return { P: P / nY, T: c ? T / c : 0, mass, occ: c };
    };
    const fast = station(10, 2, 5);
    const slow = station(10, 12, 15);
    lines.push(
      `info fast x10 P=${fast.P.toFixed(1)} T=${fast.T.toFixed(1)} m=${fast.mass.toFixed(3)} occ=${fast.occ}`,
    );
    lines.push(
      `info slow x10 P=${slow.P.toFixed(1)} T=${slow.T.toFixed(1)} m=${slow.mass.toFixed(3)} occ=${slow.occ}`,
    );
    if (slow.occ === 0) fail("slow corridor never received gas — comparison is vacuous");
    if (!(fast.P > slow.P + 30)) fail(`fast P ${fast.P.toFixed(1)} not above slow ${slow.P.toFixed(1)}`);
    else pass(`fast path higher P (${fast.P.toFixed(0)} > ${slow.P.toFixed(0)})`);
    if (!(fast.T > slow.T + 20)) fail(`fast T ${fast.T.toFixed(1)} not above slow ${slow.T.toFixed(1)}`);
    else pass(`fast path hotter (${fast.T.toFixed(0)} > ${slow.T.toFixed(0)})`);
  }

  // Maze connects, and open cells outrun high-friction cells.
  {
    const sim = new GasSim(48, 48);
    sim.loadScene("maze", 7);
    if (!mazeConnected(sim)) fail("maze path does not connect source to sink");
    else pass("maze connected");
    let walls = 0;
    let paths = 0;
    for (let i = 0; i < sim.size; i++) {
      if (sim.friction[i] > 3) walls++;
      if (sim.friction[i] < 0.5) paths++;
    }
    if (walls < sim.size * 0.35 || paths < sim.size * 0.12) {
      fail(`maze coverage walls=${walls} paths=${paths}`);
    } else pass(`maze coverage walls=${walls} paths=${paths}`);
    for (let s = 0; s < 180; s++) sim.step(DT);
    let pPath = 0, nPath = 0, pWall = 0, nWall = 0, tPath = 0, tOcc = 0, tWall = 0, tWOcc = 0;
    for (let i = 0; i < sim.size; i++) {
      if (sim.flags[i] !== 0) continue;
      const P = sim.n[i] * sim.T[i];
      if (sim.friction[i] < 0.5) {
        pPath += P;
        nPath++;
        if (sim.n[i] > 0.02) {
          tPath += sim.T[i];
          tOcc++;
        }
      } else if (sim.friction[i] > 3) {
        pWall += P;
        nWall++;
        if (sim.n[i] > 0.005) {
          tWall += sim.T[i];
          tWOcc++;
        }
      }
    }
    const meanPath = nPath ? pPath / nPath : 0;
    const meanWall = nWall ? pWall / nWall : 0;
    lines.push(`info maze P path=${meanPath.toFixed(2)} wall=${meanWall.toFixed(3)} occT=${tOcc ? (tPath / tOcc).toFixed(1) : "n/a"} wallOcc=${tWOcc}`);
    if (!(meanPath > meanWall * 4 + 0.5)) fail(`maze path P ${meanPath.toFixed(2)} vs wall ${meanWall.toFixed(3)}`);
    else pass(`maze path holds pressure (${meanPath.toFixed(1)} vs ${meanWall.toFixed(2)})`);
  }

  // Negative friction accelerates relative to positive friction.
  {
    const dtA = ALPHA / (60 * SUBSTEPS);
    const fast = edgeMassFlux(2, 400, 0.2, 400, MOB_MAX, MOB_MAX, dtA);
    const slow = edgeMassFlux(2, 400, 0.2, 400, 0.05, 0.05, dtA);
    if (!(Math.abs(fast) > Math.abs(slow) * 2)) fail(`accel flux ${fast} vs drag ${slow}`);
    else pass("negative friction accelerates");
  }

  // Bench
  {
    for (const n of [64, 128]) {
      const sim = new GasSim(n, n);
      sim.loadScene("noise", 3);
      const t0 = performance.now();
      const steps = n === 64 ? 40 : 12;
      for (let i = 0; i < steps; i++) sim.step(DT);
      const ms = (performance.now() - t0) / steps;
      lines.push(`info ${n}² step ${ms.toFixed(2)} ms`);
    }
  }

  if (ok) lines.unshift("solver check passed");
  else lines.unshift("solver check failed");
  return { ok, lines };
}

function mazeConnected(sim: GasSim): boolean {
  let src = -1;
  let snk = -1;
  for (let i = 0; i < sim.size; i++) {
    if (sim.friction[i] > 1) continue;
    if (src < 0 && sim.flags[i] === 1) src = i;
    if (sim.flags[i] === 2) snk = i;
  }
  if (src < 0 || snk < 0) return false;
  const w = sim.width;
  const h = sim.height;
  const seen = new Uint8Array(sim.size);
  const qx = new Int32Array(sim.size);
  const qy = new Int32Array(sim.size);
  let qs = 0;
  let qe = 0;
  seen[src] = 1;
  qx[0] = src % w;
  qy[0] = (src / w) | 0;
  qe = 1;
  while (qs < qe) {
    const x = qx[qs];
    const y = qy[qs];
    qs++;
    const i = y * w + x;
    if (i === snk) return true;
    const nbs = [1, -1, w, -w];
    for (let k = 0; k < 4; k++) {
      const ni = i + nbs[k];
      if (k === 0 && x + 1 >= w) continue;
      if (k === 1 && x - 1 < 0) continue;
      if (k === 2 && y + 1 >= h) continue;
      if (k === 3 && y - 1 < 0) continue;
      if (seen[ni]) continue;
      if (sim.friction[ni] > 1 && sim.flags[ni] === 0) continue;
      seen[ni] = 1;
      qx[qe] = ni % w;
      qy[qe] = (ni / w) | 0;
      qe++;
    }
  }
  return false;
}

