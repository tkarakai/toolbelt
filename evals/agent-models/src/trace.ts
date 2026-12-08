// Prints a run's conversations compactly: each turn's calls (arguments, result size, errors) and answer.
// bun src/trace.ts results/<run> [case,…] [--out]   (--out also prints each result's first lines)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CaseRun } from "./agent";

const [dir, only] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const full = process.argv.includes("--out");
const runs = readFileSync(join(dir!, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as CaseRun);
for (const run of runs) {
	if (only && !only.split(",").includes(run.case)) continue;
	console.log(`\n=== ${run.case} ${run.pass ? "PASS" : "FAIL"} ${(run.ms / 1000).toFixed(0)} s ${run.error ?? ""}`);
	for (const t of run.turns) {
		const prefill = t.requests.reduce((n, r) => n + ((r.promptTokens ?? 0) - (r.cachedTokens ?? 0)), 0);
		const out = t.requests.reduce((n, r) => n + (r.completionTokens ?? 0), 0);
		if (run.turns[run.turns.indexOf(t) - 1]?.idle) console.log(`\n  (summarized while idle: ${(run.turns[run.turns.indexOf(t) - 1]!.idle!.ms / 1000).toFixed(1)} s)`);
		console.log(`\n> ${t.user}   [${(t.ms / 1000).toFixed(1)} s, ${t.requests.length} requests, read ${prefill} new tokens, wrote ${out}, context ${t.contextTokens}]`);
		for (const c of t.calls) {
			console.log(`  ${c.isError ? "✗" : "·"} ${c.name} ${JSON.stringify(c.args)} → ${c.output.length} chars${c.isError ? `: ${c.output.replace(/\s+/g, " ").slice(0, 300)}` : ""}`);
			if (full && !c.isError) console.log(c.output.split("\n").slice(0, 6).map((l) => `      ${l.slice(0, 200)}`).join("\n"));
		}
		console.log(`  = ${t.answer.replace(/\n+/g, " ⏎ ").slice(0, 500)}`);
		for (const x of t.checks.filter((x) => !x.pass)) console.log(`  ${x.soft ? "~" : "!"} ${x.label}${x.detail ? ` (${x.detail})` : ""}`);
	}
}
