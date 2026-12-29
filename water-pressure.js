// owns: pressure operators for the liquid: one masked 5-point Laplacian per level, and the V-cycle over the hierarchy
// edit for: smoothers, coarsening, cycle schedule, level count

// A level is the Galerkin projection of the one below it with piecewise-constant P (cell-centred, 2x by 2x),
// which equals a finite-volume discretisation on the coarse grid:
//   mask   — a cell is an unknown when at least one child is an unknown
//   fx, fy — number of open fine faces across the face (0..2)
//   diag   — nUnknown*PRESSURE_REG + Dirichlet weights of the children + incident face weights
// A cell outside the mask is Dirichlet p = 0; on the finest grid the non-domain cells mirror the profile
// rule (fill closes nothing, full/level close the air faces), so the operator the V-cycle sees is the
// same operator the 16-sweep Jacobi solves.

const MG_PRE = 2;
const MG_POST = 1;
const MG_SWEEPS_COARSE = 8;
const MG_CYCLES = 1;
const MG_OMEGA = 0.8;
const MG_MIN_CELLS = 4;

class Pressure {
	constructor(N) {
		this.N = N;
		const levels = [];
		let n = N;
		while (true) {
			levels.push({
				n, unknowns: 0,
				p: new Float32Array(n * n),
				ps: new Float32Array(n * n),
				f: new Float32Array(n * n),
				mask: new Uint8Array(n * n),
				solid: new Uint8Array(n * n),
				ndom: new Uint8Array(n * n),
				dw: new Uint8Array(n * n),
				fx: new Uint8Array(n * n),
				fy: new Uint8Array(n * n),
				diag: new Float32Array(n * n),
			});
			if (n * n <= MG_MIN_CELLS) break;
			n = Math.ceil(n / 2);
		}
		this.levels = levels;
		// Operator cache: mask/solid/faces/diagonal and the whole coarse hierarchy only change when the
		// domain or a wall changes. `key` is a stamp from the caller when available; otherwise the domain
		// and solid arrays are compared cell by cell (cheap reads, cheaper than a rebuild).
		this.cacheMask = new Uint8Array(N * N);
		this.cacheSolid = new Uint8Array(N * N);
		this.cacheFill = false;
		this.cacheValid = false;
	}

	/** Compare the incoming domain/solid/mode against the cached operator; rewrite the cache and report. */
	stale(domain, solid, fill, W) {
		const n = this.N, cm = this.cacheMask, cs = this.cacheSolid;
		let same = this.cacheValid && this.cacheFill === fill;
		if (same)
			check:
			for (let y = 0, j = 0; y < n; y++)
				for (let x = 0, i = (y + 1) * W + 1; x < n; x++, i++, j++) {
					const s = solid[i] ? 1 : 0, m = domain[i] && !solid[i] ? 1 : 0;
					if (m !== cm[j] || s !== cs[j]) { same = false; break check; }
				}
		if (same) return false;
		for (let y = 0, j = 0; y < n; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < n; x++, i++, j++) {
				cm[j] = domain[i] && !solid[i] ? 1 : 0;
				cs[j] = solid[i] ? 1 : 0;
			}
		this.cacheFill = fill;
		this.cacheValid = true;
		return true;
	}

	/** Solve A p = -rhs in place. `p` is warm-started from the previous substep; the coarse corrections start from zero.
	 *  `boundary` (optional padded-grid Dirichlet values, applied with `gain`) replaces the p = 0 air
	 *  Dirichlet: each unknown gains gain * sum of its Dirichlet neighbours' values on its right-hand
	 *  side, as the Jacobi neighbour sum does. Coarse levels solve the homogeneous correction, so only the fine f changes. */
	solve(par, domain, solid, rhs, p, boundary = null, gain = 0) {
		const fine = this.levels[0], n = fine.n, W = n + 2, fill = par.surface === "fill";
		const rebuild = this.stale(domain, solid, fill, W);
		this.loadFine(fine, domain, solid, rhs, p, W, fill, rebuild);
		if (!fine.unknowns) return;
		if (boundary) {
			const { mask, solid: sol, f } = fine;
			for (let y = 0, j = 0; y < n; y++)
				for (let x = 0; x < n; x++, j++) {
					if (!mask[j]) continue;
					let b = 0;
					if (x > 0 && !mask[j - 1] && !sol[j - 1]) b += boundary[(y + 1) * W + x];
					if (x + 1 < n && !mask[j + 1] && !sol[j + 1]) b += boundary[(y + 1) * W + x + 2];
					if (y > 0 && !mask[j - n] && !sol[j - n]) b += boundary[y * W + x + 1];
					if (y + 1 < n && !mask[j + n] && !sol[j + n]) b += boundary[(y + 2) * W + x + 1];
					f[j] += gain * b;
				}
		}
		if (rebuild) for (let l = 1; l < this.levels.length; l++) this.buildCoarse(this.levels[l], this.levels[l - 1]);
		for (let cycle = 0; cycle < MG_CYCLES; cycle++) this.vcycle(0);
		for (let y = 0, j = 0; y < n; y++)
			for (let x = 0, i = (y + 1) * W + 1; x < n; x++, i++, j++) p[i] = fine.p[j];
	}

