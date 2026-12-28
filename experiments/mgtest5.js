// scratch: dump exact Galerkin vs assembled coarse entries, cell by cell
const { load } = require("./load.js");
const { Pressure } = load("water");
const N = 8, W = N + 2;
const idx = (x, y) => (y + 1) * W + x + 1;
const domain = new Uint8Array(W * W), solid = new Uint8Array(W * W);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
	const i = idx(x, y);
	const cx = x - 4, cy = y - 4;
	domain[i] = (cx * cx + cy * cy) < (8 / 2.4) * (8 / 2.4) ? 1 : 0;
	if (x > 2 && x < 6 && y > 4) { solid[i] = 1; domain[i] = 0; }
}
const rhs = new Float32Array(W * W);
const press = new Pressure(N);
press.solve({ surface: "fill" }, domain, solid, rhs, new Float32Array(W * W));
const L0 = press.levels[0];
const unknown = [];
for (let i = 0; i < N * N; i++) if (L0.mask[i]) unknown.push(i);
const id = new Int32Array(N * N).fill(-1);
unknown.forEach((i, k) => (id[i] = k));
const m = unknown.length;
const A = Array.from({ length: m }, () => new Float64Array(m));
for (const i of unknown) {
	const x = i % N, y = (i / N) | 0, a = id[i];
	for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
		const nx = x + dx, ny = y + dy;
		if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
		const j = ny * N + nx;
		if (L0.mask[j]) { A[a][id[j]] -= 1; A[a][a] += 1; }
		else if (!L0.solid[j]) A[a][a] += 1;
	}
	A[a][a] += 1e-4;
}
const cn = Math.ceil(N / 2), cm = [];
for (let cy = 0; cy < cn; cy++) for (let cx = 0; cx < cn; cx++) {
	let any = false;
	for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
		const x = 2 * cx + dx, y = 2 * cy + dy;
		if (x < N && y < N && L0.mask[y * N + x]) any = true;
	}
	if (any) cm.push([cx, cy]);
}
const A2 = Array.from({ length: cm.length }, () => new Float64Array(cm.length));
for (let ci = 0; ci < cm.length; ci++) {
	const children = [];
	for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
		const x = 2 * cm[ci][0] + dx, y = 2 * cm[ci][1] + dy;
		if (x < N && y < N && L0.mask[y * N + x]) children.push(id[y * N + x]);
	}
	for (let cj = 0; cj < cm.length; cj++) {
		const ch = [];
		for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
			const x = 2 * cm[cj][0] + dx, y = 2 * cm[cj][1] + dy;
			if (x < N && y < N && L0.mask[y * N + x]) ch.push(id[y * N + x]);
		}
		let sum = 0;
		for (const a of children) for (const b of ch) sum += A[a][b];
		A2[ci][cj] = sum;
	}
}
const L1 = press.levels[1];
const indexOf = ([cx, cy]) => cy * cn + cx;
for (let ci = 0; ci < cm.length; ci++) {
	const i = indexOf(cm[ci]);
	let line = `cell ${cm[ci]}: diag mine=${L1.diag[i].toFixed(3)} exact=${A2[ci][ci].toFixed(3)}`;
	for (const [name, [dx, dy]] of [["E", [1, 0]], ["W", [-1, 0]], ["S", [0, 1]], ["N", [0, -1]]]) {
		const nx = cm[ci][0] + dx, ny = cm[ci][1] + dy;
		const cj = cm.findIndex(([ax, ay]) => ax === nx && ay === ny);
		if (cj < 0) { line += `  ${name} absent exact=${A2[ci][ci] === A2[ci][ci] ? "" : ""}`; continue; }
		const face = dx === 1 || dx === -1 ? (dx === 1 ? L1.fx[i] : L1.fx[indexOf([nx, ny])]) : (dy === 1 ? L1.fy[i] : L1.fy[indexOf([nx, ny])]);
		line += `  ${name} mine=${(-face).toFixed(3)} exact=${A2[ci][cj].toFixed(3)}`;
	}
	console.log(line);
}
