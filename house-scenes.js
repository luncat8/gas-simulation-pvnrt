// owns: the starting house and the empty plot
// edit for: room layout, doors, devices, creatures

// The outermost ring is outdoor air; the building sits inside it.
function ringAir(g) {
	const { N, W } = g;
	for (let k = 0; k < N; k++) {
		g.type[(k + 1) * W + 1] = AIR; // x = 0
		g.type[(k + 1) * W + N] = AIR; // x = N - 1
		g.type[W + (k + 1)] = AIR; // y = 0
		g.type[N * W + (k + 1)] = AIR; // y = N - 1
	}
}

function wallRect(g, x0, y0, x1, y1) {
	for (let x = x0; x <= x1; x++) {
		g.type[(y0 + 1) * g.W + x + 1] = SOLID;
		g.type[(y1 + 1) * g.W + x + 1] = SOLID;
	}
	for (let y = y0; y <= y1; y++) {
		g.type[(y + 1) * g.W + x0 + 1] = SOLID;
		g.type[(y + 1) * g.W + x1 + 1] = SOLID;
	}
}

function buildStartingHouseWith(g, house, creatures) {
	if (house) house.reset();
	if (creatures) creatures.reset();
	g.par.airT = 270;
	g.par.conduct = 3;
	g.par.depletion = 0;
	g.par.momentum = true;
	g.reset(g.par.airP, g.par.airT);
	ringAir(g);
	wallRect(g, 10, 10, 53, 53); // outer walls
	wallRect(g, 32, 10, 32, 53); // inner wall splitting the two rooms
	house.place(10, 32, TOOL_DOOR, creatures); // front door, to the outside
	house.place(32, 31, TOOL_DOOR, creatures); // inner door, between the rooms
	house.place(20, 20, TOOL_HEATER, creatures); // heater
	house.place(24, 20, TOOL_BLOWER, creatures); // blower beside it, in the left room
	creatures.add(20, 40, 0); // one creature inside
	creatures.add(5, 32, 0); // one creature outside
	if (house) house.selected = null; // nothing selected by a fresh build
	return { par: { depletion: 0, conduct: 3, airT: 270 } };
}

function buildEmptyPlot(g, house, creatures) {
	if (house) house.reset();
	if (creatures) creatures.reset();
	g.par.airT = 270;
	g.par.conduct = 3;
	g.par.depletion = 0;
	g.par.momentum = true;
	g.reset(g.par.airP, g.par.airT);
	ringAir(g);
	if (house) house.selected = null;
	return { par: { depletion: 0, conduct: 3, airT: 270 } };
}

// The page injects the live house and creatures instances before loading a scene.
let sceneHouse = null;
let sceneCreatures = null;
function setHouseContext(h, c) {
	sceneHouse = h;
	sceneCreatures = c;
	if (c) c.house = h; // creatures open the doors it owns
}

const HOUSE_SCENES = {
	house: { label: "House", build: (g) => buildStartingHouseWith(g, sceneHouse, sceneCreatures) },
	plot: { label: "Empty plot", build: (g) => buildEmptyPlot(g, sceneHouse, sceneCreatures) },
};

if (typeof module !== "undefined" && module.exports)
	module.exports = { ringAir, wallRect, buildStartingHouseWith, buildEmptyPlot, setHouseContext, HOUSE_SCENES };
