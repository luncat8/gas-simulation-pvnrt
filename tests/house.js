// owns: automated checks of building, doors, creatures and the starting house
// edit for: placing rules, right-hand rule, doors, restart, power readout

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("vm");
const v8 = require("v8");
const { load } = require("../experiments/load.js");

const { Gas, House, HOUSE_SCENES, DEFAULTS, loadScene, trace, TICK, SOLID, SOURCE, SINK, AIR, HEATER, BLOWER, R, P0 } = load("root");

const KINDS = ["door", "heater", "blower"];

function open(id = "empty") {
	const gas = new Gas(64, { ...DEFAULTS }), house = new House(gas), setup = loadScene(gas, id, HOUSE_SCENES);
	house.load(setup);
	return { gas, house, setup, at: (x, y) => (y + 1) * gas.W + x + 1 };
}

function room(house, x0, y0, x1, y1) {
	for (const line of [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]])
		trace(...line, (x, y) => house.place("wall", house.cell(x, y)));
}

function run({ gas, house }, seconds, watch) {
	for (let k = 0; k < Math.round(seconds / TICK); k++) {
		house.step(TICK);
		gas.step();
		if (watch) watch();
	}
}

/** Steps of creatures alone, without the gas. */
function walk(house, cells, watch) {
	for (let k = 0; k < cells * 20; k++) {
		house.step(TICK);
		if (watch) watch();
	}
}

describe("building", () => {
	it("places, replaces and removes every object, back to the empty plot", () => {
		const { gas, house, at } = open(), empty = gas.type.slice();
		KINDS.forEach((kind, k) => {
			const cell = at(10 + k, 10);
			assert.ok(house.place("wall", cell));
			assert.equal(gas.type[cell], SOLID);
			assert.ok(house.place(kind, cell), "replaces the wall");
			assert.equal(house.selected, cell);
			assert.equal(gas.type[cell], kind === "door" ? SOLID : 0);
			assert.ok(!house.place("wall", cell) && !house.place("door", cell), "keeps the object");
		});
		assert.deepEqual([...gas.devices.cells], [at(11, 10), at(12, 10)]);
		assert.deepEqual([...gas.devices.kinds], [HEATER, BLOWER]);
		KINDS.forEach((_, k) => house.remove(at(10 + k, 10)));
		assert.deepEqual(gas.type, empty);
		assert.equal(gas.devices.count, 0);
		assert.equal(house.selected, -1);
	});

	it("starts a new object with the settings last used for its kind", () => {
		const { house, at } = open();
		house.place("heater", at(5, 5));
		house.set({ target: 350 });
		house.place("blower", at(6, 5));
		house.place("heater", at(7, 5));
		assert.deepEqual(house.objects.get(at(7, 5)), { kind: "heater", target: 350, power: 1000 });
		assert.equal(house.objects.get(at(6, 5)).speed, 10);
	});

	it("draws lines without gaps in any direction", () => {
		for (const [x, y] of [[20, 0], [0, 20], [-20, 3], [7, -20], [13, 13], [-11, 17], [-20, -20]]) {
			const cells = [];
			trace(30, 30, 30 + x, 30 + y, (cx, cy) => cells.push([cx, cy]));
			assert.deepEqual(cells[0], [30, 30]);
			assert.deepEqual(cells[cells.length - 1], [30 + x, 30 + y]);
			assert.equal(cells.length, Math.abs(x) + Math.abs(y) + 1);
			for (let k = 1; k < cells.length; k++)
				assert.equal(Math.abs(cells[k][0] - cells[k - 1][0]) + Math.abs(cells[k][1] - cells[k - 1][1]), 1);
		}
	});

	it("refuses the outdoor ring, and a wall on a creature", () => {
		const { gas, house, at } = open();
		for (const [x, y] of [[0, 5], [63, 5], [5, 0], [5, 63], [-1, 5], [70, 70]])
			for (const kind of ["wall", ...KINDS]) assert.ok(!house.place(kind, house.cell(x, y)));
		house.creatures.add(at(20, 20));
		assert.ok(!house.place("wall", at(20, 20)));
		walk(house, 0.5);
		assert.ok(!house.place("wall", at(20, 20)) && !house.place("wall", at(21, 20)), "nor on the way");
		assert.ok(house.place("heater", at(20, 20)));
		gas.cover(18, 18, 22, 22, true);
		assert.equal(gas.roof[at(20, 20)], 1);
	});

	it("keeps roofs and objects apart", () => {
		const { gas, house, at } = open();
		gas.cover(10, 10, 20, 20, true);
		const roof = gas.roof.slice();
		house.place("door", at(12, 12));
		house.place("wall", at(13, 12));
		house.remove(at(13, 12));
		assert.deepEqual(gas.roof, roof);
		const type = gas.type.slice();
		gas.cover(5, 5, 30, 30, false);
		assert.deepEqual(gas.type, type);
		assert.equal(house.objects.size, 1);
	});

	it("clears a friction wall under a placed object and names it for the probe", () => {
		const { gas, house, at } = open(), cell = at(5, 5);
		gas.fric[cell] = gas.wall + 1;
		house.place("heater", cell);
		assert.equal(gas.solid[cell], 0);
		assert.equal(gas.fric[cell], 0);
		assert.deepEqual([...gas.devices.cells], [cell]);
		assert.deepEqual([...house.objectCells], [cell]);
		assert.equal(house.probe(cell), "heater");
		run({ gas, house }, 0.1);
		assert.ok(gas.devices.usedAt(cell) > 0);
	});

	it("replaces a source with an object, and leaves sources when removing", () => {
		const { gas, house, at } = open();
		gas.type[at(5, 5)] = SOURCE;
		gas.type[at(6, 5)] = SINK;
		house.place("heater", at(5, 5));
		assert.equal(gas.type[at(5, 5)], 0);
		house.remove(at(6, 5));
		assert.equal(gas.type[at(6, 5)], SINK);
	});

	it("keeps the building and what was painted through a restart", () => {
		const world = open("house"), { gas, house, setup, at } = world;
		house.place("heater", at(40, 30));
		gas.type[at(50, 50)] = SOURCE;
		gas.mapBrush(gas.fric, 10, 10, 5);
		gas.holdBrush(55, 10, 400, true);
		run(world, 3);
		const kept = [gas.fric, gas.held, gas.roof].map((a) => a.slice()), objects = [...house.objects.keys()];
		gas.settle(setup.start.P, setup.start.T);
		house.restart();
		assert.deepEqual([gas.fric, gas.held, gas.roof], kept);
		assert.deepEqual([...house.objects.keys()], objects);
		assert.equal(gas.type[at(50, 50)], SOURCE);
		assert.deepEqual([...house.creatures.from.slice(0, 2)], [at(40, 41), at(8, 34)]);
		for (let i = 0; i < gas.ground.length; i++) assert.equal(gas.ground[i], gas.held[i] ? 400 : 270);
		assert.ok(gas.T.every((t) => t === 270));
		assert.ok(gas.devices.used.every((e) => e === 0));
		assert.equal(gas.time, 0);
	});
});

