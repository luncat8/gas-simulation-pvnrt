// owns: scene-profile parameter, allocation, deterministic loading and restart regressions
// edit for: scene-local presets, user settings, scene loads and resolution changes

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const vm = require("node:vm");
const { load } = require("../experiments/load.js");

global.Path2D = class { moveTo() {} lineTo() {} rect() {} };
const loaded = load("water");
vm.runInThisContext(fs.readFileSync("run.js", "utf8"), { filename: "run.js" });
const { Run } = vm.runInThisContext("({ Run })");
const { Water, DEFAULTS, SCENES, SOLID, loadScene } = loaded;
const modes = { liquid: { label: "Liquid", Solver: Water, scenes: SCENES, defaults: DEFAULTS, first: "noise", load: loaded.loadScene } };
const makeRun = () => new Run(modes, "liquid");
const hash = (a) => createHash("md5").update(Buffer.from(a.buffer)).digest("hex");
const sceneIds = Object.keys(SCENES);

// Compare the complete solver and active-surface state, including scratch arrays. Functions and
// object identities are deliberately excluded; typed arrays and primitive bookkeeping are not.
function waterState(g) {
	const primitive = (v) => v == null || ["number", "string", "boolean", "undefined"].includes(typeof v);
	const out = { par: { ...g.par } };
	for (const [key, value] of Object.entries(g)) {
		if (ArrayBuffer.isView(value)) out[key] = value;
		else if (primitive(value)) out[key] = value;
	}
	out.surface = {};
	for (const [key, value] of Object.entries(g.surfaces)) {
		if (ArrayBuffer.isView(value)) out.surface[key] = value;
		else if (primitive(value)) out.surface[key] = value;
	}
	out.allocated = { level: Boolean(g.levelSurface), fill: Boolean(g.fillSurface) };
	return out;
}

