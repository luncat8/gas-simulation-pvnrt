// owns: solver switch, grid size, momentum and gravity
// edit for: settings of the solver in the top bar

const GRIDS = [64, 128, 256];
const MOMENTUM_TITLE = {
	gas: "Off: gas has no inertia. It seeps down the pressure gradient, slower and without waves",
	liquid: "Off: skip velocity advection. The incompressible projection remains active",
};
const GRAVITY_TITLE = {
	gas: "Down. Hot gas rises, cold sinks, and pressure grows with depth",
	liquid: "Down. Pressure grows with depth; density is one, so still liquid stays still",
};

function setupHeader() {
	const gridGroup = $("grid-group");
	const modeGroup = $("mode-group");
	const momentumCheck = $("opt-momentum");
	const momentumRow = $("momentum-row");
	const gravityCheck = $("opt-gravity");
	const gravityRow = $("gravity-row");
	const skyRow = $("sky-row");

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

	const sync = () => {
		const { N } = run.gas;
		for (const { n, btn } of gridBtns) btn.setAttribute("aria-pressed", String(N === n));
		for (const { m, btn } of modeBtns) btn.setAttribute("aria-pressed", String(run.mode === m));
		momentumCheck.checked = run.gas.par.momentum;
		if (momentumRow) momentumRow.title = MOMENTUM_TITLE[run.mode] ?? "";
		gravityCheck.checked = Boolean(run.gas.par.gravity);
		if (gravityRow) gravityRow.title = GRAVITY_TITLE[run.mode] ?? "";
		if (skyRow) skyRow.hidden = Boolean(run.gas.liquid);
	};

	sync();
	run.on("change", sync);
}
