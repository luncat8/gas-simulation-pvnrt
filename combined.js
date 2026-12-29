// owns: the combined air/water solver, shared maps, surface-pressure pockets, moving-surface gas coupling and heat exchange
// edit for: combined tick order, coupling rates and composite solver fields

const COMBINED_DEFAULTS = {
	...DEFAULTS,
	...WATER_DEFAULTS,
	surface: "fill",
	gravity: true,
	heatExchange: 2, // 1/s, relaxation rate between an air cell and its adjoining water surface
};

// A gas pocket's mean pressure deviation (kPa, from P0) becomes the water surface Dirichlet value,
// scaled by the water substep: B = dt * SURFACE_PRESSURE_GAIN * (P_pocket - P0). Hydrostatic balance
// therefore reads P_left - P_right = (GRAVITY * gForce / SURFACE_PRESSURE_GAIN) * (h_right - h_left)
// in cells, so at the U-tank preset (gForce 3) each extra cell of column difference holds ~2 kPa.
// The pocket mean, not the local cell pressure: the gas solver's gravity stratifies a tall pocket by
// more than a water column weighs in this gain, which dams the water front at the pocket floor and
// makes single surface cells flicker with gas waves. Gas weight at the interface is negligible next
// to water, so the load is the pocket pressure, as in a manometer.
const SURFACE_PRESSURE_GAIN = 15; // water potential per second per kPa

/** Runs water first, then conservatively displaces gas at the moving surface before the gas pressure solve. */
class CombinedSolver {
	combined = true;
	liquid = true;
	profile = "fill";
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

	constructor(N, par) {
		this.N = N;
		this.W = N + 2;
		par.surface = "fill";
		this.par = par;
		const f = () => new Float32Array(this.W * this.W);
		this.n = f();
		this.U = f();
		this.T = f();
		this.p = f();
		this.u = f();
		this.v = f();
		this.previousFill = f(); // effective water fill at the previous gas-coupling pass
		this.surfacePressure = f(); // per-cell gas surface pressure deviation for the water projection, potential/s
		this.gasPocket = new Int32Array(this.W * this.W); // dry-cell pocket labels for the surface pressure pass
		this.pocketHeat = new Float64Array(this.W * this.W + 2);
		this.pocketCells = new Int32Array(this.W * this.W + 2);
		this.pocketStack = new Int32Array(this.W * this.W);
		this.neighborCells = new Int32Array(4); // allocation-free neighbour scratch for interface transfers
		this.gas = new Gas(N, par);
		this.water = new Water(N, par);
		// fric/ground/held/roof are shared geometry; solid is NOT: each domain computes its own solid map
		// from its own type map (water.type vs gas.type), so sharing it would let one domain's stale
		// SOLID cells clobber the other's walls and let fluid leak through.
		for (const key of ["fric", "ground", "held", "roof"]) this.water[key] = this.gas[key];
		this.gas.reset(P0, T0);
		this.water.setSurfaceMode("fill");
		this.water.settle(T0);
		this.water.surfacePressure = this.surfacePressure;
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.markSolid();
		this.captureGasFill();
	}

	get type() {
		return this.water.type;
	}
	get solid() {
		// The combined scenes write walls to water.type (mirrored into gas.type), so the water's solid
		// map is the authoritative wall geometry. Each domain keeps its own solid array for its own
		// step; this getter exposes the shared wall view to the exchange and the composite display.
		return this.water.solid;
	}
	get fric() {
		return this.gas.fric;
	}
	get ground() {
		return this.gas.ground;
	}
	get held() {
		return this.gas.held;
	}
	get roof() {
		return this.gas.roof;
	}
	get wall() {
		return this.gas.wall;
	}
	get wet() {
		return this.water.wet;
	}
	get surfaces() {
		return this.water.surfaces;
	}
	get fillSurface() {
		return this.water.fillSurface;
	}
	get waterView() {
		return this.water.waterView;
	}
	get devices() {
		return this.gas.devices;
	}
	get fluid() {
		return this.water.fluid;
	}
	get time() {
		return this.water.time;
	}
	get sub() {
		return this.water.sub;
	}
	get dt() {
		return this.water.dt;
	}
	get phase() {
		return this.gas.phase;
	}
	get daylight() {
		return this.gas.daylight;
	}
	get balance() {
		return this.gas.balance;
	}
	get volume() {
		return this.water.volume;
	}
	get volume0() {
		return this.water.volume0;
	}
	get volumeIn() {
		return this.water.volumeIn;
	}
	get volumeOut() {
		return this.water.volumeOut;
	}
	get mass() {
		return this.water.mass;
	}
	get mass0() {
		return this.water.mass0;
	}
	get massIn() {
		return this.water.massIn;
	}
	get massOut() {
		return this.water.massOut;
	}
	get sourceCurrent() {
		return this.water.sourceCurrent;
	}
	get sinkCurrent() {
		return this.water.sinkCurrent;
	}
	get divMax() {
		return this.water.divMax;
	}

