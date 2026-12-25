// owns: one benchmark pass over solver, tracers and painting of one target, with result fingerprints
// edit for: new cases or metrics. Started by bench.js, prints key=value lines

const { createHash } = require("crypto");
const v8 = require("v8");
const vm = require("vm");
const { load } = require("./load.js");
const { house64 } = require("./house.js");

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
const loaded = load(process.argv[2]);
const { SOURCE, SOLID, AIR, MIN_FRICTION, SCENES, DEFAULTS, loadScene, mulberry32, Particles, paintField, RunHistory, RouteMeter, MODES } = loaded;
const Solver = loaded.Gas || loaded.Water;

// Ticks are fixed, not timed, so that every target passes through the same states.
const GRIDS = [
	{ N: 64, settle: 300, block: 30 },
	{ N: 256, settle: 60, block: 3 },
];
const BLOCKS = 15;
const VIEWS = ["pressure", "temperature", "speed", "direction", "friction", "ground"];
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
	const gas = new Solver(N, { ...DEFAULTS, momentum });
	loadScene(gas, id);
	return gas;
}

function ticks(gas, count) {
	for (let k = 0; k < count; k++) gas.step();
}

function benchSolver(id, { N, settle, block }, momentum) {
	const key = `${id}_${N}_${momentum ? "momentum" : "seep"}`, gas = scene(id, N, momentum);
	ticks(gas, settle);
	report(`${key}_state_hash`, gas.liquid ? hash(gas.p, gas.T, gas.u, gas.v) : hash(gas.n, gas.U, gas.u, gas.v));
	report(`${key}_${gas.liquid ? "p_mean_arb" : "p_mean_kpa"}`, gas.pMean);
	report(`${key}_${gas.liquid ? "p_dev_arb" : "p_dev_kpa"}`, gas.pDev);
	report(`${key}_t_mean_k`, gas.tMean);
	report(`${key}_speed_max`, gas.sMax);
	report(`${key}_substeps`, gas.sub);
	report(`${key}_tick_ms`, fastest(() => ticks(gas, block)) / block);
}

function heapNumbers(run, count) {
	let least = Infinity;
	for (let k = 0; k < 8; k++) {
		gc();
		const before = process.memoryUsage().heapUsed;
		run();
		least = Math.min(least, process.memoryUsage().heapUsed - before);
	}
	return Math.round(least / count / HEAP_NUMBER);
}

function benchAllocation(momentum) {
	const gas = scene("noise", 64, momentum), count = 100;
	ticks(gas, 500);
	report(`step_${momentum ? "momentum" : "seep"}_heap_numbers`, heapNumbers(() => ticks(gas, count), count));
}

function benchHouse() {
	const gas = house64(new Solver(64, { ...DEFAULTS }), SOLID, AIR), count = 100;
	ticks(gas, 300);
	report("devices_64_state_hash", hash(gas.n, gas.U, gas.u, gas.v));
	report("devices_64_devices_hash", hash(gas.devices.used));
	report("devices_64_tick_ms", fastest(() => ticks(gas, 30)) / 30);
	report("devices_64_heap_numbers", heapNumbers(() => ticks(gas, count), count));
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
	let least = Infinity;
	for (let k = 0; k < 8; k++) {
		gc();
		const before = process.memoryUsage().heapUsed;
		run(10);
		least = Math.min(least, process.memoryUsage().heapUsed - before);
	}
	report("tracers_heap_numbers", Math.round(least / 10 / HEAP_NUMBER));
}

function benchBrush() {
	const gas = scene("noise", 64, true);
	gas.heatBrush(20, 20, 120);
	gas.heatBrush(40, 40, -500);
	gas.mapBrush(gas.fric, 30, 30, -100, MIN_FRICTION);
	gas.mapBrush(gas.fric, 30, 30, 50, MIN_FRICTION);
	report("brush_hash", gas.liquid ? hash(gas.p, gas.T, gas.fric) : hash(gas.n, gas.U, gas.T, gas.fric));
}

function benchHistory() {
	const h = new RunHistory(4), sample = new Float64Array(4);
	for (let k = 0; k < 2000; k++) {
		sample[0] = Math.sin(k * 0.1) * 100 + 200;
		sample[1] = k % 7 === 0 ? NaN : k * 0.5;
		sample[2] = Math.cos(k * 0.03) * 50;
		sample[3] = (k % 13) * 3;
		h.push(k / 60, sample);
	}
	const out = new Float64Array(h.length * h.channels * 3);
	let o = 0;
	for (let k = 0; k < h.length; k++)
		for (let c = 0; c < h.channels; c++) {
			out[o++] = h.min(c, k);
			out[o++] = h.max(c, k);
			out[o++] = h.mean(c, k);
		}
	report("history_hash", hash(out));
}

function benchRoutes() {
	const gas = new Solver(64, { ...DEFAULTS });
	const setup = loadScene(gas, "maze");
	const meters = setup.routes.map((r) => new RouteMeter(r));
	for (let k = 0; k < 300; k++) {
		const before = gas.time;
		gas.step();
		const dt = gas.time - before;
		for (const m of meters) m.sample(gas, dt);
	}
	const summary = new Float64Array(meters.length * 4);
	const parts = [summary];
	meters.forEach((m, k) => {
		summary[k * 4] = m.p;
		summary[k * 4 + 1] = m.t;
		summary[k * 4 + 2] = m.rate;
		summary[k * 4 + 3] = m.arrival;
		parts.push(m.profile(gas, "p"), m.profile(gas, "t"));
	});
	report("routes_hash", hash(...parts));
}

function benchPaint() {
	const gas = scene("maze", 256, true), pixels = new Uint32Array(256 * 256), extent = { min: 0, max: 0 };
	const ranges = { pressure: gas.liquid ? [-10, 10] : [0, 1000], temperature: [250, 550], speed: [0, 80], direction: [0, 80], friction: [-50, 50], ground: [0, 600] };
	ticks(gas, 60);
	for (const view of VIEWS) {
		if (!MODES[view]) continue; // the prototype has no ground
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
benchBrush();
benchHistory();
benchRoutes();
if (process.argv[2] === "root") benchHouse();