describe("scene-local liquid profiles", () => {
	it("keeps presets local and restores required surface gravity", () => {
		const g = new Water(64, { ...DEFAULTS });
		loadScene(g, "utube", undefined, {});
		assert.equal(g.profile, "fill");
		assert.equal(g.par.gravity, true);
		assert.equal(g.par.gForce, 3);
		loadScene(g, "flat", undefined, {});
		assert.equal(g.profile, "full");
		assert.equal(g.par.gravity, false);
		assert.equal(g.par.gForce, 1.5);
		loadScene(g, "utube", undefined, { gravity: false, gForce: 1.5 });
		assert.equal(g.par.gravity, true);
		assert.equal(g.par.gForce, 3);
		loadScene(g, "flat", undefined, { gravity: false, gForce: 1.5 });
		assert.equal(g.par.gravity, false);
		assert.equal(g.par.gForce, 1.5);
	});

	it("scales the U-tube body force with the grid", () => {
		const run = makeRun();
		run.load("utube", 128);
		assert.equal(run.gas.par.gForce, 6);
		run.load("utube", 256);
		assert.equal(run.gas.par.gForce, 12);
	});

	it("starts the U-tube seeping, on the friction view", () => {
		const run = makeRun();
		run.load("utube", 64);
		assert.equal(run.gas.par.fricRate, 0.05);
		assert.equal(run.setup.views[0], "friction");
		assert.ok(run.gas.volume > 0, "levels placed despite the sub-threshold dam rate");
		run.set({ fricRate: 0 });
		run.load("utube", 128);
		assert.equal(run.gas.volume, 1271 * 4, "resolution change after Rate=0 keeps the water");
	});

	it("scales tank and upwelling drive with the grid", () => {
		const run = makeRun();
		run.load("tank", 128);
		assert.equal(run.gas.par.gForce, 3);
		assert.equal(run.gas.par.sinkSource, 32);
		run.load("tank", 256);
		assert.equal(run.gas.par.gForce, 6);
		assert.equal(run.gas.par.sinkSource, 128);
		run.load("upwelling", 128);
		assert.equal(run.gas.par.gForce, 2);
		assert.equal(run.gas.par.buoyancy, 4);
		run.load("upwelling", 256);
		assert.equal(run.gas.par.buoyancy, 8);
	});

	it("restores U-tube state after restart and resolution changes", () => {
		const run = makeRun();
		run.load("utube", 64);
		const volume = run.gas.volume, fill = hash(run.gas.fillSurface.fill);
		run.restart();
		assert.equal(run.gas.volume, volume);
		assert.equal(hash(run.gas.fillSurface.fill), fill);
		run.load("utube", 128);
		assert.equal(run.gas.N, 128);
		assert.equal(run.gas.volume, volume * 4);
		assert.equal(run.gas.par.gravity, true);
		const scaledVolume = run.gas.volume, scaledFill = hash(run.gas.fillSurface.fill);
		run.restart();
		assert.equal(run.gas.volume, scaledVolume);
		assert.equal(hash(run.gas.fillSurface.fill), scaledFill);
	});

	it("carries explicit user settings without carrying scene presets", () => {
		const run = makeRun();
		run.set({ gravity: false, gForce: 1.5, momentum: false });
		run.load("flat", 64);
		assert.equal(run.gas.par.gravity, false);
		assert.equal(run.gas.par.gForce, 1.5);
		assert.equal(run.gas.par.momentum, false);
		run.load("utube", 64);
		assert.equal(run.gas.par.gravity, true);
		assert.equal(run.gas.par.gForce, 3);
		assert.equal(run.gas.par.momentum, false);
		run.load("flat", 64);
		assert.equal(run.gas.par.gravity, false);
		assert.equal(run.gas.par.gForce, 1.5);
		assert.ok(!run.gas.fillSurface);
		run.load("tank", 64);
		assert.equal(run.gas.profile, "level");
		assert.ok(run.gas.levelSurface && !run.gas.fillSurface);
	});

	it("rebuilds identical state after stepped and edited scene loads", () => {
		for (const from of sceneIds) for (const to of sceneIds) {
			const fresh = new Water(64, { ...DEFAULTS });
			loadScene(fresh, to, undefined, {});
			const g = new Water(64, { ...DEFAULTS });
			loadScene(g, from, undefined, {});
			for (let k = 0; k < 4; k++) g.step();
			g.type[10 * g.W + 10] = SOLID;
			g.fric[20 * g.W + 20] = 100;
			g.ground[30 * g.W + 30] = 400;
			g.held[30 * g.W + 30] = 1;
			g.markSolid();
			loadScene(g, to);
			assert.deepEqual(waterState(g), waterState(fresh), `${from} -> ${to}`);
			assert.equal(g.volume0, 4096, `${from} -> ${to} preserves the pre-scene volume baseline`);
			assert.equal(g.mass0, 4096, `${from} -> ${to} preserves the pre-scene mass baseline`);
		}
	});

	it("carries direct parameter edits but never carries scene presets", () => {
		for (const from of sceneIds) for (const to of sceneIds) {
			const g = new Water(64, { ...DEFAULTS });
			loadScene(g, from, undefined, {});
			g.par.gravity = false;
			g.par.gForce = 4; // distinct from every scene preset and the default, so the edit is always visible
			g.par.momentum = false;
			g.par.surface = "fill"; // scene-local: this edit must not select the next scene's profile
			loadScene(g, to);
			const expected = new Water(64, { ...DEFAULTS });
			loadScene(expected, to, undefined, { gravity: false, gForce: 4, momentum: false });
			assert.deepEqual(waterState(g), waterState(expected), `${from} -> ${to}`);
		}
	});

	it("treats an explicit empty settings object as a clean load", () => {
		const g = new Water(64, { ...DEFAULTS, gForce: 3, momentum: false });
		loadScene(g, "vertical", undefined, {});
		g.par.gForce = 4;
		g.par.momentum = false;
		loadScene(g, "flat", undefined, {});
		const fresh = new Water(64, { ...DEFAULTS });
		loadScene(fresh, "flat", undefined, {});
		assert.deepEqual(waterState(g), waterState(fresh));
	});

	it("makes Run reloads identical across profile changes", () => {
		const fresh = makeRun(), reloaded = makeRun();
		const settings = { gravity: false, gForce: 3, momentum: false };
		fresh.set(settings);
		reloaded.set(settings);
		fresh.load("tank", 64);
		reloaded.load("utube", 64);
		reloaded.load("tank", 64);
		assert.deepEqual(waterState(reloaded.gas), waterState(fresh.gas));
		reloaded.load("flat", 64);
		fresh.load("flat", 64);
		assert.deepEqual(waterState(reloaded.gas), waterState(fresh.gas));
	});
});

describe("pressure solver switching", () => {
	it("moves no state on a jacobi -> multigrid -> jacobi switch, and the sim keeps the volume exactly", () => {
		const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
		loadScene(g, "vertical");
		assert.equal(g.par.pressure, "jacobi");
		for (let k = 0; k < 30; k++) g.step();
		const snapshot = waterState(g);
		g.par.pressure = "multigrid"; // flip and flip back without stepping
		g.par.pressure = "jacobi";
		assert.deepEqual(waterState(g), snapshot);
		g.par.pressure = "multigrid";
		for (let k = 0; k < 60; k++) g.step();
		assert.ok([g.T, g.p, g.u, g.v].every((a) => a.every(Number.isFinite)));
		assert.equal(g.volume, snapshot.volume); // closed box, solver-independent conservation
		g.par.pressure = "jacobi";
		for (let k = 0; k < 60; k++) g.step();
		assert.ok([g.T, g.p, g.u, g.v].every((a) => a.every(Number.isFinite)));
		assert.equal(g.volume, snapshot.volume);
		assert.equal(g.par.pressure, "jacobi");
	});
});
