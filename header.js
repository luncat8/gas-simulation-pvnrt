// owns: solver switch, grid size, momentum and gravity, including surface-profile gravity locking
// edit for: settings of the solver in the top bar

const GRIDS = [64, 128, 256];
const MOMENTUM_TITLE = {
	gas: "Off: gas has no inertia. It seeps down the pressure gradient, slower and without waves",
	liquid: "Off: skip velocity advection. The incompressible projection remains active",
};
const GRAVITY_TITLE = {
	gas: "Down. Hot gas rises, cold sinks, and pressure grows with depth",
	liquid: "Down. Depth pressure plus thermal buoyancy: hot liquid rises and cold liquid sinks",
};
const GFORCE_TITLE = {
	gas: "Downward body force multiplier. Sets the hydrostatic pressure gradient and scale height",
	liquid: "Downward acceleration in cells/s². Its uniform part becomes depth pressure; the temperature-dependent part drives convection. Friction remains the drag control with momentum off.",
	combined: "Downward acceleration for air and water. Their pressure solvers remain independent at the free surface.",
};
const BUOYANCY_TITLE = {
	gas: "Thermal buoyancy multiplier: how strongly temperature differences drive flow (hot rises, cold sinks). 1 is natural ideal gas; 0 disables buoyancy without removing hydrostatic pressure.",
	liquid: "Thermal buoyancy gain: how strongly temperature differences drive flow (hot rises, cold sinks). 0 disables only this coupling, not gravity.",
	combined: "Thermal buoyancy multiplier for air and water: hot fluid rises and cold fluid sinks.",
};

function setupHeader() {
	const gridGroup = $("grid-group");
	const modeGroup = $("mode-group");
	const momentumCheck = $("opt-momentum");
	const momentumRow = $("momentum-row");
	const gravityCheck = $("opt-gravity");
	const gravityRow = $("gravity-row");
	const skyRow = $("sky-row");
	const gforceRow = $("gforce-row");
	const buoyancyRow = $("buoyancy-row");
	const gforceSlider = $("opt-gforce");
	const gforceText = $("opt-gforce-text");
	const buoyancySlider = $("opt-buoyancy");
	const buoyancyText = $("opt-buoyancy-text");
	const pressureRow = $("pressure-row");
	const pressureSelect = $("opt-pressure");

	const gridBtns = GRIDS.map((n) => {
		const btn = makeButton(`${n} × ${n}`, () => run.load(run.scene, n));
		gridGroup.appendChild(btn);
		return { n, btn };
	});

	// build.html has a single mode and no switch.
	const modeBtns = modeGroup
		? Object.keys(run.modes).map((m) => {
				const btn = makeButton(run.modes[m].label, () => run.setMode(m));
				modeGroup.appendChild(btn);
				return { m, btn };
			})
		: [];

	momentumCheck.addEventListener("change", () => run.set({ momentum: momentumCheck.checked }));
	gravityCheck.addEventListener("change", () => run.set({ gravity: gravityCheck.checked }));
	gforceSlider.addEventListener("input", () => run.set({ gForce: gforceSlider.valueAsNumber }));
	buoyancySlider.addEventListener("input", () => run.set({ buoyancy: buoyancySlider.valueAsNumber }));
	if (pressureSelect) pressureSelect.addEventListener("change", () => run.set({ pressure: pressureSelect.value }));

	const sync = () => {
		const { N } = run.gas;
		for (const { n, btn } of gridBtns) btn.setAttribute("aria-pressed", String(N === n));
		for (const { m, btn } of modeBtns) btn.setAttribute("aria-pressed", String(run.mode === m));
		momentumCheck.checked = run.gas.par.momentum;
		if (momentumRow) momentumRow.title = MOMENTUM_TITLE[run.mode] ?? "";
		const surface = run.mode !== "gas" && run.gas.profile !== "full";
		gravityCheck.checked = Boolean(run.gas.par.gravity);
		gravityCheck.disabled = surface;
		if (gravityRow) {
			gravityRow.classList.toggle("is-disabled", surface);
			gravityRow.title = surface ? "Free-surface scenes keep gravity on" : GRAVITY_TITLE[run.mode] ?? "";
		}
		if (skyRow) skyRow.hidden = run.mode === "liquid";
		const gForce = run.gas.par.gForce ?? run.defaults.gForce;
		const buoyancy = run.gas.par.buoyancy ?? run.defaults.buoyancy;
		gforceSlider.value = String(gForce);
		setText(gforceText, `×${gForce.toFixed(2)}`);
		buoyancySlider.value = String(buoyancy);
		setText(buoyancyText, `×${buoyancy.toFixed(2)}`);
		if (gforceRow) gforceRow.title = GFORCE_TITLE[run.mode] ?? "";
		if (buoyancyRow) buoyancyRow.title = BUOYANCY_TITLE[run.mode] ?? "";
		if (pressureRow) pressureRow.hidden = run.mode === "gas";
		if (pressureSelect) pressureSelect.value = run.gas.par.pressure ?? "jacobi";
	};

	sync();
	run.on("change", sync);
}
