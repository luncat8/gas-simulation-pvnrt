const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const g = new Water(64, { ...DEFAULTS });
loadScene(g, "works");
console.log("keys:", Object.keys(g.par).sort().join(","));
console.log("fricOn:", g.par.fricOn, "fricRate:", g.par.fricRate, "gForce:", g.par.gForce, "surface:", g.par.surface, "pressure:", g.par.pressure);
