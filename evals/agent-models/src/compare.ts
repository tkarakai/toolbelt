// Compares result folders side by side, per answer: passed conversations, model requests (each a
// prefill and a write on the model: the cost of a turn), ToolBelt calls, code mode programs, refused
// calls, tokens written and wall time. Made for interface variants run on the same cases, such as
// the Direct agent with code mode on and off.
// bun src/compare.ts <results dir> [<results dir>…] [--cases a,b] [--by-case]
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import type { CaseRun } from "./agent";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { cases: { type: "string" }, "by-case": { type: "boolean" } } });
const only = values.cases ? new Set(values.cases.split(",")) : null;

const median = (xs: number[]) => quantile(xs, 0.5);
function quantile(xs: number[], q: number) {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

type Row = { dir: string; runs: CaseRun[] };
const rows: Row[] = positionals.map((dir) => ({
	dir,
	runs: readFileSync(join(dir, "runs.jsonl"), "utf8")
		.split("\n")
		.filter(Boolean)
		.map((l) => JSON.parse(l) as CaseRun)
		.filter((r) => !only || only.has(r.case)),
}));

function stats(runs: CaseRun[]) {
	const turns = runs.flatMap((r) => r.turns.map((t) => ({ t, model: r.model })));
	// The answer's own requests to the chat model: not the ask judge's (another model) or an idle summary's.
	const requests = turns.map(({ t, model }) => t.requests.filter((q) => !q.model || q.model === model || q.model.startsWith(`${model}:`)).length);
	return {
		passed: runs.filter((r) => r.pass).length,
		runs: runs.length,
		answers: turns.length,
		median: median(turns.map(({ t }) => t.ms)) / 1000,
		p90: quantile(turns.map(({ t }) => t.ms), 0.9) / 1000,
		requests: mean(requests),
		calls: mean(turns.map(({ t }) => t.calls.length)),
		programs: mean(turns.map(({ t }) => t.programs?.length ?? 0)),
		failedPrograms: turns.reduce((n, { t }) => n + (t.programs?.filter((p) => p.isError).length ?? 0), 0),
		refused: turns.reduce((n, { t }) => n + t.calls.filter((c) => c.isError).length, 0),
		written: mean(turns.map(({ t }) => t.requests.reduce((n, q) => n + (q.completionTokens ?? 0), 0))),
		prompt: mean(turns.map(({ t }) => t.requests[0]?.promptTokens ?? 0)),
	};
}

const header = ["Results", "Passed", "Answer median / p90", "Model requests", "ToolBelt calls", "Programs (failed)", "Refused calls", "Tokens written", "First prompt"];
console.log(`| ${header.join(" | ")} |\n|${header.map(() => "---").join("|")}|`);
for (const { dir, runs } of rows) {
	const s = stats(runs);
	console.log(
		`| ${basename(dir)} | ${s.passed}/${s.runs} | ${s.median.toFixed(1)} s / ${s.p90.toFixed(1)} s | ${s.requests.toFixed(2)} | ${s.calls.toFixed(2)} | ${s.programs.toFixed(2)} (${s.failedPrograms}) | ${s.refused} | ${Math.round(s.written)} | ${(s.prompt / 1000).toFixed(1)}k |`,
	);
}

if (values["by-case"]) {
	const cases = [...new Set(rows.flatMap((r) => r.runs.map((x) => x.case)))].sort();
	console.log(`\n| Case | ${rows.map((r) => basename(r.dir)).join(" | ")} |\n|---|${rows.map(() => "---").join("|")}|`);
	for (const c of cases) {
		const cells = rows.map(({ runs }) => {
			const s = stats(runs.filter((r) => r.case === c));
			return s.runs ? `${s.passed}/${s.runs} · ${s.requests.toFixed(1)} req · ${s.median.toFixed(1)} s` : "–";
		});
		console.log(`| ${c} | ${cells.join(" | ")} |`);
	}
}
