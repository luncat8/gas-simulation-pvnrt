// owns: creatures: where they are, right-hand rule, pace
// edit for: walking rule, speed, who occupies a cell

const PACE = 3; // cells/s
const FACING = 0; // of a new creature, right. Directions turn clockwise: right, down, left, up

/** Creatures walk from cell centre to cell centre. They see the house, the gas neither sees nor carries them. */
class Creatures {
	count = 0;

	constructor(house) {
		const { W } = house.gas, size = W * W;
		this.house = house;
		this.ahead = Int32Array.of(1, W, -1, -W);
		this.from = new Int32Array(size);
		this.to = new Int32Array(size); // same as `from` while waiting
		this.way = new Float32Array(size); // 0 to 1 from one to the other
		this.facing = new Uint8Array(size);
		this.home = new Int32Array(size);
		this.homeFacing = new Uint8Array(size);
	}

	clear() {
		this.count = 0;
	}

	add(cell, facing = FACING) {
		if (this.on(cell)) return false;
		const k = this.count++;
		this.home[k] = this.from[k] = this.to[k] = cell;
		this.homeFacing[k] = this.facing[k] = facing;
		this.way[k] = 0;
		return true;
	}

	/** Remove whoever stands on the cell or enters it. */
	remove(cell) {
		const k = this.find(cell);
		if (k < 0) return false;
		const last = --this.count;
		for (const a of [this.from, this.to, this.way, this.facing, this.home, this.homeFacing]) a[k] = a[last];
		return true;
	}

	find(cell) {
		for (let k = 0; k < this.count; k++) if (this.from[k] === cell || this.to[k] === cell) return k;
		return -1;
	}

	on(cell) {
		return this.find(cell) >= 0;
	}

	/** Back to where they were placed. Whoever finds a wall there by now stays where it is. */
	restart() {
		for (let k = 0; k < this.count; k++) {
			this.way[k] = 0;
			if (this.house.passable(this.home[k])) {
				this.from[k] = this.home[k];
				this.facing[k] = this.homeFacing[k];
			}
			this.to[k] = this.from[k];
		}
	}

	step(dt) {
		for (let k = 0; k < this.count; k++) {
			if (this.to[k] === this.from[k]) this.decide(k);
			if (this.to[k] === this.from[k]) continue;
			this.way[k] += PACE * dt;
			if (this.way[k] < 1) continue;
			this.way[k] -= 1;
			this.from[k] = this.to[k];
			this.decide(k);
		}
	}

	/**
	 * Right hand on the wall. A free cell to the right only counts if the wall being followed ends there: the cell
	 * behind it is blocked. In the open that is never so, which keeps a creature from circling on four cells.
	 * Stuck in a corner with the wall on its left, it turns back rather than right: that puts the wall on its right.
	 */
	decide(k) {
		const { house, ahead } = this, cell = this.from[k], d = this.facing[k];
		const right = (d + 1) & 3, back = (d + 2) & 3, left = (d + 3) & 3;
		const corner = !house.passable(cell + ahead[right] + ahead[back]);
		if (corner && this.go(k, right)) return;
		if (this.go(k, d) || this.go(k, left) || this.go(k, back) || this.go(k, right)) return;
		this.to[k] = cell;
		this.way[k] = 0;
	}

	go(k, d) {
		const cell = this.from[k] + this.ahead[d];
		if (!this.house.passable(cell)) return false;
		this.facing[k] = d;
		this.to[k] = cell;
		return true;
	}
}
