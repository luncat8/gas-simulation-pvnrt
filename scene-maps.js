// owns: seeded noise, shared map and scene-parameter helpers, and the maze generator used by scene builders
// edit for: noise parameters, map helpers, scene parameter state and the maze

const FRICTION_NOISE = { amp: 5, bias: 2 }; // 1/s, so roughly a third of the map accelerates
const GROUND_NOISE = { amp: 100, bias: T0 }; // K

const SCENE_PARAMETER_STATES = new WeakMap();

/** Explicit settings for a scene load, without carrying the previous scene's presets forward. */
function sceneUserParameters(g, defaults, userPar, exclude = []) {
	const previous = SCENE_PARAMETER_STATES.get(g);
	let explicit;
	if (userPar != null) explicit = { ...userPar };
	else if (!previous) explicit = { ...g.par }; // constructor settings are explicit on the first load
	else {
		explicit = { ...previous.userPar };
		// Direct loader callers may edit g.par between loads; retain those edits as user settings.
		for (const key in defaults) {
			if (exclude.includes(key)) continue;
			if (!(key in g.par)) delete explicit[key];
			else if (g.par[key] !== previous.effective[key]) explicit[key] = g.par[key];
		}
	}
	const result = {};
	for (const key in explicit) if (key in defaults && !exclude.includes(key)) result[key] = explicit[key];
	return result;
}

/** Remember explicit settings separately from the effective parameters, including scene presets. */
function rememberSceneParameters(g, explicit, defaults, exclude = []) {
	const effective = {};
	for (const key in defaults) if (!exclude.includes(key)) effective[key] = g.par[key];
	SCENE_PARAMETER_STATES.set(g, { userPar: { ...explicit }, effective });
}

/** Seeded generator: same seed, same map. */
function mulberry32(seed) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Smooth 2D gradient noise, scaled to exactly floor .. bias + amp; the floor defaults to bias - amp. */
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

/** Square of source or sink cells centred on x, y (0..1). size is in cells of the 64 grid. */
function block(g, x, y, size, type) {
	const s = (size * g.N) / 64, cells = [];
	const x0 = Math.round(x * g.N - s / 2), y0 = Math.round(y * g.N - s / 2);
	for (let cy = y0; cy < y0 + s; cy++)
		for (let cx = x0; cx < x0 + s; cx++) cells.push((cy + 1) * g.W + cx + 1);
	for (const i of cells) g.type[i] = type;
	return Int32Array.from(cells);
}

/** Visit the cells between two cells, side by side, so that a line of walls has no gap at its corners. */
function trace(x0, y0, x1, y1, visit) {
	const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
	let x = x0, y = y0;
	visit(x, y);
	for (let i = 0, j = 0; i < w || j < h; ) {
		if ((i + 0.5) * h < (j + 0.5) * w) {
			x += sx;
			i++;
		} else {
			y += sy;
			j++;
		}
		visit(x, y);
	}
}

/** Cells along a polyline given in cell units, about one cell apart. */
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

const ROOMS = 8; // rooms across the box
const MAZE_ROWS = 7; // the maze takes the top seven eighths, the direct lane the last one
const MAZE_WALL = 4000; // 1/s, solid (see WALL)
const MAZE_GROUND = 100; // K
const MAZE_SOAK = 0.06; // 1/s on the 64 grid
const LANE_FRICTION = 35; // 1/s on the 64 grid. Finer grids make the lane longer, so it drags less
const VERTICAL_FRICTION = 1; // 1/s, flat in the vertical scenes: low, but the plume still has to beat it
const VERTICAL_HEATER = 600; // K, the held floor strip of the vertical scenes
const VERTICAL_COOLER = 260; // K, the held ceiling strip. Offsets the heater in x: a symmetric hot layer under cold sits still, an offset one convects

/** Closed room. Corners in cells of the 64 grid, walls one such cell thick. */
function room(g, x0, y0, x1, y1) {
	const { N, W, type } = g, s = N / 64;
	const fill = (inset, value) => {
		for (let y = (y0 + inset) * s; y < (y1 + 1 - inset) * s; y++)
			type.fill(value, (y + 1) * W + (x0 + inset) * s + 1, (y + 1) * W + (x1 + 1 - inset) * s + 1);
	};
	fill(0, SOLID);
	fill(1, 0);
}

/** Closed room with flat friction, a held heater strip along the bottom left of centre and a held
 * cooler strip along the ceiling right of centre; all other ground stays free at T0. Held ground
 * under the whole plume would chill the rise before it can climb, so only the two strips are held.
 * The offset columns lean the pressure against each other: one convection cell turns from the start. */
function verticalCell(g) {
	room(g, 0, 0, 63, 63);
	g.fric.fill(VERTICAL_FRICTION);
	g.ground.fill(T0);
	const { N, W, ground, held } = g, s = N / 64, left = Math.round(N / 8), mid = N / 2, right = (7 * N) / 8;
	for (let x = left; x < mid; x++) {
		ground[(N - s) * W + x + 1] = VERTICAL_HEATER;
		held[(N - s) * W + x + 1] = 1;
	}
	for (let x = mid; x < right; x++) {
		ground[(s + 1) * W + x + 1] = VERTICAL_COOLER;
		held[(s + 1) * W + x + 1] = 1;
	}
}

/**
 * Perfect maze (exactly one open way between any two rooms) above one straight lane with friction.
 * Returns the room centres along the way from the top left to the bottom right room of the maze,
 * and the two ends of the lane.
 */
function maze(g, seed) {
	const { N, W, fric } = g, rnd = mulberry32(seed);
	const pitch = N / ROOMS, half = pitch / 8; // walls are a quarter of the room pitch
	const open = (x0, y0, x1, y1, friction = 0) => {
		for (let y = y0; y < y1; y++) fric.fill(friction, (y + 1) * W + x0 + 1, (y + 1) * W + x1 + 1);
	};
	// Room rectangle; the outer rooms reach the edge of the box, the bottom row ends above the lane.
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
		// One rectangle over both rooms also opens the wall between them.
		open(left(Math.min(x, nx)), top(Math.min(y, ny)), right(Math.max(x, nx)), bottom(Math.max(y, ny)));
		seen[next] = 1;
		stack.push(next);
		if (next === goal) way = stack.slice(); // the stack is the way from the first room to this one
	}
	const laneTop = MAZE_ROWS * pitch + half, laneY = (laneTop + N) / 2;
	open(0, laneTop, N, N, (LANE_FRICTION * 64) / N);
	return {
		way: way.map(centre),
		lane: [[centre(0)[0], laneY], [centre(goal)[0], laneY]],
	};
}
