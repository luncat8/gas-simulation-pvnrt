// owns: shared globals of water-house.html, $ helper, boot order and wiring
// edit for: load order, boot sequence, views of the water building page

const $ = (id) => document.getElementById(id);

const run = new Run({ liquid: { label: "Liquid", Solver: Water, scenes: WATER_HOUSE_SCENES, defaults: WATER_DEFAULTS, first: "cellar", load: loadWaterHouseScene } }, "liquid");
const house = new WaterHouseState(run.gas);
run.act(house);
const perf = new PerfMeter();
const pointer = new Pointer();
const builder = (pointer.builder = new WaterBuilder(house));
const renderer = new CanvasRenderer();
renderer.overlays.push((ctx, scale, dpr) => drawHouse(ctx, house, dpr / scale));
const views = [
	...setupPanels($("view-build"), [{ mode: "temperature", tools: true }]),
	...setupPanels($("view-watch"), [{ mode: "speed", tools: false }, { mode: "pressure", tools: false }]),
];
pointer.activate(views[0]);
setupPlayback();
setupHeader();
setupWaterPalette(house, builder);
setupStatus();
startLoop(views);
