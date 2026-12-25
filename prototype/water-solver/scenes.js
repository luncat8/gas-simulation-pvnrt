// owns: water defaults, seeded noise and the noise/flat/maze scenes
// edit for: scene parameters, maps and route fixtures

const DEFAULTS = {
	momentum: true,
	depletion: 0.01,
	sinkSource: 8,
	srcT: 300,
	fricOn: true,
	fricRate: 1,
	soak: 0.2,
	conduct: 0.1,
	viscosity: 0.05,
	sky: false,
};

const FRICTION_NOISE = { amp: 5, bias: 2 };
const GROUND_NOISE = { amp: 100, bias: T0 };

function mulberry32(seed) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Keep this generator identical to scenes.js: friction and ground are shared GUI maps. */
/** Scaled to floor .. bias + amp; the floor defaults to bias - amp. */
function noise(map, N, seed, amp, bias, floor = bias - amp) {
	const W = N + 2, rnd = mulberry32(seed);
	const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);
	map.fill(0);
	for (let octave = 0, freq = 4, a = 1; octave < 3; octave++, freq *= 2, a /= 2) {
		const G = freq + 1, gx = new Float32Array(G * G), gy = new Float32Array(G * G);
		for (let i = 0; i < G * G; i++) {
			const t = rnd() * Math.PI * 2;
			gx[i] = Math.cos(t);
			gy[i] = Math.sin(t);
		}
		for (let y = 1; y <= N; y++)
			for (let x = 1; x <= N; x++) {
				const X = ((x - 0.5) / N) * freq, Y = ((y - 0.5) / N) * freq;
				const k = (Y | 0) * G + (X | 0), p = X % 1, q = Y % 1, s = ease(p);
				const top = (1 - s) * (gx[k] * p + gy[k] * q) + s * (gx[k + 1] * (p - 1) + gy[k + 1] * q);
				const b = k + G;
				const bottom = (1 - s) * (gx[b] * p + gy[b] * (q - 1)) + s * (gx[b + 1] * (p - 1) + gy[b + 1] * (q - 1));
				map[y * W + x] += a * (top + (bottom - top) * ease(q));
			}
	}
	let lo = Infinity, hi = -Infinity;
	for (let y = 1; y <= N; y++)
		for (let i = y * W + 1; i <= y * W + N; i++) {
			lo = Math.min(lo, map[i]);
			hi = Math.max(hi, map[i]);
		}
	for (let i = 0; i < map.length; i++) map[i] = floor + ((map[i] - lo) / (hi - lo)) * (bias + amp - floor);
}

function block(g, x, y, size, type) {
	const s = (size * g.N) / 64, cells = [];
	const x0 = Math.round(x * g.N - s / 2), y0 = Math.round(y * g.N - s / 2);
	for (let cy = y0; cy < y0 + s; cy++)
		for (let cx = x0; cx < x0 + s; cx++) cells.push((cy + 1) * g.W + cx + 1);
	for (const i of cells) g.type[i] = type;
	return Int32Array.from(cells);
}

function routeCells(g, points) {
	const cells = [];
	for (let k = 1; k < points.length; k++) {
		const [ax, ay] = points[k - 1], [bx, by] = points[k], steps = Math.ceil(Math.hypot(bx - ax, by - ay));
		for (let j = k === 1 ? 0 : 1; j <= steps; j++) {
			const t = j / steps, x = Math.floor(ax + (bx - ax) * t), y = Math.floor(ay + (by - ay) * t);
			cells.push((Math.min(g.N - 1, y) + 1) * g.W + Math.min(g.N - 1, x) + 1);
		}
	}
	return Int32Array.from(cells);
}

const ROOMS = 8;
const MAZE_ROWS = 7;
const MAZE_WALL = 4000;
const MAZE_GROUND = 100;
const MAZE_SOAK = 0.06;
const LANE_FRICTION = 35;

