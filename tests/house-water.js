// owns: automated checks of the water house: placing, doors, scenes, the tap/drain volume book
// edit for: placement rules, door spill, stair fall, drain rules, conservation

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../experiments/load.js");

const { Water, DEFAULTS, SCENES, loadScene, WaterHouseState, SOLID, SOURCE, SINK, TICK } = load("waterhouse");

function open(id = "empty", N = 64) {
	const g = new Water(N, { ...DEFAULTS }), setup = loadScene(g, id, SCENES), house = new WaterHouseState(g);
	house.load(setup);
	return { g, house, setup, at: (x, y) => (y + 1) * g.W + x + 1 };
}

function run({ g, house }, seconds, watch) {
	for (let k = 1; k <= Math.round(seconds / TICK); k++) {
		house.step(TICK);
		g.step();
		if (watch) watch(k);
	}
}

const vol = (g) => g.surfaces.totalVolume();
const roomVol = (g, x0, x1, y0, y1) => {
	let s = 0;
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) s += g.fillSurface.fill[(y + 1) * g.W + x + 1];
	return s;
};
const topRow = (g, x0, x1) => {
	let sum = 0, cols = 0;
	for (let x = x0; x <= x1; x++)
		for (let y = 0; y < g.N; y++)
			if (g.fillSurface.fill[(y + 1) * g.W + x + 1] > 0.5) { sum += y; cols++; break; }
	return cols ? sum / cols : NaN;
};
const finite = (g) => [g.T, g.p, g.u, g.v, g.fillSurface.fill].every((a) => a.every(Number.isFinite));

/** A sealed room on the empty plot, tap at its floor. */
function tapRoom(world) {
	const { g, house, at } = world;
	for (let x = 10; x <= 30; x++) { house.place("wall", at(x, 40)); house.place("wall", at(x, 59)); }
	for (let y = 40; y <= 59; y++) { house.place("wall", at(10, y)); house.place("wall", at(30, y)); }
	house.place("tap", at(12, 58));
	g.markSolid();
	return world;
}

describe("building (0.9.0)", () => {
	it("places, replaces and removes wall, door, tap and drain", () => {
		const { g, house, at } = open(), cell = at(10, 10);
		assert.ok(house.place("wall", cell));
		assert.equal(g.type[cell], SOLID);
		assert.ok(house.place("door", cell), "a door goes into a wall");
		assert.equal(g.type[cell], SOLID, "closed by default");
		assert.ok(!house.place("tap", cell) && !house.place("wall", cell), "keeps the object");
		assert.ok(house.remove(cell));
		assert.equal(g.type[cell], 0);
		assert.ok(house.place("tap", cell));
		assert.equal(g.type[cell], SOURCE);
		assert.equal(house.probe(cell), "tap");
		assert.ok(!house.place("drain", cell));
		assert.ok(house.remove(cell));
		assert.equal(g.type[cell], 0, "a tap owns its SOURCE type, unlike a painted source");
		assert.ok(house.place("drain", cell));
		assert.equal(g.type[cell], SINK);
		assert.ok(house.remove(cell));
		assert.equal(house.selected, -1);
		assert.equal(house.objects.size, 0);
	});

	it("clears a friction wall under a placed tap", () => {
		const { g, house, at } = open(), cell = at(5, 5);
		g.fric[cell] = g.wall + 1;
		g.markSolid();
		assert.equal(g.solid[cell], 1);
		assert.ok(house.place("tap", cell));
		g.markSolid();
		assert.equal(g.solid[cell], 0);
		assert.equal(g.fric[cell], 0);
	});

	it("holds water behind a closed door and spills when it opens", () => {
		const world = open("cellar"), { g, house, at } = world, door = at(32, 57);
		assert.equal(g.type[door], 0, "the cellar door starts open");
		house.selected = door;
		house.set({ opened: false });
		assert.equal(g.type[door], SOLID);
		house.set({ opened: true });
		assert.equal(g.type[door], 0);
		house.set({ opened: false });
		house.creatures.add(door);
		house.step(TICK);
		assert.equal(g.type[door], 0, "a creature in the doorway holds it open");
		house.creatures.remove(door);
		house.step(TICK);
		assert.equal(g.type[door], SOLID);
	});

	it("refuses a creature deep water, walls and the rim", () => {
		const { g, house, at } = open();
		assert.ok(house.passable(at(20, 20)));
		g.fillSurface.fill[at(20, 20)] = 0.8;
		assert.ok(!house.passable(at(20, 20)), "0.8 of a cell is too deep to step into");
		g.fillSurface.fill[at(20, 20)] = 0.2;
		assert.ok(house.passable(at(20, 20)));
		house.place("wall", at(21, 20));
		assert.ok(!house.passable(at(21, 20)));
		assert.ok(!house.passable(house.cell(-1, 5)));
	});

	it("walks the cellar creature", () => {
		const world = open("cellar"), { house, at } = world, home = at(40, 59);
		assert.equal(house.creatures.from[0], home);
		run(world, 3);
		assert.notEqual(house.creatures.from[0], home);
	});
});

