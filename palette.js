// owns: tool choice, settings of the selected object, power readouts
// edit for: brushes, settings, power readouts

// Tool tokens: wall, door, heater, blower and creature place into the house; draw hands
// the pointer to the main page's brushes.
const DRAW_TOOL = "draw";

const PALETTE = [
	{ type: TOOL_WALL, label: "Wall", color: "#5a6472" },
	{ type: TOOL_DOOR, label: "Door", color: "#8a6d2f" },
	{ type: TOOL_HEATER, label: "Heater", color: "#c0392b" },
	{ type: TOOL_BLOWER, label: "Blower", color: "#2471a3" },
	{ type: TOOL_CREATURE, label: "Creature", color: "#f1c40f" },
	{ type: DRAW_TOOL, label: "Draw", color: "#e8eaed" },
];

// The currently selected brush. Read by the pointer builder on press.
let houseBrush = TOOL_WALL;
function setBrush(type) { houseBrush = type; }
function getBrush() { return houseBrush; }

// Render the brush buttons into `body`. Returns { repaint, refreshCount }.
function buildPalette(body, onChange, creatures) {
	body.innerHTML = "";
	const grid = document.createElement("div");
	grid.className = "palette";
	for (const item of PALETTE) {
		const btn = makeButton(item.label, () => {
			houseBrush = item.type;
			repaint();
			if (onChange) onChange(item.type);
		});
		btn.classList.add("brush");
		btn.dataset.type = item.type;
		const sw = document.createElement("span");
		sw.className = "swatch";
		sw.style.background = item.color;
		btn.prepend(sw);
		grid.appendChild(btn);
	}
	body.appendChild(grid);
	const note = document.createElement("div");
	note.className = "palette-note";
	body.appendChild(note);
	const repaint = () => {
		for (const b of grid.children) {
			const on = b.dataset.type === houseBrush;
			b.classList.toggle("active", on);
			b.setAttribute("aria-pressed", String(on));
		}
	};
	const refreshCount = () => {
		note.textContent = creatures && creatures.count ? `${creatures.count} creature${creatures.count === 1 ? "" : "s"}` : "";
	};
	repaint();
	refreshCount();
	return { repaint, refreshCount };
}

// Average power in use over the last half second, from the device counters.
function usedPower(obj, gas, now) {
	const used = gas.devices.usedAt(obj.cell);
	const last = obj._pw;
	if (!last) {
		obj._pw = { t: now, used, p: 0 };
		return 0;
	}
	if (now - last.t >= 0.5) {
		const p = Math.abs(used - last.used) / (now - last.t);
		obj._pw = { t: now, used, p };
		return p;
	}
	return last.p;
}

function housePower(house, gas, now) {
	let sum = 0;
	house.objects.forEach((obj) => {
		if (obj.kind === TOOL_HEATER || obj.kind === TOOL_BLOWER) sum += usedPower(obj, gas, now);
	});
	return sum;
}

// Render the settings of the selected object. The returned refresh() must be called
// on a throttle; it rebuilds only when the selection or its values change.
function buildSettings(body, house, run) {
	let key = null;
	let powerEl = null;
	const refresh = () => {
		const cell = house.selected;
		const obj = cell === null || cell === undefined ? null : house.objects.get(cell);
		const next = cell === null ? "" : `${cell}|${obj ? `${obj.kind}|${obj.opened}|${obj.target}|${obj.power}|${obj.angle}|${obj.speed}` : "wall"}`;
		if (next === key) return;
		key = next;
		body.innerHTML = "";
		powerEl = null;
		if (cell === null || cell === undefined) {
			body.innerHTML = '<p class="muted">Nothing selected.</p>';
			return;
		}
		if (!obj) {
			body.appendChild(kindLabel("Wall"));
			body.appendChild(removeRow(() => house.remove(cell)));
			return;
		}
		powerEl = null;
		if (obj.kind === TOOL_DOOR) {
			body.appendChild(kindLabel("Door"));
			const row = document.createElement("label");
			row.className = "row";
			const check = document.createElement("input");
			check.type = "checkbox";
			check.checked = obj.opened;
			check.addEventListener("change", () => house.setSetting({ opened: check.checked }));
			row.append(document.createTextNode("Opened"), check);
			body.appendChild(row);
		} else if (obj.kind === TOOL_HEATER) {
			body.appendChild(kindLabel("Heater"));
			body.appendChild(sliderRow("Desired T", 200, 400, 5, () => obj.target, (v) => house.setSetting({ target: v }), (v) => `${v} K`));
			body.appendChild(sliderRow("Power", 0, 2000, 10, () => obj.power, (v) => house.setSetting({ power: v }), (v) => `${v} W`));
			powerEl = powerRow(obj);
			body.appendChild(powerEl.row);
		} else if (obj.kind === TOOL_BLOWER) {
			body.appendChild(kindLabel("Blower"));
			body.appendChild(sliderRow("Direction", 0, 360, 5, () => obj.angle, (v) => house.setSetting({ angle: v }), (v) => `${v}°`));
			body.appendChild(sliderRow("Speed", 0, 30, 1, () => obj.speed, (v) => house.setSetting({ speed: v }), (v) => `${v} cells/s`));
			body.appendChild(sliderRow("Power", 0, 300, 5, () => obj.power, (v) => house.setSetting({ power: v }), (v) => `${v} W`));
			powerEl = powerRow(obj);
			body.appendChild(powerEl.row);
		}
		body.appendChild(removeRow(() => house.remove(cell)));
	};
	refresh();
	return {
		refresh,
		updatePower() {
			if (!powerEl) return;
			const obj = house.objects.get(house.selected);
			if (!obj || (obj.kind !== TOOL_HEATER && obj.kind !== TOOL_BLOWER)) return;
			powerEl.text.textContent = `used ${Math.round(usedPower(obj, run.gas, performance.now() / 1000))} W`;
		},
	};

	function removeRow(onRemove) {
		const row = document.createElement("div");
		row.className = "row";
		row.appendChild(makeButton("Remove", onRemove));
		return row;
	}
}

