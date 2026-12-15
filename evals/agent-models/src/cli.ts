// bun src/cli.ts <command>
//   models                         oMLX's chat models with size, context and thinking support
//   bench  [--models a,b] [--sizes 1000,8000,32000,60000]   load time, memory, prefill/decode speed by prompt size
//   run    [--models a,b:think] [--cases x,y] [--all] [--repeat n] [--out dir] [--judge provider/model]
//          [--prompt file]         extra system prompt text (a prompt variant), recorded in meta.json
//          [--in-view plugin]      the plugin the Model API agent is told the person has open; "none" for
//                                  none, so it preloads no map and the model reads maps itself
//          [--lenient]             resolve filter, option, plugin and screen names as a proposed ToolBelt change would (lenient.ts)
//          [--agent claude-acp]    run through Claude Code's ACP adapter as the ToolBelt Agent plugin does (acp.ts),
//                                  instead of the pi-durable harness; candidates are then "<model>@claude"
//          [--agent model-api --model-api <model-api.js>]   run through the ToolBelt Agent plugin's own
//                                  Model API agent, from a plugin build or release archive; "<model>@model-api"
//          [--plugin <checkout>]   the plugin's checkout: its built model-api.js and its own texts (what it
//                                  sends before the first question, on spoken questions, and the time)
//   report <results dir>           rebuilds report.html and summary.json from runs.jsonl
//   regrade <results dir>          applies the current checks to stored runs (after changing cases.ts)
// Models are oMLX ids; append ":think" to run with thinking on. Without --models, `run` uses
// models.json's "default" list.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { regrade, runCase, type CaseRun } from "./agent";
import { runCaseAcp } from "./acp";
import { CASES } from "./cases";
import { bench } from "./bench";
import { judgeRuns } from "./judge";
import { isChatCandidate, omlxServer, omlxStatus, parseCandidate, startRecorder, warm } from "./omlx";
import { writeReport } from "./report";
import { seedOnTrack } from "./seed";
import { setup } from "./setup";
import config from "../models.json";

const { positionals, values } = parseArgs({
	args: Bun.argv.slice(2),
	allowPositionals: true,
	options: {
		models: { type: "string" },
		cases: { type: "string" },
		all: { type: "boolean", default: false },
		repeat: { type: "string", default: "1" },
		out: { type: "string" },
		judge: { type: "string" },
		sizes: { type: "string" },
		prompt: { type: "string" },
		lenient: { type: "boolean" },
		"in-view": { type: "string" },
		agent: { type: "string" },
		"model-api": { type: "string" },
		plugin: { type: "string" },
		"max-turns": { type: "string", default: "12" },
		"timeout": { type: "string", default: "600" },
		"max-output": { type: "string", default: "8192" },
	},
});
const [command, ...rest] = positionals;
const RESULTS = join(import.meta.dir, "../results");

const gb = (n: number | null | undefined) => (n ? `${(n / 1e9).toFixed(1)} GB` : "-");
const k = (n: number | null | undefined) => (n ? `${Math.round(n / 1000)}k` : "-");

