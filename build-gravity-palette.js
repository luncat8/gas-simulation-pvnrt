// owns: choice of the build-gravity tool, what clicks and drags build, settings of the selected object, per-mode settings
// edit for: tools and their hints, rate and brush ranges, building with the pointer, mode-aware tool sets

// Gas tools (used when run.mode === "gas")
const GAS_TOOLS = {
	wall: { label: "Wall", color: "#7d8796", hint: "Left drag: draw walls. Right: remove." },
	door: { label: "Door", color: "#d69b45", hint: "Left: place a door, also in a wall. Creatures open it. Right: remove." },
	heater: { label: "Heater", color: "#e05536", hint: "Left: place a heater or cooler. Right: remove." },
	blower: { label: "Blower", color: "#54a8d8", hint: "Left: place a blower. Right: remove." },
	creature: { label: "Creature", color: "#e6c53c", hint: "Left: place a creature. It walks with its right hand on the wall. Right: remove." },
	roof: { label: "Roof", color: "#8f98a6", hint: "Left drag: roof over a rectangle, keeps out sun and night sky. Right drag: remove it." },
};

// Liquid tools (used when run.mode === "liquid")
const LIQUID_TOOLS = {
	wall: { label: "Wall", color: "#7d8796", hint: "Left drag: draw walls. Right: remove." },
	door: { label: "Door", color: "#d69b45", hint: "Left: place a door, also in a wall. Creatures open it. Right: remove." },
	tap: { label: "Tap", color: "#6ec6ff", hint: "Left: place a tap. It adds water at the tap/drain rate. Right: remove." },
	drain: { label: "Drain", color: "#c39bff", hint: "Left: place a drain. It removes water at the tap/drain rate. Right: remove." },
	water: { label: "Water", color: "#3b82c4", hint: "Left: add water in a round brush. Right: remove it. Drag to paint a stream." },
	creature: { label: "Creature", color: "#e6c53c", hint: "Left: place a creature. It walks with its right hand on the wall and will not step into deep water. Right: remove." },
};

const COMBINED_TOOLS = {
	wall: GAS_TOOLS.wall,
	door: GAS_TOOLS.door,
	heater: GAS_TOOLS.heater,
	blower: GAS_TOOLS.blower,
	tap: LIQUID_TOOLS.tap,
	drain: LIQUID_TOOLS.drain,
	water: LIQUID_TOOLS.water,
	creature: LIQUID_TOOLS.creature,
	roof: GAS_TOOLS.roof,
};

const GAS_SETTINGS = {
	heater: [
		{ key: "target", label: "Desired", min: 200, max: 400, step: 5, unit: "K", title: "The heater heats or cools the air in its cell towards this temperature" },
		{ key: "power", label: "Power", min: 0, max: 2000, step: 50, unit: "W", title: "The most it may use" },
	],
	blower: [
		{ key: "angle", label: "Direction", min: 0, max: 360, step: 5, unit: "°", title: "0 right, 90 up, 180 left, 270 down" },
		{ key: "speed", label: "Speed", min: 0, max: 30, step: 1, unit: "cells/s", title: "It never pushes gas beyond this speed" },
		{ key: "power", label: "Power", min: 0, max: 300, step: 10, unit: "W", title: "The most it may use" },
	],
};

const watts = (v) => (Number.isFinite(v) ? String(Math.round(v)) : "—");

/** Takes the pointer in the large view. Switches tool set per mode. */
class GravityBuilder {
	name = "wall";
	stroke = null; // "wall" | "water" | "roof" | "remove" | null
	sign = 1; // water brush: +1 adds, -1 removes
	radius = 3; // water brush radius, cells
	x = 0; // last cell of the stroke
	y = 0;

	constructor(house) {
		this.house = house;
	}

	get active() {
		return true;
	}

	get brush() {
		return (run.mode !== "liquid" && this.name === "roof") ? "roof" : "build";
	}

	get tool() {
		const tools = run.mode === "gas" ? GAS_TOOLS : run.mode === "liquid" ? LIQUID_TOOLS : COMBINED_TOOLS;
		const t = tools[this.name];
		return { hint: t ? t.hint : "", actions: this.name === "roof" ? ["Roof", "Open"] : ["Place", "Remove"] };
	}

	choose(name) {
		this.name = name;
		run.emit("change");
	}

