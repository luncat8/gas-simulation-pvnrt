// owns: number formatter and small DOM helpers for text/buttons/sliders/numeric inputs
// edit for: formatting precision, shared control helpers

function fmt(v) {
	if (!Number.isFinite(v)) return "—";
	const a = Math.abs(v), s = a >= 1e6 ? v.toExponential(2) : v.toFixed(a >= 99.95 ? 0 : a >= 9.995 ? 1 : 2);
	return Number(s) === 0 ? "0" : s.replace("-", "−");
}

function setText(el, text) {
	if (el.textContent !== text) el.textContent = text;
}

function makeButton(label, onClick) {
	const btn = document.createElement("button");
	btn.type = "button";
	btn.className = "btn";
	btn.textContent = label;
	btn.addEventListener("click", onClick);
	return btn;
}

/** Labelled slider with its value beside it. */
function makeSlider(label, title) {
	const row = document.createElement("label"), name = document.createElement("span");
	const input = document.createElement("input"), value = document.createElement("span");
	row.className = "slider";
	row.title = title;
	name.textContent = label;
	input.type = "range";
	value.className = "slider-text";
	row.append(name, input, value);
	return { row, input, value };
}

function bindNum(input, min, getValue, onChange) {
	input.addEventListener("input", () => {
		const v = input.valueAsNumber;
		if (Number.isFinite(v) && v >= min) onChange(v);
	});
	input.addEventListener("blur", () => {
		input.value = String(getValue());
	});
}

function syncNum(input, value) {
	if (document.activeElement !== input) {
		const s = String(value);
		if (input.value !== s) input.value = s;
	}
}