	setPar(par) {
		this.par = this.gas.par = this.water.par = par;
	}

	reset() {
		this.gas.reset(P0, T0);
		// water.reset clears the water's own type map too: type is not shared, so a stale wall or tap
		// from the previous scene would otherwise survive a scene switch and block the new placement.
		this.water.reset();
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.markSolid();
		this.captureGasFill();
	}

	settle(P = P0, T = T0) {
		this.gas.settle(P, T);
		this.water.settle(T);
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.markSolid();
		this.initializeGasSurface(P, T);
	}

	setSurfaceMode() {
		this.water.setSurfaceMode("fill");
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.captureGasFill();
	}

	markSolid() {
		// The gas boundary must be rebuilt from the new fill array, not from the previous scene's array.
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.water.markSolid();
		this.gas.markSolid();
		this.syncView();
	}

	/** Remember the effective fill after a scene edit, without mistaking the initial level for a flow. */
	captureGasFill() {
		const fill = this.water.fillSurface.fill, previous = this.previousFill;
		for (let i = 0; i < fill.length; i++) {
			const f = fill[i];
			previous[i] = f > FILL_EPS ? Math.min(1, Math.max(0, f)) : 0;
		}
	}

	/** Put the gas inventory on the current side of the interface. With P/T, also make a fresh uniform start. */
	initializeGasSurface(P = null, T = null) {
		const { gas, water, N, W } = this, fill = water.fillSurface.fill;
		gas.surfaceFill = fill;
		if (P !== null && T !== null) {
			gas.n.fill(P / (R * T));
			gas.U.fill(P / R);
			gas.T.fill(T);
			gas.p.fill(P);
		}
		// A wet cell has no gas in the combined display. In particular, do not leave a hidden reservoir
		// under the initial water level which later appears as water recedes.
		for (let i = 0; i < fill.length; i++) if (fill[i] > FILL_EPS) {
			gas.n[i] = gas.U[i] = gas.T[i] = gas.p[i] = 0;
		}
		// Faces next to a newly blocked cell must not retain a velocity from the other side of the surface.
		for (const a of [gas.u, gas.v, gas.u1, gas.v1, gas.fx, gas.fy, gas.gx, gas.gy, gas.out]) a.fill(0);
		let mass = 0;
		for (let y = 1; y <= N; y++)
			for (let i = y * W + 1, e = i + N; i < e; i++) mass += gas.n[i];
		gas.mass = gas.mass0 = mass;
		gas.massIn = gas.massOut = 0;
		this.captureGasFill();
		this.syncView();
	}

	step() {
		this.updateSurfacePressure(); // gas pressure from the previous tick is this tick's water boundary
		this.water.step(); // water.step already refreshes the water statistics
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.coupleGas();
		this.gas.step();
		this.exchangeHeat();
		this.syncView();
	}

