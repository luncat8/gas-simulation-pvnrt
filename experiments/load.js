// owns: loading an implementation of the simulation into this node process, by target name
// edit for: a new target, files the experiments need

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");

// Definition order. Only files that touch no DOM while loading.
const TARGETS = {
	c56om: {
		dir: "prototype/c56om/src/sim",
		files: ["gas.ts", "scenes.ts", "particles.ts", "view.ts", "history.ts", "perf.ts", "routes.ts"],
		exports: "({ Gas, R, TICK, P0, T0, T_MIN, SOURCE, SINK, BRUSH, WALL, MIN_FRICTION, OCCUPIED, DEFAULTS, FRICTION_NOISE, HEAT_NOISE, MAZE_WALL, LANE_FRICTION, SCENES, loadScene, mulberry32, noise, Particles, MODES, legend, Range, ColorRange: Range, paintField, markers, History, RunHistory: History, Clock, PerfMeter, RouteMeter })",
	},
	root: {
		dir: ".",
		files: ["constants.js", "gas.js", "devices.js", "scene-maps.js", "scenes.js", "particles.js", "view.js", "history.js", "perf.js", "routes.js", "creatures.js", "house.js", "house-scenes.js"],
		exports: "({ Gas, Devices, R, TICK, P0, T0, T_MIN, SOURCE, SINK, SOLID, AIR, HEATER, BLOWER, CV, GROUND, WALL_CONDUCTION, BUOYANCY, VERTICAL_FRICTION, VERTICAL_HEATER, VERTICAL_COOLER, BRUSH, WALL, MIN_FRICTION, OCCUPIED, DEFAULTS, FRICTION_NOISE, GROUND_NOISE, MAZE_WALL, LANE_FRICTION, SCENES, loadScene, mulberry32, noise, Particles, MODES, legend, Range: ColorRange, ColorRange, paintField, markers, History: RunHistory, RunHistory, Clock, PerfMeter, RouteMeter, House, Creatures, PowerMeter, HOUSE_SCENES, trace })",
	},
	water: {
		dir: ".",
		files: ["constants.js", "surface.js", "water-fill.js", "water-pressure.js", "water-view.js", "water.js", "scene-maps.js", "water-scenes.js", "particles.js", "view.js", "history.js", "perf.js", "routes.js"],
		exports: "({ Water, TICK, T0, T_MIN, SOURCE, SINK, SOLID, AIR, AIR_COLOR, WALL_COLOR, GRAVITY, VERTICAL_FRICTION, VERTICAL_HEATER, VERTICAL_COOLER, BRUSH, WALL, MIN_FRICTION, MAX_DEPLETION_RATE, MAX_SOURCE_CURRENT, MAX_FLOW, DEFAULTS: WATER_DEFAULTS, FRICTION_NOISE, GROUND_NOISE, MAZE_WALL, LANE_FRICTION, SCENES: WATER_SCENES, loadScene: loadWaterScene, mulberry32, noise, Particles, MODES, legend, Range: ColorRange, ColorRange, paintField, markers, History: RunHistory, RunHistory, Clock, PerfMeter, RouteMeter, Pressure, WaterView })",
	},
	waterhouse: {
		dir: ".",
		files: ["constants.js", "surface.js", "water-fill.js", "water-pressure.js", "water-view.js", "water.js", "scene-maps.js", "water-scenes.js", "build-gravity-scenes.js", "creatures.js", "house.js", "build-gravity-state.js"],
		exports: "({ Water, WATER_FITTINGS, TICK, SOURCE, SINK, SOLID, DEFAULTS: WATER_DEFAULTS, SCENES: WATER_HOUSE_SCENES, loadScene: loadWaterHouseScene, WaterHouseState, Creatures, trace })",
	},
	combined: {
		dir: ".",
		files: ["constants.js", "gas.js", "devices.js", "scene-maps.js", "scenes.js", "surface.js", "water-fill.js", "water-pressure.js", "water-view.js", "water.js", "water-scenes.js", "combined.js", "combined-scenes.js", "build-gravity-scenes.js", "creatures.js", "house.js", "build-gravity-state.js"],
		exports: "({ CombinedSolver, COMBINED_DEFAULTS, COMBINED_SCENES, loadCombinedScene, Gas, Water, COMBINED_HOUSE_SCENES, loadCombinedHouseScene, CombinedHouseState, House, WaterHouseState, TICK, T0, P0, R, SOURCE, SINK, SOLID, trace, SURFACE_PRESSURE_GAIN, GRAVITY })",
	},
};

// In a child process: the built-in transpiler is WASM, and once it has run in a process, everything
// there is about 15% slower. Only typescript targets would pay that.
const STRIP = `
	const text = require("fs").readFileSync(process.argv[1], "utf8");
	process.stdout.write(require("module").stripTypeScriptTypes(text, { mode: "transform" }));
`;

function source(file) {
	if (!file.endsWith(".ts")) return fs.readFileSync(file, "utf8");
	return execFileSync(process.execPath, ["--no-warnings", "-e", STRIP, file], { encoding: "utf8" })
		.replace(/^import .*$/gm, "")
		.replace(/^export /gm, "");
}

// One global scope, as classic script tags share it. Not vm.createContext: its global lookups are
// intercepted, which would slow every Math call down. So a process can hold only one target.
function load(name) {
	const { dir, files, exports } = TARGETS[name];
	for (const file of files) {
		const full = path.join(ROOT, dir, file);
		vm.runInThisContext(source(full), { filename: full });
	}
	return vm.runInThisContext(exports);
}

module.exports = { load, TARGETS };
