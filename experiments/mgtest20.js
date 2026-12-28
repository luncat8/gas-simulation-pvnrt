// scratch: placement-time body labels for the three chambers
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, SOLID } = load("water");
const g = new Water(64, { ...DEFAULTS, pressure: "jacobi" });
loadScene(g, "works");
const idx = (x, y) => (y + 1) * g.W + x + 1;
console.log("fric col43 rows 44..62:", [...Array(19)].map((_, k) => g.fric[idx(43, 44 + k)] > 0 ? "F" : ".").join(""));
console.log("solid col43 rows 0..62:", [...Array(63)].map((_, k) => g.solid[idx(43, k)] ? "S" : ".").join(""));
console.log("body col32 (mid):", [...Array(20)].map((_, k) => g.fluid[idx(32, 20 + k * 2)]).join(" "));
console.log("body col53 (right):", [...Array(20)].map((_, k) => g.fluid[idx(53, 20 + k * 2)]).join(" "));
console.log("fill col10 (left):", [...Array(16)].map((_, k) => g.fillSurface.fill[idx(10, 28 + k * 2)].toFixed(1)).join(" "));
console.log("fill col32 (mid):", [...Array(16)].map((_, k) => g.fillSurface.fill[idx(32, 28 + k * 2)].toFixed(1)).join(" "));
console.log("fill col53 (right):", [...Array(16)].map((_, k) => g.fillSurface.fill[idx(53, 28 + k * 2)].toFixed(1)).join(" "));
console.log("volume0:", g.volume0);
