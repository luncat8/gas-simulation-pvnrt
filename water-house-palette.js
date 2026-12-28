// owns: choice of the water house tool, what clicks and drags build, settings of the selected object, tap/drain rate
// edit for: tools and their hints, rate and brush ranges, building with the pointer

const WATER_TOOLS = {
	wall: { label: "Wall", color: "#7d8796", hint: "Left drag: draw walls. Right: remove." },
	door: { label: "Door", color: "#d69b45", hint: "Left: place a door, also in a wall. Creatures open it. Right: remove." },
	tap: { label: "Tap", color: "#6ec6ff", hint: "Left: place a tap. It adds water at the tap/drain rate. Right: remove." },
	drain: { label: "Drain", color: "#c39bff", hint: "Left: place a drain. It removes water at the tap/drain rate. Right: remove." },
	water: { label: "Water", color: "#3b82c4", hint: "Left: add water in a round brush. Right: remove it. Drag to paint a stream." },
	creature: { label: "Creature", color: "#e6c53c", hint: "Left: place a creature. It walks with its right hand on the wall and will not step into deep water. Right: remove." },
};

/** Takes the pointer in the large view, like Builder on build.html. */
class WaterBuilder {
	name = "wall";
	stroke = null; // "wall" | "water" | "remove" | null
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
		return "build";
	}

	get tool() {
		return { hint: WATER_TOOLS[this.name].hint, actions: ["Place", "Remove"] };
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
		this.stroke = !place ? "remove" : name === "wall" ? "wall" : name === "water" ? "water" : null;
		this.sign = place ? 1 : -1;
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

	visit(cell) {
		if (this.stroke === "wall") this.house.place("wall", cell);
		else if (this.stroke === "water") this.water(cell);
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

	finish() {
		this.house.gas.markSolid();
		run.remark();
		run.emit("change");
	}
}

function setupWaterPalette(house, builder) {
	const toolGroup = $("tool-group"), count = $("creature-count");
	const box = $("object"), title = $("object-title"), none = $("object-none");
	const openedRow = $("object-opened"), opened = $("door-opened");

	const toolBtns = Object.keys(WATER_TOOLS).map((name) => {
		const btn = makeButton(WATER_TOOLS[name].label, () => builder.choose(name));
		btn.title = WATER_TOOLS[name].hint;
		const dot = document.createElement("span");
		dot.className = "tool-dot";
		dot.style.background = WATER_TOOLS[name].color;
		btn.prepend(dot);
		toolGroup.append(btn);
		return { name, btn };
	});

	opened.addEventListener("change", () => house.set({ opened: opened.checked }));
	const removeBtn = makeButton("Remove", () => {
		house.remove(house.selected);
		run.emit("change");
	});
	removeBtn.id = "object-remove";
	box.append(removeBtn);

	const rate = makeSlider("Tap/drain rate", "How fast each tap adds and each drain removes, in cell volumes per second. Every tap and drain shares this one rate");
	Object.assign(rate.input, { min: 0, max: 32, step: 0.5 });
	rate.input.addEventListener("input", () => run.set({ sinkSource: rate.input.valueAsNumber }));
	$("house-settings").append(rate.row);

	const radius = makeSlider("Brush radius", "Radius of the water brush, in cells");
	Object.assign(radius.input, { min: 1, max: 6, step: 1 });
	radius.input.addEventListener("input", () => {
		builder.radius = radius.input.valueAsNumber;
		setText(radius.value, `${builder.radius} cells`);
	});
	$("house-settings").append(radius.row);

	const show = () => {
		const object = house.objects.get(house.selected), kind = object ? object.kind : null;
		for (const { name, btn } of toolBtns) btn.setAttribute("aria-pressed", String(builder.name === name));
		setText(count, `${house.creatures.count} creature${house.creatures.count === 1 ? "" : "s"}`);
		none.hidden = kind !== null;
		box.hidden = kind === null;
		openedRow.hidden = kind !== "door";
		if (kind) setText(title, WATER_TOOLS[kind].label);
		if (kind === "door") opened.checked = object.opened;
		const sinkSource = run.gas.par.sinkSource ?? 0;
		if (Math.abs(rate.input.valueAsNumber - sinkSource) > 0.01) rate.input.value = String(sinkSource);
		setText(rate.value, `${sinkSource} cell vol/s`);
		radius.row.hidden = builder.name !== "water";
		radius.input.value = String(builder.radius);
		setText(radius.value, `${builder.radius} cells`);
	};

	show();
	run.on("change", show);
}
