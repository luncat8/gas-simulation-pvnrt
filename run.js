// owns: current simulation run, settings, pin, tick, readings, colour ranges, events
// edit for: run state, history recording, range updates, event names

const SPEEDS = [1, 2, 4];
const DAY_SWING = 0.35; // of the sun power: a little more than the ground moves to either side of its balance
const HISTORY = { mean: 0, min: 1, max: 2, pin: 3, route: 4, per: 6 };

class Run {
	paused = false;
	speed = 1;
	tracers = "active";
	pin = null;
	pinning = false;
	routes = [];
	fricPeak = 0;
	hold = 400; // K, what the ground brush sets
	fricFloor = FRICTION_NOISE.bias - FRICTION_NOISE.amp; // 1/s, lowest value a generated friction map reaches
	stepMs = 0;
	seed = 100;
	scene = null;
	setup = null; // what the scene returned
	userPar = {}; // explicit settings, separate from scene presets
	actors = null; // what is built and moves in the gas: load(setup), restart(), step(dt)
	marks = null;
	listeners = { load: new Set(), change: new Set(), hud: new Set(), mode: new Set() };

	constructor(modes, mode) {
		this.modes = modes;
		this.mode = mode;
		const m = modes[mode];
		this.Solver = m.Solver;
		this.scenes = m.scenes;
		this.defaults = m.defaults;
		this.loadScene = m.load;
		this.gas = new m.Solver(64, { ...m.defaults });
		this.history = new RunHistory(2 * HISTORY.per);
		this.particles = new Particles();
		this.clock = new Clock();
		this.sample = new Float32Array(2 * HISTORY.per);
		this.ranges = {
			pressure: new ColorRange(),
			temperature: new ColorRange(),
			speed: new ColorRange(),
			direction: new ColorRange(),
			friction: new ColorRange(),
			ground: new ColorRange(),
		};
		this.load(m.first, 64);
	}

	/** Switch solver. Explicit user settings carry over; the target scene reapplies its own presets. */
	setMode(mode) {
		if (mode === this.mode || !this.modes[mode]) return;
		const N = this.gas.N;
		this.mode = mode;
		const m = this.modes[mode];
		this.Solver = m.Solver;
		this.scenes = m.scenes;
		this.defaults = m.defaults;
		this.loadScene = m.load;
		this.gas = new m.Solver(N, { ...m.defaults });
		this.load(m.scenes[this.scene] ? this.scene : m.first, N);
		this.emit("mode");
	}

	on(event, fn) {
		this.listeners[event].add(fn);
		return () => void this.listeners[event].delete(fn);
	}

	emit(event) {
		for (const fn of this.listeners[event]) fn();
	}

	/** (Re)build a scene. The pinned cell stays unless the scene changes. */
	load(scene, N) {
		const profile = this.mode === "liquid" || this.mode === "combined" ? this.scenes[scene].profile || "full" : null;
		const profileChanged = profile !== null && this.gas.profile !== profile;
		if (this.gas.N !== N || profileChanged) this.gas = new this.Solver(N, { ...this.defaults });
		this.pinning = false;
		const setup = (this.setup = this.loadScene(this.gas, scene, this.scenes, this.userPar));
		if (this.actors) this.actors.load(setup);
		this.gas.markSolid();
		if (this.scene !== scene) this.pin = setup.pin ? { x: setup.pin[0], y: setup.pin[1] } : null;
		this.scene = scene;
		this.routes = (setup.routes ?? []).map((r) => new RouteMeter(r));
		this.begin();
		this.emit("load");
		this.emit("change");
	}

	/** Start the scene again. One with a `start` is built by the player: its building, maps and settings stay. */
	restart() {
		const { start } = this.setup;
		if (!start) return this.load(this.scene, this.gas.N);
		this.gas.settle(start.P, start.T);
		if (this.actors) this.actors.restart();
		this.begin();
		this.emit("change");
	}

	begin() {
		this.clock.reset();
		this.particles.reset();
		this.remark();
		this.measureMaps();
		this.updateRanges(Infinity);
		this.history.clear();
		this.record();
	}

	act(actors) {
		this.actors = actors;
		actors.load(this.setup);
		this.remark();
	}

	set(patch) {
		Object.assign(this.gas.par, patch);
		Object.assign(this.userPar, patch);
		const solidChanged = "fricOn" in patch || "fricRate" in patch;
		if (solidChanged) this.gas.markSolid();
		if (this.gas.liquid && ("depletion" in patch || "sinkSource" in patch || solidChanged)) this.gas.prepareDepletion();
		this.emit("change");
	}

	setPaused(paused) {
		this.paused = paused;
		this.clock.reset();
		this.emit("change");
	}

	setSpeed(speed) {
		this.speed = speed;
		this.clock.reset();
		this.emit("change");
	}

	setTracers(mode) {
		this.tracers = mode;
		this.particles.reset();
		this.emit("change");
	}

	setFriction(kind) {
		const { fric, N } = this.gas;
		if (kind === "flat") fric.fill(0);
		else noise(fric, N, this.seed++, FRICTION_NOISE.amp, FRICTION_NOISE.bias, this.fricFloor);
		this.gas.markSolid();
		this.measureMaps();
	}

