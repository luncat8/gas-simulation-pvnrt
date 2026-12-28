// scratch: works geometry ground truth
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
g.par.pressure = "jacobi";
const idx = (x, y) => (y + 1) * g.W + x + 1;
const dump = (tag) => {
	const wet = g.fillSurface.wet;
	const top = (x0, x1) => { for (let x = x0; x <= x1; x++) for (let y = 0; y < 64; y++) if (wet[idx(x, y)]) return [y, x]; return null; };
	const col = (x) => { for (let y = 0; y < 64; y++) if (wet[idx(x, y)]) return y; return null; };
	console.log(tag, "left top:", JSON.stringify(top(3, 18)), "col10:", col(10), "mid:", JSON.stringify(top(22, 41)), "col32:", col(32), "right:", JSON.stringify(top(44, 61)), "col53:", col(53));
};
dump("t=0  ");
for (const k of [1, 60, 120, 300, 600, 900, 1200]) {
	while (g.time < k / 60 - 1e-9) g.step();
	dump(`t=${g.time.toFixed(1)}`);
}
