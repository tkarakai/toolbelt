// Runs World conversations (world-cases.ts) through the ToolBelt Assistant plugin's own Direct agent,
// started as the plugin starts it, with the person's turns spoken: scripted ones first, then, for a
// case with a persona, the simulated person answering whatever the assistant asks until they have
// nothing more to say. Afterwards World's state is read and the case's facts are checked on it.
//
// bun src/converse.ts --plugin <toolbelt-agent checkout> [--model-api <model-api.js>] [--cases a,b] [--repeat n]
//                     [--model Qwen3.8-27B-4bit] [--context 128000] [--max-output 4096] [--max-steps 10]
//                     [--in-view world|none|<plugin>] [--label text] [--out dir]
// EVAL_WORLD_DIR names the World package to run. Results: <out>/runs.jsonl and a summary on stdout.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { CLI } from "../../../test/agent-scenarios/adapters";
import { Acp, outputOf, pluginTexts, toolOf, type Update } from "./acp";
import { omlxStatus, startRecorder, warm, type RequestRecord } from "./omlx";
import { PERSON_MODEL, personSays, type Said } from "./person";
import { setup } from "./setup";
import { WORLD_CASES, type Fact, type WorldCase } from "./world-cases";
import { worldSnapshot } from "./world-state";
import { openWorld, WORLD_DIR, type EvalWorld } from "./world";

export type Call = { name: string; args: Record<string, unknown>; output: string; isError: boolean; ms: number };
export type Exchange = {
	person: string;
	/** The simulated person said it (not scripted). */
	simulated: boolean;
	answer: string;
	calls: Call[];
	status: string;
	ms: number;
	requests: RequestRecord[];
	/** Prompt tokens of the turn's last request. */
	context: number;
	personMs?: number;
};
export type FactResult = { label: string; pass: boolean; soft?: boolean; detail?: string };
export type WorldRun = {
	case: string;
	label: string;
	repeat: number;
	startedAt: string;
	exchanges: Exchange[];
	/** Why the conversation ended: the person was done, the turn cap, or an error. */
	ended: string;
	state: string;
	facts: FactResult[];
	score: number;
	pass: boolean;
	ms: number;
	error?: string;
	stderr?: string;
};

export function gradeFacts(facts: Fact[], state: string): FactResult[] {
	const lines = state.split("\n");
	return facts.map((f) => {
		const re = new RegExp(f.re, "i");
		const hits = lines.filter((l) => re.test(l));
		const base = { label: f.label, ...(f.soft ? { soft: true } : {}) };
		if (f.max !== undefined) return { ...base, pass: hits.length <= f.max, ...(hits.length > f.max ? { detail: `${hits.length} of them: ${hits.map((h) => h.slice(0, 80)).join(" /// ")}` } : {}) };
		if (f.not) return { ...base, pass: hits.length === 0, ...(hits.length ? { detail: hits[0]!.slice(0, 160) } : {}) };
		return { ...base, pass: hits.length > 0 };
	});
}

type Options = { command: string[]; plugin?: string; model: string; context: string; maxOutput: string; maxSteps: string; inView: string; recorder: ReturnType<typeof startRecorder>; turnTimeoutMs: number; label: string; instructions?: string };

