// owns: scene choice, pause, step, restart, speed and tracer controls
// edit for: scene list, transport buttons, speed and tracer wiring

function setupPlayback() {
	const sceneGroup = $("scene-group");
	const speedGroup = $("speed-group");
	const pauseBtn = $("run-pause");
	const stepBtn = $("run-step");
	const restartBtn = $("run-restart");
	const tracersCheck = $("opt-tracers");
	const tracerHint = $("tracer-hint");

	const sceneIds = Object.keys(run.scenes);
	const sceneBtns = sceneIds.map((id) => {
		const btn = makeButton(run.scenes[id].label, () => run.load(id, run.gas.N));
		sceneGroup.appendChild(btn);
		return { id, btn };
	});

	const speedBtns = SPEEDS.map((v) => {
		const btn = makeButton(`×${v}`, () => run.setSpeed(v));
		speedGroup.appendChild(btn);
		return { v, btn };
	});

	pauseBtn.addEventListener("click", () => run.setPaused(!run.paused));
	stepBtn.addEventListener("click", () => run.tick());
	restartBtn.addEventListener("click", () => run.load(run.scene, run.gas.N));
	tracersCheck.addEventListener("change", () => run.setTracers(tracersCheck.checked));

	const sync = () => {
		const N = run.gas.N;
		for (const { id, btn } of sceneBtns) btn.setAttribute("aria-pressed", String(run.scene === id));
		for (const { v, btn } of speedBtns) btn.setAttribute("aria-pressed", String(run.speed === v));
		setText(pauseBtn, run.paused ? "Play" : "Pause");
		stepBtn.disabled = !run.paused;
		tracersCheck.checked = run.tracers;
		tracerHint.hidden = !run.tracers;
	};

	sync();
	run.on("change", sync);
}
