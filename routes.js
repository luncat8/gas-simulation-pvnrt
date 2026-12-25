// owns: readings along the maze routes and sink delivery rates
// edit for: route metrics, smoothing and solver-specific units

const SMOOTH = 1; // s, time constant of the delivery readout

/** Readings along one route and what arrives at its end. */
class RouteMeter {
	p = NaN; // mean pressure along the route
	t = NaN; // mean temperature along it, K
	rate = 0; // mol/s or cell volumes/s swallowed by the sink
	arrival = NaN; // temperature of what arrives, K
	heat = 0; // heat delivery, smoothed like the rate

	constructor(route) {
		this.route = route;
	}

	/** Read after a tick that advanced the simulation by dt. Takes over the sink's counters. */
	sample(g, dt) {
		const { path, sink } = this.route, liquid = Boolean(g.liquid);
		let amount = 0, deliveredHeat = 0;
		if (liquid) {
			let pressure = 0, heat = 0, cells = 0;
			for (const i of path) {
				if (g.type[i]) continue;
				pressure += g.p[i];
				heat += g.T[i];
				cells++;
			}
			this.p = cells ? pressure / cells : NaN;
			this.t = cells ? heat / cells : NaN;
			for (const i of sink) {
				amount += g.drained[i];
				deliveredHeat += g.drainedT[i];
				g.drained[i] = g.drainedT[i] = 0;
			}
		} else {
			let n = 0, u = 0, cells = 0;
			for (const i of path) {
				if (g.type[i]) continue; // sources and sinks are pinned values, not readings
				n += g.n[i];
				u += g.U[i];
				cells++;
			}
			this.p = cells ? (R * u) / cells : NaN;
			this.t = n > 0 ? u / n : NaN;
			for (const i of sink) {
				amount += g.drained[i];
				deliveredHeat += g.drainedU[i];
				g.drained[i] = g.drainedU[i] = 0;
			}
		}
		if (dt <= 0) return;
		const k = 1 - Math.exp(-dt / SMOOTH);
		this.rate += (amount / dt - this.rate) * k;
		this.heat += (deliveredHeat / dt - this.heat) * k;
		this.arrival = this.rate > 1e-3 ? this.heat / this.rate : NaN;
	}

	/** Pressure or temperature cell by cell from source to sink. NaN where there is nothing to read. */
	profile(g, metric) {
		const { path } = this.route, out = new Float32Array(path.length), liquid = Boolean(g.liquid);
		path.forEach((i, k) => {
			const empty = !liquid && g.n[i] <= 0;
			out[k] = g.type[i] || empty ? NaN : metric === "p" ? (liquid ? g.p[i] : R * g.U[i]) : g.T[i];
		});
		return out;
	}
}
