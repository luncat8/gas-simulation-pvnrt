// owns: day and night switch, clock with the expected temperature, strip of outdoor settings
// edit for: outdoor sliders and their ranges, clock text

const signed = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} K/day`;

const OUTDOOR_SLIDERS = [
	{ key: "day", label: "Day length", min: 5, max: 120, log: true, text: (v) => `${v} s`, title: "Length of one day and night" },
	{ key: "sun", label: "Sun power", min: 0, max: 120, text: (v) => `${v} K/day`, title: "How much the sun warms the ground in one day. Sets how far day and night are apart" },
	{ key: "cool", label: "Space cooling", min: 10, max: 120, text: (v) => `${v} K/day`, title: "What the ground loses to space in one day at 300 K. Warm ground loses more" },
	{ key: "outdoor", label: "Outdoor", min: -40, max: 40, text: signed, title: "Constant heating or cooling of all ground without a roof, day and night. 0 does nothing" },
];

function timeOfDay(phase) {
	const minutes = Math.floor(((phase * 24 + 6) % 24) * 6) * 10; // steps of ten: a day can be 5 s
	return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Bind a slider to one setting. Returns the function that shows the current value. */
function outdoorSlider(container, { key, label, title, min, max, log, text }) {
	const { row, input, value } = makeSlider(label, title);
	const read = () => (log ? Math.round(min * (max / min) ** (input.valueAsNumber / 1000)) : input.valueAsNumber);
	input.min = String(log ? 0 : min);
	input.max = String(log ? 1000 : max);
	input.addEventListener("input", () => run.set({ [key]: read() }));
	container.append(row);
	return () => {
		const now = run.gas.par[key];
		if (read() !== now) input.value = String(log ? (1000 * Math.log(now / min)) / Math.log(max / min) : now);
		input.setAttribute("aria-valuetext", text(now));
		setText(value, text(now));
	};
}

function setupOutdoors() {
	const strip = $("outdoors"), check = $("opt-sky"), clock = $("sky-time");
	const shows = OUTDOOR_SLIDERS.map((slider) => outdoorSlider(strip, slider));

	// Day and night is gas-only: liquid has no phase or balance, so the clock stays blank.
	const tell = () => {
		if (run.gas.par.sky) setText(clock, `${timeOfDay(run.gas.phase)}, outdoors settles near ${run.gas.balance.toFixed(0)} K`);
	};
	const sync = () => {
		const { sky } = run.gas.par;
		check.checked = sky;
		strip.hidden = clock.hidden = !sky;
		for (const show of shows) show();
		tell();
	};
	check.addEventListener("change", () => run.set({ sky: check.checked }));
	sync();
	run.on("change", sync);
	run.on("hud", tell);
}