	/** Noise holds all ground at patches of heat and cold, release lets all of it go. */
	setGround(kind) {
		const { ground, held, type, N } = this.gas, on = kind === "noise";
		if (on) noise(ground, N, this.seed++, GROUND_NOISE.amp, GROUND_NOISE.bias);
		for (let i = 0; i < held.length; i++) held[i] = on && type[i] !== AIR ? 1 : 0;
		this.gas.measureGround();
		this.remark();
	}

	/** Hold the ground under the brush at the chosen temperature, or let it go. */
	holdBrush(x, y, on) {
		this.gas.holdBrush(x, y, this.hold, on);
		this.gas.measureGround();
		this.remark();
	}

	/** Applies to the next generated friction map; 0 makes it positive only. */
	setFricFloor(floor) {
		this.fricFloor = floor;
		this.emit("change");
	}

	setHold(t) {
		this.hold = t;
		this.emit("change");
	}

	clearCells() {
		this.gas.clearCells();
		this.remark();
	}

	/** Roof over the rectangle between two points in cell units, or take it away. */
	cover(x0, y0, x1, y1, on) {
		this.gas.cover(x0, y0, x1, y1, on);
		this.remark();
	}

	clearRoofs() {
		this.gas.roof.fill(0);
		this.remark();
	}

	setPinning(on) {
		this.pinning = on;
		this.emit("change");
	}

	/** Pin the cell at x, y (cell units), or unpin it if it is pinned already. */
	togglePin(x, y) {
		const N = this.gas.N, cx = Math.floor(x), cy = Math.floor(y);
		const same = this.pin && Math.floor(this.pin.x * N) === cx && Math.floor(this.pin.y * N) === cy;
		this.pin = same ? null : { x: (cx + 0.5) / N, y: (cy + 0.5) / N };
		this.pinning = false;
		this.history.erase(HISTORY.pin);
		this.history.erase(HISTORY.per + HISTORY.pin);
		this.emit("change");
	}

	/** Array index of the pinned cell. */
	pinCell() {
		if (!this.pin) return null;
		const { N, W } = this.gas;
		const x = Math.min(N - 1, Math.floor(this.pin.x * N)), y = Math.min(N - 1, Math.floor(this.pin.y * N));
		return (y + 1) * W + x + 1;
	}

	/** One solver tick. Also what the Step button does while paused. */
	tick() {
		const g = this.gas, before = g.time, start = performance.now();
		if (this.actors) this.actors.step(TICK);
		g.step();
		this.stepMs += performance.now() - start;
		const dt = g.time - before;
		if (this.tracers !== "off") this.particles.step(g, dt, this.marks.sources);
		for (let k = 0; k < this.routes.length; k++) this.routes[k].sample(g, dt);
		this.record();
	}

	/** One history sample of the current state. */
	record() {
		const g = this.gas, s = this.sample, T = HISTORY.per, pin = this.pinCell();
		s.fill(NaN);
		s[HISTORY.mean] = g.pMean;
		s[HISTORY.min] = g.pMin;
		s[HISTORY.max] = g.pMax;
		s[T + HISTORY.mean] = g.tMean;
		s[T + HISTORY.min] = g.tMin;
		s[T + HISTORY.max] = g.tMax;
		if (pin !== null) {
			s[HISTORY.pin] = g.liquid ? g.p[pin] : R * g.U[pin];
			if (g.liquid || g.n[pin] > 0) s[T + HISTORY.pin] = g.T[pin];
		}
		for (let k = 0; k < this.routes.length; k++) {
			s[HISTORY.route + k] = this.routes[k].p;
			s[T + HISTORY.route + k] = this.routes[k].t;
		}
		this.history.push(g.time, s);
	}

	remark() {
		if (this.gas.liquid) this.gas.prepareDepletion();
		this.marks = markers(this.gas);
	}

	updateRanges(dt) {
		const g = this.gas, r = this.ranges, { par } = g;
		const spread = 3 * g.pDev;
		r.pressure.follow(Math.max(g.pMin, g.pMean - spread), Math.min(g.pMax, g.pMean + spread), 0.04 * Math.abs(g.pMean) + 0.01, dt);
		r.speed.follow(0, g.sMax, 0.5, dt);
		r.direction.follow(0, g.sMax, 0.5, dt);
		const f = Math.max(0.1, this.fricPeak * par.fricRate);
		r.friction.follow(-f, f, 0, dt);
		if (par.sky) this.dayRanges(dt);
		else {
			r.temperature.follow(g.tMin, g.tMax, 20, dt);
			const d = Math.max(5, g.gMax - T0, T0 - g.gMin);
			r.ground.follow(T0 - d, T0 + d, 0, dt);
		}
	}

	/** With day and night on, ranges hold the whole day: following it, they would make steady rooms change colour. */
	dayRanges(dt) {
		const g = this.gas, r = this.ranges, { balance } = g;
		const swing = DAY_SWING * g.par.sun, d = Math.max(5, swing, g.gMax - balance, balance - g.gMin);
		r.temperature.follow(Math.min(g.tMin, balance - swing), Math.max(g.tMax, balance + swing), 20, dt);
		r.ground.follow(balance - d, balance + d, 0, dt);
	}

	measureMaps() {
		let fp = 0;
		const { fric } = this.gas;
		for (let i = 0; i < fric.length; i++) {
			const af = Math.abs(fric[i]);
			if (af > fp) fp = af;
		}
		this.fricPeak = fp;
		// A fresh friction stroke can turn a cell into a wall, and objects may not sit inside one.
		this.gas.markSolid();
	}
}
