// owns: solver switch, grid size, momentum and gravity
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

function setupHeader() {
	const gridGroup = $("grid-group");
	const modeGroup = $("mode-group");
	const momentumCheck = $("opt-momentum");
	const momentumRow = $("momentum-row");
	const gravityCheck = $("opt-gravity");
	const gravityRow = $("gravity-row");
	const skyRow = $("sky-row");
	const forceRow = $("force-row");
	const gforceSlider = $("opt-gforce");
	const gforceText = $("opt-gforce-text");
	const buoyancySlider = $("opt-buoyancy");
	const buoyancyText = $("opt-buoyancy-text");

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

	const sync = () => {
		const { N } = run.gas;
		for (const { n, btn } of gridBtns) btn.setAttribute("aria-pressed", String(N === n));
		for (const { m, btn } of modeBtns) btn.setAttribute("aria-pressed", String(run.mode === m));
		momentumCheck.checked = run.gas.par.momentum;
		if (momentumRow) momentumRow.title = MOMENTUM_TITLE[run.mode] ?? "";
		gravityCheck.checked = Boolean(run.gas.par.gravity);
		if (gravityRow) gravityRow.title = GRAVITY_TITLE[run.mode] ?? "";
		if (skyRow) skyRow.hidden = Boolean(run.gas.liquid);
		const gForce = run.gas.par.gForce ?? 1, buoyancy = run.gas.par.buoyancy ?? 1;
		gforceSlider.value = String(gForce);
		setText(gforceText, `×${gForce.toFixed(2)}`);
		buoyancySlider.value = String(buoyancy);
		setText(buoyancyText, `×${buoyancy.toFixed(2)}`);
		// These two liquid controls are separate: gravity sets the body force, buoyancy sets its thermal coupling.
		if (forceRow) forceRow.hidden = !Boolean(run.gas.liquid);
	};

	sync();
	run.on("change", sync);
}
