const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const g = new Water(64, { ...DEFAULTS });
// reproduce sceneUserParameters inline
const SCENE_PARAMETER_STATES = null; // not accessible; instead monkey-check keys
loadScene(g, "works");
const p = g.par;
console.log("descriptor fricOn:", Object.getOwnPropertyDescriptor(p, "fricOn"));
console.log("descriptor fricRate:", Object.getOwnPropertyDescriptor(p, "fricRate"));
console.log("own keys:", Object.keys(p).length, JSON.stringify(p));
