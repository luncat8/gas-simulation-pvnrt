// owns: shared globals, $ helper, boot order and wiring
// edit for: load order, boot sequence, global instances

const $ = (id) => document.getElementById(id);

// The root page runs any of the three solvers; the header switches between them.
const SOLVERS = {
	gas: { label: "Gas", Solver: Gas, scenes: SCENES, defaults: DEFAULTS, first: "noise", load: loadScene },
	liquid: { label: "Liquid", Solver: Water, scenes: WATER_SCENES, defaults: WATER_DEFAULTS, first: "noise", load: loadWaterScene },
	combined: { label: "Combined", Solver: CombinedSolver, scenes: COMBINED_SCENES, defaults: COMBINED_DEFAULTS, first: "exchange", load: loadCombinedScene },
};

const run = new Run(SOLVERS, "gas");
const perf = new PerfMeter();
const pointer = new Pointer();
const renderer = new CanvasRenderer();
const views = setupPanels($("views-container"));
pointer.activate(views[1]);
setupPlayback();
setupHeader();
setupOutdoors();
setupInsights();
setupStatus();
startLoop(views);
