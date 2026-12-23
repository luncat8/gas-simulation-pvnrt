// owns: the house canvas overlay: walls, doors, heaters, blowers, selection, creatures
// edit for: how the house looks on the field

// Draw the objects over the field. The walls grey come from the field itself.
function drawObjects(panel, gas, house) {
	if (!house) return;
	const ctx = panel.ctx, cs = panel.canvas.width / gas.N;
	house.objects.forEach((obj, cell) => {
		const x = (cell % gas.W) - 1, y = Math.floor(cell / gas.W) - 1;
		if (x < 0 || x >= gas.N || y < 0 || y >= gas.N) return;
		const px = x * cs + 1, py = y * cs + 1, s = cs - 2;
		if (obj.kind === TOOL_DOOR) {
			const open = gas.type[cell] !== SOLID;
			ctx.fillStyle = open ? "#c9d36b" : "#8a6d2f";
			ctx.fillRect(px, py, s, s);
			ctx.strokeStyle = open ? "#e6eeb0" : "#5e4a1e";
			ctx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);
		} else if (obj.kind === TOOL_HEATER) {
			// red when heating, blue when cooling
			ctx.fillStyle = obj.target > gas.T[cell] ? "#c0392b" : "#2471a3";
			ctx.fillRect(px, py, s, s);
			ctx.fillStyle = "#ffd9c0";
			ctx.beginPath();
			ctx.arc(px + s / 2, py + s / 2, s * 0.22, 0, 7);
			ctx.fill();
		} else if (obj.kind === TOOL_BLOWER) {
			ctx.fillStyle = "#2471a3";
			ctx.fillRect(px, py, s, s);
			ctx.strokeStyle = "#bfe3ff";
			ctx.lineWidth = 2;
			drawArrow(ctx, px + s / 2, py + s / 2, s * 0.3, (obj.angle * Math.PI) / 180);
			ctx.lineWidth = 1;
		}
	});
	const sel = house.selected;
	if (sel !== null) {
		const x = (sel % gas.W) - 1, y = Math.floor(sel / gas.W) - 1;
		if (x >= 0 && x < gas.N && y >= 0 && y < gas.N) {
			ctx.strokeStyle = "#ffffff";
			ctx.lineWidth = 2;
			ctx.strokeRect(x * cs + 1, y * cs + 1, cs - 2, cs - 2);
			ctx.lineWidth = 1;
		}
	}
}

// Arrow pointing along the heading, centred on (cx, cy) with length `half`.
function drawArrow(ctx, cx, cy, half, angle) {
	const dx = Math.cos(angle), dy = -Math.sin(angle), px = -dy, py = dx;
	ctx.beginPath();
	ctx.moveTo(cx - dx * half, cy - dy * half);
	ctx.lineTo(cx + dx * half, cy + dy * half);
	ctx.lineTo(cx + dx * half - dx * half * 0.7 + px * half * 0.55, cy + dy * half - dy * half * 0.7 + py * half * 0.55);
	ctx.moveTo(cx + dx * half, cy + dy * half);
	ctx.lineTo(cx + dx * half - dx * half * 0.7 - px * half * 0.55, cy + dy * half - dy * half * 0.7 - py * half * 0.55);
	ctx.stroke();
}

// Draw every creature as a triangle pointing where it walks.
function drawCreatures(panel, gas, creatures) {
	if (!creatures || creatures.count === 0) return;
	const ctx = panel.ctx, cs = panel.canvas.width / gas.N;
	ctx.fillStyle = "#f1c40f";
	for (let k = 0; k < creatures.count; k++) {
		const d = creatures.dir[k];
		const x = creatures.cx[k] + DX[d] * creatures.t[k];
		const y = creatures.cy[k] + DY[d] * creatures.t[k];
		const px = x * cs + cs * 0.5, py = y * cs + cs * 0.5, r = cs * 0.32;
		const dx = DX[d], dy = DY[d], pxr = -dy, pyr = dx;
		ctx.beginPath();
		ctx.moveTo(px + dx * r, py + dy * r);
		ctx.lineTo(px - dx * r * 0.7 + pxr * r * 0.7, py - dy * r * 0.7 + pyr * r * 0.7);
		ctx.lineTo(px - dx * r * 0.7 - pxr * r * 0.7, py - dy * r * 0.7 - pyr * r * 0.7);
		ctx.closePath();
		ctx.fill();
	}
}

if (typeof module !== "undefined" && module.exports)
	module.exports = { drawObjects, drawCreatures };
