// owns: canvas buffer, field painting, tracer/mark/pin/cursor overlays, resize handling
// edit for: rendering layers, overlay styling, pixel buffer management

class CanvasRenderer {
	constructor() {
		this.buffer = document.createElement("canvas");
		this.bufCtx = this.buffer.getContext("2d");
		this.image = null;
		this.pixels = null;
		this.extents = {
			pressure: { min: 0, max: 0 },
			temperature: { min: 0, max: 0 },
			speed: { min: 0, max: 0 },
			direction: { min: 0, max: 0 },
			friction: { min: 0, max: 0 },
			heat: { min: 0, max: 0 },
		};
		this.overlays = []; // (panel, ctx, scale, dpr) => void, drawn after the marks
		this.syncSize();
		run.on("load", () => this.syncSize());
	}

	syncSize() {
		const N = run.gas.N;
		if (this.buffer.width !== N || !this.image) {
			this.buffer.width = this.buffer.height = N;
			this.image = new ImageData(N, N);
			this.pixels = new Uint32Array(this.image.data.buffer);
		}
	}

	/** Attach a canvas element and return its view descriptor. */
	attach(canvas, mode) {
		const panel = { canvas, ctx: canvas.getContext("2d", { alpha: false }), mode, swap: false };
		const resize = new ResizeObserver(() => {
			const size = Math.round(canvas.clientWidth * devicePixelRatio);
			if (size && canvas.width !== size) canvas.width = canvas.height = size;
		});
		resize.observe(canvas);
		return panel;
	}

	draw(panel) {
		const { canvas, ctx, mode } = panel, g = run.gas, size = canvas.width;
		if (!size) return;
		const scale = size / g.N, dpr = devicePixelRatio;
		const off = (mode === "friction" && !g.par.fricOn) || (mode === "heat" && !g.par.heatOn);
		paintField(mode, g, run.ranges[mode], this.pixels, this.extents[mode]);
		this.bufCtx.putImageData(this.image, 0, 0);
		ctx.imageSmoothingEnabled = false;
		if (off) {
			ctx.fillStyle = "#0e1013";
			ctx.fillRect(0, 0, size, size);
			ctx.globalAlpha = 0.3;
		}
		ctx.drawImage(this.buffer, 0, 0, size, size);
		ctx.globalAlpha = 1;
		if (run.tracers) run.particles.draw(ctx, scale, dpr);

		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		ctx.fillStyle = "#000";
		ctx.fill(run.marks.sinks);
		ctx.lineCap = "square";
		this.outline(ctx, run.marks.outline, dpr / scale);
		ctx.setTransform(1, 0, 0, 1, 0, 0);

		if (run.pin) {
			const x = (Math.floor(run.pin.x * g.N) + 0.5) * scale, y = (Math.floor(run.pin.y * g.N) + 0.5) * scale;
			const d = Math.max(6 * dpr, scale);
			ctx.beginPath();
			ctx.moveTo(x - d, y);
			ctx.lineTo(x, y - d);
			ctx.lineTo(x + d, y);
			ctx.lineTo(x, y + d);
			ctx.closePath();
			this.outlineCurrent(ctx, dpr);
		}

		for (const overlay of this.overlays) overlay(panel, ctx, scale, dpr);

		if (pointer.hover) {
			const { x, y } = pointer.hover, here = pointer.hover.panel === panel;
			ctx.beginPath();
			if (here && STRENGTH[mode]) ctx.arc(x * scale, y * scale, BRUSH * scale, 0, 2 * Math.PI);
			else if (here && mode === "pressure") {
				const c = Math.max(scale, 6 * dpr);
				ctx.rect((Math.floor(x) + 0.5) * scale - c / 2, (Math.floor(y) + 0.5) * scale - c / 2, c, c);
			} else {
				const sx = x * scale, sy = y * scale, a = 4 * dpr, b = 10 * dpr;
				ctx.moveTo(sx + a, sy);
				ctx.lineTo(sx + b, sy);
				ctx.moveTo(sx - a, sy);
				ctx.lineTo(sx - b, sy);
				ctx.moveTo(sx, sy + a);
				ctx.lineTo(sx, sy + b);
				ctx.moveTo(sx, sy - a);
				ctx.lineTo(sx, sy - b);
			}
			this.outlineCurrent(ctx, dpr);
		}
	}

	/** White line on a dark one, readable on every palette. */
	outline(ctx, path, px) {
		ctx.strokeStyle = "rgb(0 0 0 / 0.65)";
		ctx.lineWidth = 3.5 * px;
		ctx.stroke(path);
		ctx.strokeStyle = "#fff";
		ctx.lineWidth = 1.5 * px;
		ctx.stroke(path);
	}

	outlineCurrent(ctx, px) {
		ctx.strokeStyle = "rgb(0 0 0 / 0.65)";
		ctx.lineWidth = 3.5 * px;
		ctx.stroke();
		ctx.strokeStyle = "#fff";
		ctx.lineWidth = 1.5 * px;
		ctx.stroke();
	}
}
