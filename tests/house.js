// owns: automated checks of the house objects, creatures and scenes
// edit for: placement rules, line drawing, walking, doors, mass balance

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const v8 = require("v8");
const vm = require("vm");
const { load } = require("../experiments/load.js");

const { Gas, TICK, SOLID, AIR, DEFAULTS, SCENES, HOUSE_SCENES, loadScene, House, Creatures, setHouseContext, TOOL_WALL, TOOL_DOOR, TOOL_HEATER, TOOL_BLOWER, TOOL_CREATURE } = load("root");

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

const index = (g, x, y) => (y + 1) * g.W + x + 1;
const isOutdoor = (g, x, y) => x <= 0 || x >= g.N - 1 || y <= 0 || y >= g.N - 1;
const ticks = (gas, creatures, count) => { for (let k = 0; k < count; k++) { creatures.step(gas, TICK); gas.step(); } };

function emptyPlot(n = 43) {
	const gas = new Gas(n, { ...DEFAULTS, momentum: true, depletion: 0, conduct: 0, airT: 270 });
	gas.reset(gas.par.airP, gas.par.airT);
	const { N, W, type } = gas;
	for (let k = 0; k < N; k++) {
		type[(k + 1) * W + 1] = AIR;
		type[(k + 1) * W + N] = AIR;
		type[W + (k + 1)] = AIR;
		type[N * W + (k + 1)] = AIR;
	}
	gas.markSolid();
	const house = new House(gas);
	const creatures = new Creatures(gas);
	setHouseContext(house, creatures);
	return { gas, house, creatures };
}

function startingHouse() {
	const gas = new Gas(64, { ...DEFAULTS });
	const house = new House(gas);
	const creatures = new Creatures(gas);
	setHouseContext(house, creatures);
	loadScene(gas, "house", HOUSE_SCENES);
	return { gas, house, creatures };
}

describe("place, replace and remove", () => {
	it("places each object, transfers to type and the device list, and removes it cleanly", () => {
		const { gas, house, creatures } = emptyPlot(20);
		const wallCell = house.place(5, 5, TOOL_WALL, creatures);
		assert.equal(wallCell, index(gas, 5, 5));
		assert.equal(gas.type[wallCell], SOLID);
		assert.equal(house.objects.size, 0);
		assert.equal(gas.devices.count, 0);

		// replace the wall with each object kind
		const doorCell = house.place(5, 7, TOOL_DOOR, creatures);
		assert.equal(doorCell, index(gas, 5, 7));
		assert.equal(gas.type[doorCell], SOLID); // closed door is a wall
		assert.equal(house.objects.get(doorCell).kind, TOOL_DOOR);
		assert.equal(house.doorCount, 1);
		assert.equal(gas.devices.count, 0); // a closed door is a wall, not a device

		const heaterCell = house.place(5, 9, TOOL_HEATER, creatures);
		assert.equal(gas.type[heaterCell], 0);
		assert.equal(house.objects.get(heaterCell).kind, TOOL_HEATER);
		assert.equal(gas.devices.heaterCount, 1);
		assert.equal(gas.devices.blowerCount, 0);

		const blowerCell = house.place(5, 11, TOOL_BLOWER, creatures);
		assert.equal(gas.type[blowerCell], 0);
		assert.equal(house.objects.get(blowerCell).kind, TOOL_BLOWER);
		assert.equal(gas.devices.blowerCount, 1);

		// remove the devices and the wall
		house.remove(blowerCell);
		house.remove(heaterCell);
		house.remove(doorCell);
		house.remove(wallCell);

		assert.equal(house.objects.size, 0);
		assert.equal(house.doorCount, 0);
		assert.equal(gas.devices.count, 0);
		assert.equal(gas.type[wallCell], 0);
		assert.equal(gas.type[doorCell], 0);

		// after removing all, the empty plot is the empty plot
		for (let y = 0; y < gas.N; y++)
			for (let x = 0; x < gas.N; x++) {
				const cell = index(gas, x, y), t = gas.type[cell];
				if (isOutdoor(gas, x, y)) assert.equal(t, AIR);
				else assert.equal(t, 0);
			}
	});

	it("remembers the last-used settings of each kind", () => {
		const { gas, house, creatures } = emptyPlot(20);
		house.place(5, 5, TOOL_DOOR, creatures);
		house.selected = index(gas, 5, 5);
		house.setSetting({ opened: true });
		const second = house.place(5, 9, TOOL_DOOR, creatures);
		assert.equal(house.objects.get(second).opened, true);
		assert.equal(gas.type[second], 0); // visible at once, even paused
	});

	it("refuses placement on the outdoor ring and on a creature", () => {
		const { gas, house, creatures } = emptyPlot(21);
		const cell = index(gas, 2, 2);
		creatures.add(2, 2, 0);
		assert.equal(house.place(0, 10, TOOL_WALL, creatures), null); // outdoor ring
		assert.equal(house.place(20, 10, TOOL_WALL, creatures), null); // outdoor ring
		assert.equal(house.place(10, 0, TOOL_WALL, creatures), null); // outdoor ring
		assert.equal(house.place(2, 2, TOOL_WALL, creatures), null); // creature stands here
		assert.equal(house.place(2, 2, TOOL_WALL, creatures), null); // twice: still refused
		assert.equal(house.place(10, 10, TOOL_WALL, creatures), index(gas, 10, 10));
		assert.equal(creatures.count, 1);
	});
});

