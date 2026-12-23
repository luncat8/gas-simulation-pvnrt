// owns: scenes of build.html: starting house and empty plot, as data that house.js builds
// edit for: starting house, start temperature, settings of the building page

const PLOT_START = { P: P0, T: 270 }; // close to where sun 20 and cooling 30 settle

function plot(g, house) {
	g.reset(PLOT_START.P, PLOT_START.T);
	openEdge(g);
	return { start: PLOT_START, par: { sky: true, cool: 30, depletion: 0, conduct: 3 }, house };
}

const HOUSE_SCENES = {
	house: {
		label: "House",
		// Every object once: two rooms under one roof, one heated, a door between them and one to the outside.
		build: (g) => plot(g, {
			walls: [[16, 21, 47, 21], [16, 42, 47, 42], [16, 21, 16, 42], [47, 21, 47, 42], [33, 21, 33, 42]],
			objects: [
				["door", 33, 31],
				["door", 24, 42],
				["heater", 20, 26],
				["blower", 21, 26],
			],
			creatures: [[40, 41, 2], [8, 34, 0]],
			roofs: [[16, 21, 47, 42]],
		}),
	},
	empty: {
		label: "Empty plot",
		build: (g) => plot(g, {}),
	},
};
