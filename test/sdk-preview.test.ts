// Approval previews in the SDK (docs/plugins.md, "Approval previews"), through the fake host: an
// action declared `preview: true` describes an agent's run of it with `onPreview` (same arguments as
// `onEvent`), returning light Markdown and marks, `{ unavailable }` or null. Effects called while
// it runs are ignored and logged once; answers over the limits, a thrown error or a missing
// handler give no preview; the fake host's `preview()` refuses a plugin that sends anything else.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { PREVIEW_LIMITS, SUMMARY_LIMITS, type PluginDefinition, type PreviewSummary } from "../src/sdk";
import { CAPABILITIES } from "../src/shared/package";
import { summaryLines } from "../src/shared/summary";
import { fakeHost } from "../src/sdk/testing";
import { previewProblem, validateDeclarations, validateMessage } from "../src/shared/validation";

const hosts: ReturnType<typeof fakeHost>[] = [];
afterEach(() => {
	for (const h of hosts.splice(0)) h.close();
});

/** A one-task plugin whose Snooze describes itself; `snoozed` is its data. */
function plugin(extra: Partial<PluginDefinition> = {}) {
	const state = { snoozed: false, events: 0 };
	const def: PluginDefinition = {
		actions: { snooze: { effect: "write", preview: true, describe: "Hides the task until tomorrow" }, delete: { effect: "destructive", preview: true } },
		forms: { task: { effect: "write", fields: { state: { agent: false, describe: "Use Snooze." } } } },
		render: { "screen:main": () => ({ type: "table", id: "tasks", columns: [{ key: "title", title: "Task" }], actions: [{ id: "snooze", label: "Snooze" }, { id: "delete", label: "Delete" }], rows: [{ id: "12", cells: { title: "Buy milk" } }] }) },
		onEvent(_s, name) {
			state.events++;
			if (name === "snooze") state.snoozed = true;
		},
		onPreview(_s, name, payload, _ctx, event) {
			if (name === "snooze") return { text: `Snoozes **#${payload.rowId}** for ${event.agent} (${event.origin}, ${event.instance}).`, marks: [{ kind: "change", row: payload.rowId, form: "task", field: "state", from: "Inbox", to: "Snoozed" }] };
			if (name === "delete") return { unavailable: "The task changed; read the screen again." };
			return null;
		},
		...extra,
	};
	const host = fakeHost(def);
	hosts.push(host);
	return { host, state };
}

