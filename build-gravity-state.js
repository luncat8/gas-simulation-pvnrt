// owns: what the player built on build-gravity.html (liquid and combined): walls, doors, fittings, creatures, initial levels
// edit for: placing rules, door following, creature passability in water, level placement

const WATER_FITTINGS = {
	door: { opened: false },
	tap: {},
	drain: {},
};
const DEEP_WATER = 0.4; // fill fraction above which a creature will not step

/**
 * The only writer of SOLID, SOURCE and SINK cells on build-gravity.html (liquid mode). A wall is a SOLID cell and
 * nothing else; doors, taps and drains are objects by cell. Scene data is in 64-grid units and is
 * scaled to the live grid here, where it is placed.
 */
class WaterHouseState {
	objects = new Map(); // cell -> { kind, ...settings }
	objectCells = new Int32Array(0); // for the render loop, no iterator allocation
	doors = []; // [cell, object], for the pass per tick
	selected = -1;
	recent = {}; // settings last used, by kind

	constructor(gas) {
		this.gas = gas;
		this.creatures = new Creatures(this);
	}

	/** Build what a scene describes: wall lines, objects, creatures, then the water levels. */
	load(setup) {
		const { house: { walls = [], objects = [], creatures = [] } = {}, levels = [], seals = [] } = setup;
		// Run replaces the solver when the grid changes; the setup carries the live one.
		if (setup.gas) this.gas = setup.gas;
		const { gas } = this, { type } = gas, s = gas.N / 64;
		if (this.creatures.from.length !== gas.W * gas.W) this.creatures = new Creatures(this);
		this.objects.clear();
		this.creatures.clear();
		for (const kind in WATER_FITTINGS) this.recent[kind] = { ...WATER_FITTINGS[kind] };
		for (const [x0, y0, x1, y1] of walls)
			trace(Math.round(x0 * s), Math.round(y0 * s), Math.round(x1 * s), Math.round(y1 * s), (x, y) => this.place("wall", this.at(x, y)));
		for (const [kind, x, y, settings] of objects) {
			const cell = this.at(Math.round(x * s), Math.round(y * s));
			if (this.place(kind, cell) && settings) Object.assign(this.objects.get(cell), settings);
		}
		for (const [x, y, facing] of creatures) this.creatures.add(this.at(Math.round(x * s), Math.round(y * s)), facing);
		this.selected = -1;
		this.sync();
		// Levels are placed with doors shut and the scene's seals solid: an open doorway or stair
		// hole makes one cavity of two rooms, and one level would fill both (the works seal rule).
		for (const [cell] of this.doors) type[cell] = SOLID;
		const sealCells = [];
		for (const [x0, y0, x1, y1] of seals)
			for (let y = Math.round(y0 * s); y < Math.round((y1 + 1) * s); y++)
				for (let x = Math.round(x0 * s); x < Math.round((x1 + 1) * s); x++) {
					const cell = this.at(x, y);
					if (cell >= 0) { sealCells.push([cell, type[cell]]); type[cell] = SOLID; }
				}
		gas.markSolid();
		for (const [x, row] of levels) {
			const cell = this.at(Math.round(x * s), Math.round(row * s));
			if (cell >= 0) gas.setLevel(cell, Math.round(row * s));
		}
		for (const [cell, was] of sealCells) type[cell] = was;
		this.sync();
		gas.markSolid();
	}

	restart() {
		this.creatures.restart();
		this.followDoors();
	}

	/** Creatures walk, then doors follow, before the water moves. Allocates nothing. */
	step(dt) {
		this.creatures.step(dt);
		this.followDoors();
	}

	/** Index of the cell at x, y, or -1 outside the grid. Every interior cell can be built on. */
	cell(x, y) {
		return this.at(Math.floor(x), Math.floor(y));
	}

	at(x, y) {
		const { N, W } = this.gas;
		if (x < 0 || y < 0 || x >= N || y >= N) return -1;
		return (y + 1) * W + x + 1;
	}

	/** Whether a creature can enter. Doors never stop it; water deeper than a shin does. */
	passable(cell) {
		const { gas } = this, { type, fric, wall, W, N } = gas;
		const x = cell % W, y = Math.floor(cell / W);
		if (x < 1 || x > N || y < 1 || y > N) return false;
		if (type[cell] === SOLID && !this.isDoor(cell)) return false;
		if (fric[cell] >= wall && !this.isDoor(cell)) return false;
		return gas.surfaces.fraction(cell) <= DEEP_WATER;
	}

	isDoor(cell) {
		const object = this.objects.get(cell);
		return object !== undefined && object.kind === "door";
	}

	/** Put a wall or a new object on a cell without an object. It replaces walls, taps and drains. */
	place(kind, cell) {
		const { gas } = this, { type } = gas;
		if (cell < 0 || this.objects.has(cell)) return false;
		if (kind === "wall") {
			if (type[cell] === SOLID || this.creatures.on(cell)) return false;
			type[cell] = SOLID;
			return true;
		}
		if (gas.fric[cell] >= gas.wall) gas.fric[cell] = 0;
		if (kind === "tap") type[cell] = SOURCE;
		else if (kind === "drain") type[cell] = SINK;
		this.objects.set(cell, { kind, ...this.recent[kind] });
		this.selected = cell;
		this.sync();
		return true;
	}

