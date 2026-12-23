// owns: the house objects (wall, door, heater, blower), placement, selection, device list
// edit for: object kinds, placement rules, settings, rebuild triggers

// Tool tokens shared with the palette and the pointer builder. Walls are SOLID cells
// without an object; doors, heaters and blowers are entries of the objects map.
const TOOL_WALL = "wall";
const TOOL_DOOR = "door";
const TOOL_HEATER = "heater";
const TOOL_BLOWER = "blower";
const TOOL_CREATURE = "creature";

const DOOR_DEFAULT = { opened: false };
const HEATER_DEFAULT = { target: 320, power: 1000 };
const BLOWER_DEFAULT = { angle: 0, speed: 10, power: 100 };

class House {
	objects = new Map(); // padded cell index -> { kind, cell, opened|target|power|angle|speed }
	selected = null; // selected cell, or null
	// last-used settings per kind, so a new object starts where the last one left off
	settings = {};
	// flat, per-tick door view: the tick opens doors without a Map scan
	doorCount = 0;
	doorCells = new Int32Array(0);
	doorOpened = new Uint8Array(0);

	constructor(gas) {
		this.gas = gas;
		this.reset();
	}

	reset() {
		this.objects.clear();
		this.selected = null;
		this.settings = {
			[TOOL_DOOR]: { ...DOOR_DEFAULT },
			[TOOL_HEATER]: { ...HEATER_DEFAULT },
			[TOOL_BLOWER]: { ...BLOWER_DEFAULT },
		};
		this.doorCount = 0;
		this.doorCells = new Int32Array(0);
		this.doorOpened = new Uint8Array(0);
	}

	index(x, y) { return (y + 1) * this.gas.W + x + 1; }
	inExtent(x, y) { const n = this.gas.N; return x >= 0 && x < n && y >= 0 && y < n; }
	// The outermost ring is outdoor air; nothing may be built there.
	outdoor(x, y) { const n = this.gas.N; return x <= 0 || x >= n - 1 || y <= 0 || y >= n - 1; }

	objectAt(cell) { return this.objects.get(cell) ?? null; }

	/** Place `tool` at (x, y). Returns the placed/selected cell, or null if refused.
	 *  `quiet` means a drag line step: no selection changes, skip objects instead of selecting them. */
	place(x, y, tool, creatures, quiet = false) {
		if (!this.inExtent(x, y) || this.outdoor(x, y)) return null;
		const cell = this.index(x, y);
		const obj = this.objects.get(cell);

		if (tool === TOOL_CREATURE) {
			if (obj || this.gas.type[cell] !== 0 || (creatures && creatures.occupies(cell))) return null;
			creatures.add(x, y, 0);
			return cell;
		}

		if (obj) {
			if (!quiet) this.selected = cell; // clicking an object selects it, whatever the tool
			return quiet ? null : cell;
		}

		const type = this.gas.type[cell];
		if (type === AIR) return null;
		const occupied = creatures && creatures.occupies(cell);

		if (tool === TOOL_WALL) {
			if (occupied) return null; // a creature stands here or is entering
			if (type === SOLID) {
				if (!quiet) this.selected = cell; // just select the bare wall
				return cell;
			}
			if (type !== 0) return null;
			this.gas.type[cell] = SOLID;
			if (!quiet) this.selected = cell;
			return cell;
		}

		// Door, heater or blower: empty cell, or replace a bare wall with the object.
		if (type !== 0 && type !== SOLID) return null;

		if (tool === TOOL_DOOR) {
			const s = this.settings[TOOL_DOOR];
			this.objects.set(cell, { kind: TOOL_DOOR, cell, opened: s.opened });
			this.gas.type[cell] = s.opened ? 0 : SOLID; // visible at once, even paused
		} else if (tool === TOOL_HEATER) {
			const s = this.settings[TOOL_HEATER];
			this.objects.set(cell, { kind: TOOL_HEATER, cell, target: s.target, power: s.power });
			this.gas.type[cell] = 0;
		} else if (tool === TOOL_BLOWER) {
			const s = this.settings[TOOL_BLOWER];
			this.objects.set(cell, { kind: TOOL_BLOWER, cell, angle: s.angle, speed: s.speed, power: s.power });
			this.gas.type[cell] = 0;
		} else {
			return null;
		}
		this.rebuildDerived();
		this.rebuildDevices();
		if (!quiet) this.selected = cell;
		return cell;
	}

	/** Paint walls along a segment; cells holding anything are skipped. Returns the last cell placed. */
	placeLine(x0, y0, x1, y1, creatures) {
		const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
		let placed = null;
		for (let k = 0; k <= steps; k++) {
			const t = steps === 0 ? 0 : k / steps;
			const cell = this.place(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), TOOL_WALL, creatures, true);
			if (cell !== null) placed = cell;
		}
		return placed;
	}

	/** Remove the object or wall at `cell`. */
	remove(cell) {
		const obj = this.objects.get(cell);
		if (obj) {
			this.objects.delete(cell);
			if (obj.kind === TOOL_DOOR) this.rebuildDerived();
			else this.rebuildDevices();
			this.gas.type[cell] = 0; // a closed door was SOLID; a device was gas
			if (this.selected === cell) this.selected = null;
			return;
		}
		if (this.gas.type[cell] === SOLID) {
			this.gas.type[cell] = 0;
			if (this.selected === cell) this.selected = null;
		}
	}

	select(cell) {
		const obj = this.objects.get(cell);
		if (obj || this.gas.type[cell] === SOLID) this.selected = cell;
		else this.selected = null;
	}

	/** Update the selected object's settings. */
	setSetting(patch) {
		if (this.selected === null) return;
		const obj = this.objects.get(this.selected);
		if (!obj) return;
		Object.assign(obj, patch);
		Object.assign(this.settings[obj.kind], patch); // remember for the next of this kind
		if (obj.kind === TOOL_DOOR) {
			// a ticked box opens the door right away, even paused. Unticking leaves the tick
			// to decide: the door stays open until the creatures inside it have left.
			if (obj.opened) this.gas.type[obj.cell] = 0;
			this.rebuildDerived();
		} else if (obj.kind === TOOL_HEATER || obj.kind === TOOL_BLOWER) {
			this.rebuildDevices();
		}
	}

	// Rebuild the flat door arrays from the objects map. Edit only, never per tick.
	rebuildDerived() {
		let n = 0;
		for (const obj of this.objects.values()) if (obj.kind === TOOL_DOOR) n++;
		this.doorCount = n;
		const cells = new Int32Array(n), opened = new Uint8Array(n);
		let k = 0;
		for (const obj of this.objects.values()) {
			if (obj.kind !== TOOL_DOOR) continue;
			cells[k] = obj.cell;
			opened[k] = obj.opened ? 1 : 0;
			k++;
		}
		this.doorCells = cells;
		this.doorOpened = opened;
	}

	// Rebuild gas.devices from the heater and blower objects. Edit only.
	rebuildDevices() {
		const list = [];
		for (const obj of this.objects.values()) {
			if (obj.kind === TOOL_HEATER) list.push({ kind: TOOL_HEATER, cell: obj.cell, target: obj.target, power: obj.power });
			else if (obj.kind === TOOL_BLOWER) list.push({ kind: TOOL_BLOWER, cell: obj.cell, angle: obj.angle, speed: obj.speed, power: obj.power });
		}
		this.gas.devices.rebuild(list);
	}
}

if (typeof module !== "undefined" && module.exports)
	module.exports = { House, TOOL_WALL, TOOL_DOOR, TOOL_HEATER, TOOL_BLOWER, TOOL_CREATURE };