describe("onPreview", () => {
	test("gets onEvent's arguments for an agent and answers with prose and marks, changing nothing", async () => {
		const { host, state } = plugin();
		await host.hello();
		await host.open("screen:main", "agent:s1:main");
		const p = await host.preview("screen:main", "snooze", { rowId: "12" }, { instance: "agent:s1:main", agent: "claude-code" });
		expect(p).toEqual({ text: "Snoozes **#12** for claude-code (agent, agent:s1:main).", marks: [{ kind: "change", row: "12", form: "task", field: "state", from: "Inbox", to: "Snoozed" }] });
		expect(state).toEqual({ snoozed: false, events: 0 });
		expect(host.invalid).toEqual([]);
		// The declarations carry `preview` and per-field access, as the host validates them.
		expect(host.declarations.actions.snooze).toEqual({ effect: "write", preview: true, describe: "Hides the task until tomorrow" });
		expect(host.declarations.forms.task.fields).toEqual({ state: { agent: false, describe: "Use Snooze." } });
	});

	test("declines with a reason, or with null; a missing handler or a thrown error is no preview", async () => {
		const { host } = plugin();
		await host.hello();
		expect(await host.preview("screen:main", "delete", { rowId: "12" })).toEqual({ unavailable: "The task changed; read the screen again." });
		expect(await host.preview("screen:main", "other", {})).toEqual({});
		const bare = fakeHost({ actions: { go: { effect: "write", preview: true } }, render: {} });
		hosts.push(bare);
		await bare.hello();
		expect(await bare.preview("screen:main", "go", {})).toEqual({});
		const errors = spyOn(console, "error").mockImplementation(() => {});
		try {
			const broken = fakeHost({ render: {}, onPreview: () => { throw new Error("boom"); } });
			hosts.push(broken);
			await broken.hello();
			expect(await broken.preview("screen:main", "go", {})).toEqual({});
			expect(errors.mock.calls.flat().join(" ")).toContain("onPreview failed for \"go\": boom");
		} finally {
			errors.mockRestore();
		}
	});

	test("effects are ignored while it runs, each logged once, and work again after it", async () => {
		const errors = spyOn(console, "error").mockImplementation(() => {});
		try {
			let calls = 0;
			const { host } = plugin({
				onPreview(_s, _n, _p, ctx) {
					for (let i = 0; i < 2; i++) {
						ctx.invalidate();
						ctx.badge(3);
						ctx.toast("Snoozed");
						ctx.copy("text");
						expect(ctx.navigate("main")).toBe(false);
						ctx.declare();
						void ctx.secrets.set("token", "x");
						void ctx.secrets.delete("token");
					}
					calls++;
					return { text: "Snoozes it." };
				},
			});
			await host.hello();
			await host.open("screen:main");
			// `preview()` would throw had anything been sent.
			expect(await host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ text: "Snoozes it." });
			expect(calls).toBe(1);
			const logged = errors.mock.calls.map((c) => String(c[0]));
			for (const effect of ["invalidate", "badge", "toast", "copy", "navigate", "declare", "secrets.set", "secrets.delete"]) expect(logged.filter((l) => l.includes(`${effect} ignored`))).toHaveLength(1);
			// Outside a preview, effects go out as usual.
			host.context.toast("After");
			await host.idle();
			expect(host.messages.at(-1)).toMatchObject({ type: "toast", text: "After" });
		} finally {
			errors.mockRestore();
		}
	});

	test("answers over the limits are dropped (logged), and the host's validation agrees", async () => {
		const errors = spyOn(console, "error").mockImplementation(() => {});
		try {
			const answers: unknown[] = [
				{ text: "x".repeat(PREVIEW_LIMITS.text + 1) },
				{ text: "ok", marks: Array.from({ length: PREVIEW_LIMITS.marks + 1 }, (_, i) => ({ kind: "add", row: String(i) })) },
				{ text: "ok", marks: [{ kind: "change", from: "a" }] },
				{ text: "ok", marks: [{ kind: "change", row: "1", to: "y".repeat(PREVIEW_LIMITS.value + 1) }] },
				{ text: "ok", marks: [{ kind: "move", row: "1" }] },
			];
			let i = 0;
			const { host } = plugin({ onPreview: () => answers[i++] as never });
			await host.hello();
			for (const a of answers) {
				expect(previewProblem(a)).not.toBeNull();
				expect(await host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({});
			}
			expect(errors.mock.calls.filter((c) => String(c[0]).includes("was dropped"))).toHaveLength(answers.length);
			// At the limits, it's fine.
			const most = { text: "x".repeat(PREVIEW_LIMITS.text), marks: Array.from({ length: PREVIEW_LIMITS.marks }, (_, n) => ({ kind: "change", row: String(n), from: "a".repeat(PREVIEW_LIMITS.value), to: "b", note: "c" })) };
			expect(previewProblem(most)).toBeNull();
			expect(() => validateMessage({ type: "preview", id: "p1", ...most })).not.toThrow();
			expect(() => validateMessage({ type: "preview", id: "p1", ...answers[0] as object })).toThrow();
			expect(() => validateMessage({ type: "preview", id: "p1" })).not.toThrow();
			expect(() => validateMessage({ type: "preview", id: "p1", unavailable: "Not now" })).not.toThrow();
		} finally {
			errors.mockRestore();
		}
	});

	test("the fake host refuses a plugin that sends something while it describes", async () => {
		const { host } = plugin({
			onEvent(_s, _n, _p, ctx) {
				// Work started by an event, outside the preview, lands while it runs.
				setTimeout(() => ctx.toast("Later"), 20);
			},
			onPreview: async () => (await Bun.sleep(60), { text: "Slow" }),
		});
		await host.hello();
		await host.open("screen:main");
		await host.event("screen:main", "snooze", { rowId: "12" });
		await expect(host.preview("screen:main", "snooze", { rowId: "12" })).rejects.toThrow("sent toast while describing snooze");
	});

	test("hosts without previews take the new declaration keys (validation ignores keys it doesn't know)", () => {
		const declarations = { views: {}, actions: { snooze: { effect: "write", preview: true, later: 1 } }, forms: { task: { effect: "write", fields: { state: { agent: false, describe: "Use Snooze." } }, later: true } } };
		expect(() => validateDeclarations(declarations)).not.toThrow();
		expect(() => validateDeclarations({ ...declarations, actions: { snooze: { effect: "write", preview: "yes" } } })).toThrow();
		expect(() => validateDeclarations({ ...declarations, forms: { task: { effect: "write", fields: { state: { agent: "no" } } } } })).toThrow();
	});
});

