// scratch: solid layout ground truth
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, SOLID } = load("water");
const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
const idx = (x, y) => (y + 1) * g.W + x + 1;
for (const x of [10, 20, 21, 32, 42, 43, 53]) {
	const rows = [];
	for (let y = 0; y < 64; y++) if (g.solid[idx(x, y)]) rows.push(y);
	console.log(`x=${x} solid rows:`, rows.length ? `${rows[0]}..${rows[rows.length - 1]} (n=${rows.length})` : "none");
}
// one step to settle, then print top wet row per column for x=5..23
g.step();
const wet = g.fillSurface.wet;
let line = "";
for (let x = 0; x < 64; x++) { let t = null; for (let y = 0; y < 64; y++) if (wet[idx(x, y)]) { t = y; break; } line += String(t === null ? "." : t % 10).padStart(2); }
console.log("top wet row per column (mod 10):");
console.log(line);