export async function runWorldCase(c: WorldCase, o: Options, repeat: number): Promise<WorldRun> {
	const started = Date.now();
	const run: WorldRun = { case: c.id, label: o.label, repeat, startedAt: new Date(started).toISOString(), exchanges: [], ended: "", state: "", facts: [], score: 0, pass: false, ms: 0 };
	const texts = await pluginTexts(o.plugin);
	let world: EvalWorld | undefined;
	let agent: Acp | undefined;
	const workdir = mkdtempSync(join(tmpdir(), "tb-world-"));
	try {
		world = await openWorld(c.setup, `eval ${o.label} ${c.id}`);
		const w = world;
		// A plugin that has just started sends a burst of messages: give it a moment, as a person would.
		await Bun.sleep(1200);
		// A World that already holds something: made as an agent would, before the conversation.
		for (const change of c.seed ?? []) {
			const r = await w.call("change", change);
			if (r.isError) throw new Error(`seeding the World failed: ${r.text.split("\n")[0]!.slice(0, 300)}`);
			await Bun.sleep(300);
		}
		const before = c.seed ? await worldSnapshot(w.call) : "";
		let answer = "";
		const calls = new Map<string, Call & { t0: number }>();
		const order: string[] = [];
		const onUpdate = (u: Update) => {
			if (u.sessionUpdate === "agent_message_chunk" && !Array.isArray(u.content)) answer += u.content?.text ?? "";
			else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
				const id = u.toolCallId!;
				let call = calls.get(id);
				if (!call) {
					call = { name: toolOf(u), args: {}, output: "", isError: false, ms: 0, t0: Date.now() };
					calls.set(id, call);
					order.push(id);
				}
				if (u.rawInput && typeof u.rawInput === "object" && Object.keys(u.rawInput).length) call.args = u.rawInput as Record<string, unknown>;
				const out = outputOf(u);
				if (out) call.output = out;
				if (u.status === "failed") call.isError = true;
				if (u.status === "completed" || u.status === "failed") call.ms = Date.now() - call.t0;
			}
		};
		const base = o.recorder.url.replace(/\/v1$/, "");
		const env: Record<string, string> = {
			HOME: process.env.HOME ?? "",
			USER: process.env.USER ?? "",
			PATH: process.env.PATH ?? "",
			TERM: "dumb",
			// The Direct agent's settings as the plugin passes them, through the recording proxy.
			TOOLBELT_MODEL_API_PRESET: "omlx",
			TOOLBELT_MODEL_API_URL: `${base}/v1`,
			TOOLBELT_MODEL_API_MODEL: o.model,
			TOOLBELT_MODEL_API_KEY: "eval",
			TOOLBELT_MODEL_API_THINKING: "off",
			TOOLBELT_MODEL_API_MAX_STEPS: String(c.maxTurns ?? o.maxSteps),
			TOOLBELT_MODEL_API_MAX_OUTPUT: o.maxOutput,
			TOOLBELT_MODEL_API_CONTEXT: o.context,
			...(o.instructions ? { TOOLBELT_MODEL_API_INSTRUCTIONS: o.instructions } : {}),
		};
		agent = new Acp(o.command, env, workdir, onUpdate);
		const a = agent;
		await a.request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "toolbelt-agent", title: "ToolBelt Agent", version: "0.1.0" } });
		const toolbelt = { name: "toolbelt", command: process.execPath, args: [CLI, "--socket", w.world.socket, "mcp"], env: [] };
		const { sessionId } = await a.request<{ sessionId: string }>("session/new", { cwd: workdir, mcpServers: [toolbelt], ...(o.inView !== "none" ? { _meta: { toolbelt: { plugin: o.inView } } } : {}) });
		o.recorder.take();

		const conversation: Said[] = [];
		const scripted = [...c.says];
		let simulatedTurns = 0;
		for (;;) {
			let person: string;
			let simulated = false;
			let personMs: number | undefined;
			if (scripted.length) person = scripted.shift()!;
			else if (c.persona && simulatedTurns < c.persona.maxTurns) {
				// They closed ("No, that's all") and were asked nothing more: the conversation is over.
				const last = conversation.filter((x) => x.who === "person").at(-1)?.text ?? "";
				const lastAnswer = conversation.at(-1)?.who === "assistant" ? conversation.at(-1)!.text : "";
				const closed = simulatedTurns > 0 && /\b(that'?s all|that is all|nothing else|i'?m done|that'?s it|that'?s everything)\b/i.test(last) && !lastAnswer.includes("?");
				const said = closed ? { text: "", done: true, ms: 0 } : await personSays(c.persona, conversation);
				personMs = said.ms;
				// The same words twice in a row: they have nothing to add.
				if (said.done || (simulatedTurns > 0 && said.text.trim().toLowerCase() === last.trim().toLowerCase())) {
					run.ended = "the person was done";
					break;
				}
				person = said.text;
				simulated = true;
				simulatedTurns++;
			} else {
				run.ended = c.persona ? "the turn cap" : "the script ended";
				break;
			}
			answer = "";
			calls.clear();
			order.length = 0;
			const t0 = Date.now();
			const stamp = texts.sentAt(new Date());
			const said = `${stamp ? `${stamp}\n\n` : ""}${texts.spoken ? `${texts.spoken}\n\n` : ""}${person}`;
			let status = "error";
			try {
				let timer: ReturnType<typeof setTimeout> | undefined;
				const timeout = new Promise<"timeout">((resolve) => (timer = setTimeout(() => resolve("timeout"), o.turnTimeoutMs)));
				const settled = await Promise.race([a.request<{ stopReason: string }>("session/prompt", { sessionId, prompt: [{ type: "text", text: said }], ...(o.inView !== "none" ? { _meta: { toolbelt: { plugin: o.inView } } } : {}) }), timeout]);
				clearTimeout(timer);
				if (settled === "timeout") {
					status = "timeout";
					a.notify("session/cancel", { sessionId });
				} else status = settled.stopReason === "end_turn" ? "done" : settled.stopReason;
			} catch (e) {
				status = `error: ${(e as Error).message}`;
			}
			await Bun.sleep(50);
			const requests = o.recorder.take();
			const exchange: Exchange = {
				person,
				simulated,
				answer: answer.trim(),
				calls: order.map((id) => {
					const { t0: _, ...call } = calls.get(id)!;
					if (!call.isError && /^(Error -?\d+:|ToolBelt refused|Unknown |No (plugin|screen)|Invalid )/i.test(call.output)) call.isError = true;
					return call;
				}),
				status,
				ms: Date.now() - t0,
				requests,
				context: requests.filter((r) => r.model === o.model).at(-1)?.promptTokens ?? 0,
				...(personMs !== undefined ? { personMs } : {}),
			};
			run.exchanges.push(exchange);
			conversation.push({ who: "person", text: person }, { who: "assistant", text: exchange.answer });
			if (status !== "done") {
				run.ended = status;
				break;
			}
			// Three answers in a row that were refused and changed nothing: it isn't going to get there.
			const stuck = run.exchanges.slice(-3);
			if (stuck.length === 3 && stuck.every((x) => x.calls.some((k) => k.isError) && !x.calls.some((k) => k.name === "change" && !k.isError))) {
				run.ended = "stuck: three answers in a row refused, nothing changed";
				break;
			}
			// As the plugin does a moment after each answer (a summary while nobody waits).
			await a.request("_toolbelt/idle", { sessionId }).catch(() => null);
			o.recorder.take();
		}
		run.state = await worldSnapshot(w.call);
		const said = run.exchanges.map((e) => e.answer).join("\n");
		run.facts = [
			...gradeFacts(c.facts, run.state),
			// What the answers should say (or not), over the whole conversation.
			...(c.answers ?? []).map((a) => ({ label: `says: ${a.label}`, pass: new RegExp(a.re, "i").test(said) !== !!a.not, ...(a.soft ? { soft: true } : {}) })),
			// A conversation that should change nothing: World reads as it did before.
			...(c.unchanged ? [{ label: "World is unchanged", pass: run.state === before, ...(run.state === before ? {} : { detail: diffLines(before, run.state) }) }] : []),
		];
	} catch (e) {
		run.error = (e as Error).message;
		run.ended ||= "error";
	} finally {
		if (agent?.stderr) run.stderr = agent.stderr.slice(-2000);
		agent?.close();
		await world?.stop().catch(() => {});
		rmSync(workdir, { recursive: true, force: true });
	}
	// "Only one" facts hold trivially in an empty World: they count against a run only when broken.
	const wanted = run.facts.filter((f) => !f.soft && !f.label.startsWith("only one "));
	const broken = run.facts.filter((f) => !f.soft && f.label.startsWith("only one ") && !f.pass);
	run.score = wanted.length ? Math.max(0, wanted.filter((f) => f.pass).length - broken.length) / wanted.length : 0;
	run.pass = !run.error && wanted.length > 0 && wanted.every((f) => f.pass) && !broken.length;
	run.ms = Date.now() - started;
	return run;
}