describe("wall line", () => {
	function expectLine(gas, x0, y0, x1, y1) {
		const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
		for (let k = 0; k <= steps; k++) {
			const t = steps === 0 ? 0 : k / steps;
			const x = Math.round(x0 + (x1 - x0) * t), y = Math.round(y0 + (y1 - y0) * t);
			assert.equal(gas.type[index(gas, x, y)], SOLID, `missing wall at ${x}, ${y} on line from ${x0}, ${y0}`);
		}
	}

	it("draws a wall line with a fast drag in any direction", () => {
		const { gas, house, creatures } = emptyPlot(44);
		house.placeLine(3, 3, 40, 3, creatures);
		expectLine(gas, 3, 3, 40, 3);
		house.placeLine(3, 3, 3, 40, creatures);
		expectLine(gas, 3, 3, 3, 40);
		house.placeLine(3, 40, 40, 3, creatures);
		expectLine(gas, 3, 40, 40, 3);
		house.placeLine(3, 3, 40, 40, creatures);
		expectLine(gas, 3, 3, 40, 40);
	});

	it("skips cells that hold anything", () => {
		const { gas, house, creatures } = emptyPlot(44);
		const doorCell = house.place(6, 6, TOOL_DOOR, creatures);
		house.placeLine(6, 3, 6, 20, creatures);
		assert.equal(house.objects.get(doorCell).kind, TOOL_DOOR); // skipped, not replaced
		assert.equal(gas.type[doorCell], SOLID);
		const wallCell = index(gas, 6, 10);
		assert.equal(gas.type[wallCell], SOLID);
	});
});

describe("creatures in the starting house", () => {
	it("never walks into a wall, from every free cell and direction", () => {
		const { gas, house, creatures } = startingHouse();
		for (let y = 1; y < gas.N - 1; y++)
			for (let x = 1; x < gas.N - 1; x++) {
				const cell = index(gas, x, y);
				if (gas.type[cell] !== 0 || house.objects.has(cell)) continue;
				for (let dir = 0; dir < 4; dir++) {
					creatures.reset();
					creatures.add(x, y, dir);
					let distinct = 0;
					const seen = new Set();
					for (let step = 0; step < 400; step++) {
						creatures.step(gas, TICK);
						const cx = creatures.cx[0], cy = creatures.cy[0];
						assert.ok(cx >= 0 && cx < gas.N && cy >= 0 && cy < gas.N, `out of bounds at (${cx}, ${cy}) from (${x}, ${y}) dir ${dir}`);
						const t = gas.type[index(gas, cx, cy)];
						assert.ok(t !== SOLID && t !== AIR, `(${cx}, ${cy}) is ${t} at step ${step} from (${x}, ${y}) dir ${dir}`);
						if (!seen.has(cx * 100 + cy)) { seen.add(cx * 100 + cy); distinct++; }
					}
					assert.ok(distinct > 4, `creature from (${x}, ${y}) dir ${dir} barely moved: ${distinct} cells`);
				}
			}
	});

	it("passes through the doors on the walls it follows", () => {
		const { gas, house, creatures } = startingHouse();
		// inner door: left room, heading right toward the inner wall
		creatures.reset();
		creatures.add(20, 31, 0);
		let inRightRoom = false;
		for (let step = 0; step < 400; step++) {
			creatures.step(gas, TICK);
			if (creatures.cx[0] === 33) inRightRoom = true; // beyond the inner wall
		}
		assert.ok(inRightRoom, "creature should pass through the inner door");

		// front door: yard, heading right toward the front door
		creatures.reset();
		creatures.add(5, 32, 0);
		let inLeftRoom = false;
		for (let step = 0; step < 400; step++) {
			creatures.step(gas, TICK);
			if (creatures.cx[0] === 11) inLeftRoom = true; // inside the left room
		}
		assert.ok(inLeftRoom, "creature should pass through the front door");
	});

	it("keeps a door open until both creatures have left it", () => {
		const { gas, house, creatures } = startingHouse();
		const frontDoorCell = house.doorCells[0]; // the door in the left wall
		creatures.reset();
		creatures.add(5, 32, 0); // yard, heading toward the door
		creatures.add(11, 32, 2); // left room, heading toward the door
		for (let step = 0; step < 400; step++) {
			creatures.step(gas, TICK);
			if (creatures.occupies(frontDoorCell)) {
				assert.notEqual(gas.type[frontDoorCell], SOLID, "door must stay open while creatures are in or entering it");
			}
		}
	});
});

