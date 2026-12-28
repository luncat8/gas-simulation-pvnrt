// Paint cost of the fill-path painter changes, vs the committed log's paint_*_ms.
// Mirrors cases.js benchPaint (maze 256, water target) exactly, plus a fill-mode comparison.
const { createHash } = require("crypto");
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, paintField, MODES } = load("water");
const VIEWS = ["pressure", "temperature", "speed", "direction", "friction", "ground"];
const BLOCKS = 15;
const fastest = (run) => {
	let best = Infinity;
	for (let k = 0; k < BLOCKS; k++) {
		const start = process.hrtime.bigint();
		run();
		best = Math.min(best, Number(process.hrtime.bigint() - start));
	}
	console.log(`${(best / 1e6).toFixed(3)} ms`);
	return best;
};
const gas = new Water(256, { ...DEFAULTS, momentum: true });
loadScene(gas, "maze");
const pixels = new Uint32Array(256 * 256), extent = { min: 0, max: 0 };
for (let k = 0; k < 60; k++) gas.step();
const ranges = { pressure: gas.liquid ? [-10, 10] : [0, 1000], temperature: [250, 550], speed: [0, 80], direction: [0, 80], friction: [-50, 50], ground: [0, 600] };
for (const view of VIEWS) {
	const [lo, hi] = ranges[view], range = { lo, hi };
	const run = (count) => { for (let k = 0; k < count; k++) paintField(view, gas, range, pixels, extent); };
	run(50);
	process.stdout.write(`paint_${view}_ms = `);
	fastest(() => run(20));
}
