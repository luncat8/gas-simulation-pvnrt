// owns: the view panels, their markup, their mode pickers, legends and per-mode tools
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
	hold: { hint: "Left: hold the ground at a temperature. Right: release it.", actions: ["Hold", "Release"] },
	roof: { hint: "Left drag: roof over a rectangle. Right drag: remove it.", actions: ["Roof", "Open"] },
};

const VIEW_MARKUP = `
	<section class="view">
		<div class="view-head">
			<select aria-label="Field shown" class="picker"></select>
			<div class="legend">
				<span class="legend-lo"></span>
				<span class="legend-bar" aria-hidden="true"></span>
				<span class="legend-hi"></span>
				<span class="legend-actual" title="Lowest and highest value actually on screen. Bright with an arrow: beyond the colour scale.">
					<span class="legend-min"></span>
					<span class="legend-actual-mid">actual</span>
					<span class="legend-max"></span>
				</span>
			</div>
		</div>
		<canvas class="view-canvas"></canvas>
		<div class="view-footer">
			<p class="view-hint muted"></p>
			<div class="touch-swap" hidden>
				<div role="group" aria-label="Touch draws" class="group">
					<button type="button" class="btn swap-0" aria-pressed="true"></button>
					<button type="button" class="btn swap-1" aria-pressed="false"></button>
				</div>
			</div>
			<div class="tools-pressure" hidden>
				<label class="slider">
					<span class="tool-depletion-label">Depletion</span>
					<input type="range" class="tool-depletion" min="0" max="1" step="0.01" />
					<span class="slider-text tool-depletion-text"></span>
				</label>
				<label class="slider tool-sinksource-row" hidden>
					<span>Sink / source</span>
					<input type="range" class="tool-sinksource" min="0" max="128" step="1" />
					<span class="slider-text tool-sinksource-text"></span>
				</label>
				<div class="tools-row" style="margin-top:0.625rem">
					<label class="num-label"><span class="tool-srcp-label">Source</span><input type="number" inputmode="decimal" min="0" step="any" class="num-input tool-srcp" /><span class="muted tool-srcp-unit">kPa</span></label>
					<label class="num-label">at<input type="number" inputmode="decimal" min="50" step="any" class="num-input tool-srct" /><span class="muted">K</span></label>
					<button type="button" class="btn tool-clear">Remove all</button>
				</div>
			</div>
			<div class="tools-temperature" hidden>
				<label class="slider" title="Heat mixing between gas cells (cells²/s); the ground has its own exchange.">
					<span>Heat transfer</span>
					<input type="range" class="tool-conduct" min="0" max="1000" step="0.1" aria-label="Heat transfer" />
					<span class="slider-text tool-conduct-text"></span>
				</label>
			</div>
			<div class="tools-map" hidden>
				<label class="slider">
					<span>Rate</span>
					<input type="range" class="tool-rate" min="0" max="3" step="0.05" />
					<span class="slider-text tool-rate-text"></span>
				</label>
				<label class="slider" title="Lowest friction a generated Noise map reaches. 0 makes it positive only">
					<span>Minimum</span>
					<input type="range" class="tool-floor" min="-3" max="5" step="0.1" />
					<span class="slider-text tool-floor-text"></span>
				</label>
				<div class="tools-row tools-row-wide" style="margin-top:0.625rem">
					<label class="check"><input type="checkbox" class="tool-enabled" />Enabled</label>
					<div role="group" aria-label="Replace map" class="group">
						<button type="button" class="btn tool-noise">Noise</button>
						<button type="button" class="btn tool-flat">Flat</button>
					</div>
				</div>
			</div>
			<div class="tools-ground" hidden>
				<div class="tools-row">
					<div role="group" aria-label="Ground tool" class="group">
						<button type="button" class="btn tool-hold">Hold</button>
						<button type="button" class="btn tool-roof">Roof</button>
					</div>
					<button type="button" class="btn tool-patches" title="Hold all ground at patches of heat and cold">Noise</button>
					<button type="button" class="btn tool-release">Release all</button>
					<button type="button" class="btn tool-roofs">Remove roofs</button>
				</div>
				<label class="slider tool-hold-row" title="Temperature of held ground. The air never changes it">
					<span>Hold at</span>
					<input type="range" class="tool-hold-t" min="100" max="600" step="10" />
					<span class="slider-text tool-hold-text"></span>
				</label>
				<label class="slider" title="How fast ground and air exchange heat. 0 switches the ground off">
					<span>Exchange</span>
					<input type="range" class="tool-soak" min="0" max="3" step="0.01" />
					<span class="slider-text tool-soak-text"></span>
				</label>
				<span class="muted tool-idle">Roofs act while Day and night is on.</span>
			</div>
		</div>
	</section>
`;