describe("doors", () => {
	it("hold the pressure of a closed room and let it out when opened", () => {
		const world = open(), { gas, house, at } = world, inside = at(15, 15);
		room(house, 10, 10, 20, 20);
		house.place("door", at(20, 15));
		for (let y = 11; y < 20; y++) for (let x = 11; x < 20; x++) {
			gas.n[at(x, y)] *= 2;
			gas.U[at(x, y)] *= 2;
		}
		run(world, 5);
		assert.ok(R * gas.U[inside] > 1.9 * P0);
		house.set({ opened: true });
		run(world, 5);
		assert.ok(R * gas.U[inside] < 1.1 * P0);
	});

	it("stay open until the last of two creatures has left", () => {
		const { gas, house, at } = open(), door = at(20, 20), { creatures } = house;
		house.place("door", door);
		creatures.add(at(18, 20));
		creatures.add(at(17, 20));
		const states = [];
		walk(house, 8, () => {
			const inside = creatures.on(door), solid = gas.type[door] === SOLID;
			assert.equal(solid, !inside);
			if (states[states.length - 1] !== solid) states.push(solid);
		});
		assert.deepEqual(states, [true, false, true]);
	});

	it("close once free when the box is unticked under a creature", () => {
		const { gas, house, at } = open(), door = at(20, 20);
		house.place("door", door);
		house.set({ opened: true });
		house.creatures.add(door);
		house.set({ opened: false });
		assert.equal(gas.type[door], 0);
		walk(house, 1.5);
		assert.equal(gas.type[door], SOLID);
	});
});

