// owns: heaters and blowers: power limit, energy used
// edit for: device inputs, face sharing, energy accounting

const HEATER = 1;
const BLOWER = 2;

class Devices {
	constructor(gas) {
		this.gas = gas;
		this.clear();
	}

	clear() {
		this.count = this.heaterCount = this.blowerCount = this.faceCount = this.hot = 0;
		this.cells = new Int32Array(0);
		this.kinds = new Uint8Array(0);
		this.targets = new Float64Array(0);
		this.powers = new Float64Array(0);
		this.used = new Float64Array(0);
		this.remainder = new Float64Array(0);
		this.heaters = new Int32Array(0);
		this.blowers = new Int32Array(0);
		this.faces = new Int32Array(0);
		this.axes = new Uint8Array(0);
		this.facePowers = new Float64Array(0);
		this.faceTargets = new Float64Array(0);
		this.faceStart = new Int32Array(1);
		this.owners = new Int32Array(0);
		this.ownerPowers = new Float64Array(0);
	}

	/** Energy counters start again, the devices stay. */
	settle() {
		this.used.fill(0);
		this.remainder.fill(0);
	}

	/** Rebuild from an array or a map keyed by padded cell index. Editing is not a tick. */
	rebuild(objects) {
		const g = this.gas, list = [], oldCells = this.cells, oldKinds = this.kinds, oldUsed = this.used, oldRemainder = this.remainder;
		if (objects instanceof Map) {
			for (const [key, obj] of objects) if (obj) list.push(this.device(obj, key));
		} else if (Array.isArray(objects)) {
			for (let k = 0; k < objects.length; k++) if (objects[k]) list.push(this.device(objects[k], objects.length === g.W * g.W ? k : undefined));
		} else if (objects) {
			for (const key in objects) if (objects[key]) list.push(this.device(objects[key], Number(key)));
		}
		for (let k = list.length - 1; k >= 0; k--) if (!list[k]) list.splice(k, 1);
		list.sort((a, b) => a.cell - b.cell || a.kind - b.kind || a.target - b.target || a.power - b.power || a.angle - b.angle);

		this.count = list.length;
		this.cells = new Int32Array(list.length);
		this.kinds = new Uint8Array(list.length);
		this.targets = new Float64Array(list.length);
		this.powers = new Float64Array(list.length);
		this.used = new Float64Array(list.length);
		this.remainder = new Float64Array(list.length);
		let heaters = 0, blowers = 0;
		for (let k = 0; k < list.length; k++) if (list[k].kind === HEATER) heaters++; else blowers++;
		this.heaters = new Int32Array(heaters);
		this.blowers = new Int32Array(blowers);
		this.heaterCount = this.blowerCount = this.hot = 0;
		for (let k = 0; k < list.length; k++) {
			const d = list[k];
			this.cells[k] = d.cell;
			this.kinds[k] = d.kind;
			this.targets[k] = d.target;
			this.powers[k] = d.power;
			for (let j = 0; j < oldCells.length; j++) if (oldCells[j] === d.cell && oldKinds[j] === d.kind) {
				this.used[k] = oldUsed[j];
				this.remainder[k] = oldRemainder[j];
				break;
			}
			if (d.kind === HEATER) {
				this.heaters[this.heaterCount++] = k;
				if (d.target > this.hot) this.hot = d.target;
			} else this.blowers[this.blowerCount++] = k;
		}
		this.buildFaces(list);
	}

	set(objects) {
		this.rebuild(objects);
	}

	device(obj, fallback) {
		const kind = obj.kind ?? obj.type;
		const heater = kind === "heater" || kind === HEATER, blower = kind === "blower" || kind === BLOWER;
		if (!heater && !blower) return null;
		const { N, W } = this.gas;
		let cell = obj.cell ?? obj.i ?? obj.index ?? fallback;
		if (cell == null && Number.isInteger(obj.x) && Number.isInteger(obj.y)) cell = (obj.y + 1) * W + obj.x + 1;
		if (typeof cell === "string") cell = Number(cell);
		if (!Number.isInteger(cell)) return null;
		const x = cell % W, y = (cell / W) | 0;
		if (x < 1 || x > N || y < 1 || y > N) return null;
		const raw = heater ? obj.target ?? obj.temperature ?? obj.T ?? 320 : obj.speed ?? obj.target ?? 10;
		const target = Number.isFinite(raw) ? (heater ? raw : Math.max(0, raw)) : heater ? 320 : 10;
		const power = Number.isFinite(obj.power) ? Math.max(0, obj.power) : heater ? 1000 : 100;
		const angle = Number.isFinite(obj.angle) ? obj.angle : Number.isFinite(obj.direction) ? obj.direction : 0;
		return { cell, kind: heater ? HEATER : BLOWER, target, power, angle };
	}