	/** Unstride the solver state into a plain n x n grid, loading the warm-start pressure.
	 *  When `rebuild` is falsy the cached mask and operator are reused and only f and p are reloaded. */
	loadFine(L, domain, solid, rhs, pOut, W, fill, rebuild = true) {
		const { n, mask, solid: sol, ndom, dw, f, p } = L;
		let unknowns = 0;
		for (let y = 0, j = 0; y < n; y++)
			for (let x = 0; x < n; x++, j++) {
				const i = (y + 1) * W + x + 1;
				if (rebuild) {
					const m = domain[i] && !solid[i] ? 1 : 0;
					mask[j] = m;
					sol[j] = solid[i] ? 1 : 0;
					ndom[j] = m;
					dw[j] = 0;
				}
				const m = mask[j];
				f[j] = m ? -rhs[i] : 0;
				p[j] = pOut[i];
				unknowns += m;
			}
		L.unknowns = unknowns;
		if (rebuild) {
			this.loadFaces(L, fill);
		}
	}

	/** Same face and diagonal rules as the masked Jacobi: faces between two unknowns have weight 1,
	 *  and (fill mode only) a face between an unknown and an open non-domain cell is a Dirichlet p = 0
	 *  that adds to the diagonal. Faces to solid and (outside fill mode) to non-domain are closed. */
	loadFaces(L, fill) {
		const { n, mask, solid, dw, fx, fy } = L;
		fx.fill(0);
		fy.fill(0);
		for (let y = 0, i = 0; y < n; y++)
			for (let x = 0; x < n; x++, i++) {
				if (x + 1 < n) {
					const a = mask[i], b = mask[i + 1];
					const open = !solid[i] && !solid[i + 1];
					if (a && b) fx[i] = 1;
					else if (fill && open && a !== b) dw[a ? i : i + 1] += 1;
				}
				if (y + 1 < n) {
					const a = mask[i], b = mask[i + n];
					const open = !solid[i] && !solid[i + n];
					if (a && b) fy[i] = 1;
					else if (fill && open && a !== b) dw[a ? i : i + n] += 1;
				}
			}
		this.loadDiag(L);
	}

	/** Coarse cell = 2x2 fine block: unknown with at least one unknown child, Dirichlet p = 0 otherwise.
	 *  The Galerkin face weight is the count of open fine faces across the coarse boundary, and the
	 *  diagonal carries the children's Dirichlet weights and one PRESSURE_REG per unknown child. */
	buildCoarse(C, F) {
		const fn = F.n, cn = C.n, maskC = C.mask, solC = C.solid, ndomC = C.ndom, dwC = C.dw;
		let unknowns = 0;
		for (let cy = 0, c = 0; cy < cn; cy++)
			for (let cx = 0; cx < cn; cx++, c++) {
				const x0 = 2 * cx, y0 = 2 * cy;
				let nDom = 0, dirt = 0, solids = 0, children = 0;
				for (let dy = 0; dy < 2; dy++)
					for (let dx = 0; dx < 2; dx++) {
						const x = x0 + dx, y = y0 + dy;
						if (x >= fn || y >= fn) continue;
						const j = y * fn + x;
						children++;
						solids += F.solid[j];
						nDom += F.mask[j];
						dirt += F.dw[j];
					}
				maskC[c] = nDom ? 1 : 0;
				ndomC[c] = nDom;
				dwC[c] = dirt;
				solC[c] = children && solids === children ? 1 : 0;
				unknowns += maskC[c];
			}
		C.unknowns = unknowns;
		C.fx.fill(0);
		C.fy.fill(0);
		for (let cy = 0; cy < cn; cy++)
			for (let cx = 0; cx < cn; cx++) {
				const c = cy * cn + cx;
				if (cx + 1 < cn) {
					let cnt = 0;
					for (let dy = 0; dy < 2; dy++) {
						const y = 2 * cy + dy;
						const xa = 2 * cx + 1, xb = 2 * cx + 2;
						if (y < fn && xb < fn) cnt += F.mask[y * fn + xa] && F.mask[y * fn + xb] ? 1 : 0;
					}
					C.fx[c] = cnt;
				}
				if (cy + 1 < cn) {
					let cnt = 0;
					for (let dx = 0; dx < 2; dx++) {
						const x = 2 * cx + dx;
						const ya = 2 * cy + 1, yb = 2 * cy + 2;
						if (x < fn && yb < fn) cnt += F.mask[ya * fn + x] && F.mask[yb * fn + x] ? 1 : 0;
					}
					C.fy[c] = cnt;
				}
			}
		this.loadDiag(C);
	}