describe("creatures", () => {
	it("never enter a wall and never circle in the open, from every cell and direction of the house", () => {
		const { gas, house } = open("house"), { creatures } = house, { W } = gas;
		creatures.clear();
		const starts = [];
		for (let i = 0; i < gas.type.length; i++) if (i % W && i % W <= 64 && i > W && i < W * 65 && gas.type[i] === 0) starts.push(i);
		const touching = (i) => [1, -1, W, -W, W + 1, W - 1, -W + 1, -W - 1].some((d) => !house.passable(i + d) || house.isDoor(i + d));
		for (const start of starts) for (let facing = 0; facing < 4; facing++) {
			creatures.clear();
			creatures.add(start, facing);
			let last = start, open = 0;
			for (let k = 0; k < 400; k++) {
				creatures.step(1 / 3);
				const i = creatures.from[0];
				if (!house.passable(i)) assert.fail(`in a wall at ${i}`);
				open = touching(i) || house.isDoor(i) ? 0 : open + 1;
				if (open > 62) assert.fail(`circles without a wall from ${start}, ${facing}`);
				last = i;
			}
			assert.ok(touching(last) || house.isDoor(last));
		}
	});

	it("leave and enter a room by its door, whichever wall it is in", () => {
		for (const [x, y] of [[20, 14], [15, 20], [10, 15], [13, 10]]) {
			const { house, at } = open(), { creatures } = house, door = at(x, y), inside = (cell) => {
				const cx = (cell % house.gas.W) - 1, cy = Math.floor(cell / house.gas.W) - 1;
				return cx > 10 && cx < 20 && cy > 10 && cy < 20;
			};
			room(house, 10, 10, 20, 20);
			house.place("door", door);
			creatures.add(at(12, 12), 0);
			let crossings = 0, side = true;
			walk(house, 300, () => {
				if (creatures.from[0] === door || inside(creatures.from[0]) === side) return;
				side = !side;
				crossings++;
			});
			assert.ok(crossings >= 4, `door at ${x}, ${y}: ${crossings}`);
		}
	});

	it("use both doors of the starting house, from inside and from outside", () => {
		const { house, at } = open("house"), { creatures } = house, seen = [new Set(), new Set()];
		walk(house, 400, () => seen.forEach((cells, k) => cells.add(creatures.from[k])));
		for (const cells of seen) assert.ok(cells.has(at(33, 31)) && cells.has(at(24, 42)));
	});

	it("walk straight on when the wall they follow is removed", () => {
		const { house, at } = open(), { creatures } = house;
		trace(10, 30, 50, 30, (x, y) => house.place("wall", house.cell(x, y)));
		creatures.add(at(12, 29), 0);
		walk(house, 5);
		trace(10, 30, 50, 30, (x, y) => house.remove(house.cell(x, y)));
		walk(house, 30);
		assert.equal(Math.floor(creatures.from[0] / house.gas.W), 30, "still in its row");
	});

	it("wait when walled in, and go on when freed", () => {
		const { house, at } = open(), { creatures } = house;
		creatures.add(at(20, 20));
		for (const [x, y] of [[21, 20], [19, 20], [20, 21], [20, 19]]) house.place("wall", at(x, y));
		walk(house, 2);
		assert.equal(creatures.from[0], at(20, 20));
		house.remove(at(20, 19));
		walk(house, 1.5);
		assert.notEqual(creatures.from[0], at(20, 20));
	});

	it("stay where they are on a restart when a wall stands on their first cell", () => {
		const { house, at } = open(), { creatures } = house;
		creatures.add(at(20, 20));
		walk(house, 4.5);
		const now = creatures.from[0];
		assert.ok(house.place("wall", at(20, 20)));
		house.restart();
		assert.equal(creatures.from[0], now);
	});
});

describe("starting house", () => {
	it("heats the first room, keeps every mole and reads its power", () => {
		const world = open("house"), { gas, house, at } = world;
		let k = 0, most = 0;
		run(world, 60, () => {
			if (k++ % 8) return;
			house.power.sample();
			if (house.power.total > most) most = house.power.total;
		});
		let mass = 0, heated = 0;
		for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) mass += gas.n[at(x, y)];
		for (let x = 17; x < 33; x++) heated += gas.T[at(x, 35)] / 16;
		assert.ok(Math.abs(mass / (gas.mass0 + gas.massIn - gas.massOut) - 1) < 1e-6);
		assert.ok(heated > 280, `${heated} K`);
		assert.ok(most > 100 && most <= 1100 + 1, `${most} W`);
		assert.ok(Math.abs(house.power.at(at(20, 26)) + house.power.at(at(21, 26)) - house.power.total) < 1e-6);
	});

	it("steps creatures and doors without heap numbers", () => {
		v8.setFlagsFromString("--expose-gc");
		const gc = vm.runInNewContext("gc"), { house } = open("house");
		walk(house, 100);
		let least = Infinity;
		for (let k = 0; k < 8; k++) {
			gc();
			const before = process.memoryUsage().heapUsed;
			for (let n = 0; n < 2000; n++) house.step(TICK);
			least = Math.min(least, process.memoryUsage().heapUsed - before);
		}
		assert.equal(Math.round(least / 2000 / 16), 0);
	});
});
