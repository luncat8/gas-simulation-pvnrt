// owns: benchmark runs, their logs and noise control
// edit for: rounds, log location. Run: node experiments/bench.js <target> [<other target>]

const { execFileSync } = require("child_process");
const { writeFileSync, mkdirSync } = require("fs");
const path = require("path");

const ROUNDS = 5;
const targets = process.argv.slice(2);
const results = new Map(targets.map((target) => [target, new Map()]));

function run(target) {
	const output = execFileSync(process.execPath, [path.join(__dirname, "cases.js"), target], { encoding: "utf8" });
	const best = results.get(target);
	for (const line of output.trim().split("\n")) {
		const [key, value] = line.split("=");
		const worse = /_(ms|heap_numbers)$/.test(key) && Number(best.get(key)) <= Number(value);
		if (!worse) best.set(key, value);
	}
}

// A fresh process each round and targets taking turns: identical code otherwise differs by up to 10%.
for (let round = 0; round < ROUNDS; round++) targets.forEach(run);

const logs = path.join(__dirname, "logs");
mkdirSync(logs, { recursive: true });
for (const [target, best] of results)
	writeFileSync(path.join(logs, `${target}.log`), [...best].map(([key, value]) => `${key}=${value}\n`).join(""));
