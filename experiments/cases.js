// owns: one benchmark pass over solver, tracers and painting of one target, with result fingerprints
// edit for: new cases or metrics. Started by bench.js, prints key=value lines

const { createHash } = require("crypto");
const v8 = require("v8");
const vm = require("vm");
const { load } = require("./load.js");

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
const { Gas, SOURCE, SCENES, DEFAULTS, loadScene, mulberry32, Particles, paintField } = load(process.argv[2]);

// Ticks are fixed, not timed, so that every target passes through the same states.
const GRIDS = [
	{ N: 64, settle: 300, block: 30 },
	{ N: 256, settle: 60, block: 3 },
];
const BLOCKS = 15;
const VIEWS = ["pressure", "temperature", "speed", "direction", "friction", "heat"];
const HEAP_NUMBER = 16; // bytes

const report = (key, value) => console.log(`${key}=${typeof value === "number" ? Number(value.toPrecision(5)) : value}`);

function hash(...arrays) {
	const h = createHash("md5");
	for (const a of arrays) h.update(Buffer.from(a.buffer));
	return h.digest("hex").slice(0, 12);
}

// The fastest block: other processes only ever add time, so the minimum repeats best.
function fastest(run) {
	let best = Infinity;
	for (let k = 0; k < BLOCKS; k++) {
		const start = process.hrtime.bigint();
		run();
		best = Math.min(best, Number(process.hrtime.bigint() - start));
	}
	return best / 1e6; // ms per block
}

function scene(id, N, momentum) {
	const gas = new Gas(N, { ...DEFAULTS, momentum });
	loadScene(gas, id);
	return gas;
}

function ticks(gas, count) {
	for (let k = 0; k < count; k++) gas.step();
}

function benchSolver(id, { N, settle, block }, momentum) {
	const key = `${id}_${N}_${momentum ? "momentum" : "seep"}`, gas = scene(id, N, momentum);
	ticks(gas, settle);
	report(`${key}_state_hash`, hash(gas.n, gas.U, gas.u, gas.v));
	report(`${key}_p_mean_kpa`, gas.pMean);
	report(`${key}_p_dev_kpa`, gas.pDev);
	report(`${key}_t_mean_k`, gas.tMean);
	report(`${key}_speed_max`, gas.sMax);
	report(`${key}_substeps`, gas.sub);
	report(`${key}_tick_ms`, fastest(() => ticks(gas, block)) / block);
}

function benchAllocation(momentum) {
	const gas = scene("noise", 64, momentum), count = 100;
	ticks(gas, 500);
	let least = Infinity; // steady state: code that is not yet optimised boxes its floats
	for (let k = 0; k < 8; k++) {
		gc();
		const before = process.memoryUsage().heapUsed;
		ticks(gas, count);
		least = Math.min(least, process.memoryUsage().heapUsed - before);
	}
	report(`step_${momentum ? "momentum" : "seep"}_heap_numbers`, Math.round(least / count / HEAP_NUMBER));
}

function benchTracers() {
	const gas = scene("noise", 64, true), tracers = new Particles(mulberry32(1)), sources = [];
	gas.type.forEach((type, i) => type === SOURCE && sources.push(i));
	const run = (count) => {
		for (let k = 0; k < count; k++) tracers.step(gas, 1 / 60, sources);
	};
	ticks(gas, 300);
	run(300);
	report("tracers_hash", hash(tracers.x, tracers.y));
	report("tracers_tick_ms", fastest(() => run(100)) / 100);
}

function benchPaint() {
	const gas = scene("maze", 256, true), pixels = new Uint32Array(256 * 256), extent = { min: 0, max: 0 };
	const ranges = { pressure: [0, 1000], temperature: [250, 550], speed: [0, 80], direction: [0, 80], friction: [-50, 50], heat: [-30, 30] };
	ticks(gas, 60);
	for (const view of VIEWS) {
		const [lo, hi] = ranges[view], range = { lo, hi };
		const run = (count) => {
			for (let k = 0; k < count; k++) paintField(view, gas, range, pixels, extent);
		};
		run(50);
		report(`paint_${view}_hash`, hash(pixels));
		report(`paint_${view}_ms`, fastest(() => run(20)) / 20);
	}
}

for (const grid of GRIDS)
	for (const id of Object.keys(SCENES))
		for (const momentum of [true, false]) benchSolver(id, grid, momentum);
benchAllocation(true);
benchAllocation(false);
benchTracers();
benchPaint();
