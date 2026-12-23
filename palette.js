// owns: choice of the building tool, what clicks and drags build, settings of the selected object, power readouts
// edit for: tools and their hints, setting ranges, building with the pointer

const BUILD_TOOLS = {
	wall: { label: "Wall", color: "#7d8796", hint: "Left drag: draw walls. Right: remove." },
	door: { label: "Door", color: "#d69b45", hint: "Left: place a door, also in a wall. Creatures open it. Right: remove." },
	heater: { label: "Heater", color: "#e05536", hint: "Left: place a heater or cooler. Right: remove." },
	blower: { label: "Blower", color: "#54a8d8", hint: "Left: place a blower. Right: remove." },
	creature: { label: "Creature", color: "#e6c53c", hint: "Left: place a creature. It walks with its right hand on the wall. Right: remove." },
	roof: { label: "Roof", color: "#8f98a6", hint: "Left drag: roof over a rectangle, keeps out sun and night sky. Right drag: remove it." },
	draw: { label: "Draw", color: "#c9ccd3", hint: "Draw in the field of the large view. Choose the field in its corner: pressure, temperature, friction, ground." },
};

const SETTINGS = {
	door: [],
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

/** Takes the pointer in the large view, unless the tool is Draw. */
class Builder {
	name = "wall";
	stroke = null; // "wall" | "remove" | null
	x = 0; // last cell of the stroke
	y = 0;

	constructor(house) {
		this.house = house;
	}

	get active() {
		return this.name !== "draw";
	}

	get brush() {
		return this.name === "roof" ? "roof" : "build";
	}

	get tool() {
		return { hint: BUILD_TOOLS[this.name].hint, actions: this.name === "roof" ? ["Roof", "Open"] : ["Place", "Remove"] };
	}

	choose(name) {
		this.name = name;
		run.emit("change");
	}

	/** Whether Draw may put a source or sink here. */
	free(cell) {
		return !this.house.objects.has(cell);
	}

	press(x, y, place) {
		const { house, name } = this, cell = house.cell(x, y);
		this.x = Math.floor(x);
		this.y = Math.floor(y);
		this.stroke = !place ? "remove" : name === "wall" ? "wall" : null;
		if (place && house.objects.has(cell)) house.selected = cell;
		else if (this.stroke) this.visit(cell);
		else if (name === "creature") {
			if (cell >= 0 && house.passable(cell)) house.creatures.add(cell);
		} else house.place(name, cell);
		this.finish();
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

	/** A creature goes before the floor it stands on. */
	visit(cell) {
		if (this.stroke === "wall") this.house.place("wall", cell);
		else if (!this.house.creatures.remove(cell)) this.house.remove(cell);
	}

	finish() {
		run.remark();
		run.emit("change");
	}
}

function setupPalette(house, builder) {
	const toolGroup = $("tool-group"), count = $("creature-count");
	const box = $("object"), title = $("object-title"), used = $("object-used"), none = $("object-none");
	const openedRow = $("object-opened"), opened = $("door-opened"), total = $("house-used");

	const toolBtns = Object.keys(BUILD_TOOLS).map((name) => {
		const btn = makeButton(BUILD_TOOLS[name].label, () => builder.choose(name));
		btn.title = BUILD_TOOLS[name].hint;
		const dot = document.createElement("span");
		dot.className = "tool-dot";
		dot.style.background = BUILD_TOOLS[name].color;
		btn.prepend(dot);
		toolGroup.append(btn);
		return { name, btn };
	});

	const sliders = Object.entries(SETTINGS).flatMap(([kind, settings]) =>
		settings.map(({ key, label, min, max, step, unit, title }) => {
			const { row, input, value } = makeSlider(label, title);
			Object.assign(input, { min, max, step });
			input.addEventListener("input", () => {
				house.set({ [key]: input.valueAsNumber });
				show();
			});
			box.append(row);
			return { kind, key, unit, row, input, value };
		}),
	);
	opened.addEventListener("change", () => house.set({ opened: opened.checked }));
	const removeBtn = makeButton("Remove", () => {
		house.remove(house.selected);
		run.emit("change");
	});
	removeBtn.id = "object-remove";
	box.append(removeBtn);

	const transfer = makeSlider("Heat transfer", "Heat mixing between gas cells (cells²/s). Ground and walls have their own exchange");
	Object.assign(transfer.input, { min: 0, max: CONDUCT_RANGE, step: 1 });
	transfer.input.addEventListener("input", () => run.set({ conduct: conductValue(transfer.input.valueAsNumber) }));
	$("house-settings").append(transfer.row);

	const show = () => {
		const object = house.objects.get(house.selected), kind = object ? object.kind : null;
		for (const { name, btn } of toolBtns) btn.setAttribute("aria-pressed", String(builder.name === name));
		setText(count, `${house.creatures.count} creature${house.creatures.count === 1 ? "" : "s"}`);
		none.hidden = kind !== null;
		box.hidden = kind === null;
		openedRow.hidden = kind !== "door";
		used.hidden = kind === null || kind === "door";
		if (kind) setText(title, BUILD_TOOLS[kind].label);
		if (kind === "door") opened.checked = object.opened;
		for (const slider of sliders) {
			slider.row.hidden = slider.kind !== kind;
			if (slider.kind !== kind) continue;
			slider.input.value = String(object[slider.key]);
			setText(slider.value, `${object[slider.key]} ${slider.unit}`);
		}
		transfer.input.value = String(conductPosition(run.gas.par.conduct));
		setText(transfer.value, String(Number(run.gas.par.conduct.toPrecision(2))));
		tell();
	};

	const tell = () => {
		const object = house.objects.get(house.selected);
		if (object && object.kind !== "door") setText(used, `used ${watts(house.power.at(house.selected))} of ${object.power} W`);
		setText(total, `${watts(house.gas.devices.count ? house.power.total : 0)} W`);
	};

	show();
	run.on("change", show);
	run.on("hud", () => {
		house.power.sample();
		tell();
	});
}
