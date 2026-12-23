// owns: the three view panels, their mode pickers, legends and per-mode tools
// edit for: view hints, touch swap labels, tool bindings

const TOOLS = {
	pressure: {
		hint: "Left: gas source. Right: sink. Press again to remove.",
		actions: ["Source", "Sink"],
	},
	temperature: { hint: "Left: heat the gas. Right: cool it.", actions: ["Heat", "Cool"] },
	friction: {
		hint: "Left: more friction. Right: less, below zero accelerates.",
		actions: ["Add", "Remove"],
	},
	heat: { hint: "Left: more heating. Right: more cooling.", actions: ["Heat", "Cool"] },
};

const INITIAL_MODES = ["pressure", "temperature", "speed"];
const CONDUCT_RANGE = 1000;
const conductPosition = (value) => 0.5 * CONDUCT_RANGE * (Math.log10(Math.max(0.1, Math.min(10, value))) + 1);
const conductValue = (position) => 10 ** ((2 * position) / CONDUCT_RANGE - 1);

/** `views` is [{ mode, tools, house? }]. `tools` lets the view use brushes; `house` drops the
 *  heat-transfer slider, which the build page keeps in its own House settings. */
function setupPanels(container, views) {
	const template = $("view-template");
	const modeKeys = Object.keys(MODES);
	const panels = [];

	for (let k = 0; k < views.length; k++) {
		const initial = views[k].mode;
		const withTools = views[k].tools;
		const house = views[k].house;
		const frag = template.content.cloneNode(true);
		const section = frag.querySelector(".view");
		const picker = frag.querySelector(".picker");
		const canvas = frag.querySelector(".view-canvas");
		const hint = frag.querySelector(".view-hint");
		const touchSwap = frag.querySelector(".touch-swap");
		const swap0 = frag.querySelector(".swap-0");
		const swap1 = frag.querySelector(".swap-1");
		const toolsPressure = frag.querySelector(".tools-pressure");
		const toolsTemperature = frag.querySelector(".tools-temperature");
		const toolsMap = frag.querySelector(".tools-map");
		const conductSlider = frag.querySelector(".tool-conduct");
		const conductText = frag.querySelector(".tool-conduct-text");
		const depSlider = frag.querySelector(".tool-depletion");
		const depText = frag.querySelector(".tool-depletion-text");
		const srcPInput = frag.querySelector(".tool-srcp");
		const srcTInput = frag.querySelector(".tool-srct");
		const clearBtn = frag.querySelector(".tool-clear");
		const rateSlider = frag.querySelector(".tool-rate");
		const rateText = frag.querySelector(".tool-rate-text");
		const enabledCheck = frag.querySelector(".tool-enabled");
		const noiseBtn = frag.querySelector(".tool-noise");
		const flatBtn = frag.querySelector(".tool-flat");
		const legendLo = frag.querySelector(".legend-lo");
		const legendBar = frag.querySelector(".legend-bar");
		const legendHi = frag.querySelector(".legend-hi");
		const legendActual = frag.querySelector(".legend-actual");
		const legendMin = frag.querySelector(".legend-min");
		const legendMax = frag.querySelector(".legend-max");

		for (const m of modeKeys) {
			const opt = document.createElement("option");
			opt.value = m;
			opt.textContent = MODES[m].label;
			picker.appendChild(opt);
		}
		picker.value = initial;
		container.appendChild(frag);

		const panel = renderer.attach(canvas, initial);
		panel.tools = withTools;
		pointer.attach(panel);
		if (house) conductSlider.parentElement.hidden = true; // heat transfer lives in House settings
		panels.push(panel);

		const updateLegendBar = () => {
			const mode = panel.mode;
			legendBar.style.backgroundImage = legend(mode);
			if (mode === "direction") {
				legendBar.innerHTML = "<span>→</span><span>↑</span><span>←</span><span>↓</span><span>→</span>";
			} else {
				legendBar.innerHTML = "";
			}
		};

		const updateLegend = () => {
			const mode = panel.mode;
			const { lo, hi } = run.ranges[mode];
			const { min, max } = renderer.extents[mode];
			const turn = mode === "direction";
			const slack = (hi - lo) * 0.01;
			const under = min < lo - slack, over = max > hi + slack;
			setText(legendLo, turn ? "0°" : fmt(lo));
			setText(legendHi, turn ? "360°" : `${fmt(hi)} ${MODES[mode].unit}`);
			const showActual = !turn && min <= max;
			legendActual.hidden = !showActual;
			if (!showActual) return;
			if (mode === "speed") {
				setText(legendMin, "");
				legendMin.classList.remove("ink");
			} else {
				setText(legendMin, `${under ? "‹" : ""}${fmt(min)}`);
				legendMin.classList.toggle("ink", under);
			}
			setText(legendMax, `${fmt(max)}${over ? "›" : ""}`);
			legendMax.classList.toggle("ink", over);
		};

		const updateTools = () => {
			const mode = panel.mode;
			const par = run.gas.par;
			section.setAttribute("aria-label", MODES[mode].label);
			const tool = TOOLS[mode];
			setText(hint, tool ? tool.hint : mode === "speed" ? "How fast the gas moves." : "Hue shows where the gas is heading.");
			// the build page owns its touch swap (and the Place/Remove pair); leave it alone
			if (!house) touchSwap.hidden = !tool;
			if (tool) {
				setText(swap0, tool.actions[0]);
				setText(swap1, tool.actions[1]);
				swap0.setAttribute("aria-pressed", String(!panel.swap));
				swap1.setAttribute("aria-pressed", String(panel.swap));
			}
			toolsPressure.hidden = mode !== "pressure";
			toolsTemperature.hidden = mode !== "temperature" || house; // heat transfer lives in House settings
			toolsMap.hidden = mode !== "friction" && mode !== "heat";
			if (mode === "temperature") {
				const pos = conductPosition(par.conduct), value = String(Number(par.conduct.toPrecision(2)));
				if (Math.abs(conductSlider.valueAsNumber - pos) > 0.05) conductSlider.value = String(pos);
				conductSlider.setAttribute("aria-valuetext", `${value} cells squared per second`);
				setText(conductText, `${value} cells²/s`);
			} else if (mode === "pressure") {
				depSlider.value = String(par.depletion);
				setText(depText, `${+(par.depletion * 100).toFixed(2)}% / s`);
				syncNum(srcPInput, par.srcP);
				syncNum(srcTInput, par.srcT);
			} else if (mode === "friction" || mode === "heat") {
				const rate = mode === "friction" ? par.fricRate : par.heatRate;
				rateSlider.value = String(rate);
				setText(rateText, `× ${rate.toFixed(2)}`);
				enabledCheck.checked = mode === "friction" ? par.fricOn : par.heatOn;
			}
		};

		picker.addEventListener("change", () => {
			panel.mode = picker.value;
			updateLegendBar();
			updateTools();
			updateLegend();
		});
		swap0.addEventListener("click", () => {
			panel.swap = false;
			updateTools();
		});
		swap1.addEventListener("click", () => {
			panel.swap = true;
			updateTools();
		});
		depSlider.addEventListener("input", () => run.set({ depletion: depSlider.valueAsNumber }));
		conductSlider.addEventListener("input", () => run.set({ conduct: conductValue(conductSlider.valueAsNumber) }));
		bindNum(srcPInput, 0, () => run.gas.par.srcP, (srcP) => run.set({ srcP }));
		bindNum(srcTInput, 50, () => run.gas.par.srcT, (srcT) => run.set({ srcT }));
		clearBtn.addEventListener("click", () => run.clearCells());
		rateSlider.addEventListener("input", () => {
			const r = rateSlider.valueAsNumber;
			run.set(panel.mode === "friction" ? { fricRate: r } : { heatRate: r });
		});
		enabledCheck.addEventListener("change", () => {
			const on = enabledCheck.checked;
			run.set(panel.mode === "friction" ? { fricOn: on } : { heatOn: on });
		});
		noiseBtn.addEventListener("click", () => run.setMap(panel.mode === "friction" ? "fric" : "heat", "noise"));
		flatBtn.addEventListener("click", () => run.setMap(panel.mode === "friction" ? "fric" : "heat", "flat"));

		updateLegendBar();
		updateTools();
		updateLegend();
		run.on("change", updateTools);
		run.on("hud", updateLegend);
	}

	return panels;
}
