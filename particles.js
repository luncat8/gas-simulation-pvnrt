// owns: massless tracer particles carried by the gas
// edit for: tracer count, integration, drawing

const COUNT = 1000;
const FROM_SOURCES = 300; // the first ones start at a source, to show where the injected gas goes
const STREAK = 0.1; // s of travel shown behind each particle on the 64 grid
const MAX_STREAK = 4; // cells on the 64 grid: longest tail shown, however fast the gas moves
const HOP = 0.6; // cells a particle may move per integration step

/** Massless tracers carried by the gas. They read the velocity field and never affect it. */
class Particles {
	x = new Float32Array(COUNT);
	y = new Float32Array(COUNT);
	injected = new Uint8Array(COUNT); // 1 = started at a source
	life = new Float32Array(COUNT);
	wait = new Float32Array(COUNT); // s before first appearing
	tail = new Float32Array(COUNT * 2);
	vel = new Float32Array(2);

	constructor(random = Math.random) {
		this.random = random;
		this.reset();
	}

	reset() {
		this.life.fill(0);
		this.injected.fill(0);
		// Spread the first departures, so the source tracers do not leave as one clump.
		for (let k = 0; k < COUNT; k++) this.wait[k] = k < FROM_SOURCES ? this.random() * 3 : 0;
	}

	/** Move every tracer by dt. `sources` are the cell indices of the source cells. */
	step(g, dt, sources) {
		const { x, y, life, wait, tail, vel } = this, { N, W, type, solid, wet } = g;
		const edge = N - 0.001, streak = (STREAK * N) / 64, maxTail = (MAX_STREAK * N) / 64, maxTail2 = maxTail * maxTail;
		for (let k = 0; k < COUNT; k++) {
			if (wait[k] > 0) {
				wait[k] -= dt;
				continue;
			}
			life[k] -= dt;
			if (life[k] <= 0) this.spawn(g, k, sources);

			let X = x[k], Y = y[k];
			this.velocity(g, X, Y);
			const steps = Math.min(4, Math.max(1, Math.ceil((Math.sqrt(vel[0] * vel[0] + vel[1] * vel[1]) * dt) / HOP)));
			const h = dt / steps;
			for (let s = 0; s < steps; s++) {
				if (s) this.velocity(g, X, Y);
				this.velocity(g, X + 0.5 * h * vel[0], Y + 0.5 * h * vel[1]); // midpoint
				X = Math.max(0, Math.min(edge, X + h * vel[0]));
				Y = Math.max(0, Math.min(edge, Y + h * vel[1]));
			}
			x[k] = X;
			y[k] = Y;
			let tx = vel[0] * streak, ty = vel[1] * streak;
			const len2 = tx * tx + ty * ty;
			if (len2 > maxTail2) {
				const scale = maxTail / Math.sqrt(len2);
				tx *= scale;
				ty *= scale;
			}
			tail[2 * k] = X - tx - 0.01; // never zero length, so still gas shows a dot
			tail[2 * k + 1] = Y - ty;
			const i = ((Y | 0) + 1) * W + (X | 0) + 1;
			if (type[i] === SINK || solid[i] || (wet && !wet[i] && !g.combined)) life[k] = 0; // swallowed, born in a wall, or above the water level
		}
	}

	outFlux(g, i) {
		const { u, v, W } = g, density = g.liquid ? 1 : g.n[i];
		return density * (Math.max(0, u[i]) + Math.max(0, -u[i - 1]) + Math.max(0, v[i]) + Math.max(0, -v[i - W]));
	}

	/** A source cell, picked in proportion to the gas leaving it, so tracer density follows the flow. */
	source(g, sources) {
		let total = 0;
		for (let k = 0; k < sources.length; k++) total += this.outFlux(g, sources[k]);
		let pick = this.random() * total;
		for (let k = 0; k < sources.length; k++) {
			pick -= this.outFlux(g, sources[k]);
			if (pick < 0) return sources[k];
		}
		return sources[(this.random() * sources.length) | 0]; // nothing flows yet
	}

	spawn(g, k, sources) {
		const { N, W } = g, rnd = this.random;
		if (k < FROM_SOURCES && sources.length) {
			const i = this.source(g, sources);
			this.x[k] = (i % W) - 1 + rnd();
			this.y[k] = ((i / W) | 0) - 1 + rnd();
			this.life[k] = ((6 + 8 * rnd()) * N) / 64; // long enough to get somewhere
			this.injected[k] = 1;
		} else {
			this.x[k] = rnd() * (N - 0.001);
			this.y[k] = rnd() * (N - 0.001);
			this.life[k] = 0.5 + rnd() * 2.5;
			this.injected[k] = 0;
		}
	}

	/** Bilinear velocity at X, Y (cell units) into this.vel. Positions outside are clamped. */
	velocity(g, X, Y) {
		const { N, W, u, v } = g, edge = N - 0.001;
		X = X < 0 ? 0 : X > edge ? edge : X;
		Y = Y < 0 ? 0 : Y > edge ? edge : Y;
		// u sits on right faces: whole numbers in x, cell centres in y. v is the other way round.
		let i = ((Y + 0.5) | 0) * W + (X | 0), a = X % 1, b = (Y + 0.5) % 1;
		this.vel[0] = (u[i] * (1 - a) + u[i + 1] * a) * (1 - b) + (u[i + W] * (1 - a) + u[i + W + 1] * a) * b;
		i = (Y | 0) * W + ((X + 0.5) | 0);
		a = (X + 0.5) % 1;
		b = Y % 1;
		this.vel[1] = (v[i] * (1 - a) + v[i + 1] * a) * (1 - b) + (v[i + W] * (1 - a) + v[i + W + 1] * a) * b;
	}

	/** scale = canvas pixels per cell. Tracers from a source are bright, the others faint. */
	draw(ctx, scale, dpr) {
		const { x, y, life, wait, tail, injected } = this;
		ctx.lineCap = "round";

		ctx.beginPath();
		for (let k = 0; k < COUNT; k++) {
			if (wait[k] > 0 || life[k] <= 0 || injected[k]) continue;
			ctx.moveTo(tail[2 * k] * scale, tail[2 * k + 1] * scale);
			ctx.lineTo(x[k] * scale, y[k] * scale);
		}
		ctx.lineWidth = 1.1 * dpr;
		ctx.strokeStyle = "rgb(255 255 255 / 0.45)";
		ctx.stroke();

		ctx.beginPath();
		for (let k = 0; k < COUNT; k++) {
			if (wait[k] > 0 || life[k] <= 0 || !injected[k]) continue;
			ctx.moveTo(tail[2 * k] * scale, tail[2 * k + 1] * scale);
			ctx.lineTo(x[k] * scale, y[k] * scale);
		}
		ctx.lineWidth = 3 * dpr;
		ctx.strokeStyle = "rgb(0 0 0 / 0.55)";
		ctx.stroke();
		ctx.lineWidth = 1.5 * dpr;
		ctx.strokeStyle = "#fff";
		ctx.stroke();
	}
}