/** The lines two states don't share, shortly. */
function diffLines(before: string, after: string): string {
	const a = new Set(before.split("\n"));
	const b = new Set(after.split("\n"));
	return [...[...b].filter((l) => !a.has(l)).map((l) => `+ ${l.slice(0, 140)}`), ...[...a].filter((l) => !b.has(l)).map((l) => `- ${l.slice(0, 140)}`)].slice(0, 4).join(" /// ");
}

/** One line per run: what a table of variants compares. */
export function summarize(r: WorldRun) {
	const calls = r.exchanges.flatMap((e) => e.calls);
	const modelRequests = r.exchanges.flatMap((e) => e.requests).filter((q) => q.kind === undefined || q.kind === "agent");
	const answers = r.exchanges.map((e) => e.answer);
	return {
		facts: `${r.facts.filter((f) => !f.soft && !f.label.startsWith("only one ") && f.pass).length}/${r.facts.filter((f) => !f.soft && !f.label.startsWith("only one ")).length}`,
		doubles: r.facts.filter((f) => f.label.startsWith("only one ") && !f.pass).length,
		turns: r.exchanges.length,
		personWords: r.exchanges.reduce((n, e) => n + e.person.split(/\s+/).filter(Boolean).length, 0),
		questions: answers.filter((x) => /\?/.test(x)).length,
		answerWords: answers.reduce((n, x) => n + x.split(/\s+/).filter(Boolean).length, 0),
		calls: calls.length,
		changes: calls.filter((x) => x.name === "change").length,
		refused: calls.filter((x) => x.isError).length,
		seconds: Math.round(r.exchanges.reduce((n, e) => n + e.ms, 0) / 1000),
		slowest: Math.round(Math.max(0, ...r.exchanges.map((e) => e.ms)) / 1000),
		context: Math.max(0, ...r.exchanges.map((e) => e.context)),
		requests: modelRequests.length,
	};
}

