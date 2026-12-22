import { runSolverCheck } from "./selftest";

const result = runSolverCheck();
for (const line of result.lines) console.log(line);
if (!result.ok) process.exit(1);
