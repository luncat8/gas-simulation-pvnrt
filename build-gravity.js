// owns: shared globals of build-gravity.html, $ helper, boot order and wiring
// edit for: load order, boot sequence, views of the building page, mode switching

const $ = (id) => document.getElementById(id);

const run = new Run({
	gas: { label: "Gas", Solver: Gas, scenes: GAS_HOUSE_SCENES, defaults: DEFAULTS, first: "rooms", load: loadGasHouseScene },
	liquid: { label: "Liquid", Solver: Water, scenes: WATER_HOUSE_SCENES, defaults: WATER_DEFAULTS, first: "cellar", load: loadWaterHouseScene },
	combined: { label: "Combined", Solver: CombinedSolver, scenes: COMBINED_HOUSE_SCENES, defaults: COMBINED_DEFAULTS, first: "pool", load: loadCombinedHouseScene },
}, "liquid");

/** Swap the actor when the mode changes: House for gas, WaterHouseState for liquid, CombinedHouseState for both. */
function buildActor() {
	let house;
	if (run.mode === "gas") {
		house = new House(run.gas);
	} else if (run.mode === "liquid") {
		house = new WaterHouseState(run.gas);
	} else {
		house = new CombinedHouseState(run.gas);
	}
	run.act(house);
	return house;
}

let house = buildActor();

const perf = new PerfMeter();
const pointer = new Pointer();
const builder = (pointer.builder = new GravityBuilder(house));
const renderer = new CanvasRenderer();

/** Refresh the renderer overlay and builder house reference after a mode change. */
function refreshActor() {
	house = buildActor();
	builder.house = house;
	renderer.overlays = [(ctx, scale, dpr) => drawHouse(ctx, house, dpr / scale)];
	setupPalette(house, builder);
}

renderer.overlays.push((ctx, scale, dpr) => drawHouse(ctx, house, dpr / scale));
const views = [
	...setupPanels($("view-build"), [{ mode: "temperature", tools: true }]),
	...setupPanels($("view-watch"), [{ mode: "speed", tools: false }, { mode: "pressure", tools: false }]),
];
pointer.activate(views[0]);
setupPlayback();
setupHeader();
setupOutdoors();
setupPalette(house, builder);
setupStatus();

run.on("mode", refreshActor);

startLoop(views);
