// scratch: compare the assembled coarse operator against explicit Galerkin R*A*P on a small grid
const { load } = require("./load.js");
const { Pressure } = load("water");
const N = 8, W = N + 2;
const idx = (x, y) => (y + 1) * W + x + 1;
const domain = new Uint8Array(W * W), solid = new Uint8Array(W * W);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
	const i = idx(x, y);
	const cx = x - N / 2, cy = y - N / 2;
	domain[i] = (cx * cx + cy * cy) < (N / 2.4) * (N / 2.4) ? 1 : 0;
	if (x > 2 && x < 6 && y > 4) { solid[i] = 1; domain[i] = 0; } // solid bar
}
const rhs = new Float32Array(W * W); // zero; only the operator matters
const press = new Pressure(N);
const p = new Float32Array(W * W);
press.solve({ surface: "fill" }, domain, solid, rhs, p);

const L0 = press.levels[0];

// explicit fine matrix A (unknowns = mask cells, fill-mode Dirichlet faces counted)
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
		else if (!L0.solid[j]) A[a][a] += 1; // Dirichlet face
	}
	A[a][a] += 1e-4; // PRESSURE_REG
}

// coarse cells: 2x2 blocking from origin
const cn = Math.ceil(N / 2), cm = [];
for (let cy = 0; cy < cn; cy++) for (let cx = 0; cx < cn; cx++) {
	let any = false;
	for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
		const x = 2 * cx + dx, y = 2 * cy + dy;
		if (x < N && y < N && L0.mask[y * N + x]) any = true;
	}
	if (any) cm.push([cx, cy]);
}
const cid = new Map();
cm.forEach(([cx, cy], k) => cid.set(cx + cy * cn, k));
const A2 = Array.from({ length: cm.length }, () => new Float64Array(cm.length));
// Galerkin: B = R A P, P piecewise constant additive over domain children
for (let ci = 0; ci < cm.length; ci++) {
	const [cx, cy] = cm[ci];
	const children = [];
	for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
		const x = 2 * cx + dx, y = 2 * cy + dy;
		if (x < N && y < N && L0.mask[y * N + x]) children.push(id[y * N + x]);
	}
	for (let cj = 0; cj < cm.length; cj++) {
		const [dx2, dy2] = cm[cj];
		const ch = [];
		for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
			const x = 2 * dx2 + dx, y = 2 * dy2 + dy;
			if (x < N && y < N && L0.mask[y * N + x]) ch.push(id[y * N + x]);
		}
		let sum = 0;
		for (const a of children) for (const b of ch) sum += A[a][b];
		A2[ci][cj] = sum;
	}
}

// my assembled operator at level 1
const L1 = press.levels[1];
console.log("coarse cells:", cm.length, "unknowns level1:", L1.unknowns);
let maxRel = 0, maxAbs = 0;
for (let ci = 0; ci < cm.length; ci++) {
	const i = cm[ci][1] * cn + cm[ci][0];
	for (let cj = 0; cj < cm.length; cj++) {
		const j = cm[cj][1] * cn + cm[cj][0];
		let mine = 0;
		if (ci === cj) mine = L1.diag[i];
		else {
			// off-diagonal = -face weight between the two coarse cells
			if (cm[cj][0] === cm[ci][0] + 1 && cm[cj][1] === cm[ci][1]) mine = -L1.fx[i];
			else if (cm[cj][0] === cm[ci][0] - 1 && cm[cj][1] === cm[ci][1]) mine = -L1.fx[j];
			else if (cm[cj][1] === cm[ci][1] + 1 && cm[cj][0] === cm[ci][0]) mine = -L1.fy[i];
			else if (cm[cj][1] === cm[ci][1] - 1 && cm[cj][0] === cm[ci][0]) mine = -L1.fy[j];
			else mine = 0;
		}
		const exact = A2[ci][cj];
		const err = Math.abs(mine - exact);
		const rel = err / Math.max(1e-9, Math.abs(exact));
		maxAbs = Math.max(maxAbs, err);
		if (Math.abs(exact) > 1e-9) maxRel = Math.max(maxRel, rel);
	}
}
console.log("max abs err:", maxAbs, "max rel err:", maxRel);
