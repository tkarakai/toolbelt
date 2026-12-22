// Prints World conversations from a converse.ts run, to read them: bun src/talk.ts <results dir> [case[,case]] [--calls] [--state]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { summarize, type WorldRun } from "./converse";

const [dir, ...rest] = process.argv.slice(2);
const only = rest.find((a) => !a.startsWith("--"))?.split(",");
const showCalls = rest.includes("--calls");
const showState = rest.includes("--state");
const runs = readFileSync(join(dir!, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as WorldRun);
for (const r of runs) {
	if (only && !only.includes(r.case)) continue;
	console.log(`\n================ ${r.case} [${r.label} #${r.repeat}] ${r.pass ? "PASS" : "FAIL"} ${JSON.stringify(summarize(r))} ended: ${r.ended}${r.error ? ` ERROR ${r.error}` : ""}`);
	for (const e of r.exchanges) {
		console.log(`\nPERSON${e.simulated ? " (sim)" : ""}: ${e.person}`);
		for (const c of e.calls) {
			const args = JSON.stringify(c.args);
			console.log(`   ${c.isError ? "✗" : "·"} ${c.name} ${showCalls ? args : args.slice(0, 300)}${c.isError || showCalls ? `\n       → ${c.output.split("\n").slice(0, showCalls ? 12 : 2).join("\n         ").slice(0, showCalls ? 1500 : 400)}` : ""}`);
		}
		const tokens = e.requests.reduce((n, q) => n + (q.completionTokens ?? 0), 0);
		console.log(`ASSISTANT [${(e.ms / 1000).toFixed(0)} s, ${e.requests.length} requests, ${tokens} tokens out, ctx ${e.context}${e.status !== "done" ? `, ${e.status}` : ""}]: ${e.answer}`);
	}
	const failed = r.facts.filter((f) => !f.pass);
	if (failed.length) console.log(`\nMISSING: ${failed.map((f) => f.label + (f.detail ? ` (${f.detail})` : "")).join("; ")}`);
	if (showState) console.log(`\nSTATE:\n${r.state}`);
	if (r.stderr && r.error) console.log(`\nSTDERR: ${r.stderr.slice(-600)}`);
}
