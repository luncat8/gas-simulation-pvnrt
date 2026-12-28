const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
g.par.pressure = "jacobi";
const idx = (x, y) => (y + 1) * g.W + x + 1;
for (let k = 1; k <= 600; k++) {
	g.step();
	const wet = g.fillSurface.wet;
	let first = -1;
	for (let y = 0; y <= 32; y++) for (let x = 22; x <= 41 && first < 0; x++) if (wet[idx(x, y)]) first = y, x;
	if (first >= 0) { console.log("first overflow at tick", k, "row", first); break; }
}
const wet = g.fillSurface.wet;
let col = [];
for (let y = 0; y < 64; y++) if (wet[idx(23, y)]) col.push(y);
console.log("mid col23 wet rows:", col.join(","));
