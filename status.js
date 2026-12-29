// owns: footer probe readout and mass/volume balance status line
// edit for: status text format, probed cell values

function probeCell() {
	if (!pointer.hover) return null;
	const g = run.gas, x = Math.floor(pointer.hover.x), y = Math.floor(pointer.hover.y);
	if (x < 0 || y < 0 || x >= g.N || y >= g.N) return null;
	const i = (y + 1) * g.W + x + 1, vx = 0.5 * (g.u[i] + g.u[i - 1]), vy = 0.5 * (g.v[i] + g.v[i - g.W]), liquid = Boolean(g.liquid);
	return {
		x,
		y,
		P: liquid ? g.p[i] : R * g.U[i],
		n: liquid ? 1 : g.n[i],
		T: g.T[i],
		speed: Math.hypot(vx, vy),
		angle: ((Math.atan2(-vy, vx) * 180) / Math.PI + 360) % 360,
		wall: Boolean(g.solid[i]),
		air: liquid && !g.wet[i] && !g.solid[i],
		submerged: liquid ? g.submerged(i) : 1,
		friction: g.par.fricOn ? g.fric[i] * g.par.fricRate : 0,
		ground: g.ground[i],
		held: Boolean(g.held[i]),
		roof: Boolean(g.roof[i]),
		type: g.type[i],
		object: run.actors && run.actors.probe ? run.actors.probe(i) : "",
	};
}

const airError = (g) => Math.abs(g.mass - (g.mass0 + g.massIn - g.massOut)) / Math.max(g.mass0, g.massIn);

function setupStatus() {
	const probeEl = $("status-probe");
	const massEl = $("status-mass");

	const update = () => {
		const g = run.gas, c = probeCell(), liquid = Boolean(g.liquid), combined = Boolean(g.combined), gasCell = !liquid || (combined && c.air);
		if (c) {
			const kind = (c.wall ? ", wall" : "") + (c.object ? `, ${c.object}` : "") + (c.type === SOURCE ? ", source" : c.type === SINK ? ", sink" : c.type === AIR ? ", outdoor air" : "") + (c.roof ? ", roof" : "");
			if (liquid && c.air && !combined) {
				setText(probeEl, `Cell ${c.x}, ${c.y}${kind}: air above the water level`);
			} else if (liquid && !gasCell) {
				const part = c.submerged < 1 ? `, ${Math.round(100 * c.submerged)}% under the surface` : "";
				setText(
					probeEl,
					`Cell ${c.x}, ${c.y}${kind}${part}: relative pressure ${fmt(c.P)} arb. (projection potential), density 1, ${fmt(c.T)} K, ` +
					`${fmt(c.speed)} cells/s at ${c.angle.toFixed(0)}°, friction ${fmt(c.friction)}, ground ${fmt(c.ground)} K${c.held ? " held" : ""}`,
				);
			} else {
				setText(
					probeEl,
					`Cell ${c.x}, ${c.y}${kind}: ${fmt(c.P)} kPa = ${c.n.toFixed(4)} mol × 8.314 × ${fmt(c.T)} K / 1 L, ` +
					`${fmt(c.speed)} cells/s at ${c.angle.toFixed(0)}°, friction ${fmt(c.friction)}, ground ${fmt(c.ground)} K${c.held ? " held" : ""}`,
				);
			}
		} else {
			setText(probeEl, "Point at a view to read a cell.");
		}
		if (combined) {
			setText(
				massEl,
				`${g.time.toFixed(1)} s simulated, ${g.volume.toFixed(1)} cell volumes water, ${g.gas.mass.toFixed(1)} mol air ` +
				`(water in ${g.sourceCurrent.toFixed(2)}/s, out ${g.sinkCurrent.toFixed(2)}/s; air balance error ${airError(g.gas).toExponential(0)})`,
			);
		} else if (liquid) {
			setText(
				massEl,
				`${g.time.toFixed(1)} s simulated, ${g.volume.toFixed(1)} cell volumes in the box ` +
				`(in ${g.sourceCurrent.toFixed(2)}/s, out ${g.sinkCurrent.toFixed(2)}/s, ${g.volumeOut.toFixed(1)} drained, max divergence ${fmt(g.divMax)})`,
			);
		} else {
			const error = (g.mass - (g.mass0 + g.massIn - g.massOut)) / Math.max(g.mass0, g.massIn);
			setText(
				massEl,
				`${g.time.toFixed(1)} s simulated, ${g.mass.toFixed(1)} mol in the box ` +
				`(${g.massIn.toFixed(1)} added, ${g.massOut.toFixed(1)} removed, balance error ${error.toExponential(0)})`,
			);
		}
	};

	update();
	run.on("hud", update);
}
