// Reproduction script: convection + checkerboard in the water vertical scene.
const { load } = require("./load.js");
const { Water, TICK, T0, SOURCE, SINK, SOLID, AIR, DEFAULTS, SCENES, loadScene } = load("water");

function run(N, par, ticks, logEvery) {
	const g = new Water(N, { ...DEFAULTS, ...par });
	loadScene(g, "vertical");
	// checkerboard signed sum over interior fluid cells
	const cb = () => {
		let even = 0, odd = 0, evenN = 0, oddN = 0, signed = 0;
		for (let y = 1; y <= N; y++)
			for (let x = 1, i = y * (N + 2) + 1, e = i + N; i < e; i++, x++) {
				if (g.solid[i]) continue;
				if ((x + y) % 2 === 0) { even += g.T[i]; evenN++; } else { odd += g.T[i]; oddN++; }
				signed += ((x + y) % 2 === 0 ? 1 : -1) * g.T[i];
			}
		return { even: even / evenN, odd: odd / oddN, signed: signed };
	};
	const floorCeil = () => {
		const idx = (x, y) => (y + 1) * (N + 2) + x + 1;
		let floor = 0, fc = 0, ceil = 0, cc = 0;
		for (let x = 1; x <= N; x++) {
			floor += g.T[idx(x, N - 2)]; fc++;
			ceil += g.T[idx(x, 2)]; cc++;
		}
		return { floor: floor / fc, ceil: ceil / cc };
	};
	console.log(`\n=== N=${N} momentum=${par.momentum} gravity=${par.gravity} conduct=${par.conduct} visc=${par.viscosity} fricOn=${par.fricOn} fricRate=${par.fricRate}`);
	for (let k = 0; k < ticks; k++) {
		g.step();
		if (k % logEvery === 0) {
			const c = cb(), fc2 = floorCeil();
			console.log(`t=${k}\tsMax=${g.sMax.toFixed(3)}\tdivMax=${g.divMax.toFixed(4)}\tcbSigned=${c.signed.toFixed(1)}\teven=${c.even.toFixed(2)}\todd=${c.odd.toFixed(2)}\tfloor=${fc2.floor.toFixed(1)}\tceil=${fc2.ceil.toFixed(1)}`);
		}
	}
}

const ticks = 600, log = 30;
run(64, { momentum: true, gravity: true, depletion: 0, conduct: 0.1, viscosity: 0.05, fricOn: true, fricRate: 1 }, ticks, log);
run(64, { momentum: false, gravity: true, depletion: 0, conduct: 0.1, viscosity: 0.05, fricOn: true, fricRate: 1 }, ticks, log);
// stronger conductivity / lower friction to test seepage regime
run(64, { momentum: false, gravity: true, depletion: 0, conduct: 0.1, viscosity: 0.05, fricOn: false, fricRate: 0 }, ticks, log);
