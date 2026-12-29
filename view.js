// owns: colour tables, colour ranges, painting a field into pixels, outlines of sources, sinks, held ground and roofs
// edit for: view modes, palettes, auto-range easing

const MODES = {
	pressure: { label: "Pressure", unit: "kPa", liquidLabel: "Relative pressure", liquidUnit: "arb." },
	temperature: { label: "Temperature", unit: "K" },
	speed: { label: "Speed", unit: "cells/s" },
	direction: { label: "Direction", unit: "°" },
	friction: { label: "Friction field", unit: "1/s" },
	ground: { label: "Ground", unit: "K" },
};

const modeLabel = (mode, liquid = false, combined = false) => combined && mode === "pressure" ? "Pressure" : liquid && MODES[mode].liquidLabel ? MODES[mode].liquidLabel : MODES[mode].label;
const modeUnit = (mode, liquid = false, combined = false) => combined && mode === "pressure" ? "kPa / arb." : liquid && MODES[mode].liquidUnit ? MODES[mode].liquidUnit : MODES[mode].unit;

// ---- colour tables: value -> packed RGBA, built once ----

const LEVELS = 1024;
const HUES = 256;
const SHADES = 32; // brightness steps of the direction view

const pack = (r, g, b) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;

/** warp bends the value axis before the lookup; the legend samples the table, so it shows the bend. */
function table(stops, warp = (t) => t) {
	const c = stops.split(" ").map((h) => [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)));
	return Uint32Array.from({ length: LEVELS }, (_, i) => {
		const t = warp(i / (LEVELS - 1)) * (c.length - 1);
		const k = Math.min(c.length - 2, Math.floor(t)), f = t - k;
		const [r, g, b] = c[k].map((v, j) => Math.round(v + (c[k + 1][j] - v) * f));
		return pack(r, g, b);
	});
}

const hueTable = Uint32Array.from({ length: HUES * SHADES }, (_, i) => {
	const h = ((i % HUES) / HUES) * 6, value = Math.sqrt(Math.floor(i / HUES) / (SHADES - 1));
	const ch = (k) => {
		const m = (k + h) % 6;
		return Math.round(255 * value * (1 - 0.82 * Math.max(0, Math.min(m, 4 - m, 1))));
	};
	return pack(ch(5), ch(3), ch(1));
});

/** Bends a value axis around its middle, so that small differences show beside large ones. */
const around = (power) => (t) => 0.5 + 0.5 * Math.sign(2 * t - 1) * Math.pow(Math.abs(2 * t - 1), power);

const TABLES = {
	pressure: table("440154 472d7b 3b528b 2c728e 21918c 28ae80 5ec962 addc30 fde725"),
	waterPressure: table("3b528b 2c728e 21918c e6e7ea f6a45a d95f02"),
	temperature: table("000004 1b0c41 4a0c6b 781c6d a52c60 cf4446 ed6925 fb9b06 f7d13d fcffa4"),
	// More of the palette for low speeds.
	speed: table("30123b 4145ab 4675ed 39a2fc 1bcfd4 24eca6 61fc6c a4fc3b d1e834 f3c63a fe9b2d f36315 d93806 b11901 7a0403",
		(t) => Math.pow(t, 0.6)),
	direction: hueTable,
	// Green accelerates, violet resists. Weak friction has to show next to walls.
	friction: table("c9ffe2 2fc48a 0e1013 8d55d6 ecd2ff", around(0.4)),
	// Day and night have to show next to held ground.
	ground: table("c4e6ff 3f86e6 0e1013 dd5230 ffdca6", around(0.6)),
};

/** CSS gradient that matches a table, for the legend. */
function legend(mode, liquid = false) {
	const steps = 32;
	const stops = Array.from({ length: steps + 1 }, (_, i) => {
		const t = i / steps;
		const k = mode === "direction" ? HUES * (SHADES - 1) + (Math.round(t * HUES) % HUES) : Math.round(t * (LEVELS - 1));
		const c = (mode === "pressure" && liquid ? TABLES.waterPressure : TABLES[mode])[k];
		return `rgb(${c & 255} ${(c >> 8) & 255} ${(c >> 16) & 255})`;
	});
	return `linear-gradient(90deg, ${stops.join(", ")})`;
}

// ---- auto colour range ----

const GROW = 0.12; // s
const SHRINK = 2.5; // s

/**
 * Colour range that eases towards the data: quick when values leave it, slow when they retreat.
 * It only needs an estimate of min and max, so a GPU port can feed it a few sampled cells.
 */
class ColorRange {
	lo = 0;
	hi = 1;

