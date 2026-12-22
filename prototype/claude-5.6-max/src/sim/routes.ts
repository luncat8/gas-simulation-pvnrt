import { Gas, R } from "./gas";
import { Route } from "./scenes";

const SMOOTH = 1; // s, time constant of the delivery readout

export type Metric = "p" | "t";

/** Readings along one route and what arrives at its end. */
export class RouteMeter {
  p = NaN; // mean pressure along the route, kPa
  t = NaN; // mean temperature along it, by mass, K
  rate = 0; // mol/s swallowed by the sink
  arrival = NaN; // temperature of what arrives, K
  private heat = 0; // mol K/s, smoothed like the rate

  constructor(readonly route: Route) {}

  /** Read after a tick that advanced the simulation by dt. Takes over the sink's counters. */
  sample(g: Gas, dt: number) {
    const { path, sink } = this.route;
    let n = 0, u = 0, cells = 0;
    for (const i of path) {
      if (g.type[i]) continue; // sources and sinks are pinned values, not readings
      n += g.n[i];
      u += g.U[i];
      cells++;
    }
    this.p = cells ? (R * u) / cells : NaN;
    this.t = n > 0 ? u / n : NaN;

    let moles = 0, heat = 0;
    for (const i of sink) {
      moles += g.drained[i];
      heat += g.drainedU[i];
      g.drained[i] = g.drainedU[i] = 0;
    }
    if (dt <= 0) return;
    const k = 1 - Math.exp(-dt / SMOOTH);
    this.rate += (moles / dt - this.rate) * k;
    this.heat += (heat / dt - this.heat) * k;
    this.arrival = this.rate > 1e-3 ? this.heat / this.rate : NaN;
  }

  /** Pressure or temperature cell by cell from source to sink. NaN where there is nothing to read. */
  profile(g: Gas, metric: Metric) {
    const { path } = this.route, out = new Float32Array(path.length);
    path.forEach((i, k) => {
      out[k] = g.type[i] || g.n[i] <= 0 ? NaN : metric === "p" ? R * g.U[i] : g.T[i];
    });
    return out;
  }
}
