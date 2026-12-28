// scratch: exact top wet rows per column
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
const idx = (x, y) => (y + 1) * g.W + x + 1;
const wet = () => g.fillSurface.wet;
const top = (x) => { for (let y = 0; y < 64; y++) if (wet()[idx(x, y)]) return y; return null; };
console.log("before step:", [1, 10, 19, 22, 32, 44, 53, 62].map((x) => `x${x}:${top(x)}`).join(" "));
g.step();
console.log("after 1    :", [1, 10, 19, 22, 32, 44, 53, 62].map((x) => `x${x}:${top(x)}`).join(" "));