	/** dt = Infinity jumps straight to the data. minSpan stops rounding noise from being stretched. */
	follow(lo, hi, minSpan, dt) {
		const pad = (minSpan - (hi - lo)) / 2;
		if (pad > 0) {
			lo = lo < 0 ? lo - pad : Math.max(0, lo - pad);
			hi = lo + minSpan;
		}
		const fast = 1 - Math.exp(-dt / GROW), slow = 1 - Math.exp(-dt / SHRINK);
		this.lo += (lo - this.lo) * (lo < this.lo ? fast : slow);
		this.hi += (hi - this.hi) * (hi > this.hi ? fast : slow);
	}
}

// ---- painting ----

const WALL_COLOR = 0xff322d2b; // neutral grey, as ABGR: not a data colour
// Cells above a water level: air in every liquid view, so the surface reads as a line.
const AIR_COLOR = pack(91, 100, 112);

// Which cells count for the extent.
const ALL = 0;
const FREE = 1; // not a source or sink, whose values are pinned
const FILLED = 2; // holds gas

/** The water surface view when the scene draws a fill surface, else null. */
const waterPainter = (g) => {
	const fillArr = g.par.surface === "fill" && g.waterView ? g.fillSurface.fill : null;
	return fillArr ? g.waterView : null;
};

/** Colour every cell of the field into px (N*N packed RGBA). Walls are grey in the views of the gas. */
function paintField(mode, g, range, px, seen) {
	const wv = waterPainter(g);
	if (wv) wv.surface(g);
	if (mode === "speed") paintSpeed(g, range.hi, px, seen);
	else if (mode === "direction") paintDirection(g, range.hi, px);
	else if (mode === "pressure") paintLinear(g, g.liquid ? g.p : g.U, g.liquid ? 1 : R, range, g.liquid ? TABLES.waterPressure : TABLES.pressure, px, FREE, seen);
	else if (mode === "temperature") paintLinear(g, g.T, 1, range, TABLES.temperature, px, FILLED, seen);
	else if (mode === "friction") paintLinear(g, g.fric, g.par.fricRate, range, TABLES.friction, px, ALL, seen);
	else paintLinear(g, g.ground, 1, range, TABLES.ground, px, ALL, seen);
	if (wv) wv.spray(g, px);
}

function paintLinear(g, a, scale, r, lut, px, only, seen) {
	const { N, W, type, solid, wet, combined } = g, n = g.n, top = LEVELS - 1, k = top / (r.hi - r.lo), lo = r.lo;
	const wv = waterPainter(g), fillArr = wv ? g.fillSurface.fill : null;
	let min = Infinity, max = -Infinity;
	for (let y = 1, o = 0; y <= N; y++)
		for (let i = y * W + 1, e = i + N; i < e; i++) {
			if (type[i] === SOLID || (only !== ALL && solid[i])) {
				px[o++] = WALL_COLOR;
				continue;
			}
			if (wet && !wet[i] && !solid[i] && !combined) {
				px[o++] = AIR_COLOR;
				continue;
			}
			const v = a[i] * scale, t = (v - lo) * k;
			const color = lut[t > 0 ? (t < top ? t | 0 : top) : 0];
			if (fillArr && wet[i]) {
				const x = i - y * W - 1;
				if (g.fillSurface.detached[i]) wv.collect(i);
				px[o++] = wv.surfacePixel(color, fillArr[i], y - 1, x);
			} else px[o++] = color;
			if (only === ALL || (only === FREE ? type[i] === 0 : g.liquid || n[i] > OCCUPIED)) {
				if (v < min) min = v;
				if (v > max) max = v;
			}
		}
	seen.min = min;
	seen.max = max;
}

function paintSpeed(g, hi, px, seen) {
	const { N, W, u, v, solid, wet, combined } = g, n = g.n, lut = TABLES.speed, top = LEVELS - 1, k = (0.5 * top) / hi;
	const wv = waterPainter(g), fillArr = wv ? g.fillSurface.fill : null;
	let min = Infinity, max = -Infinity;
	for (let y = 1, o = 0; y <= N; y++)
		for (let i = y * W + 1, e = i + N; i < e; i++) {
			if (solid[i]) {
				px[o++] = WALL_COLOR;
				continue;
			}
			if (wet && !wet[i] && !combined) {
				px[o++] = AIR_COLOR;
				continue;
			}
			let a = u[i] + u[i - 1], b = v[i] + v[i - W];
			if (fillArr && wet[i] && fillArr[i] <= 0.5) {
				// Thin surface cell: its own horizontal faces are openness-scaled toward zero, so its
				// stored velocity points only vertically and flips with heave; the layer rides on
				// the bulk surface below, so paint that velocity instead.
				for (let j = i + W, yy = y + 1; yy <= N; j += W, yy++) {
					if (solid[j]) break;
					if (fillArr[j] > 0.5) { a = u[j] + u[j - 1]; b = v[j] + v[j - W]; break; }
				}
			}
			const s = Math.sqrt(a * a + b * b), t = k * s;
			const color = lut[t < top ? t | 0 : top];
			if (fillArr && wet[i]) {
				const x = i - y * W - 1;
				if (g.fillSurface.detached[i]) wv.collect(i);
				px[o++] = wv.surfacePixel(color, fillArr[i], y - 1, x);
			} else px[o++] = color;
			if (g.liquid || n[i] > OCCUPIED) {
				if (s < min) min = s;
				if (s > max) max = s;
			}
		}
	seen.min = 0.5 * min;
	seen.max = 0.5 * max;
}