	/** Remove the wall or object on a cell. A tap or drain owns its SOURCE/SINK type, so it goes with the object. */
	remove(cell) {
		const { gas } = this, { type } = gas;
		if (cell < 0) return false;
		const object = this.objects.get(cell);
		if (!object) {
			if (type[cell] !== SOLID) return false;
			type[cell] = 0;
			gas.markSolid();
			return true;
		}
		this.objects.delete(cell);
		type[cell] = 0;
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
		this.followDoors();
	}

	/** What the footer probe calls this cell, for objects the water does not show. */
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

/**
 * Combined building: walls and doors belong to both domains, taps and drains to water, and heaters
 * and blowers to air. The two type maps stay separate so a tap is never also a gas source.
 */
class CombinedHouseState extends House {
	constructor(gas) {
		super(gas);
		this.fittings = { ...FITTINGS, ...WATER_FITTINGS };
	}

	setType(cell, kind) {
		this.gas.type[cell] = kind;
		this.gas.gas.type[cell] = kind === SOLID || kind === AIR ? kind : 0;
	}

	load(setup) {
		super.load(setup);
		const { house: { objects = [] } = {}, levels = [], seals = [] } = setup;
		for (const [kind, x, y] of objects) {
			if (kind === "door") continue;
			this.setType(this.cell(Math.round(x * this.gas.N / 64), Math.round(y * this.gas.N / 64)), kind === "tap" ? SOURCE : kind === "drain" ? SINK : 0);
		}
		for (const [cell] of this.doors) this.setType(cell, SOLID);
		const sealCells = [];
		for (const [x0, y0, x1, y1] of seals)
			for (let y = Math.round(y0 * this.gas.N / 64); y < Math.round((y1 + 1) * this.gas.N / 64); y++)
				for (let x = Math.round(x0 * this.gas.N / 64); x < Math.round((x1 + 1) * this.gas.N / 64); x++) {
					const cell = this.at(x, y);
					if (cell >= 0) { sealCells.push([cell, this.gas.type[cell]]); this.setType(cell, SOLID); }
				}
		this.gas.markSolid();
		for (const [x, row] of levels) {
			const cell = this.cell(Math.round(x * this.gas.N / 64), Math.round(row * this.gas.N / 64));
			if (cell >= 0) this.gas.setLevel(cell, Math.round(row * this.gas.N / 64));
		}
		for (const [cell, was] of sealCells) this.setType(cell, was);
		this.sync();
		this.gas.markSolid();
	}

	at(x, y) {
		const { N, W } = this.gas;
		if (x < 0 || y < 0 || x >= N || y >= N) return -1;
		return (y + 1) * W + x + 1;
	}

	cell(x, y) {
		const cell = this.at(Math.floor(x), Math.floor(y));
		if (cell < 0) return -1;
		return this.gas.gas.type[cell] === AIR ? -1 : cell;
	}

	place(kind, cell) {
		const { gas } = this;
		if (cell < 0 || this.objects.has(cell)) return false;
		if (kind === "wall") {
			if (gas.type[cell] === SOLID || this.creatures.on(cell)) return false;
			this.setType(cell, SOLID);
			return true;
		}
		if (gas.fric[cell] >= gas.wall) gas.fric[cell] = 0;
		this.setType(cell, kind === "tap" ? SOURCE : kind === "drain" ? SINK : 0);
		this.objects.set(cell, { kind, ...this.recent[kind] });
		this.selected = cell;
		this.sync();
		return true;
	}

	remove(cell) {
		if (cell < 0) return false;
		const object = this.objects.get(cell);
		if (!object) {
			if (this.gas.type[cell] !== SOLID) return false;
			this.setType(cell, 0);
			this.gas.markSolid();
			return true;
		}
		this.objects.delete(cell);
		this.setType(cell, 0);
		if (this.selected === cell) this.selected = -1;
		this.sync();
		return true;
	}

	passable(cell) {
		const { gas } = this, { type, fric, wall, W, N } = gas;
		const x = cell % W, y = Math.floor(cell / W);
		if (x < 1 || x > N || y < 1 || y > N) return false;
		if (gas.gas.type[cell] === AIR) return false;
		if (type[cell] === SOLID && !this.isDoor(cell)) return false;
		if (fric[cell] >= wall && !this.isDoor(cell)) return false;
		return gas.surfaces.fraction(cell) <= DEEP_WATER;
	}

	followDoors() {
		for (let k = 0; k < this.doors.length; k++) {
			const cell = this.doors[k][0];
			this.setType(cell, this.doors[k][1].opened || this.creatures.on(cell) ? 0 : SOLID);
		}
		this.gas.markSolid();
	}
}
