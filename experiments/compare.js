// owns: diff of two key=value logs. Exit code 1 if anything is flagged
// edit for: threshold. Run: node experiments/compare.js <before.log> <after.log>

const { readFileSync } = require("fs");

const LIMIT = 0.05;
const read = (file) => new Map(readFileSync(file, "utf8").trim().split("\n").map((line) => line.split("=")));
const [before, after] = process.argv.slice(2).map(read);
let flagged = 0;

for (const key of new Set([...before.keys(), ...after.keys()])) {
	const a = before.get(key), b = after.get(key), delta = (b - a) / (Math.abs(a) || 1);
	const same = a === b || Math.abs(delta) <= LIMIT;
	if (same) continue;
	flagged++;
	console.log(`${key} before=${a} after=${b}${Number.isNaN(delta) ? "" : ` delta=${(100 * delta).toFixed(1)}%`}`);
}
console.log(`keys=${before.size} flagged=${flagged}`);
process.exitCode = flagged ? 1 : 0;