/** Hue is the heading: 0 = right, 90 = up, 180 = left, 270 = down. Below 5% of top speed it fades to black. */
function paintDirection(g, hi, px) {
	const { N, W, u, v, solid, wet, combined } = g, lut = TABLES.direction;
	const wv = waterPainter(g), fillArr = wv ? g.fillSurface.fill : null;
	const turn = HUES / (2 * Math.PI), top = SHADES - 1, k = (0.5 * top) / (0.05 * hi);
	for (let y = 1, o = 0; y <= N; y++)
		for (let i = y * W + 1, e = i + N; i < e; i++) {
			if (solid[i]) {
				px[o++] = WALL_COLOR;
				continue;
			}
			if (wet && !wet[i] && !combined) {
				px[o++] = AIR_COLOR;
				continue;
			}
			let a = u[i] + u[i - 1], b = v[i] + v[i - W];
			if (fillArr && wet[i] && fillArr[i] <= 0.5) { // thin cells paint the bulk velocity below (paintSpeed)
				for (let j = i + W, yy = y + 1; yy <= N; j += W, yy++) {
					if (solid[j]) break;
					if (fillArr[j] > 0.5) { a = u[j] + u[j - 1]; b = v[j] + v[j - W]; break; }
				}
			}
			const s = k * Math.sqrt(a * a + b * b);
			const hue = Math.round(Math.atan2(-b, a) * turn) & (HUES - 1);
			const color = lut[(s < top ? s | 0 : top) * HUES + hue];
			if (fillArr && wet[i]) {
				const x = i - y * W - 1;
				if (g.fillSurface.detached[i]) wv.collect(i);
				px[o++] = wv.surfacePixel(color, fillArr[i], y - 1, x);
			} else px[o++] = color;
		}
}

/** Add the sides of cell x, y where the layer changes to the path. */
function traceEdges(path, layer, i, W, x, y) {
	const side = (other, x0, y0, x1, y1) => {
		if (layer[other] === layer[i]) return;
		path.moveTo(x0, y0);
		path.lineTo(x1, y1);
	};
	side(i - W, x, y, x + 1, y);
	side(i + W, x, y + 1, x + 1, y + 1);
	side(i - 1, x, y, x, y + 1);
	side(i + 1, x + 1, y, x + 1, y + 1);
}

/** Diagonal lines over the roofs, equally far apart on every grid. */
function hatch(g) {
	const { N, W, roof } = g, lines = new Path2D(), step = N / 32;
	for (let d = step - 1; d < 2 * N - 1; d += step) {
		const last = Math.min(N - 1, d);
		let from = -1;
		for (let x = Math.max(0, d - N + 1); x <= last + 1; x++) {
			const covered = x <= last && roof[(d - x + 1) * W + x + 1];
			if (covered && from < 0) from = x;
			if (covered || from < 0) continue;
			lines.moveTo(from, d - from + 1);
			lines.lineTo(x, d - x + 1);
			from = -1;
		}
	}
	return lines;
}

/** In cell units: outline of source and sink cells, a fill for the sinks, the source cells, held ground and the roofs. */
function markers(g) {
	const { N, W, type, roof, held } = g, outline = new Path2D(), sinks = new Path2D(), sources = [], eaves = new Path2D(), rim = new Path2D();
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const i = (y + 1) * W + x + 1, k = type[i];
			if (roof[i]) traceEdges(eaves, roof, i, W, x, y);
			if (held[i]) traceEdges(rim, held, i, W, x, y);
			if (k !== SOURCE && k !== SINK) continue;
			if (k === SINK) sinks.rect(x, y, 1, 1);
			else sources.push(i);
			traceEdges(outline, type, i, W, x, y);
		}
	return { outline, sinks, sources, rim, eaves, hatch: hatch(g) };
}
