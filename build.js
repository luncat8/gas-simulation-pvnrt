// owns: the build page: shared objects and boot, one large view and two watch views
// edit for: load order, boot sequence, wiring

const $ = (id) => document.getElementById(id);

const run = new Run(HOUSE_SCENES, "house", false);
const perf = new PerfMeter();
const pointer = new Pointer();
const renderer = new CanvasRenderer();

const house = new House(run.gas);
const creatures = new Creatures(run.gas);
setHouseContext(house, creatures);
run.actors.push(creatures);

// Views: one large building view (temperature), two small watch views beside it.
const largePanel = setupPanels($("large-view-body"), [{ mode: "temperature", tools: true, house: true }])[0];
const smallPanels = setupPanels($("small-views"), [
	{ mode: "speed", tools: false },
	{ mode: "pressure", tools: false },
]);
const viewPanels = [largePanel, ...smallPanels];

const largeSection = $("large-view-body").querySelector(".view");
const touchSwap = largeSection.querySelector(".touch-swap");

renderer.overlays.push((panel) => {
	if (panel !== largePanel) return;
	drawObjects(panel, run.gas, house);
	drawCreatures(panel, run.gas, creatures);
});

// ---- brushes and the object overlay ----

let touchRemove = false; // touch: the Place/Remove pair replaces the right button

const builder = {
	_remove: false,
	_last: null,
	_pressXY: [0, 0],
	active(panel) { return panel === largePanel && getBrush() !== DRAW_TOOL; },
	press(e, panel, pointer, x, y) {
		this._remove = e.button === 2 || (e.pointerType === "touch" && touchRemove);
		this._pressXY = [x, y];
		this._last = null;
		this.apply(x, y, false);
	},
	drag(e, panel, pointer, x, y) { this.apply(x, y, true); },
	release(e, panel, pointer) {
		if (this._last !== null && !this._remove) house.select(this._last);
		this._last = null;
	},
	apply(x, y, quiet) {
		const [sx, sy] = this._pressXY;
		const steps = Math.max(Math.abs(x - sx), Math.abs(y - sy));
		for (let k = 0; k <= steps; k++) {
			const t = steps === 0 ? 0 : k / steps;
			const cx = Math.round(sx + (x - sx) * t), cy = Math.round(sy + (y - sy) * t);
			const cell = house.index(cx, cy);
			if (this._remove) {
				house.remove(cell);
				creatures.removeAtCell(cx, cy);
			} else {
				const placed = house.place(cx, cy, getBrush(), creatures, quiet);
				if (placed !== null) this._last = placed;
			}
		}
	},
};
pointer.builder = builder;

// ---- palette, settings, house panel ----

const pairPlace = $("pair-place"), pairRemove = $("pair-remove");
pairPlace.addEventListener("click", () => { touchRemove = false; syncTouchPair(); });
pairRemove.addEventListener("click", () => { touchRemove = true; syncTouchPair(); });

function syncTouchPair() {
	const coarse = matchMedia("(pointer: coarse)").matches;
	const draw = getBrush() === DRAW_TOOL;
	$("touch-pair").hidden = !coarse || draw;
	pairPlace.setAttribute("aria-pressed", String(!touchRemove));
	pairRemove.setAttribute("aria-pressed", String(touchRemove));
}

function syncDrawMode() {
	const draw = getBrush() === DRAW_TOOL;
	largeSection.classList.toggle("no-tools", !draw);
	touchSwap.hidden = !draw; // on the house page the native swap is brush-mode only
	syncTouchPair();
}

const palette = buildPalette($("palette-body"), syncDrawMode, creatures);
syncDrawMode();
const settings = buildSettings($("object-body"), house, run);
const housePanel = buildHousePanel($("house-body"), run, house);

function syncObjectPanel() {
	$("object-panel").hidden = house.selected === null;
}

function updateProbe() {
	const g = run.gas, hover = pointer.hover;
	if (!hover) { setText($("probe"), "Point at a view to read a cell."); return; }
	const x = Math.floor(hover.x), y = Math.floor(hover.y);
	if (x < 0 || y < 0 || x >= g.N || y >= g.N) { setText($("probe"), "Point at a view to read a cell."); return; }
	const i = (y + 1) * g.W + x + 1, t = g.type[i];
	const vx = 0.5 * (g.u[i] + g.u[i - 1]), vy = 0.5 * (g.v[i] + g.v[i - g.W]);
	const obj = house.objects.get(i);
	const kind = t === AIR ? " outdoor air" : t === SOLID ? " wall" : "";
	const what = obj ? `, ${obj.kind}` : "";
	setText($("probe"), `Cell ${x}, ${y}${kind}${what}: ${fmt(R * g.U[i])} kPa at ${fmt(g.T[i])} K, ${fmt(Math.hypot(vx, vy))} cells/s`);
}

function syncAll() {
	settings.refresh();
	syncObjectPanel();
	palette.refreshCount();
	housePanel.update();
	housePanel.refreshPower();
}

run.on("hud", () => {
	updateProbe();
	settings.refresh();
	settings.updatePower();
	palette.refreshCount();
	housePanel.refreshPower();
	syncObjectPanel();
});
run.on("change", syncDrawMode); // keep the touch swap and pair with the brush
run.on("load", syncAll);

setupPlayback();
startLoop(viewPanels);
run.load("house", 64);
