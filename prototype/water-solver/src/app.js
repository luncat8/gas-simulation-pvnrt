// owns: DOM controls, tools and pointer, run loop, stats, boot
// edit for: controls, tool strengths, pause/step/restart, boot order

const $ = id => document.getElementById(id);

const GRID = 128;
const DEFAULT_VIEWS = ["head", "speed", "dye"];
const PAR = { momentum: true, fricOn: true, fricRate: 1, deplete: 0.01, conduct: 0.1, dye0: 300, head0: 1 };

// Per-cell stroke effect; `s` is +1 for the tool and -1 for its reverse (right button or shift).
const TOOLS = {
	water: (w, x, y, s) => w.waterBrush(x, y, 0.05 * s),
	source: (w, x, y, s) => w.sourceBrush(x, y, s > 0),
	wall: (w, x, y, s) => w.wallBrush(x, y, s > 0),
	friction: (w, x, y, s) => w.mapBrush(x, y, 2 * s),
	dye: (w, x, y, s) => w.heatBrush(x, y, 20 * s),
};

const RUN = { water: null, panels: [], tool: "water", running: true, down: false, sign: 1, seed: 1, frame: 0 };

function paintAt(canvas, e) {
	const r = canvas.getBoundingClientRect();
	const x = ((e.clientX - r.left) / r.width) * GRID;
	const y = ((e.clientY - r.top) / r.height) * GRID;
	TOOLS[RUN.tool](RUN.water, x, y, RUN.sign);
	drawAll();
}

function bindCanvas(canvas) {
	canvas.addEventListener("pointerdown", e => {
		canvas.setPointerCapture(e.pointerId);
		RUN.down = true;
		RUN.sign = e.button === 2 || e.shiftKey ? -1 : 1;
		paintAt(canvas, e);
	});
	canvas.addEventListener("pointermove", e => { if (RUN.down) paintAt(canvas, e); });
	canvas.addEventListener("pointerup", () => { RUN.down = false; });
	canvas.addEventListener("contextmenu", e => e.preventDefault());
}

function bindViewSelect(index) {
	$("view-" + index).addEventListener("change", e => RUN.panels[index].setView(e.target.value));
}

function drawAll() {
	for (const p of RUN.panels) p.draw(RUN.water);
}

function updateStats() {
	const w = RUN.water;
	$("stats").textContent =
		`t ${w.time.toFixed(1)} s   water ${w.mass.toFixed(1)}   source ${w.sourceCurrent.toFixed(3)} /s   ` +
		`max speed ${w.sMax.toFixed(2)}   min head ${w.wMin.toFixed(3)}`;
}

function frame() {
	if (RUN.running) RUN.water.step();
	drawAll();
	if (RUN.frame++ % 10 === 0) updateStats();
	requestAnimationFrame(frame);
}

function loadScene(name) {
	SCENES[name](RUN.water);
	syncControls();
	drawAll();
}

function syncControls() {
	$("deplete").value = PAR.deplete;
	$("deplete-out").textContent = PAR.deplete.toFixed(3);
	$("momentum").checked = PAR.momentum;
	$("fric-on").checked = PAR.fricOn;
	$("fric-rate").value = PAR.fricRate;
	$("fric-rate-out").textContent = PAR.fricRate.toFixed(2);
}

function setPaused(paused) {
	RUN.running = !paused;
	$("btn-pause").textContent = paused ? "Resume" : "Pause";
}

function bindControls() {
	const w = () => RUN.water;
	for (const radio of document.querySelectorAll("input[name=tool]"))
		radio.addEventListener("change", () => { if (radio.checked) RUN.tool = radio.value; });
	$("btn-pause").onclick = () => setPaused(RUN.running);
	$("btn-step").onclick = () => { setPaused(true); w().step(); drawAll(); };
	$("btn-restart").onclick = () => { w().settle(); drawAll(); };
	$("scene-pick").onchange = () => loadScene($("scene-pick").value);
	$("deplete").oninput = () => { PAR.deplete = +$("deplete").value; syncControls(); };
	$("momentum").onchange = () => { PAR.momentum = $("momentum").checked; };
	$("fric-on").onchange = () => { PAR.fricOn = $("fric-on").checked; w().markSolid(); };
	$("fric-rate").oninput = () => { PAR.fricRate = +$("fric-rate").value; syncControls(); w().markSolid(); };
	$("btn-noise").onclick = () => { fillNoiseFriction(w(), ++RUN.seed); w().markSolid(); drawAll(); };
	$("btn-flat").onclick = () => { w().fric.fill(0); w().markSolid(); drawAll(); };
}

function boot() {
	RUN.water = new Water(GRID, PAR);
	RUN.panels = DEFAULT_VIEWS.map((key, i) => {
		const panel = new ViewPanel($("canvas-" + i), $("legend-" + i), GRID);
		panel.setView(key);
		$("view-" + i).value = key;
		bindCanvas(panel.canvas);
		bindViewSelect(i);
		return panel;
	});
	bindControls();
	$("scene-pick").value = "maze";
	loadScene("maze");
	requestAnimationFrame(frame);
}

boot();
