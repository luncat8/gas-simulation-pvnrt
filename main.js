// owns: shared globals, $ helper, boot order and wiring
// edit for: load order, boot sequence, global instances

const $ = (id) => document.getElementById(id);

const run = new Run(SCENES, "noise");
const perf = new PerfMeter();
const pointer = new Pointer();
const renderer = new CanvasRenderer();
const views = setupPanels($("views-container"), INITIAL_MODES.map((m) => ({ mode: m, tools: true })));
setupPlayback();
setupHeader();
setupInsights();
setupStatus();
startLoop(views);
