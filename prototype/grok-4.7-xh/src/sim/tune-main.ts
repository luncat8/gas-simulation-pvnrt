import { DT, GasSim } from "./gas";

for (const scene of ["noise", "maze"] as const) {
  const sim = new GasSim(256, 256);
  sim.loadScene(scene, 1);
  for (let i = 0; i < 3; i++) sim.step(DT);
  const t0 = performance.now();
  for (let i = 0; i < 6; i++) sim.step(DT);
  console.log(`256 ${scene} ${(performance.now() - t0) / 6} ms`);
}

const sim = new GasSim(64, 64);
sim.loadScene("maze", 2);
for (let s = 0; s < 240; s++) sim.step(DT);
let far = 0;
for (let i = 0; i < sim.size; i++) {
  if (sim.flags[i]) continue;
  if (sim.friction[i] < 0.5 && sim.n[i] > 0.05) {
    const x = i % 64;
    if (x > far) far = x;
  }
}
console.log("furthest open cell with gas after 4s", far);