	/** Whether a painted source or sink may put a cell here. Objects keep their cells. */
	free(cell) {
		return !this.house.objects.has(cell);
	}

	press(x, y, place) {
		const { house, name } = this, cell = house.cell(x, y);
		this.x = Math.floor(x);
		this.y = Math.floor(y);
		this._pressBuild(cell, place);
		this.finish();
	}

	/** Wall or water drag, roof drag, or a single object, according to the active tool. */
	_pressBuild(cell, place) {
		const { house, name } = this;
		const stroke = !place ? "remove" : name === "wall" ? "wall" : name === "water" && run.mode !== "gas" ? "water" : name === "roof" && run.mode !== "liquid" ? "roof" : null;
		this.stroke = stroke;
		this.sign = place ? 1 : -1;
		if (place && house.objects.has(cell)) house.selected = cell;
		else if (stroke) this.visit(cell);
		else if (name === "creature") {
			if (cell >= 0 && house.passable(cell)) house.creatures.add(cell);
		} else house.place(name, cell);
	}

	drag(x, y) {
		const cx = Math.floor(x), cy = Math.floor(y);
		if (!this.stroke || (cx === this.x && cy === this.y)) return;
		trace(this.x, this.y, cx, cy, (tx, ty) => {
			if (tx !== this.x || ty !== this.y) this.visit(this.house.cell(tx, ty));
		});
		this.x = cx;
		this.y = cy;
		this.finish();
	}

	visit(cell) {
		if (this.stroke === "wall") this.house.place("wall", cell);
		else if (this.stroke === "water") this.water(cell);
		else if (this.stroke === "roof") this.roof(cell);
		else if (!this.house.creatures.remove(cell)) this.house.remove(cell);
	}

	/** Paint fill in a disc. Solid cells keep theirs (nothing); the solver relabels on the next tick. */
	water(cell) {
		if (cell < 0) return;
		const { gas } = this.house;
		if (!gas.fillSurface) return;
		const { W, N, solid } = gas, fill = gas.fillSurface.fill, r = this.radius;
		const cx = (cell % W) - 1, cy = Math.floor(cell / W) - 1;
		for (let y = Math.max(0, cy - r); y <= Math.min(N - 1, cy + r); y++)
			for (let x = Math.max(0, cx - r); x <= Math.min(N - 1, cx + r); x++) {
				if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r) continue;
				const i = (y + 1) * W + x + 1;
				if (!solid[i]) fill[i] = Math.min(1, Math.max(0, fill[i] + this.sign));
			}
		gas.fillSurface.labelsDirty = true;
	}

	/** Roof over a cell. */
	roof(cell) {
		if (cell < 0) return;
		const { gas } = this.house;
		if (gas.roof) gas.roof[cell] = this.sign > 0 ? 1 : 0;
	}

	finish() {
		this.house.gas.markSolid();
		run.remark();
		run.emit("change");
	}
}

/** Set up the palette for the current mode. Called once at boot and again on each mode change.
 *  Rebuilds tool buttons and settings rows for the active solver. */