// House panel: total power in use, outdoor temperature and heat transfer between cells.
function buildHousePanel(body, run, house) {
	body.innerHTML = "";
	const totalText = document.createElement("div");
	totalText.className = "row";
	body.appendChild(totalText);

	function refreshPower() {
		totalText.textContent = `${Math.round(housePower(house, run.gas, performance.now() / 1000))} W in use`;
	}

	const tempRow = sliderRow("Outdoor T", 220, 320, 1, () => run.gas.par.airT, (v) => run.set({ airT: v }), (v) => `${v} K`);
	const conductRow = sliderRow("Heat transfer", 0.1, 10, 0.1, () => run.gas.par.conduct, (v) => run.set({ conduct: v }), (v) => `${v.toFixed(1)} cells²/s`);
	body.appendChild(tempRow);
	body.appendChild(conductRow);

	// Rooms: the total is the sum over heaters and blowers.
	const summary = document.createElement("p");
	summary.className = "muted";
	summary.textContent = "Total power in use, averaged over the last half second.";
	body.appendChild(summary);
	refreshPower();
	return {
		refreshPower,
		// Re-read the physical settings, e.g. after a scene load changed them.
		update() {
			const temp = tempRow.querySelector("input"), tempText = tempRow.querySelector(".slider-text");
			const airT = run.gas.par.airT;
			temp.value = String(airT);
			tempText.textContent = `${airT} K`;
			const conduct = conductRow.querySelector("input"), conductText = conductRow.querySelector(".slider-text");
			const c = run.gas.par.conduct;
			conduct.value = String(c);
			conductText.textContent = `${c.toFixed(1)} cells²/s`;
		},
	};
}

// ---- small DOM helpers ----

function kindLabel(text) {
	const label = document.createElement("div");
	label.className = "settings-kind";
	label.textContent = text;
	return label;
}

function sliderRow(label, min, max, step, get, set, format) {
	const row = document.createElement("label");
	row.className = "row";
	const span = document.createElement("span");
	span.className = "row-label";
	span.textContent = label;
	const input = document.createElement("input");
	input.type = "range";
	input.min = String(min);
	input.max = String(max);
	input.step = String(step);
	input.value = String(get());
	const text = document.createElement("span");
	text.className = "slider-text";
	text.textContent = format(get());
	input.addEventListener("input", () => {
		set(input.valueAsNumber);
		text.textContent = format(input.valueAsNumber);
	});
	row.append(span, input, text);
	return row;
}

function powerRow(obj) {
	const row = document.createElement("div");
	row.className = "row";
	const label = document.createElement("span");
	label.className = "row-label";
	label.textContent = "Used";
	const text = document.createElement("span");
	text.className = "slider-text";
	text.textContent = "used 0 W";
	row.append(label, text);
	return { row, text };
}

if (typeof module !== "undefined" && module.exports)
	module.exports = { DRAW_TOOL, PALETTE, setBrush, getBrush, buildPalette, buildSettings, buildHousePanel, usedPower, housePower };
