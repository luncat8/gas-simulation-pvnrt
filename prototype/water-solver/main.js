// owns: water prototype globals, shared objects and boot wiring
// edit for: solver construction and page-specific setup

const $ = (id) => document.getElementById(id);

const run = new Run(SCENES, "noise", Water, DEFAULTS);
const perf = new PerfMeter();
const pointer = new Pointer();
const renderer = new CanvasRenderer();
const views = setupPanels($("views-container"));
setupPlayback();
setupHeader();
setupInsights();
setupStatus();
startLoop(views);
