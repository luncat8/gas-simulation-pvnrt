// owns: small line and bar charts drawn on canvas in CSS pixels
// edit for: chart axes, gridlines, history/profile/frame drawing

const MUTED = "#9da1aa";
const GRID = "rgb(255 255 255 / 0.08)";
const GUTTER = 38; // room for the value labels
const FOOT = 13; // room for the axis labels

/** Value axis a little wider than the data, never flat and never below zero without reason. */
function axis(lo, hi) {
	if (!(hi >= lo)) [lo, hi] = [0, 1];
	const least = Math.max(Math.abs(hi) * 0.04, 1e-3);
	if (hi - lo < least) [lo, hi] = [lo >= 0 ? Math.max(0, lo - least / 2) : lo - least / 2, hi + least / 2];
	const pad = 0.06 * (hi - lo);
	lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad;
	hi += pad;
	const rough = (hi - lo) / 4, unit = 10 ** Math.floor(Math.log10(rough));
	const step = unit * [1, 2, 2.5, 5, 10].find((m) => m * unit >= rough);
	const ticks = [];
	for (let k = Math.ceil(lo / step); k * step <= hi; k++) ticks.push(k * step);
	return { lo, hi, ticks };
}

/** Gridlines and labels. Returns the value to y mapping. */
function drawAxes(ctx, w, h, { lo, hi, ticks }, format) {
	const top = 6, bottom = h - FOOT;
	const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
	ctx.font = "10px system-ui, sans-serif";
	ctx.textBaseline = "middle";
	ctx.textAlign = "right";
	for (const v of ticks) {
		const at = y(v);
		ctx.fillStyle = GRID;
		ctx.fillRect(GUTTER, at, w - GUTTER, 1);
		ctx.fillStyle = MUTED;
		ctx.fillText(format(v), GUTTER - 4, at);
	}
	return y;
}

function xLabels(ctx, w, h, left, right) {
	ctx.fillStyle = MUTED;
	ctx.textBaseline = "alphabetic";
	ctx.textAlign = "left";
	ctx.fillText(left, GUTTER, h - 2);
	ctx.textAlign = "right";
	ctx.fillText(right, w, h - 2);
}

/** Line through the points of get(k); NaN lifts the pen. */
function strokeLine(ctx, n, x, get, y) {
	ctx.beginPath();
	let down = false;
	for (let k = 0; k < n; k++) {
		const v = get(k);
		if (Number.isNaN(v)) down = false;
		else if (down) ctx.lineTo(x(k), y(v));
		else {
			ctx.moveTo(x(k), y(v));
			ctx.lineTo(x(k) + 0.5, y(v)); // a lone point still shows
			down = true;
		}
	}
	ctx.stroke();
}

/**
 * The whole run. Each line is the column mean plus a bar from minimum to maximum, so oscillations
 * within a column stay visible. `band` shades between two channels.
 */
function drawHistory(ctx, w, h, history, lines, band, format) {
	const n = history.length;
	let lo = Infinity, hi = -Infinity;
	const channels = [...lines.map((l) => l.channel), ...(band ?? [])];
	for (let k = 0; k < n; k++)
		for (const c of channels) {
			const a = history.min(c, k), b = history.max(c, k);
			if (a < lo) lo = a;
			if (b > hi) hi = b;
		}
	const y = drawAxes(ctx, w, h, axis(lo, hi), format);
	const end = n ? history.time[n - 1] : 0;
	const x = (k) => GUTTER + (end > 0 ? history.time[k] / end : 0) * (w - GUTTER - 1);

	if (band) {
		const [low, high] = band;
		ctx.beginPath();
		for (let k = 0; k < n; k++) ctx.lineTo(x(k), y(history.max(high, k) || 0));
		for (let k = n - 1; k >= 0; k--) ctx.lineTo(x(k), y(history.min(low, k) || 0));
		ctx.fillStyle = "rgb(255 255 255 / 0.1)";
		ctx.fill();
	}
	for (const { channel, color, dash } of lines) {
		ctx.strokeStyle = color;
		ctx.globalAlpha = 0.45;
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (let k = 0; k < n; k++) {
			const a = history.min(channel, k), b = history.max(channel, k);
			if (!(b > a)) continue;
			ctx.moveTo(x(k), y(a));
			ctx.lineTo(x(k), y(b));
		}
		ctx.stroke();
		ctx.globalAlpha = 1;
		ctx.lineWidth = 1.5;
		ctx.setLineDash(dash ?? []);
		strokeLine(ctx, n, x, (k) => history.mean(channel, k), y);
		ctx.setLineDash([]);
	}
	xLabels(ctx, w, h, "0 s", `${end.toFixed(0)} s`);
}

/** Values along routes, each stretched to the full width: source on the left, sink on the right. */
function drawProfiles(ctx, w, h, profiles, format) {
	let lo = Infinity, hi = -Infinity;
	for (const { values } of profiles)
		for (const v of values) {
			if (v < lo) lo = v;
			if (v > hi) hi = v;
		}
	const y = drawAxes(ctx, w, h, axis(lo, hi), format);
	ctx.lineWidth = 1.5;
	for (const { values, color } of profiles) {
		const n = values.length;
		ctx.strokeStyle = color;
		strokeLine(ctx, n, (k) => GUTTER + (k / Math.max(1, n - 1)) * (w - GUTTER - 1), (k) => values[k], y);
	}
	xLabels(ctx, w, h, "source", "sink");
}

/** One bar per frame: ticks below, drawing on top. The lines mark the 60 Hz and 30 Hz budgets. */
function drawFrames(ctx, w, h, frames, size) {
	let peak = 34;
	for (const f of frames) peak = Math.max(peak, f.solver + f.draw);
	const bottom = h - 1, scale = (h - 4) / peak, step = (w - GUTTER) / size;
	ctx.font = "10px system-ui, sans-serif";
	ctx.textAlign = "right";
	ctx.textBaseline = "middle";
	for (const ms of [16.7, 33.3]) {
		const at = bottom - ms * scale;
		ctx.fillStyle = "rgb(255 255 255 / 0.18)";
		ctx.fillRect(GUTTER, at, w - GUTTER, 1);
		ctx.fillStyle = MUTED;
		ctx.fillText(`${ms.toFixed(0)} ms`, GUTTER - 4, at);
	}
	const bar = Math.max(1, step - 0.25);
	frames.forEach((f, k) => {
		const x = w - (frames.length - k) * step;
		ctx.fillStyle = "#8ab4ff";
		ctx.fillRect(x, bottom - f.solver * scale, bar, f.solver * scale);
		ctx.fillStyle = "#c58af9";
		ctx.fillRect(x, bottom - (f.solver + f.draw) * scale, bar, f.draw * scale);
	});
}
