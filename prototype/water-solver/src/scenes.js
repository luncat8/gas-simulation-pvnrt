// owns: starting scenes (flat, noise, maze) and the seeded friction noise they and the Noise button use
// edit for: scene layouts, noise shape, maze channels and source place

const SCENES = { flat: sceneFlat, noise: sceneNoise, maze: sceneMaze, "noise-source": sceneNoiseSource };

const SOURCE_CELL = { x: 6, y: 123 }; // lower-left corner; both source scenes place the hub here

const MAZE_PERIOD = 20; // cells between maze walls
const MAZE_WALL = 2; // cells thick
const MAZE_GAP = 12; // cells of open gap at the alternating end

function mulberry32(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// Most cells are cheap and a few are costly, so flow finds the low-friction paths.
function fillNoiseFriction(water, seed) {
	const { N, W, fric } = water;
	const rand = mulberry32(seed);
	for (let y = 1; y <= N; y++)
		for (let x = 1; x <= N; x++) {
			const r = rand();
			fric[y * W + x] = 40 * r * r * r;
		}
}

function sceneFlat(water) {
	water.reset();
}

function sceneNoise(water) {
	water.reset();
	fillNoiseFriction(water, 1);
	water.settle();
}

// Noise friction with the hub, to see the flow route depletion through the cheap cells.
function sceneNoiseSource(water) {
	water.reset();
	fillNoiseFriction(water, 1);
	water.type[(SOURCE_CELL.y) * water.W + SOURCE_CELL.x] = SOURCE;
	water.settle();
}

// Serpentine channels of walls with one source in the last open corner.
function sceneMaze(water) {
	water.reset();
	water.par.fricOn = true;
	const { N, W, fric, type } = water;
	for (let k = 1; k * MAZE_PERIOD < N; k++) {
		const y0 = k * MAZE_PERIOD, gapOnRight = k % 2 === 1;
		for (let y = y0; y < y0 + MAZE_WALL; y++)
			for (let x = 0; x < N; x++) {
				const inGap = gapOnRight ? x >= N - MAZE_GAP : x < MAZE_GAP;
				if (!inGap) fric[(y + 1) * W + x + 1] = WALL_FLOOR;
			}
	}
	type[SOURCE_CELL.y * W + SOURCE_CELL.x] = SOURCE;
	water.settle();
}