if (command === "models") {
	const s = await omlxStatus();
	console.log(`memory ceiling ${gb(s.final_ceiling)}, loaded now ${gb(s.current_model_memory)}\n`);
	console.log(["model", "size", "context (allowed/native)", "max out", "thinking", "type"].join("\t"));
	for (const m of s.models.filter(isChatCandidate))
		console.log([m.id, gb(m.estimated_size), `${k(m.max_context_window)}/${k(m.model_context_length)}`, k(m.max_tokens), (m.reasoning_levels ?? []).join("/") || "-", m.config_model_type].join("\t"));
} else if (command === "bench") {
	const ids = (values.models?.split(",") ?? config.default).map((s) => parseCandidate(s).model);
	const out = values.out ?? join(RESULTS, `bench-${stamp()}`);
	mkdirSync(out, { recursive: true });
	await bench([...new Set(ids)], out, values.sizes?.split(",").map(Number));
} else if (command === "run") {
	await setup();
	const status = await omlxStatus();
	if (values.agent && values.agent !== "claude-acp" && values.agent !== "model-api") throw new Error(`unknown --agent ${values.agent} (claude-acp, model-api)`);
	const acpAgent = values.agent === "claude-acp" ? ("claude" as const) : values.agent === "model-api" ? ("model-api" as const) : null;
	// A plugin checkout: its build's model-api.js, and its own texts (the preamble, the spoken note).
	if (values.plugin && !values["model-api"]) values["model-api"] = join(values.plugin, "dist/package/model-api.js");
	if (acpAgent === "model-api" && !(values["model-api"] && existsSync(values["model-api"]))) throw new Error("--agent model-api needs --model-api <path to the plugin's model-api.js>");
	const acpCommand = acpAgent === "claude" ? [Bun.which("claude-agent-acp") ?? "claude-agent-acp"] : acpAgent === "model-api" ? [process.execPath, values["model-api"]!] : null;
	const candidates = (values.models?.split(",") ?? config.default).map(parseCandidate).map((c) => (acpAgent ? { ...c, id: `${c.id}@${acpAgent}` } : c));
	for (const cand of candidates) if (!status.models.some((m) => m.id === cand.model)) throw new Error(`oMLX has no model ${cand.model} (see: bun src/cli.ts models)`);
	const ids = values.cases?.split(",");
	const cases = CASES.filter((c) => (ids ? ids.includes(c.id) : values.all || !c.slow));
	if (!cases.length) throw new Error(`no cases match ${values.cases}`);
	const repeat = Number(values.repeat);
	const out = values.out ?? join(RESULTS, stamp());
	mkdirSync(out, { recursive: true });
	const server = await omlxServer();
	writeFileSync(
		join(out, "meta.json"),
		JSON.stringify({ startedAt: new Date().toISOString(), omlx: server.version, candidates, cases: cases.map((c) => c.id), repeat, options: values, models: status.models.filter((m) => candidates.some((c) => c.model === m.id)) }, null, "\t"),
	);
	const instructions = values.prompt ? readFileSync(values.prompt, "utf8").trim() : undefined;
	if (instructions) writeFileSync(join(out, "prompt.txt"), instructions);
	// Through Claude Code, thinking off means an explicit `thinking: disabled` (see startRecorder).
	const recorder = startRecorder({ noThinking: acpAgent === "claude" && candidates.every((c) => c.thinking === "off") });
	const runsFile = join(out, "runs.jsonl");
	console.log(`results: ${out}`);
	for (const cand of candidates) {
		const om = status.models.find((m) => m.id === cand.model)!;
		const loadMs = await warm(om.id).catch((e) => (console.error(String(e)), -1));
		const after = (await omlxStatus()).models.find((m) => m.id === om.id);
		appendFileSync(join(out, "loads.jsonl"), JSON.stringify({ model: om.id, loadMs, actualSize: after?.actual_size ?? null, estimatedSize: om.estimated_size }) + "\n");
		console.log(`\n${cand.id}: loaded in ${(loadMs / 1000).toFixed(1)} s, ${gb(after?.actual_size ?? om.estimated_size)}`);
		for (let r = 0; r < repeat; r++)
			for (const c of cases) {
				const run: CaseRun & { repeat: number } = {
					...(await (async () => {
						const opts = { maxTurns: Number(values["max-turns"]), turnTimeoutMs: Number(values.timeout) * 1000, maxOutput: Number(values["max-output"]), recorder, instructions, lenient: values.lenient };
						return acpCommand ? runCaseAcp(c, cand, om, { ...opts, command: acpCommand, agent: acpAgent!, plugin: values.plugin, inView: values["in-view"] }) : runCase(c, cand, om, opts);
					})()),
					repeat: r,
				};
				appendFileSync(runsFile, JSON.stringify(run) + "\n");
				const failed = run.turns.flatMap((t) => t.checks.filter((x) => !x.pass).map((x) => `${x.label}${x.detail ? ` (${x.detail})` : ""}`));
				console.log(`  ${run.pass ? "PASS" : "FAIL"} ${c.id.padEnd(18)} ${(run.score * 100).toFixed(0).padStart(3)}%  ${(run.ms / 1000).toFixed(0).padStart(4)} s  ${run.error ?? failed.join("; ")}`);
			}
	}
	recorder.stop();
	if (values.judge) await judgeRuns(out, values.judge);
	writeReport(out);
	console.log(`\nreport: ${join(out, "report.html")}`);
} else if (command === "regrade") {
	const dir = rest[0];
	if (!dir || !existsSync(join(dir, "runs.jsonl"))) throw new Error("usage: regrade <results dir with runs.jsonl>");
	await setup();
	const scratch = mkdtempSync(join(tmpdir(), "tb-regrade-"));
	const seeded = await seedOnTrack(scratch);
	rmSync(scratch, { recursive: true, force: true });
	const runs = readFileSync(join(dir, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as CaseRun);
	let changed = 0;
	for (const run of runs) {
		const c = CASES.find((x) => x.id === run.case);
		if (!c) continue;
		// A missing audit log (no tool calls) failed runs before world.ts tolerated it; the turns are intact.
		if (run.error?.includes("agent-audit.jsonl")) delete run.error;
		const before = run.pass;
		regrade(run, c, seeded);
		if (run.pass !== before) changed++;
	}
	writeFileSync(join(dir, "runs.jsonl"), runs.map((r) => JSON.stringify(r)).join("\n") + "\n");
	writeReport(dir);
	console.log(`regraded ${runs.length} runs, ${changed} changed pass/fail; ${join(dir, "report.html")}`);
} else if (command === "report") {
	const dir = rest[0];
	if (!dir || !existsSync(join(dir, "runs.jsonl"))) throw new Error("usage: report <results dir with runs.jsonl>");
	if (values.judge) await judgeRuns(dir, values.judge);
	writeReport(dir);
	console.log(join(dir, "report.html"));
} else {
	console.log(readFileSync(import.meta.path, "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
}

function stamp() {
	return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}
process.exit(0);
