// owns: requestAnimationFrame loop, stroke application, tick scheduling, HUD throttling
// edit for: frame budget, HUD update rate, loop timing

const STEP_BUDGET = 14; // ms of solver time per frame
const HUD_PERIOD = 125; // ms

function startLoop(views) {
	run.on("load", () => perf.reset());
	let last = performance.now(), hudAt = last;
	const doTick = () => run.tick();
	const nowFn = () => performance.now();

	const frame = (now) => {
		requestAnimationFrame(frame);
		const interval = now - last;
		const dt = Math.max(0, Math.min(0.1, interval / 1000));
		last = now;
		pointer.applyStroke(dt);

		const g = run.gas, simBefore = g.time, t0 = performance.now();
		run.stepMs = 0;
		const ticks = run.paused ? 0 : run.clock.advance(dt, run.speed, STEP_BUDGET, doTick, nowFn);
		const t1 = performance.now();
		run.updateRanges(dt);
		g.markSolid();
		for (let k = 0; k < views.length; k++) renderer.draw(views[k]);
		perf.record({
			interval,
			solver: t1 - t0,
			step: run.stepMs,
			draw: performance.now() - t1,
			ticks,
			sim: g.time - simBefore,
			updates: ticks * g.N * g.N * g.sub,
		});

		if (now - hudAt >= HUD_PERIOD) {
			hudAt = now;
			run.emit("hud");
		}
	};
	requestAnimationFrame(frame);
}