if (import.meta.main) {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: {
			plugin: { type: "string" },
			"model-api": { type: "string" },
			cases: { type: "string" },
			repeat: { type: "string", default: "1" },
			model: { type: "string", default: "Qwen3.8-27B-4bit" },
			context: { type: "string", default: "128000" },
			"max-output": { type: "string", default: "4096" },
			"max-steps": { type: "string", default: "10" },
			"in-view": { type: "string", default: "world" },
			label: { type: "string", default: "base" },
			out: { type: "string" },
			timeout: { type: "string", default: "900" },
			instructions: { type: "string" },
		},
	});
	if (!values.plugin) throw new Error("--plugin <toolbelt-agent checkout> is needed");
	const modelApi = values["model-api"] ?? join(values.plugin, "dist/package/model-api.js");
	if (!existsSync(modelApi)) throw new Error(`no ${modelApi}: build the plugin's Direct agent first`);
	await setup();
	const status = await omlxStatus();
	for (const m of [values.model!, PERSON_MODEL]) if (!status.models.some((x) => x.id === m)) throw new Error(`oMLX has no model ${m}`);
	const ids = values.cases?.split(",");
	const cases = WORLD_CASES.filter((c) => !ids || ids.includes(c.id));
	if (!cases.length) throw new Error(`no cases match ${values.cases}`);
	const out = values.out ?? join(import.meta.dir, "../results", `world-${values.label}-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`);
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, "meta.json"), JSON.stringify({ startedAt: new Date().toISOString(), options: values, worldDir: WORLD_DIR, personModel: PERSON_MODEL, modelApi, cases: cases.map((c) => c.id) }, null, "\t"));
	console.log(`results: ${out}`);
	const recorder = startRecorder();
	const loadMs = await warm(values.model!);
	await warm(PERSON_MODEL);
	console.log(`${values.model} ready in ${(loadMs / 1000).toFixed(1)} s`);
	for (let r = 0; r < Number(values.repeat); r++)
		for (const c of cases) {
			const run = await runWorldCase(c, { command: [process.execPath, modelApi], plugin: values.plugin, model: values.model!, context: values.context!, maxOutput: values["max-output"]!, maxSteps: values["max-steps"]!, inView: values["in-view"]!, recorder, turnTimeoutMs: Number(values.timeout) * 1000, label: values.label!, instructions: values.instructions }, r);
			appendFileSync(join(out, "runs.jsonl"), JSON.stringify(run) + "\n");
			const s = summarize(run);
			console.log(`  ${run.pass ? "PASS" : "FAIL"} ${c.id.padEnd(14)} facts ${s.facts.padStart(5)}${s.doubles ? ` (${s.doubles} doubled)` : ""}  turns ${String(s.turns).padStart(2)}  questions ${String(s.questions).padStart(2)}  calls ${String(s.calls).padStart(2)} (${s.refused} refused)  ${String(s.seconds).padStart(4)} s (slowest ${s.slowest} s)  ctx ${s.context}  ${run.ended}${run.error ? `  ERROR ${run.error}` : ""}`);
			const missing = run.facts.filter((f) => !f.pass && !f.soft).map((f) => f.label + (f.detail ? ` (${f.detail})` : ""));
			if (missing.length) console.log(`       missing: ${missing.join("; ")}`);
		}
	recorder.stop();
	process.exit(0);
}