const INITIAL_MODES = ["pressure", "temperature", "speed"]; // of every scene that does not name its views
const CONDUCT_RANGE = 1000;
const conductPosition = (value) => 0.5 * CONDUCT_RANGE * (Math.log10(Math.max(0.1, Math.min(10, value))) + 1);
const conductValue = (position) => 10 ** ((2 * position) / CONDUCT_RANGE - 1);

/**
 * One panel per entry of `views`, { mode, tools }: without tools a view is only watched. Without a list
 * the views follow the scene.
 */
function setupPanels(container, views) {
	const template = document.createElement("template");
	template.innerHTML = VIEW_MARKUP;
	const modeKeys = Object.keys(MODES);
	const panels = [];

	for (const { mode: initial, tools } of views ?? INITIAL_MODES.map((mode) => ({ mode, tools: true }))) {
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
		const toolsGround = frag.querySelector(".tools-ground");
		const holdBtn = frag.querySelector(".tool-hold");
		const roofBtn = frag.querySelector(".tool-roof");
		const holdRow = frag.querySelector(".tool-hold-row");
		const holdSlider = frag.querySelector(".tool-hold-t");
		const holdText = frag.querySelector(".tool-hold-text");
		const soakSlider = frag.querySelector(".tool-soak");
		const soakText = frag.querySelector(".tool-soak-text");
		const patchesBtn = frag.querySelector(".tool-patches");
		const releaseBtn = frag.querySelector(".tool-release");
		const roofsBtn = frag.querySelector(".tool-roofs");
		const roofsIdle = frag.querySelector(".tool-idle");
		const conductSlider = frag.querySelector(".tool-conduct");
		const conductText = frag.querySelector(".tool-conduct-text");
		const depSlider = frag.querySelector(".tool-depletion");
		const depText = frag.querySelector(".tool-depletion-text");
		const depLabel = frag.querySelector(".tool-depletion-label");
		const sinkRow = frag.querySelector(".tool-sinksource-row");
		const sinkSlider = frag.querySelector(".tool-sinksource");
		const sinkText = frag.querySelector(".tool-sinksource-text");
		const srcPInput = frag.querySelector(".tool-srcp");
		const srcPLabel = frag.querySelector(".tool-srcp-label");
		const srcPUnit = frag.querySelector(".tool-srcp-unit");
		const srcTInput = frag.querySelector(".tool-srct");
		const clearBtn = frag.querySelector(".tool-clear");
		const rateSlider = frag.querySelector(".tool-rate");
		const rateText = frag.querySelector(".tool-rate-text");
		const floorSlider = frag.querySelector(".tool-floor");
		const floorText = frag.querySelector(".tool-floor-text");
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
			opt.textContent = modeLabel(m, run.gas.liquid, run.gas.combined);
			picker.appendChild(opt);
		}
		picker.value = initial;
		container.appendChild(frag);

		const panel = renderer.attach(canvas, initial);
		panel.tools = tools;
		section.querySelector(".view-footer").hidden = !tools;
		pointer.attach(panel);
		panels.push(panel);

		const updateLegendBar = () => {
			const mode = panel.mode;
			legendBar.style.backgroundImage = legend(mode, run.gas.liquid);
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
			const unit = modeUnit(mode, run.gas.liquid, run.gas.combined);
			setText(legendHi, turn ? "360°" : `${fmt(hi)} ${unit}`);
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
			const mode = panel.mode, g = run.gas, par = g.par, liquid = Boolean(g.liquid), combined = Boolean(g.combined);
			section.setAttribute("aria-label", modeLabel(mode, run.gas.liquid, run.gas.combined));
			const brush = pointer.brush(panel), { builder } = pointer, building = builder !== null && builder.active;
			const tool = building ? builder.tool : TOOLS[brush];
			let hintText = tool ? tool.hint : mode === "speed" ? "How fast the gas moves." : "Hue shows where the gas is heading.";
			if (combined && brush === "pressure") hintText = "Air shows ideal-gas pressure in kPa; water shows its relative projection potential. Left: tap or gas source. Right: drain or gas sink.";
			else if (combined && brush === "temperature") hintText = "Left: heat air and water. Right: cool them. Surface heat exchange conserves energy across the free surface.";
			else if (combined && mode === "speed") hintText = "How fast the air and water move.";
			else if (combined && mode === "direction") hintText = "Hue shows where the air and water are heading.";
			else if (liquid && brush === "pressure") hintText = "Relative pressure is the projection potential in arbitrary units; its gradient drives flow. Left: source. Right: sink. Water does not compress, so a body only flows when it has both and the weaker side sets the pace.";
			else if (liquid && brush === "temperature") hintText = "Left: heat the water. Right: cool it.";
			else if (liquid && mode === "speed") hintText = "How fast the water moves.";
			else if (liquid && mode === "direction") hintText = "Hue shows where the water is heading.";
			setText(hint, hintText);
			touchSwap.hidden = !tool;
			if (tool) {
				setText(swap0, tool.actions[0]);
				setText(swap1, tool.actions[1]);
				swap0.setAttribute("aria-pressed", String(!panel.swap));
				swap1.setAttribute("aria-pressed", String(panel.swap));
			}
			toolsPressure.hidden = building || mode !== "pressure";
			toolsTemperature.hidden = building || mode !== "temperature";
			toolsMap.hidden = building || mode !== "friction";
			toolsGround.hidden = building || mode !== "ground";
			roofBtn.hidden = liquid && !combined;
			roofsIdle.hidden = liquid && !combined || brush !== "roof" || par.sky;
			if (mode === "temperature") {
				const pos = conductPosition(par.conduct), value = String(Number(par.conduct.toPrecision(2)));
				if (Math.abs(conductSlider.valueAsNumber - pos) > 0.05) conductSlider.value = String(pos);
				conductSlider.setAttribute("aria-valuetext", `${value} cells squared per second`);
				setText(conductText, `${value} cells²/s`);
			} else if (mode === "pressure") {
				depSlider.value = String(par.depletion);
				setText(depText, `${+(par.depletion * 100).toFixed(2)}% / s`);
				depSlider.title = liquid ? "Ambient drain: every free cell loses a little water, refilled at the sources" : "Global gas depletion";
				setText(depLabel, "Depletion");
				sinkRow.hidden = !liquid;
				const sinkSource = par.sinkSource ?? 0;
				sinkSlider.value = String(sinkSource);
				setText(sinkText, sinkSource ? `${sinkSource}/s each` : "off");
				sinkSlider.title = "How hard each sink pulls and each source pushes, one click or a whole scene block";
				setText(srcPLabel, liquid ? "Source current" : "Source");
				setText(srcPUnit, liquid ? "cell vol/s" : "kPa");
				srcPInput.disabled = liquid;
				srcPInput.title = liquid ? "Sum of all source inflow" : "";
				syncNum(srcPInput, liquid ? +(g.sourceCurrent.toFixed(2)) : par.srcP);
				syncNum(srcTInput, par.srcT);
			} else if (mode === "friction") {
				rateSlider.value = String(par.fricRate);
				setText(rateText, `× ${par.fricRate.toFixed(2)}`);
				floorSlider.value = String(run.fricFloor);
				setText(floorText, `${run.fricFloor.toFixed(1)} /s`);
				enabledCheck.checked = par.fricOn;
			} else if (mode === "ground") {
				const holding = brush === "hold";
				holdBtn.setAttribute("aria-pressed", String(holding));
				roofBtn.setAttribute("aria-pressed", String(!holding));
				holdRow.hidden = patchesBtn.hidden = releaseBtn.hidden = !holding;
				roofsBtn.hidden = liquid || holding;
				holdSlider.value = String(run.hold);
				setText(holdText, `${run.hold} K`);
				soakSlider.value = String(par.soak);
				setText(soakText, par.soak ? `${par.soak.toFixed(2)} / s` : "off");
			}
		};

		panel.show = (mode) => {
			picker.value = panel.mode = mode;
			updateLegendBar();
			updateTools();
			updateLegend();
		};
		picker.addEventListener("change", () => {
			pointer.activate(panel);
			panel.show(picker.value);
		});
		// Any interaction in a view makes it the active one. A scene changing views on load calls
		// panel.show programmatically and must not steal it, so activation lives on the events, not in show.
		section.addEventListener("pointerdown", () => pointer.activate(panel));
		section.addEventListener("focusin", () => pointer.activate(panel));
		swap0.addEventListener("click", () => {
			panel.swap = false;
			updateTools();
		});
		swap1.addEventListener("click", () => {
			panel.swap = true;
			updateTools();
		});
		depSlider.addEventListener("input", () => run.set({ depletion: depSlider.valueAsNumber }));
		sinkSlider.addEventListener("input", () => run.set({ sinkSource: sinkSlider.valueAsNumber }));
		conductSlider.addEventListener("input", () => run.set({ conduct: conductValue(conductSlider.valueAsNumber) }));
		bindNum(srcPInput, 0, () => run.gas.liquid ? run.gas.sourceCurrent : run.gas.par.srcP, (srcP) => {
			if (!run.gas.liquid) run.set({ srcP });
		});
		bindNum(srcTInput, 50, () => run.gas.par.srcT, (srcT) => run.set({ srcT }));
		clearBtn.addEventListener("click", () => run.clearCells());
		rateSlider.addEventListener("input", () => run.set({ fricRate: rateSlider.valueAsNumber }));
		floorSlider.addEventListener("input", () => run.setFricFloor(floorSlider.valueAsNumber));
		enabledCheck.addEventListener("change", () => run.set({ fricOn: enabledCheck.checked }));
		const choose = (tool) => {
			panel.tool = tool;
			updateTools();
		};
		holdBtn.addEventListener("click", () => choose("hold"));
		roofBtn.addEventListener("click", () => choose("roof"));
		holdSlider.addEventListener("input", () => run.setHold(holdSlider.valueAsNumber));
		soakSlider.addEventListener("input", () => run.set({ soak: soakSlider.valueAsNumber }));
		patchesBtn.addEventListener("click", () => run.setGround("noise"));
		releaseBtn.addEventListener("click", () => run.setGround("release"));
		roofsBtn.addEventListener("click", () => run.clearRoofs());
		noiseBtn.addEventListener("click", () => run.setFriction("noise"));
		flatBtn.addEventListener("click", () => run.setFriction("flat"));

		panel.show(initial);
		run.on("change", updateTools);
		// The source current moves with every sink and source painted, so keep it live but cheap.
		if (tools) run.on("hud", () => {
			if (run.gas.liquid && !toolsPressure.hidden) syncNum(srcPInput, +(run.gas.sourceCurrent.toFixed(2)));
		});
		run.on("hud", updateLegend);
		// A solver switch relabels the pickers and swaps the pressure palette.
		run.on("mode", () => {
			for (const opt of picker.options) opt.textContent = modeLabel(opt.value, run.gas.liquid, run.gas.combined);
			updateLegendBar();
			updateLegend();
		});
	}

	if (views) return panels;
	// Only scenes that differ in their views change them: a choice of view survives everything else.
	let shown = INITIAL_MODES;
	run.on("load", () => {
		const wanted = run.setup.views ?? INITIAL_MODES;
		if (wanted === shown) return;
		shown = wanted;
		panels.forEach((panel, k) => panel.show(wanted[k]));
	});

	return panels;
}
