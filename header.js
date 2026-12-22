// owns: header controls (scene, grid, playback, speed, momentum, tracers)
// edit for: top bar buttons and checkboxes

const GRIDS = [64, 128, 256];

function setupHeader() {
	const sceneGroup = $("scene-group");
	const gridGroup = $("grid-group");
	const speedGroup = $("speed-group");
	const pauseBtn = $("run-pause");
	const stepBtn = $("run-step");
	const restartBtn = $("run-restart");
	const momentumCheck = $("opt-momentum");
	const tracersCheck = $("opt-tracers");
	const tracerHint = $("tracer-hint");

	const sceneIds = Object.keys(SCENES);
	const sceneBtns = sceneIds.map((id) => {
		const btn = makeButton(SCENES[id].label, () => run.load(id, run.gas.N));
		sceneGroup.appendChild(btn);
		return { id, btn };
	});

	const gridBtns = GRIDS.map((n) => {
		const btn = makeButton(`${n} × ${n}`, () => run.load(run.scene, n));
		gridGroup.appendChild(btn);
		return { n, btn };
	});

	const speedBtns = SPEEDS.map((v) => {
		const btn = makeButton(`×${v}`, () => run.setSpeed(v));
		speedGroup.appendChild(btn);
		return { v, btn };
	});

	pauseBtn.addEventListener("click", () => run.setPaused(!run.paused));
	stepBtn.addEventListener("click", () => run.tick());
	restartBtn.addEventListener("click", () => run.load(run.scene, run.gas.N));
	momentumCheck.addEventListener("change", () => run.set({ momentum: momentumCheck.checked }));
	tracersCheck.addEventListener("change", () => run.setTracers(tracersCheck.checked));

	const sync = () => {
		const N = run.gas.N;
		for (const { id, btn } of sceneBtns) btn.setAttribute("aria-pressed", String(run.scene === id));
		for (const { n, btn } of gridBtns) btn.setAttribute("aria-pressed", String(N === n));
		for (const { v, btn } of speedBtns) btn.setAttribute("aria-pressed", String(run.speed === v));
		setText(pauseBtn, run.paused ? "Play" : "Pause");
		stepBtn.disabled = !run.paused;
		momentumCheck.checked = run.gas.par.momentum;
		tracersCheck.checked = run.tracers;
		tracerHint.hidden = !run.tracers;
	};

	sync();
	run.on("change", sync);
}
