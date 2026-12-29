// owns: how objects, the selection and creatures look over the field
// edit for: symbols, their colours

const SYMBOL = { hot: "#ff6a3d", cold: "#4aa3ff", idle: "#c9ccd3", door: "#e8b76b", blower: "#d8f3ff", creature: "#ffe14d", tap: "#6ec6ff", drain: "#c39bff", dark: "rgb(0 0 0 / 0.75)" };
const SETTLED = 0.5; // K from the desired temperature, where a heater counts as idle
const ARROW = [0.48, 0, 0, 0.42, 0, 0.15, -0.45, 0.15, -0.45, -0.15, 0, -0.15, 0, -0.42]; // along, across

/** Drawn in cell units; px is the size of a screen pixel. */
function drawHouse(ctx, house, px) {
	const { gas, objectCells, objects, creatures, selected } = house, { W } = gas;
	ctx.lineCap = "butt";
	for (let k = 0; k < objectCells.length; k++) {
		const cell = objectCells[k], object = objects.get(cell);
		const x = (cell % W) - 1, y = Math.floor(cell / W) - 1;
		if (object.kind === "door") drawDoor(ctx, gas, cell, x, y);
		else if (object.kind === "heater") drawHeater(ctx, object, gas.T[cell], x, y);
		else if (object.kind === "blower") drawBlower(ctx, object, x, y);
		else if (object.kind === "tap") { drawTap(ctx, x, y, false); }
		else if (object.kind === "drain") { drawTap(ctx, x, y, true); }
	}
	for (let k = 0; k < creatures.count; k++) drawCreature(ctx, creatures, k, W, px);
	if (selected < 0) return;
	const x = (selected % W) - 1, y = Math.floor(selected / W) - 1;
	ctx.strokeStyle = SYMBOL.dark;
	ctx.lineWidth = 4 * px;
	ctx.strokeRect(x - 0.2, y - 0.2, 1.4, 1.4);
	ctx.strokeStyle = "#fff";
	ctx.lineWidth = 2 * px;
	ctx.strokeRect(x - 0.2, y - 0.2, 1.4, 1.4);
}

/** A bar across the opening between two walls, or folded back to one side. */
function drawDoor(ctx, { type, W }, cell, x, y) {
	const upright = type[cell - W] === SOLID || type[cell + W] === SOLID, open = type[cell] !== SOLID;
	ctx.fillStyle = SYMBOL.dark;
	if (!open) ctx.fillRect(x, y, 1, 1);
	ctx.fillStyle = SYMBOL.door;
	if (upright !== open) ctx.fillRect(open ? x : x + 0.3, y, open ? 0.3 : 0.4, 1);
	else ctx.fillRect(x, open ? y : y + 0.3, 1, open ? 0.3 : 0.4);
}

function drawHeater(ctx, { target, power }, T, x, y) {
	const d = power ? target - T : 0;
	ctx.fillStyle = SYMBOL.dark;
	ctx.fillRect(x, y, 1, 1);
	ctx.fillStyle = d > SETTLED ? SYMBOL.hot : d < -SETTLED ? SYMBOL.cold : SYMBOL.idle;
	ctx.fillRect(x + 0.18, y + 0.18, 0.64, 0.64);
}

/** A tap lets water in, a drain lets it out: the same square, the drain's middle left dark. */
function drawTap(ctx, x, y, drain) {
	ctx.fillStyle = SYMBOL.dark;
	ctx.fillRect(x, y, 1, 1);
	ctx.fillStyle = drain ? SYMBOL.drain : SYMBOL.tap;
	ctx.fillRect(x + 0.18, y + 0.18, 0.64, 0.64);
	if (drain) {
		ctx.fillStyle = SYMBOL.dark;
		ctx.fillRect(x + 0.38, y + 0.38, 0.24, 0.24);
	}
}

/** Arrow of the size of a cell. Angles count from right, against the clock. */
function drawBlower(ctx, { angle, speed, power }, x, y) {
	const a = (angle * Math.PI) / 180, c = Math.cos(a), s = -Math.sin(a);
	ctx.fillStyle = SYMBOL.dark;
	ctx.fillRect(x, y, 1, 1);
	ctx.fillStyle = speed && power ? SYMBOL.blower : SYMBOL.idle;
	ctx.beginPath();
	for (let k = 0; k < ARROW.length; k += 2)
		ctx.lineTo(x + 0.5 + ARROW[k] * c - ARROW[k + 1] * s, y + 0.5 + ARROW[k] * s + ARROW[k + 1] * c);
	ctx.fill();
}

function drawCreature(ctx, { from, to, way, facing }, k, W, px) {
	const a = from[k], b = to[k], x0 = a % W, y0 = Math.floor(a / W);
	const x = x0 + ((b % W) - x0) * way[k] - 0.5, y = y0 + (Math.floor(b / W) - y0) * way[k] - 0.5;
	const c = facing[k] === 0 ? 1 : facing[k] === 2 ? -1 : 0, s = facing[k] === 1 ? 1 : facing[k] === 3 ? -1 : 0;
	ctx.beginPath();
	ctx.moveTo(x + 0.6 * c, y + 0.6 * s);
	ctx.lineTo(x - 0.45 * c - 0.45 * s, y - 0.45 * s + 0.45 * c);
	ctx.lineTo(x - 0.45 * c + 0.45 * s, y - 0.45 * s - 0.45 * c);
	ctx.closePath();
	ctx.fillStyle = SYMBOL.creature;
	ctx.fill();
	ctx.lineJoin = "round";
	ctx.lineWidth = 1.5 * px;
	ctx.strokeStyle = SYMBOL.dark;
	ctx.stroke();
}