describe("doors", () => {
	it("closes once a creature leaves, even with the box unticked", () => {
		const { gas, house, creatures } = startingHouse();
		const frontDoorCell = house.doorCells[0];
		creatures.reset();
		creatures.add(10, 32, 0); // inside the front door cell
		creatures.step(gas, TICK);
		assert.equal(gas.type[frontDoorCell], 0); // opens for the creature in it
		let closed = false;
		for (let step = 0; step < 400; step++) {
			creatures.step(gas, TICK);
			if (gas.type[frontDoorCell] === SOLID && !creatures.occupies(frontDoorCell)) {
				closed = true;
				break;
			}
		}
		assert.ok(closed, "door must close once the creature has left");
	});

	it("keeps an opened door open across ticks", () => {
		const { gas, house, creatures } = startingHouse();
		const frontDoorCell = house.doorCells[0];
		house.selected = frontDoorCell;
		house.setSetting({ opened: true });
		assert.equal(gas.type[frontDoorCell], 0);
		creatures.step(gas, TICK);
		assert.equal(gas.type[frontDoorCell], 0, "ticked open door must stay open");
	});

	it("unticking the box waits until the door is free", () => {
		const { gas, house, creatures } = startingHouse();
		const frontDoorCell = house.doorCells[0];
		creatures.reset();
		creatures.add(10, 32, 0); // inside the door cell
		house.selected = frontDoorCell;
		house.setSetting({ opened: true }); // box ticked
		assert.equal(gas.type[frontDoorCell], 0);
		// untick the box while a creature is in the door
		house.setSetting({ opened: false });
		assert.equal(gas.type[frontDoorCell], 0); // stays open while the creature is inside
		for (let step = 0; step < 400; step++) {
			creatures.step(gas, TICK);
			if (gas.type[frontDoorCell] === SOLID && !creatures.occupies(frontDoorCell)) return; // closed behind
		}
		assert.fail("unticked door should close behind the creature");
	});
});

describe("60 seconds of the starting house", () => {
	it("balances mass and allocates nothing per tick", () => {
		const { gas, house, creatures } = startingHouse();
		const steps = Math.round(60 / TICK); // 60 simulated seconds
		ticks(gas, creatures, steps);
		const error = Math.abs(gas.mass - (gas.mass0 + gas.massIn - gas.massOut)) / Math.max(gas.mass0, gas.massIn);
		assert.ok(error < 1e-6, `mass balance error ${error}`);

		// creatures and doors allocate nothing per tick
		let least = Infinity;
		for (let trial = 0; trial < 8; trial++) {
			gc();
			const before = process.memoryUsage().heapUsed;
			ticks(gas, creatures, 1000);
			least = Math.min(least, process.memoryUsage().heapUsed - before);
		}
		const numbersPerTick = least / 1000 / 16;
		assert.ok(numbersPerTick < 0.5, `${numbersPerTick} heap numbers per tick`);
	});
});

describe("starting house", () => {
	it("is built as designed", () => {
		const { gas, house, creatures } = startingHouse();
		assert.equal(gas.N, 64);
		assert.equal(house.objects.size, 4); // 2 doors, 1 heater, 1 blower
		assert.equal(creatures.count, 2);
		assert.equal(gas.type[index(gas, 0, 0)], AIR); // outdoor ring
		// outer walls
		assert.equal(gas.type[index(gas, 10, 20)], SOLID);
		assert.equal(gas.type[index(gas, 10, 32)], SOLID); // front door closed
		assert.equal(gas.type[index(gas, 53, 20)], SOLID);
		assert.equal(gas.type[index(gas, 32, 20)], SOLID); // inner wall (door at y=31)
		assert.equal(gas.devices.heaterCount, 1);
		assert.equal(gas.devices.blowerCount, 1);
		assert.equal(house.doorCount, 2);
	});
});
