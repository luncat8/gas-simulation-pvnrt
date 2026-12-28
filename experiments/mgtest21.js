const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");
const g = new Water(64, { ...DEFAULTS });
loadScene(g, "works");
console.log("fricRate:", g.par.fricRate, "fricOn:", g.par.fricOn, "wall:", g.wall);
const idx = (x, y) => (y + 1) * g.W + x + 1;
console.log("row 50: fric", g.fric[idx(43, 50)], "solid", g.solid[idx(43, 50)], "type", g.type[idx(43, 50)]);
console.log("row 60: fric", g.fric[idx(43, 60)], "solid", g.solid[idx(43, 60)], "type", g.type[idx(43, 60)]);
console.log("bodies:", g.fillSurface.bodies, "fill mid col32 row 44..50:", [...Array(7)].map((_, k) => g.fillSurface.fill[idx(32, 44 + k)]).join(" "));