describe("scenes", () => {
	it("starts the cellar part-filled on the left only, at its presets", () => {
		const { g, house, at } = open("cellar");
		assert.equal(vol(g), 270);
		assert.equal(roomVol(g, 33, 58, 39, 59), 0);
		assert.equal(g.type[at(8, 59)], SOURCE);
		assert.equal(g.type[at(54, 59)], SINK);
		assert.equal(g.par.sinkSource, 4);
		assert.equal(g.par.gravity, true);
		assert.equal(g.par.surface, "fill");
		assert.equal(house.creatures.count, 1);
	});

	it("starts the two-floors section with the upper room only", () => {
		const { g } = open("floors");
		assert.equal(vol(g), 540);
		assert.equal(roomVol(g, 5, 58, 39, 59), 0);
		assert.equal(g.par.sinkSource, 6);
		assert.equal(g.par.soak, 0);
	});

	it("reloads a scene to the same state, stepped the same", () => {
		const a = open("cellar"), b = open("cellar");
		assert.deepEqual(a.g.type, b.g.type);
		assert.deepEqual(a.g.fillSurface.fill, b.g.fillSurface.fill);
		run(a, 5);
		run(b, 5);
		assert.deepEqual(a.g.fillSurface.fill, b.g.fillSurface.fill);
		assert.ok(finite(a.g));
	});

	it("equalises the cellar through the open door", () => {
		const world = open("cellar"), { g } = world;
		g.par.sinkSource = 0;
		run(world, 20);
		const diff = Math.abs(topRow(g, 5, 31) - topRow(g, 33, 58));
		assert.ok(diff < 1, `level difference ${diff.toFixed(2)} cells after 20 s`);
		assert.ok(Math.abs(vol(g) - 270) < 0.5, `volume ${vol(g).toFixed(2)}`);
		assert.ok(finite(g));
	});

	it("drops upper-floor water to the ground floor in under 4 s", () => {
		const world = open("floors"), { g } = world;
		let atTick = -1;
		run(world, 10, (k) => {
			if (atTick < 0 && roomVol(g, 5, 58, 39, 59) > 1) atTick = k;
		});
		assert.ok(atTick > 0 && atTick < 4 / TICK, `reached the ground floor at tick ${atTick}`);
		assert.ok(roomVol(g, 5, 58, 39, 59) > 100, "and pools there");
		assert.ok(finite(g));
	});

	it("rebinds to the new solver on a grid change, seals intact", () => {
		const { house } = open("floors");
		const g = new Water(128, { ...DEFAULTS }), setup = loadScene(g, "floors", SCENES);
		house.load(setup);
		assert.equal(house.gas, g);
		assert.ok(vol(g) > 0, "the level landed in the new solver");
		assert.equal(roomVol(g, 9, 117, 77, 119), 0, "the ground floor starts dry at 128² too");
		assert.ok(house.creatures.from.length === g.W * g.W, "creatures resized for the grid");
	});

	it("loads at 128² with the scaled volume and stays finite", () => {
		const world = open("cellar", 128), { g } = world;
		const start = vol(g);
		assert.ok(start > 900 && start < 1300, `scaled volume ${start.toFixed(0)}`);
		g.par.sinkSource = 0;
		run(world, 10);
		assert.ok(Math.abs(vol(g) - start) < 0.5, `volume ${start.toFixed(1)} -> ${vol(g).toFixed(1)}`);
		assert.ok(finite(g));
	});
});

