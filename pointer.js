// owns: pointer hover, brush strokes, held ground, roof rectangle, touch swap, brush strength
// edit for: mouse/touch interaction, stroke stamping, source/sink placement

const STRENGTH = { temperature: 500, friction: 10 }; // brush, units per s

class Pointer {
	hover = null;
	stroke = null;
	builder = null; // takes the strokes while it is active: brush, tool, press(x, y, place), drag(x, y), free(i)

	constructor() {
		run.on("load", () => {
			this.stroke = null;
			this.hover = null; // hover coordinates belong to the grid just replaced
		});
	}

	/** What a stroke does in a view: the builder's tool, the field, or in the ground view the tool chosen there. */
	brush(panel) {
		if (!panel.tools) return null;
		if (this.builder && this.builder.active) return this.builder.brush;
		return panel.mode === "ground" ? panel.tool : panel.mode;
	}

	activate(panel) {
		if (this.active === panel) return;
		if (this.active) this.active.canvas.classList.remove("active");
		this.active = panel;
		panel.canvas.classList.add("active");
	}

	attach(panel) {
		const { canvas } = panel;
		const place = (e) => {
			const r = canvas.getBoundingClientRect(), s = run.gas.N / r.width;
			return { x: (e.clientX - r.left) * s, y: (e.clientY - r.top) * s };
		};
		const down = (e) => {
			this.activate(panel);
			if (e.button !== 0 && e.button !== 2) return;
			if (!panel.tools) return;
			const { x, y } = place(e);
			if (run.pinning || (e.shiftKey && !this.builder)) {
				run.togglePin(x, y);
				return;
			}
			canvas.setPointerCapture(e.pointerId);
			const primary = (e.button === 0 && !e.ctrlKey) !== panel.swap;
			this.hover = { panel, x, y };
			this.stroke = { panel, brush: this.brush(panel), sign: primary ? 1 : -1, put: 0, x, y, lastX: x, lastY: y, fromX: x, fromY: y };
			if (this.stroke.brush === "pressure") {
				const want = primary ? SOURCE : SINK;
				this.stroke.put = this.near(x, y, want) ? 0 : want;
			}
			if (this.stroke.brush === "build") this.builder.press(x, y, primary);
			this.applyStroke(TICK);
		};
		const move = (e) => {
			const { x, y } = place(e);
			this.hover = { panel, x, y };
			if (this.stroke && this.stroke.panel === panel) {
				this.stroke.x = x;
				this.stroke.y = y;
			}
		};
		const up = (e) => {
			if (this.stroke && this.stroke.panel === panel) {
				if (this.stroke.brush !== "roof") this.applyStroke(0);
				else if (e.type === "pointerup") this.roofStroke();
				this.stroke = null;
			}
			if (e.pointerType === "touch") this.hover = null;
		};
		const leave = () => {
			if (this.hover && this.hover.panel === panel && !this.stroke) this.hover = null;
		};
		const menu = (e) => e.preventDefault();
		canvas.addEventListener("pointerdown", down);
		canvas.addEventListener("pointermove", move);
		canvas.addEventListener("pointerup", up);
		canvas.addEventListener("pointercancel", up);
		canvas.addEventListener("pointerleave", leave);
		canvas.addEventListener("contextmenu", menu);
	}

	/** How far from a cell a press still counts as hitting it. Zero on the coarse grid. */
	slop() {
		const canvas = this.stroke ? this.stroke.panel.canvas : this.hover ? this.hover.panel.canvas : null;
		return canvas ? Math.floor((5 * run.gas.N) / canvas.clientWidth) : 0;
	}

	near(x, y, want) {
		const { N, W, type } = run.gas, s = this.slop(), cx = Math.floor(x), cy = Math.floor(y);
		for (let j = Math.max(0, cy - s); j <= Math.min(N - 1, cy + s); j++)
			for (let i = Math.max(0, cx - s); i <= Math.min(N - 1, cx + s); i++)
				if (type[(j + 1) * W + i + 1] === want) return true;
		return false;
	}

	/** A roof waits for the release: until then the rectangle can still change, and a cancelled drag leaves nothing. */
	roofStroke() {
		const { fromX, fromY, x, y, sign } = this.stroke;
		run.cover(fromX, fromY, x, y, sign > 0);
	}

	applyStroke(dt) {
		const s = this.stroke;
		if (!s) return;
		const g = run.gas, { brush } = s, dx = s.x - s.lastX, dy = s.y - s.lastY;
		if (brush === "build") this.builder.drag(s.x, s.y);
		else if (brush === "pressure") {
			const erase = s.sign > 0 ? SOURCE : SINK, reach = s.put ? 0 : this.slop();
			const steps = Math.ceil(2 * Math.max(Math.abs(dx), Math.abs(dy))) || 1;
			for (let k = 0; k <= steps; k++) {
				const cx = Math.floor(s.lastX + (dx * k) / steps), cy = Math.floor(s.lastY + (dy * k) / steps);
				for (let y = Math.max(0, cy - reach); y <= Math.min(g.N - 1, cy + reach); y++)
					for (let x = Math.max(0, cx - reach); x <= Math.min(g.N - 1, cx + reach); x++) {
						const i = (y + 1) * g.W + x + 1, k = g.type[i];
						if (this.builder && !this.builder.free(i)) continue;
						if (s.put && g.solid[i]) continue;
						if (s.put ? k === 0 || k === SOURCE || k === SINK : k === erase) g.type[i] = s.put;
					}
			}
			g.markSolid();
			run.remark();
		} else if (STRENGTH[brush] || brush === "hold") {
			const stamps = Math.ceil(Math.hypot(dx, dy) / (BRUSH / 2)) || 1;
			const peak = brush === "friction" ? run.fricPeak : 0;
			const dose = (s.sign * Math.max(STRENGTH[brush], peak) * dt) / stamps;
			for (let k = 1; k <= stamps; k++) {
				const x = s.lastX + (dx * k) / stamps, y = s.lastY + (dy * k) / stamps;
				if (brush === "hold") run.holdBrush(x, y, s.sign > 0);
				else if (brush === "temperature") g.heatBrush(x, y, dose);
				else g.mapBrush(g.fric, x, y, dose, MIN_FRICTION);
			}
			if (brush === "friction") run.measureMaps();
		}
		s.lastX = s.x;
		s.lastY = s.y;
	}
}
