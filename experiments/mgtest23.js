const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const g = new Water(64, { ...DEFAULTS });
console.log("after ctor: fricOn:", g.par.fricOn, "fricRate:", g.par.fricRate);
console.log("DEFAULTS fricOn:", DEFAULTS.fricOn, "fricRate:", DEFAULTS.fricRate);
loadScene(g, "works");
console.log("after load: fricOn:", g.par.fricOn, "fricRate:", g.par.fricRate);
console.log("same object?", g.par === DEFAULTS);
