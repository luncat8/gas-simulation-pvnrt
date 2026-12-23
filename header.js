// owns: grid size and momentum controls
// edit for: grid choices, momentum wiring

const GRIDS = [64, 128, 256];

function setupHeader() {
	const gridGroup = $("grid-group");
	const momentumCheck = $("opt-momentum");

	const gridBtns = GRIDS.map((n) => {
		const btn = makeButton(`${n} × ${n}`, () => run.load(run.scene, n));
		gridGroup.appendChild(btn);
		return { n, btn };
	});

	momentumCheck.addEventListener("change", () => run.set({ momentum: momentumCheck.checked }));

	const sync = () => {
		const N = run.gas.N;
		for (const { n, btn } of gridBtns) btn.setAttribute("aria-pressed", String(N === n));
		momentumCheck.checked = run.gas.par.momentum;
	};

	sync();
	run.on("change", sync);
}
