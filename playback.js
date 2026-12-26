// owns: scene choice, pause, step, restart, speed, tracers
// edit for: playback buttons, scene buttons. Used by every page

function setupPlayback() {
	const sceneGroup = $("scene-group");
	const speedGroup = $("speed-group");
	const pauseBtn = $("run-pause");
	const stepBtn = $("run-step");
	const restartBtn = $("run-restart");
	const tracersSelect = $("opt-tracers");
	const tracerHint = $("tracer-hint");

	let sceneBtns = [];
	const buildScenes = () => {
		sceneGroup.replaceChildren();
		sceneBtns = Object.keys(run.scenes).map((id) => {
			const btn = makeButton(run.scenes[id].label, () => run.load(id, run.gas.N));
			sceneGroup.appendChild(btn);
			return { id, btn };
		});
		// The buttons are new elements; re-apply the highlight so the current scene stays marked.
		run.emit("change");
	};
	buildScenes();
	run.on("mode", buildScenes);

	const speedBtns = SPEEDS.map((v) => {
		const btn = makeButton(`×${v}`, () => run.setSpeed(v));
		speedGroup.appendChild(btn);
		return { v, btn };
	});

	pauseBtn.addEventListener("click", () => run.setPaused(!run.paused));
	stepBtn.addEventListener("click", () => run.tick());
	restartBtn.addEventListener("click", () => run.restart());
	tracersSelect.addEventListener("change", () => run.setTracers(tracersSelect.value));

	const sync = () => {
		for (const { id, btn } of sceneBtns) btn.setAttribute("aria-pressed", String(run.scene === id));
		for (const { v, btn } of speedBtns) btn.setAttribute("aria-pressed", String(run.speed === v));
		setText(pauseBtn, run.paused ? "Play" : "Pause");
		stepBtn.disabled = !run.paused;
		tracersSelect.value = run.tracers;
		tracerHint.hidden = run.tracers === "off";
	};

	sync();
	run.on("change", sync);
}
