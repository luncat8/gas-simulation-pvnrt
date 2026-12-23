// owns: shared globals, $ helper, boot order and wiring
// edit for: load order, boot sequence, global instances

const $ = (id) => document.getElementById(id);

const run = new Run(SCENES, "noise");
const perf = new PerfMeter();
const pointer = new Pointer();
const renderer = new CanvasRenderer();
const views = setupPanels($("views-container"));
setupPlayback();
setupHeader();
setupOutdoors();
setupInsights();
setupStatus();
startLoop(views);