function maze(g, seed) {
	const { N, W, fric } = g, rnd = mulberry32(seed);
	const pitch = N / ROOMS, half = pitch / 8;
	const open = (x0, y0, x1, y1, friction = 0) => {
		for (let y = y0; y < y1; y++) fric.fill(friction, (y + 1) * W + x0 + 1, (y + 1) * W + x1 + 1);
	};
	const left = (x) => (x ? x * pitch + half : 0);
	const right = (x) => (x < ROOMS - 1 ? (x + 1) * pitch - half : N);
	const top = (y) => (y ? y * pitch + half : 0);
	const bottom = (y) => (y + 1) * pitch - half;
	const centre = (c) => {
		const x = c % ROOMS, y = (c / ROOMS) | 0;
		return [(left(x) + right(x)) / 2, (top(y) + bottom(y)) / 2];
	};
	const goal = ROOMS * MAZE_ROWS - 1;
	let way = [];
	fric.fill(MAZE_WALL);
	const seen = new Uint8Array(ROOMS * MAZE_ROWS), stack = [0];
	seen[0] = 1;
	open(left(0), top(0), right(0), bottom(0));
	while (stack.length) {
		const c = stack[stack.length - 1], x = c % ROOMS, y = (c / ROOMS) | 0, options = [];
		if (x > 0 && !seen[c - 1]) options.push(c - 1);
		if (x < ROOMS - 1 && !seen[c + 1]) options.push(c + 1);
		if (y > 0 && !seen[c - ROOMS]) options.push(c - ROOMS);
		if (y < MAZE_ROWS - 1 && !seen[c + ROOMS]) options.push(c + ROOMS);
		if (!options.length) {
			stack.pop();
			continue;
		}
		const next = options[(rnd() * options.length) | 0], nx = next % ROOMS, ny = (next / ROOMS) | 0;
		open(left(Math.min(x, nx)), top(Math.min(y, ny)), right(Math.max(x, nx)), bottom(Math.max(y, ny)));
		seen[next] = 1;
		stack.push(next);
		if (next === goal) way = stack.slice();
	}
	const laneTop = MAZE_ROWS * pitch + half, laneY = (laneTop + N) / 2;
	open(0, laneTop, N, N, (LANE_FRICTION * 64) / N);
	return { way: way.map(centre), lane: [[centre(0)[0], laneY], [centre(goal)[0], laneY]] };
}

const SCENES = {
	noise: {
		label: "Noise maps",
		build(g) {
			const scale = 64 / g.N;
			noise(g.fric, g.N, 35, FRICTION_NOISE.amp, FRICTION_NOISE.bias);
			noise(g.ground, g.N, 21, GROUND_NOISE.amp, GROUND_NOISE.bias);
			g.held.fill(1);
			block(g, 0.23, 0.31, 1, SOURCE);
			block(g, 0.75, 0.68, 1, SOURCE);
			block(g, 0.8, 0.2, 1, SINK);
			// Ambient drain scales with the cell count, so keep the flow speed of the 64 grid.
			return { par: { depletion: 0.004 * scale }, pin: [0.5, 0.5] };
		},
	},
	flat: {
		label: "Flat",
		build(g) {
			const scale = 64 / g.N;
			block(g, 0.3, 0.5, 2, SOURCE);
			block(g, 0.75, 0.5, 2, SINK);
			return { par: { depletion: 0.002 * scale }, pin: [0.5, 0.375] };
		},
	},
	maze: {
		label: "Maze",
		build(g) {
			const scale = 64 / g.N;
			const { way, lane } = maze(g, 6);
			g.ground.fill(MAZE_GROUND);
			g.held.fill(1);
			const routes = [["Maze", way], ["Direct lane", lane]].map(([name, points]) => {
				const [[ax, ay], [bx, by]] = [points[0], points[points.length - 1]];
				const source = block(g, ax / g.N, ay / g.N, 2, SOURCE), sink = block(g, bx / g.N, by / g.N, 2, SINK);
				return { name, source, sink, path: routeCells(g, points) };
			});
			return { par: { depletion: 0.003 * scale, soak: MAZE_SOAK * scale, srcT: 500 }, routes };
		},
	},
};

function loadScene(g, id, scenes = SCENES) {
	g.reset();
	g.par = { ...DEFAULTS, momentum: g.par.momentum };
	const setup = scenes[id].build(g);
	Object.assign(g.par, setup.par);
	g.markSolid();
	g.measureGround();
	return setup;
}