describe("structured summaries", () => {
	const summary: PreviewSummary = {
		verb: "Settle",
		icon: "circle-check",
		tone: "change",
		noun: "tasks",
		subjects: [
			{ title: "Milk", ref: "#79", context: [{ label: "Workflow", text: "Ready", icon: "circle-dot", color: "info", will: "change" }], details: [{ title: "Notes", rows: [{ label: "Note", value: "Two litres", long: true }] }] },
			{ title: "Bread", ref: "#80", new: true },
		],
		changes: [{ field: "Workflow", kind: "set", from: "Ready", to: "Settled", icon: "circle-check", color: "success" }, { field: "Label", kind: "add", to: "Couldn't" }],
		scope: "Both tasks stay in Groceries.",
	};
	const with_ = (answer: unknown) => plugin({ onPreview: () => answer as never });

	test("a host with agent.preview-summary gets the summary as given, with or without prose", async () => {
		const { host } = with_({ summary, marks: [{ kind: "change", row: "12", field: "state", to: "Settled" }] });
		await host.hello();
		expect(await host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ summary, marks: [{ kind: "change", row: "12", field: "state", to: "Settled" }] });
		const both = with_({ text: "Settles both.", summary });
		await both.host.hello();
		expect(await both.host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ text: "Settles both.", summary });
		expect(previewProblem({ summary })).toBeNull();
		// What one subject is called, quiet "none" facts and a row's chips.
		const facts = (row: object) => ({ ...summary, item: "task", subjects: [{ title: "Milk", new: true, context: [{ text: "No due date", muted: true }], details: [{ rows: [{ label: "Due", value: "None", muted: true }, row] }] }] });
		expect(previewProblem({ summary: facts({ label: "Labels", value: "Project: A", chips: [{ label: "Project", text: "A", color: "blue" }] }) })).toBeNull();
		expect(previewProblem({ summary: facts({ label: "Labels", value: "Project: A", chips: [{ label: "Project" }] }) })).toContain("summary");
		expect(previewProblem({ summary: { ...summary, item: 3 } })).toContain("summary");
		// Keys left undefined are dropped, as JSON drops them.
		const loose = with_({ summary: { ...summary, scope: undefined, changes: [{ field: "Label", kind: "add", to: "Couldn't", from: undefined }] } });
		await loose.host.hello();
		expect(await loose.host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ summary: { ...summary, scope: undefined, changes: [{ field: "Label", kind: "add", to: "Couldn't" }] } });
	});

	test("a host without it gets the summary as prose; the plugin's own prose wins", async () => {
		const older = CAPABILITIES.filter((c) => c !== "agent.preview-summary");
		const { host } = with_({ summary });
		await host.hello(older);
		expect(await host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ text: "**Settle: 2 tasks (#79 Milk; #80 Bread)**\n- Workflow → Settled\n- + Label: Couldn't\n- Both tasks stay in Groceries." });
		const own = with_({ text: "Settles both.", summary });
		await own.host.hello(older);
		expect(await own.host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ text: "Settles both." });
	});

	test("summaries in words, for agents", () => {
		expect(summaryLines({ ...summary, subjects: [summary.subjects[0]!], scope: undefined })).toEqual(["Settle: #79 Milk", "Workflow → Settled", "+ Label: Couldn't"]);
		const many = { ...summary, subjects: Array.from({ length: 12 }, (_, i) => ({ title: `T${i}` })) };
		expect(summaryLines(many)[0]).toBe("Settle: 12 tasks (T0; T1; T2; T3; T4; T5; T6; T7; T8; T9; and 2 more)");
		expect(summaryLines({ verb: "Archive", subjects: [], changes: [{ field: "Note", kind: "remove" }, { field: "Body", kind: "set", to: "a\nb" }] })).toEqual(["Archive", "− Note", "Body → a ⏎ b"]);
	});

	test("choices (agent.summary-choices): taken as given, read by agents, and left out for a host without them", async () => {
		const choice = { question: "#79 has 2 tasks under it. What happens to them?", answer: "Delete them too", description: "Both go with #79: 3 tasks in all.", tone: "danger" as const, items: [{ title: "Find a store", ref: "#81" }, { title: "Pick a brand", ref: "#82", depth: 1, suffix: { text: "Week 2" } }] };
		const chosen = { ...summary, subjects: [summary.subjects[0]!], choices: [choice] };
		expect(previewProblem({ summary: chosen })).toBeNull();
		expect(previewProblem({ summary: { ...chosen, choices: [{ ...choice, tone: "loud" }] } })).toContain("summary");
		expect(previewProblem({ summary: { ...chosen, choices: [{ ...choice, items: [{ title: "Deep", depth: 33 }] }] } })).toContain("summary");
		expect(previewProblem({ summary: { ...chosen, choices: Array.from({ length: 5 }, () => choice) } })).toContain("summary");
		expect(summaryLines(chosen)[1]).toBe("#79 has 2 tasks under it. What happens to them? → Delete them too (Both go with #79: 3 tasks in all): #81 Find a store; #82 Pick a brand (Week 2)");
		const { host } = with_({ summary: chosen });
		await host.hello();
		expect(await host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ summary: chosen });
		const older = with_({ summary: chosen });
		await older.host.hello(CAPABILITIES.filter((c) => c !== "agent.summary-choices"));
		expect(await older.host.preview("screen:main", "snooze", { rowId: "12" })).toEqual({ summary: { ...chosen, choices: undefined } });
	});

	test("summaries over the limits, or misshapen, are dropped (logged), and the host's validation agrees", async () => {
		const errors = spyOn(console, "error").mockImplementation(() => {});
		try {
			const subject = { title: "T" };
			const bad: unknown[] = [
				{ summary: { ...summary, subjects: Array.from({ length: SUMMARY_LIMITS.subjects + 1 }, () => subject) } },
				{ summary: { ...summary, changes: Array.from({ length: SUMMARY_LIMITS.changes + 1 }, () => ({ field: "F", kind: "set" })) } },
				{ summary: { ...summary, verb: "v".repeat(SUMMARY_LIMITS.text + 1) } },
				{ summary: { ...summary, changes: [{ field: "F", kind: "move" }] } },
				{ summary: { ...summary, changes: [{ field: "F", kind: "set", to: "x".repeat(SUMMARY_LIMITS.long + 1), long: true }] } },
				{ summary: { ...summary, subjects: [{ title: "T", context: Array.from({ length: SUMMARY_LIMITS.chips + 1 }, () => ({ text: "c" })) }] } },
				{ summary: { verb: "Settle", changes: [] } },
				{},
			];
			let i = 0;
			const h = plugin({ onPreview: () => bad[i++] as never }).host;
			await h.hello();
			for (const a of bad) {
				if (Object.keys(a as object).length) expect(previewProblem(a)).toContain("summary");
				expect(await h.preview("screen:main", "snooze", { rowId: "12" })).toEqual({});
			}
			expect(errors.mock.calls.filter((c) => String(c[0]).includes("was dropped"))).toHaveLength(bad.length);
			// A long value may be longer than a text, up to its own limit.
			expect(previewProblem({ summary: { ...summary, changes: [{ field: "F", kind: "set", to: "x".repeat(SUMMARY_LIMITS.long), long: true }] } })).toBeNull();
			expect(() => validateMessage({ type: "preview", id: "p1", summary })).not.toThrow();
			expect(() => validateMessage({ type: "preview", id: "p1", ...(bad[0] as object) })).toThrow();
		} finally {
			errors.mockRestore();
		}
	});
});
