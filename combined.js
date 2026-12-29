// owns: the combined air/water solver, shared maps, surface no-slip boundary and heat exchange
// edit for: combined tick order, coupling rate and composite solver fields

const COMBINED_DEFAULTS = {
	...DEFAULTS,
	...WATER_DEFAULTS,
	surface: "fill",
	gravity: true,
	heatExchange: 2, // 1/s, relaxation rate between an air cell and its adjoining water surface
};

/** Runs water first so gas reads the new free surface. Pressure remains decoupled in this version. */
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
		this.gas = new Gas(N, par);
		this.water = new Water(N, par);
		for (const key of ["fric", "ground", "held", "roof", "solid"]) this.water[key] = this.gas[key];
		this.gas.reset(P0, T0);
		this.water.setSurfaceMode("fill");
		this.water.settle(T0);
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.markSolid();
	}

	get type() {
		return this.water.type;
	}
	get solid() {
		return this.gas.solid;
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
		this.water.resetSurface();
		this.water.settle(T0);
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.markSolid();
	}

	settle(P = P0, T = T0) {
		this.gas.settle(P, T);
		this.water.settle(T);
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.markSolid();
	}

	setSurfaceMode() {
		this.water.setSurfaceMode("fill");
		this.gas.surfaceFill = this.water.fillSurface.fill;
	}

	markSolid() {
		this.water.markSolid();
		this.gas.markSolid();
		this.gas.surfaceFill = this.water.fillSurface.fill;
		this.syncView();
	}

	step() {
		this.water.step();
		this.gas.step();
		this.exchangeHeat();
		this.water.statistics();
		this.syncView();
	}

	/** Pair each wet surface cell with a dry neighbour. The heat capacities make the exchange conservative. */
	exchangeHeat() {
		const { gas, water, W, N, solid } = this;
		const { fill } = water.fillSurface;
		const rate = Math.min(1, Math.max(0, this.par.heatExchange ?? 2) * TICK);
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * W + 1, e = i + N; i < e; i++, x++) {
				const f = fill[i];
				if (solid[i] || f <= 0) continue;
				let air = y > 1 && !solid[i - W] && fill[i - W] <= 0 ? i - W : 0;
				if (!air && x > 1 && !solid[i - 1] && fill[i - 1] <= 0) air = i - 1;
				if (!air && x < N && !solid[i + 1] && fill[i + 1] <= 0) air = i + 1;
				if (!air || gas.n[air] <= 0) continue;
				const ca = gas.n[air], cw = f;
				const heat = (rate * ((ca * cw) / (ca + cw)) * (gas.T[air] - water.T[i]));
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
	}
}