	buildFaces(list) {
		const { W } = this.gas, size = W * W, faces = new Map();
		for (let k = 0; k < list.length; k++) {
			const d = list[k];
			if (d.kind !== BLOWER || !d.power || !d.target) continue;
			const angle = (d.angle * Math.PI) / 180;
			let x = Math.cos(angle), y = -Math.sin(angle);
			if (Math.abs(x) < 1e-12) x = 0;
			if (Math.abs(y) < 1e-12) y = 0;
			const px = d.power * (x * x) / 2, py = d.power * (y * y) / 2;
			this.addFace(faces, d.cell - 1, 0, d.target * x, px, k, size);
			this.addFace(faces, d.cell, 0, d.target * x, px, k, size);
			this.addFace(faces, d.cell - W, 1, d.target * y, py, k, size);
			this.addFace(faces, d.cell, 1, d.target * y, py, k, size);
		}
		const keys = [...faces.keys()].sort((a, b) => a - b);
		this.faceCount = keys.length;
		this.faces = new Int32Array(keys.length);
		this.axes = new Uint8Array(keys.length);
		this.facePowers = new Float64Array(keys.length);
		this.faceTargets = new Float64Array(keys.length);
		this.faceStart = new Int32Array(keys.length + 1);
		let contributions = 0;
		for (let k = 0; k < keys.length; k++) {
			const face = faces.get(keys[k]);
			this.faces[k] = face.index;
			this.axes[k] = face.axis;
			this.facePowers[k] = face.power;
			this.faceTargets[k] = face.target / face.power;
			this.faceStart[k] = contributions;
			contributions += face.owners.length;
		}
		this.faceStart[keys.length] = contributions;
		this.owners = new Int32Array(contributions);
		this.ownerPowers = new Float64Array(contributions);
		for (let k = 0, o = 0; k < keys.length; k++) {
			const face = faces.get(keys[k]);
			for (let j = 0; j < face.owners.length; j++, o++) {
				this.owners[o] = face.owners[j];
				this.ownerPowers[o] = face.powers[j];
			}
		}
	}

	addFace(faces, index, axis, target, power, owner, size) {
		const { N, W } = this.gas, at = axis ? (index / W) | 0 : index % W;
		if (at < 1 || at >= N || !power || !target) return;
		const key = axis * size + index;
		let face = faces.get(key);
		if (!face) {
			face = { index, axis, power: 0, target: 0, owners: [], powers: [] };
			faces.set(key, face);
		}
		face.power += power;
		face.target += power * target;
		face.owners.push(owner);
		face.powers.push(power);
	}

	usedAt(cell) {
		for (let k = 0; k < this.count; k++) if (this.cells[k] === cell) return this.used[k];
		return 0;
	}

	/** Heaters run after flux and before cells, so conduction and advection still share the same step. */
	heat() {
		if (!this.heaterCount) return;
		const { n, U, T, type, solid, dt } = this.gas;
		for (let k = 0; k < this.heaterCount; k++) {
			const id = this.heaters[k], i = this.cells[id], power = this.powers[id];
			if (!power || solid[i] || type[i] === SOURCE || type[i] === SINK || type[i] === AIR || n[i] <= 0 || this.gas.surfaceFill?.[i] > FILL_EPS) continue;
			const diff = this.targets[id] - T[i];
			if (Math.abs(diff) < 1e-4) continue; // float32 temperature has already reached the target
			const limit = power * dt, e = Math.max(-limit, Math.min(limit, n[i] * diff * CV));
			const before = U[i];
			U[i] += (e + this.remainder[id]) / CV;
			this.remainder[id] += e - (U[i] - before) * CV;
			this.used[id] += Math.abs(e);
		}
	}

	/** A shared face is advanced once; each owner receives its share of the signed kinetic-energy change. */
	blow() {
		if (!this.faceCount || !this.gas.par.momentum) return;
		const { n, u, v, solid, W, dt } = this.gas;
		for (let k = 0; k < this.faceCount; k++) {
			const i = this.faces[k], axis = this.axes[k], j = i + (axis ? W : 1);
			if (solid[i] || solid[j] || this.gas.surfaceFill?.[i] > FILL_EPS || this.gas.surfaceFill?.[j] > FILL_EPS) continue;
			const target = this.faceTargets[k], power = this.facePowers[k], vel = axis ? v : u;
			if (!target || !power) continue;
			const m = 0.5 * (n[i] + n[j]);
			if (m <= 0) continue;
			const d = target > 0 ? 1 : -1, w = Math.abs(target), v0 = vel[i] * d;
			if (v0 >= w) continue;
			const k0 = m * v0 * Math.abs(v0) / 2, wanted = m * w * w / 2;
			const k1 = Math.min(wanted, k0 + power * dt);
			if (k1 === k0) continue;
			vel[i] = d * Math.sign(k1) * Math.sqrt((2 * Math.abs(k1)) / m);
			const energy = k1 - k0;
			for (let o = this.faceStart[k]; o < this.faceStart[k + 1]; o++)
				this.used[this.owners[o]] += energy * (this.ownerPowers[o] / power);
		}
	}
}
