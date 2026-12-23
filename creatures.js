// owns: creature positions, right-hand rule, which doors are open for them
// edit for: walking rule, door usage, per-tick allocation

const WALK_SPEED = 3; // cells per second
const MAX_CREATURES = 64;
// directions: 0 right (+x), 1 up (-y), 2 left (-x), 3 down (+y)
const DX = [1, 0, -1, 0];
const DY = [0, -1, 0, 1];

class Creatures {
	count = 0;
	cx = new Int16Array(MAX_CREATURES); // cell x of the current cell
	cy = new Int16Array(MAX_CREATURES); // cell y
	dir = new Uint8Array(MAX_CREATURES); // heading
	t = new Float32Array(MAX_CREATURES); // progress 0..1 toward the next cell in `dir`
	house = null; // set by the page; gives the door lists for openDoors

	constructor(gas) {
		this.gas = gas;
	}

	reset() {
		this.count = 0;
	}

	add(x, y, dir = 0) {
		if (this.count >= MAX_CREATURES) return;
		const k = this.count++;
		this.cx[k] = x;
		this.cy[k] = y;
		this.dir[k] = dir & 3;
		this.t[k] = 0;
	}

	removeAtCell(x, y) {
		const cell = (y + 1) * this.gas.W + x + 1;
		for (let k = 0; k < this.count; k++) {
			if ((this.cy[k] + 1) * this.gas.W + this.cx[k] + 1 === cell) {
				this.count--;
				this.cx[k] = this.cx[this.count];
				this.cy[k] = this.cy[this.count];
				this.dir[k] = this.dir[this.count];
				this.t[k] = this.t[this.count];
				return;
			}
		}
	}

	/** Is `cell` occupied: a creature is in it, or on the way into it. */
	occupies(cell) {
		const { N, W } = this.gas;
		for (let k = 0; k < this.count; k++) {
			if ((this.cy[k] + 1) * W + this.cx[k] + 1 === cell) return true;
			if (this.t[k] > 0) {
				const nx = this.cx[k] + DX[this.dir[k]], ny = this.cy[k] + DY[this.dir[k]];
				if (nx >= 0 && nx < N && ny >= 0 && ny < N && (ny + 1) * W + nx + 1 === cell) return true;
			}
		}
		return false;
	}

	// A cell is a wall if it is out of bounds, a solid cell, or outdoor air. Closed doors are not
	// walls: the door opens when a creature is in it or on the way into it.
	wall(x, y) {
		const { N, W, type } = this.gas;
		if (x < 0 || x >= N || y < 0 || y >= N) return true;
		const cell = (y + 1) * W + x + 1, t = type[cell];
		if (t === AIR) return true;
		if (t === SOLID) {
			const house = this.house;
			if (house)
				for (let k = 0; k < house.doorCount; k++) if (house.doorCells[k] === cell) return false;
			return true;
		}
		return false;
	}

	// Right-hand rule at a cell centre. Returns a direction if free, else the current one.
	decide(x, y, dir) {
		const right = (dir + 1) & 3, back = (dir + 2) & 3, left = (dir + 3) & 3;
		const aheadFree = !this.wall(x + DX[dir], y + DY[dir]);
		const rightFree = !this.wall(x + DX[right], y + DY[right]);
		const leftFree = !this.wall(x + DX[left], y + DY[left]);
		const backFree = !this.wall(x + DX[back], y + DY[back]);
		const diagBackRightWall = this.wall(x + DX[back] + DX[right], y + DY[back] + DY[right]);
		if (rightFree && diagBackRightWall) return right; // corner or doorway in the wall being followed
		if (aheadFree) return dir;
		if (leftFree) return left;
		if (rightFree) return right;
		if (backFree) return back;
		return dir; // wait
	}

	// Actor step: move every creature, then open the doors they use.
	step(gas, dt) {
		for (let k = 0; k < this.count; k++) {
			let x = this.cx[k], y = this.cy[k], d = this.dir[k];
			if (this.wall(x + DX[d], y + DY[d])) d = this.decide(x, y, d);
			this.t[k] += WALK_SPEED * dt;
			while (this.t[k] >= 1 && !this.wall(x + DX[d], y + DY[d])) {
				this.t[k] -= 1;
				x += DX[d];
				y += DY[d];
				d = this.decide(x, y, d);
			}
			if (this.wall(x + DX[d], y + DY[d])) this.t[k] = 0; // wait at the centre of the cell
			this.cx[k] = x;
			this.cy[k] = y;
			this.dir[k] = d;
		}
		this.openDoors(gas);
	}

	// Open every door that the user ticked, or that a creature is in or entering.
	openDoors(gas) {
		const house = this.house;
		if (!house) return;
		const { type } = gas;
		for (let k = 0; k < house.doorCount; k++) {
			const cell = house.doorCells[k];
			const open = house.doorOpened[k] || this.occupies(cell);
			type[cell] = open ? 0 : SOLID;
		}
	}
}

if (typeof module !== "undefined" && module.exports)
	module.exports = { Creatures, WALK_SPEED, MAX_CREATURES, DX, DY };
