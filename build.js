// owns: shared globals of build.html, $ helper, boot order and wiring
// edit for: load order, boot sequence, views of the building page

const $ = (id) => document.getElementById(id);

const run = new Run({ gas: { label: "Gas", Solver: Gas, scenes: HOUSE_SCENES, defaults: DEFAULTS, first: "house", load: loadScene } }, "gas");
const house = new House(run.gas);
run.act(house);
const perf = new PerfMeter();
const pointer = new Pointer();
const builder = (pointer.builder = new Builder(house));
const renderer = new CanvasRenderer();
renderer.overlays.push((ctx, scale, dpr) => drawHouse(ctx, house, dpr / scale));
const views = [
	...setupPanels($("view-build"), [{ mode: "temperature", tools: true }]),
	...setupPanels($("view-watch"), [{ mode: "speed", tools: false }, { mode: "pressure", tools: false }]),
];
pointer.activate(views[0]);
setupPlayback();
setupOutdoors();
setupPalette(house, builder);
setupStatus();
startLoop(views);