function setupPalette(house, builder) {
	builder = builder || pointer.builder;
	const toolGroup = $("tool-group");
	const count = $("creature-count");
	const box = $("object"), title = $("object-title"), none = $("object-none"), used = $("object-used");
	const openedRow = $("object-opened"), opened = $("door-opened");
	const settingsCard = $("house-settings");
	const houseTitle = $("house-title"), houseUsed = $("house-used");

	// Clear old tool buttons
	toolGroup.innerHTML = "";
	// Remove any previously appended settings sliders (keep the card-head)
	const keepHead = settingsCard.querySelector(".card-head");
	settingsCard.innerHTML = "";
	settingsCard.appendChild(keepHead);

	// Remove any old object-remove button
	const oldRemove = $("object-remove");
	if (oldRemove) oldRemove.remove();

	const gasDevices = run.mode !== "liquid";
	const tools = run.mode === "gas" ? GAS_TOOLS : run.mode === "liquid" ? LIQUID_TOOLS : COMBINED_TOOLS;

	// Build tool buttons
	const toolBtns = Object.keys(tools).map((name) => {
		const btn = makeButton(tools[name].label, () => builder.choose(name));
		btn.title = tools[name].hint;
		const dot = document.createElement("span");
		dot.className = "tool-dot";
		dot.style.background = tools[name].color;
		btn.prepend(dot);
		toolGroup.append(btn);
		return { name, btn };
	});

	// Object settings wiring — the opened listener reads from builder.house so it follows mode switches
	if (!opened._bound) {
		opened.addEventListener("change", () => builder.house.set({ opened: opened.checked }));
		opened._bound = true;
	}
	const removeBtn = makeButton("Remove", () => {
		builder.house.remove(builder.house.selected);
		run.emit("change");
	});
	removeBtn.id = "object-remove";
	box.append(removeBtn);

	// Settings shared by the combined palette, without duplicating the gas and liquid controls.
	const settingRows = []; // { kind?, key?, row, input, value }
	if (gasDevices) {
		for (const kind of ["heater", "blower"]) {
			for (const s of GAS_SETTINGS[kind] || []) {
				const { row, input, value } = makeSlider(s.label, s.title);
				Object.assign(input, { min: s.min, max: s.max, step: s.step });
				input.addEventListener("input", () => house.set({ [s.key]: input.valueAsNumber }));
				settingsCard.append(row);
				settingRows.push({ kind, key: s.key, unit: s.unit, row, input, value });
			}
		}
	}
	if (run.mode !== "gas") {
		const rate = makeSlider("Tap/drain rate", "How fast each tap adds and each drain removes, in cell volumes per second. Every tap and drain shares this one rate");
		Object.assign(rate.input, { min: 0, max: 32, step: 0.5 });
		rate.input.addEventListener("input", () => run.set({ sinkSource: rate.input.valueAsNumber }));
		settingsCard.append(rate.row);
		settingRows.push({ kind: "_rate", row: rate.row, input: rate.input, value: rate.value });

		const radius = makeSlider("Brush radius", "Radius of the water brush, in cells");
		Object.assign(radius.input, { min: 1, max: 6, step: 1 });
		radius.input.addEventListener("input", () => {
			builder.radius = radius.input.valueAsNumber;
			setText(radius.value, `${builder.radius} cells`);
		});
		settingsCard.append(radius.row);
		settingRows.push({ kind: "_radius", row: radius.row, input: radius.input, value: radius.value });
	}

	// Update header labels
	if (houseTitle) setText(houseTitle, run.mode === "gas" ? "House" : run.mode === "liquid" ? "Water" : "Air + water");
	if (none) none.textContent = run.mode === "gas"
		? "Click a door, heater or blower to see its settings."
		: run.mode === "liquid" ? "Click a door, tap or drain to see its settings." : "Click a fitting to see its settings.";
	if (houseUsed) houseUsed.parentElement.hidden = !gasDevices;

	const show = () => {
		const object = house.objects.get(house.selected), kind = object ? object.kind : null;
		for (const { name, btn } of toolBtns) btn.setAttribute("aria-pressed", String(builder.name === name));
		setText(count, `${house.creatures.count} creature${house.creatures.count === 1 ? "" : "s"}`);
		none.hidden = kind !== null;
		box.hidden = kind === null;
		openedRow.hidden = kind !== "door";
		if (kind) setText(title, (tools[kind] || { label: kind }).label);
		if (kind === "door") opened.checked = object.opened;

		for (const s of settingRows) {
			if (s.key) {
				s.row.hidden = kind !== s.kind;
				if (kind === s.kind && object) {
					s.input.value = String(object[s.key] ?? 0);
					setText(s.value, `${object[s.key] ?? 0}${s.unit || ""}`);
				}
			} else if (s.kind === "_rate") {
				const sinkSource = run.gas.par.sinkSource ?? 0;
				if (Math.abs(s.input.valueAsNumber - sinkSource) > 0.01) s.input.value = String(sinkSource);
				setText(s.value, `${sinkSource} cell vol/s`);
			} else if (s.kind === "_radius") {
				s.row.hidden = builder.name !== "water";
				s.input.value = String(builder.radius);
				setText(s.value, `${builder.radius} cells`);
			}
		}
		if (house.power) setText(houseUsed, watts(house.power.total));
		if (kind && house.power) setText(used, watts(house.power.at(house.selected)));
	};

	show();
	// Remove the previous mode's change listener (if any) to avoid stacking them across mode switches
	if (setupPalette._unsub) setupPalette._unsub();
	setupPalette._unsub = run.on("change", show);
}