	loadDiag(L) {
		const { n, mask, ndom, dw, fx, fy, diag } = L;
		for (let y = 0, i = 0; y < n; y++)
			for (let x = 0; x < n; x++, i++) {
				if (!mask[i]) { diag[i] = 0; continue; }
				const left = x > 0 ? fx[i - 1] : 0, right = x + 1 < n ? fx[i] : 0;
				const top = y > 0 ? fy[i - n] : 0, bottom = y + 1 < n ? fy[i] : 0;
				diag[i] = ndom[i] * PRESSURE_REG + dw[i] + left + right + top + bottom;
			}
	}

	/** One V-cycle. The level's own p is used as-is on entry; coarse levels start from zero corrections. */
	vcycle(level) {
		const L = this.levels[level];
		if (!L.unknowns) return;
		const last = this.levels.length - 1;
		if (level === last || L.n * L.n <= MG_MIN_CELLS) {
			this.sweep(L, MG_SWEEPS_COARSE);
			return;
		}
		this.sweep(L, MG_PRE);
		const C = this.levels[level + 1];
		C.p.fill(0, 0, C.n * C.n);
		C.f.fill(0, 0, C.n * C.n);
		const fn = L.n, cn = C.n;
		for (let cy = 0, c = 0; cy < cn; cy++)
			for (let cx = 0; cx < cn; cx++, c++) {
				if (!C.mask[c]) continue;
				const x0 = 2 * cx, y0 = 2 * cy;
				let sum = 0;
				for (let dy = 0; dy < 2; dy++)
					for (let dx = 0; dx < 2; dx++) {
						const x = x0 + dx, y = y0 + dy;
						if (x >= fn || y >= fn) continue;
						const i = y * fn + x;
						if (!L.mask[i]) continue;
						const a = L.f[i] - L.diag[i] * L.p[i]
							+ (x > 0 ? L.fx[i - 1] * L.p[i - 1] : 0)
							+ (x + 1 < fn ? L.fx[i] * L.p[i + 1] : 0)
							+ (y > 0 ? L.fy[i - fn] * L.p[i - fn] : 0)
							+ (y + 1 < fn ? L.fy[i] * L.p[i + fn] : 0);
						sum += a;
					}
				C.f[c] = sum;
			}
		this.vcycle(level + 1);
		for (let cy = 0, c = 0; cy < cn; cy++)
			for (let cx = 0; cx < cn; cx++, c++) {
				if (!C.mask[c]) continue;
				const e = C.p[c];
				if (e === 0) continue;
				const x0 = 2 * cx, y0 = 2 * cy;
				for (let dy = 0; dy < 2; dy++)
					for (let dx = 0; dx < 2; dx++) {
						const x = x0 + dx, y = y0 + dy;
						if (x >= fn || y >= fn) continue;
						const i = y * fn + x;
						if (L.mask[i]) L.p[i] += e;
					}
			}
		this.sweep(L, MG_POST);
	}

	/** Damped Jacobi; non-mask cells stay zero so an open neighbour reads p = 0.
	 *  p/ps are re-read per pass: the arrays swap ownership every pass. */
	sweep(L, nSweeps) {
		const omega = MG_OMEGA, keep = 1 - omega;
		for (let pass = 0; pass < nSweeps; pass++) {
			const { n, mask, f, fx, fy, diag } = L, p = L.p, ps = L.ps;
			for (let y = 0, i = 0; y < n; y++)
				for (let x = 0; x < n; x++, i++) {
					if (!mask[i]) { ps[i] = 0; continue; }
					const s = f[i]
						+ (x > 0 ? fx[i - 1] * p[i - 1] : 0)
						+ (x + 1 < n ? fx[i] * p[i + 1] : 0)
						+ (y > 0 ? fy[i - n] * p[i - n] : 0)
						+ (y + 1 < n ? fy[i] * p[i + n] : 0);
					ps[i] = keep * p[i] + omega * s / diag[i];
				}
			L.p = ps;
			L.ps = p;
		}
	}
}

if (typeof module !== "undefined" && module.exports) module.exports = { Pressure };