describe("tap and drain volume book", () => {
	it("gains exactly the rate in a sealed tap-only room", () => {
		const world = tapRoom(open()), { g } = world;
		run(world, 10);
		const v1 = vol(g);
		run(world, 10);
		const slope = (vol(g) - v1) / 10;
		assert.ok(Math.abs(slope - 4) < 0.6, `slope ${slope.toFixed(2)} cell vol/s at rate 4`);
		assert.ok(vol(g) - roomVol(g, 11, 29, 41, 58) < 1, "nothing leaked out of the room");
		assert.ok(finite(g));
	});

	it("holds its volume with a tap and a drain in one body", () => {
		const world = tapRoom(open()), { g, house, at } = world;
		run(world, 20); // deep enough that the drain cell stays full: its removal is capped by its own content
		house.place("drain", at(28, 58));
		g.markSolid();
		run(world, 5);
		const v1 = vol(g);
		run(world, 5);
		const slope = (vol(g) - v1) / 5;
		assert.ok(Math.abs(slope) < 0.6, `slope ${slope.toFixed(2)} with tap and drain paired`);
	});

	it("pulls nothing from a dry room, and drains a separate wet room at the rate", () => {
		const dry = open(), drainAt = dry.at(20, 59);
		dry.house.place("drain", drainAt);
		dry.g.markSolid();
		run(dry, 3);
		assert.equal(vol(dry.g), 0);

		const world = open(), { g, house, at } = world;
		for (let x = 35; x <= 50; x++) { house.place("wall", at(x, 40)); house.place("wall", at(x, 59)); }
		for (let y = 40; y <= 59; y++) { house.place("wall", at(35, y)); house.place("wall", at(50, y)); }
		for (let y = 55; y <= 58; y++) for (let x = 36; x <= 49; x++) g.fillSurface.fill[at(x, y)] = 1;
		g.fillSurface.labelsDirty = true;
		house.place("drain", at(48, 58));
		g.markSolid();
		run(world, 1);
		const v1 = vol(g);
		run(world, 5);
		const slope = (vol(g) - v1) / 5;
		assert.ok(Math.abs(slope + 4) < 0.6, `unpaired drain slope ${slope.toFixed(2)} at rate 4`);
		assert.ok(finite(g));
	});
});

describe("conservation", () => {
	it("holds a tapless puddle for 3600 ticks within fill bounds", () => {
		const world = open(), { g, at } = world;
		for (let y = 54; y <= 59; y++) for (let x = 10; x <= 20; x++) g.fillSurface.fill[at(x, y)] = 1;
		g.fillSurface.labelsDirty = true;
		g.markSolid();
		run(world, TICK);
		const start = vol(g);
		run(world, 3599 * TICK);
		assert.ok(Math.abs(vol(g) - start) < 0.5, `volume ${start.toFixed(3)} -> ${vol(g).toFixed(3)}`);
		let lo = Infinity, hi = -Infinity;
		const { fill } = g.fillSurface;
		for (let y = 0; y < g.N; y++)
			for (let x = 0; x < g.N; x++) {
				const f = fill[at(x, y)];
				if (f < lo) lo = f;
				if (f > hi) hi = f;
			}
		assert.ok(lo >= -1e-9 && hi <= 1.001, `fill in [${lo}, ${hi.toFixed(5)}]`);
		assert.ok(finite(g));
	});
});
