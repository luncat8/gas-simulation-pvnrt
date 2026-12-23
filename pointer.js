// owns: pointer hover, brush strokes, touch swap, brush strength
// edit for: mouse/touch interaction, stroke stamping, source/sink placement

const STRENGTH = { temperature: 500, friction: 10, heat: 60 }; // brush, units per s

class Pointer {
	hover = null;
	stroke = null;
	builder = null;
	building = false;

	constructor() {
		run.on("load", () => {
			this.stroke = null;
			this.building = false;
		});
	}

	attach(panel) {
		const { canvas } = panel;
		const place = (e) => {
			const r = canvas.getBoundingClientRect(), s = run.gas.N / r.width;
			return { x: (e.clientX - r.left) * s, y: (e.clientY - r.top) * s };
		};
		const down = (e) => {
			if (e.button !== 0 && e.button !== 2) return;
			const { x, y } = place(e);
			if (this.builder && this.builder.active(panel)) {
				this.building = true;
				this.builder.press(e, panel, this, x, y);
				return;
			}
			if (run.pinning || e.shiftKey) {
				run.togglePin(x, y);
				return;
			}
			this.hover = { panel, x, y };
			if (!panel.tools) return; // watch-only view: hover only, no brushes
			canvas.setPointerCapture(e.pointerId);
			const primary = (e.button === 0 && !e.ctrlKey) !== panel.swap;
			this.stroke = { panel, sign: primary ? 1 : -1, put: 0, x, y, lastX: x, lastY: y };
			if (panel.mode === "pressure") {
				const want = primary ? SOURCE : SINK;
				this.stroke.put = this.near(x, y, want) ? 0 : want;
			}
			this.applyStroke(TICK);
		};
		const move = (e) => {
			const { x, y } = place(e);
			this.hover = { panel, x, y };
			if (this.building && this.builder) {
				this.builder.drag(e, panel, this, x, y);
				return;
			}
			if (this.stroke && this.stroke.panel === panel) {
				this.stroke.x = x;
				this.stroke.y = y;
			}
		};
		const up = (e) => {
			if (this.building && this.builder) {
				this.builder.release(e, panel, this);
				this.building = false;
				return;
			}
			if (this.stroke && this.stroke.panel === panel) {
				this.applyStroke(0);
				this.stroke = null;
			}
			if (e.pointerType === "touch") this.hover = null;
		};
		const leave = () => {
			if (this.hover && this.hover.panel === panel && !this.stroke && !this.building) this.hover = null;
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

	applyStroke(dt) {
		const s = this.stroke;
		if (!s) return;
		const g = run.gas, { mode } = s.panel, dx = s.x - s.lastX, dy = s.y - s.lastY;
		if (mode === "pressure") {
			const erase = s.sign > 0 ? SOURCE : SINK, reach = s.put ? 0 : this.slop();
			const steps = Math.ceil(2 * Math.max(Math.abs(dx), Math.abs(dy))) || 1;
			for (let k = 0; k <= steps; k++) {
				const cx = Math.floor(s.lastX + (dx * k) / steps), cy = Math.floor(s.lastY + (dy * k) / steps);
				for (let y = Math.max(0, cy - reach); y <= Math.min(g.N - 1, cy + reach); y++)
					for (let x = Math.max(0, cx - reach); x <= Math.min(g.N - 1, cx + reach); x++) {
						const i = (y + 1) * g.W + x + 1, k = g.type[i];
						if (s.put ? k === 0 || k === SOURCE || k === SINK : k === erase) g.type[i] = s.put;
					}
			}
			g.markSolid();
			run.remark();
		} else if (STRENGTH[mode]) {
			const stamps = Math.ceil(Math.hypot(dx, dy) / (BRUSH / 2)) || 1;
			const peak = mode === "friction" ? run.fricPeak : mode === "heat" ? run.heatPeak : 0;
			const dose = (s.sign * Math.max(STRENGTH[mode], peak) * dt) / stamps;
			for (let k = 1; k <= stamps; k++) {
				const x = s.lastX + (dx * k) / stamps, y = s.lastY + (dy * k) / stamps;
				if (mode === "temperature") g.heatBrush(x, y, dose);
				else if (mode === "friction") g.mapBrush(g.fric, x, y, dose, MIN_FRICTION);
				else g.mapBrush(g.heat, x, y, dose);
			}
			if (mode !== "temperature") run.measureMaps();
		}
		s.lastX = s.x;
		s.lastY = s.y;
	}
}
