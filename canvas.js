// owns: canvas buffer, field painting, roof/tracer/mark/pin/cursor overlays, resize handling
// edit for: rendering layers, overlay styling, pixel buffer management

class CanvasRenderer {
	constructor() {
		this.buffer = document.createElement("canvas");
		this.bufCtx = this.buffer.getContext("2d");
		this.image = null;
		this.pixels = null;
		this.overlays = []; // draw(ctx, scale, dpr) in cell units, above the marks
		this.extents = {
			pressure: { min: 0, max: 0 },
			temperature: { min: 0, max: 0 },
			speed: { min: 0, max: 0 },
			direction: { min: 0, max: 0 },
			friction: { min: 0, max: 0 },
			ground: { min: 0, max: 0 },
		};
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
		const panel = { canvas, ctx: canvas.getContext("2d", { alpha: false }), mode, tools: true, tool: "hold", swap: false };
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
		const { fricOn, soak, sky } = g.par;
		const off = (mode === "friction" && !fricOn) || (mode === "ground" && !soak && !sky);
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
		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		this.roofs(ctx, dpr / scale);
		if (mode === "ground") this.outline(ctx, run.marks.rim, dpr / scale);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		const showTracers = run.tracers === "all" || (run.tracers === "active" && pointer.active === panel);
		if (showTracers) run.particles.draw(ctx, scale, dpr);

		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		ctx.fillStyle = "#000";
		ctx.fill(run.marks.sinks);
		ctx.lineCap = "square";
		this.outline(ctx, run.marks.outline, dpr / scale);
		for (const draw of this.overlays) draw(ctx, scale, dpr);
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

		if (pointer.hover) {
			const { x, y } = pointer.hover, here = pointer.hover.panel === panel, brush = pointer.brush(panel);
			ctx.beginPath();
			if (here && (STRENGTH[brush] || brush === "hold")) ctx.arc(x * scale, y * scale, BRUSH * scale, 0, 2 * Math.PI);
			else if (here && brush === "roof") {
				const s = pointer.stroke, fromX = s ? s.fromX : x, fromY = s ? s.fromY : y;
				const left = Math.floor(Math.min(x, fromX)), top = Math.floor(Math.min(y, fromY));
				const right = Math.floor(Math.max(x, fromX)) + 1, bottom = Math.floor(Math.max(y, fromY)) + 1;
				ctx.rect(left * scale, top * scale, (right - left) * scale, (bottom - top) * scale);
			}
			else if (here && (brush === "pressure" || brush === "build")) {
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

	/** Thin enough to read the field below. */
	roofs(ctx, px) {
		const { hatch, eaves } = run.marks;
		ctx.lineCap = "butt";
		ctx.lineWidth = px;
		ctx.strokeStyle = "rgb(0 0 0 / 0.45)";
		ctx.stroke(hatch);
		ctx.translate(px, px);
		ctx.strokeStyle = "rgb(255 255 255 / 0.4)";
		ctx.stroke(hatch);
		ctx.translate(-px, -px);
		ctx.lineCap = "square";
		this.outline(ctx, eaves, 0.7 * px);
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
