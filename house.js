// owns: what the player has built: walls, doors, heaters, blowers, selection, power in use
// edit for: placing rules, default settings, doors, transfer into cell types and devices

const FITTINGS = {
	door: { opened: false },
	heater: { target: 320, power: 1000 }, // K, W
	blower: { angle: 0, speed: 10, power: 100 }, // degrees, cells/s, W
};
const POWER_SPAN = 0.5; // s the power readout averages over

/** Visit the cells between two cells, side by side, so that a line of walls has no gap at its corners. */
function trace(x0, y0, x1, y1, visit) {
	const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
	let x = x0, y = y0;
	visit(x, y);
	for (let i = 0, j = 0; i < w || j < h; ) {
		if ((i + 0.5) * h < (j + 0.5) * w) {
			x += sx;
			i++;
		} else {
			y += sy;
			j++;
		}
		visit(x, y);
	}
}

/**
 * The only writer of SOLID cells and of the device list. A wall is a SOLID cell and nothing else; doors, heaters
 * and blowers are objects by cell. It outlives a restart of the gas.
 */
class House {
	objects = new Map(); // cell -> { kind, ...settings }
	objectCells = new Int32Array(0); // for the render loop, no iterator allocation
	doors = []; // [cell, object], for the pass per tick
	selected = -1;
	recent = {}; // settings last used, by kind

	constructor(gas) {
		this.gas = gas;
		this.creatures = new Creatures(this);
		this.power = new PowerMeter(gas);
	}

	/** Build what a scene describes: lines of walls, objects, creatures and rectangles of roof. */
	load({ house: { walls = [], objects = [], creatures = [], roofs = [] } }) {
		this.objects.clear();
		this.creatures.clear();
		for (const kind in FITTINGS) this.recent[kind] = { ...FITTINGS[kind] };
		for (const line of walls) trace(...line, (x, y) => this.place("wall", this.cell(x, y)));
		for (const [kind, x, y, settings] of objects) this.objects.set(this.cell(x, y), { kind, ...FITTINGS[kind], ...settings });
		for (const [cell, { kind }] of this.objects) if (kind !== "door") this.gas.type[cell] = 0;
		for (const [x, y, facing] of creatures) this.creatures.add(this.cell(x, y), facing);
		for (const area of roofs) this.gas.cover(...area, true);
		this.selected = -1;
		this.sync();
	}

	restart() {
		this.creatures.restart();
		this.followDoors();
	}

	/** Creatures walk, then doors follow, before the gas moves. Allocates nothing. */
	step(dt) {
		this.creatures.step(dt);
		this.followDoors();
	}

	/** Index of the cell at x, y, or -1 where nothing can be built: outside and in the outdoor air. */
	cell(x, y) {
		const { N, W, type } = this.gas, cx = Math.floor(x), cy = Math.floor(y);
		if (cx < 0 || cy < 0 || cx >= N || cy >= N) return -1;
		const i = (cy + 1) * W + cx + 1;
		return type[i] === AIR ? -1 : i;
	}

	/** Whether a creature can enter. Doors never stop it. */
	passable(cell) {
		const { type, fric, wall } = this.gas;
		if (type[cell] === AIR) return false;
		return (type[cell] !== SOLID && fric[cell] < wall) || this.isDoor(cell);
	}

	isDoor(cell) {
		const object = this.objects.get(cell);
		return object !== undefined && object.kind === "door";
	}

	/** Put a wall or a new object on a cell without an object. It replaces walls, sources and sinks. */
	place(kind, cell) {
		const { type } = this.gas;
		if (cell < 0 || this.objects.has(cell)) return false;
		if (kind === "wall") {
			if (type[cell] === SOLID || this.creatures.on(cell)) return false;
			type[cell] = SOLID;
			return true;
		}
		if (this.gas.fric[cell] >= this.gas.wall) this.gas.fric[cell] = 0;
		type[cell] = 0;
		this.objects.set(cell, { kind, ...this.recent[kind] });
		this.selected = cell;
		this.sync();
		return true;
	}

	/** Remove the wall or object on a cell. Sources and sinks are drawn, not built, and stay. */
	remove(cell) {
		if (cell < 0) return false;
		if (this.gas.type[cell] === SOLID) this.gas.type[cell] = 0;
		if (!this.objects.delete(cell)) return false;
		if (this.selected === cell) this.selected = -1;
		this.sync();
		return true;
	}

	/** Change settings of the selected object. The next one of its kind starts with them. */
	set(patch) {
		const object = this.objects.get(this.selected), { kind } = object;
		Object.assign(object, patch);
		Object.assign(this.recent[kind], patch);
		this.sync();
	}

	sync() {
		this.doors = [...this.objects].filter(([, { kind }]) => kind === "door");
		this.objectCells = Int32Array.from(this.objects.keys());
		this.gas.devices.rebuild(this.objects);
		this.followDoors();
	}

	/** What the footer probe calls this cell, for objects the gas does not show. */
	probe(cell) {
		const object = this.objects.get(cell);
		return object ? object.kind : "";
	}

	/** Open while its box is ticked or a creature is in it or on the way. Worked out anew every time, never toggled. */
	followDoors() {
		const { type } = this.gas;
		for (let k = 0; k < this.doors.length; k++) {
			const cell = this.doors[k][0];
			type[cell] = this.doors[k][1].opened || this.creatures.on(cell) ? 0 : SOLID;
		}
		this.gas.markSolid();
	}
}

/** Power the devices really use, from their energy counters. */
class PowerMeter {
	samples = []; // { time, cells, used }, oldest first

	constructor(gas) {
		this.gas = gas;
	}

	/** Called a few times per second. Another set of devices or a restart begins a new average. */
	sample() {
		const { time, devices } = this.gas, { samples } = this, last = samples[samples.length - 1];
		if (last && last.time === time && this.same(last)) return;
		if (last && (last.time > time || !this.same(last))) samples.length = 0;
		samples.push({ time, cells: devices.cells, kinds: devices.kinds, used: devices.used.slice() });
		while (samples.length > 2 && time - samples[1].time >= POWER_SPAN - TICK / 2) samples.shift();
	}

	same({ cells, kinds }) {
		const { devices } = this.gas;
		return cells.length === devices.count && cells.every((cell, k) => cell === devices.cells[k] && kinds[k] === devices.kinds[k]);
	}

	/** W, NaN until there are two readings. */
	at(cell) {
		return this.mean((c) => c === cell);
	}

	get total() {
		return this.mean(() => true);
	}

	mean(counts) {
		const { samples } = this, first = samples[0], last = samples[samples.length - 1];
		if (samples.length < 2) return NaN;
		let energy = 0;
		last.cells.forEach((cell, k) => (energy += counts(cell) ? last.used[k] - first.used[k] : 0));
		return energy / (last.time - first.time);
	}
}