	/**
	 * Feed each gas pocket's pressure into the water pressure solve as its surface Dirichlet value.
	 * Pockets are the connected dry cells (fill <= FILL_EPS, the gas boundary's own rule); a pocket's
	 * pressure is its mean R*U over its cells. A wet or thin cell inherits the value of the dry cell
	 * above it in its column, so every bulk cell bordering the surface sees the pocket over it.
	 * Uniform P0 gas gives zero, the standalone water gauge. Explicit (previous gas state), like the
	 * displacement coupling after the water step.
	 */
	updateSurfacePressure() {
		const { gas, water, W, N, surfacePressure, gasPocket, pocketHeat, pocketCells, pocketStack } = this;
		const fill = water.fillSurface.fill, solid = water.solid, U = gas.U;
		gasPocket.fill(0);
		let pockets = 0;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1; x <= N; x++, i++) {
				if (solid[i] || fill[i] > FILL_EPS || gasPocket[i]) continue;
				const id = ++pockets;
				let heat = 0, cells = 0, top = 0;
				gasPocket[i] = id;
				pocketStack[top++] = i;
				while (top > 0) {
					const c = pocketStack[--top], cx = c % W, cy = (c / W) | 0;
					heat += U[c];
					cells++;
					if (cx > 1 && !solid[c - 1] && fill[c - 1] <= FILL_EPS && !gasPocket[c - 1]) { gasPocket[c - 1] = id; pocketStack[top++] = c - 1; }
					if (cx < N && !solid[c + 1] && fill[c + 1] <= FILL_EPS && !gasPocket[c + 1]) { gasPocket[c + 1] = id; pocketStack[top++] = c + 1; }
					if (cy > 1 && !solid[c - W] && fill[c - W] <= FILL_EPS && !gasPocket[c - W]) { gasPocket[c - W] = id; pocketStack[top++] = c - W; }
					if (cy < N && !solid[c + W] && fill[c + W] <= FILL_EPS && !gasPocket[c + W]) { gasPocket[c + W] = id; pocketStack[top++] = c + W; }
				}
				pocketHeat[id] = heat;
				pocketCells[id] = cells;
			}
		for (let x = 1; x <= N; x++) {
			let dev = 0;
			for (let y = 1; y <= N; y++) {
				const i = y * W + x;
				if (solid[i]) { surfacePressure[i] = 0; dev = 0; continue; }
				if (fill[i] <= FILL_EPS) {
					const id = gasPocket[i];
					dev = SURFACE_PRESSURE_GAIN * (id && pocketCells[id] ? (R * pocketHeat[id]) / pocketCells[id] - P0 : 0);
				}
				surfacePressure[i] = dev;
			}
		}
	}

	/**
	 * Couple the moving water boundary to the gas inventory. A rising fill displaces the gas in the
	 * newly covered part of a cell into adjacent air; a receding fill lets air back in. Both moles and
	 * heat are transferred, so this is not a pressure source and cannot create gas or energy. The gas
	 * solver then equalizes the resulting pressure through its ordinary flux and velocity passes.
	 *
	 * The pressure feedback is the surface Dirichlet value in updateSurfacePressure (previous tick's
	 * pocket pressures); this pass only moves the inventory the moving boundary displaces. Cells
	 * below FILL_EPS are air in both solvers; larger wet cells remain a no-through gas boundary.
	 */
	coupleGas() {
		const { gas, water, W, N } = this, { n, U } = gas, solid = water.solid;
		const fill = water.fillSurface.fill, previous = this.previousFill, near = this.neighborCells;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				if (solid[i]) continue;
				const raw = fill[i], f = raw > FILL_EPS ? Math.min(1, Math.max(0, raw)) : 0;
				const oldVolume = 1 - previous[i], newVolume = 1 - f, change = oldVolume - newVolume;
				if (change === 0) continue;
				let count = 0;
				if (x > 1) near[count++] = i - 1;
				if (x < N) near[count++] = i + 1;
				if (y > 1) near[count++] = i - W;
				if (y < N) near[count++] = i + W;

				if (change > 0 && oldVolume > 0) {
					// Water gained volume: expel the corresponding fraction of this cell's gas.
					let receivers = 0;
					for (let k = 0; k < count; k++) {
						const j = near[k];
						if (!solid[j] && fill[j] <= FILL_EPS) receivers++;
					}
					if (!receivers) continue; // a trapped bubble keeps its gas until an air neighbour opens
					const fraction = Math.min(1, change / oldVolume), amount = n[i] * fraction, heat = U[i] * fraction;
					if (amount <= 0) continue;
					n[i] -= amount;
					U[i] -= heat;
					for (let k = 0; k < count; k++) {
						const j = near[k];
						if (solid[j] || fill[j] > FILL_EPS) continue;
						n[j] += amount / receivers;
						U[j] += heat / receivers;
					}
				} else if (change < 0 && newVolume > 0) {
					// Water lost volume: fill the newly available gas space from adjacent air. The
					// target is the neighbours' mean density times the new dry volume, so a cell
					// returning to dry does not create a second full reservoir of gas.
					let donors = 0, sumN = 0;
					for (let k = 0; k < count; k++) {
						const j = near[k];
						if (!solid[j] && fill[j] <= FILL_EPS && n[j] > 0) { donors++; sumN += n[j]; }
					}
					if (!donors || sumN <= 0) continue;
					if (n[i] <= 0) { n[i] = 0; U[i] = 0; }
					const target = (sumN / donors) * newVolume;
					let wanted = target - n[i];
					if (wanted <= 1e-12) continue;
					for (let k = 0; k < count && wanted > 1e-12; k++) {
						const j = near[k];
						if (solid[j] || fill[j] > FILL_EPS || n[j] <= 0) continue;
						const share = Math.min(n[j], (wanted * n[j]) / sumN);
						if (share <= 0) continue;
						const heat = Math.min(U[j], share * (U[j] / n[j]));
						n[j] -= share;
						U[j] -= heat;
						n[i] += share;
						U[i] += heat;
						wanted -= share;
					}
				}
			}
		this.captureGasFill();
	}

	/** Pair each wet surface cell with a dry neighbour. The heat capacities make the exchange conservative. */
	exchangeHeat() {
		const { gas, water, W, N, solid } = this;
		const { fill } = water.fillSurface;
		const rate = Math.min(1, Math.max(0, this.par.heatExchange ?? 2) * TICK);
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const f = fill[i];
				if (solid[i] || f <= FILL_EPS) continue;
				let air = y > 1 && !solid[i - W] && fill[i - W] <= FILL_EPS ? i - W : 0;
				if (!air && x > 1 && !solid[i - 1] && fill[i - 1] <= FILL_EPS) air = i - 1;
				if (!air && x < N && !solid[i + 1] && fill[i + 1] <= FILL_EPS) air = i + 1;
				if (!air || gas.n[air] <= 0) continue;
			const ca = gas.n[air], cw = f;
			let heat = rate * ((ca * cw) / (ca + cw)) * (gas.T[air] - water.T[i]);
			// Cap the heat so the gas never cools below T_MIN; whatever is left over stays in the gas,
			// so the exchange stays conservative (no heat created or destroyed) while staying physical.
			const floor = ca * T_MIN;
			if (gas.U[air] - heat < floor) heat = gas.U[air] - floor;
			gas.U[air] -= heat;
			gas.T[air] = gas.U[air] / ca;
			gas.p[air] = R * gas.U[air];
			water.T[i] += heat / cw;
				if (gas.T[air] > gas.hottest) gas.hottest = gas.T[air];
				if (gas.T[air] < gas.tMin) gas.tMin = gas.T[air];
				if (gas.T[air] > gas.tMax) gas.tMax = gas.T[air];
			}
	}

	/** One display/state view for the shared run, probe, history, particles and field painters. */
	syncView() {
		const { gas, water, solid, wet, n, U, T, p, u, v, ground } = this;
		const fill = water.fillSurface.fill;
		let pLo = Infinity, pHi = -Infinity, tLo = Infinity, tHi = -Infinity, gLo = Infinity, gHi = -Infinity;
		let sumP = 0, sumP2 = 0, sumT = 0, count = 0, speed = 0;
		for (let i = 0; i < solid.length; i++) {
			const isWater = wet[i] !== 0 && !solid[i];
			n[i] = isWater ? 1 : gas.n[i];
			U[i] = isWater ? water.T[i] : gas.U[i];
			T[i] = isWater ? water.T[i] : gas.T[i];
			p[i] = isWater ? water.p[i] : R * gas.U[i];
			u[i] = isWater ? water.u[i] : gas.u[i];
			v[i] = isWater ? water.v[i] : gas.v[i];
			if (solid[i]) continue;
			if (isWater || gas.n[i] > OCCUPIED) {
				const pv = p[i], tv = T[i];
				pLo = Math.min(pLo, pv); pHi = Math.max(pHi, pv);
				tLo = Math.min(tLo, tv); tHi = Math.max(tHi, tv);
				sumP += pv; sumP2 += pv * pv; sumT += tv; count++;
				speed = Math.max(speed, Math.abs(u[i]), Math.abs(v[i]));
			}
			gLo = Math.min(gLo, ground[i]);
			gHi = Math.max(gHi, ground[i]);
		}
		this.pMin = count ? pLo : 0;
		this.pMax = count ? pHi : 0;
		this.pMean = count ? sumP / count : 0;
		this.pDev = count ? Math.sqrt(Math.max(0, sumP2 / count - this.pMean * this.pMean)) : 0;
		this.tMin = count ? tLo : T0;
		this.tMax = count ? tHi : T0;
		this.tMean = count ? sumT / count : T0;
		this.gMin = gHi === -Infinity ? T0 : gLo;
		this.gMax = gHi === -Infinity ? T0 : gHi;
		this.sMax = speed;
	}

	clearCells() {
		this.gas.clearCells();
		this.water.clearCells();
		this.markSolid();
	}

	prepareDepletion() {
		this.water.prepareDepletion();
	}

	statistics() {
		this.water.statistics();
		this.syncView();
	}

	measureGround() {
		this.water.measureGround();
		this.gas.measureGround();
	}

	holdBrush(x, y, t, on) {
		this.gas.holdBrush(x, y, t, on);
		this.water.measureGround();
	}

	heatBrush(x, y, dT) {
		this.gas.heatBrush(x, y, dT);
		this.water.heatBrush(x, y, dT);
		this.markSolid();
	}

	mapBrush(map, x, y, amount, floor) {
		this.gas.mapBrush(map, x, y, amount, floor);
	}

	cover(x0, y0, x1, y1, on) {
		this.gas.cover(x0, y0, x1, y1, on);
	}

	submerged(i) {
		return this.water.submerged(i);
	}

	setLevel(cell, row) {
		this.water.setLevel(cell, row);
		this.markSolid();
		this.initializeGasSurface();
	}
}
