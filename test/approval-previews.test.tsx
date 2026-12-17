// Approval previews and per-field agent access (docs/agent-interface.md, Approvals): a plugin's
// description of an agent's change while the person is asked (prose and marks, or the one failure
// line with the action's `describe` and the plugin's reason), marks matched against what View
// details kept, ToolBelt's own marks for a form fill, fields kept for the person, and the
// renderer drawing marks and read-only values.
import { TooltipProvider } from "../src/ui/components/ui/tooltip";
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { DIALOG_MARKS, fillMarks, keepDetails, placeMarks, type PickedForm } from "../src/bun/agent/act";
import type { ApprovalDetails, ChangeStep, PlacedMark } from "../src/shared/agents";
import type { Field, Node, PreviewMark, PreviewSummary } from "../src/shared/protocol";
import { lightMarkdown, parseMarkdown } from "../src/ui/renderer/markdown";
import { createWorld, until, type World } from "./agent-scenarios/harness";

const NOW = Date.UTC(2026, 10, 29, 12);

describe("where marks sit in what an approval kept", () => {
	const tree: Node = {
		type: "page",
		children: [
			{
				type: "table",
				id: "tasks",
				columns: [{ key: "title", title: "Task" }, { key: "state", title: "State" }],
				rows: [
					{
						id: "12",
						cells: { title: "Buy milk", state: "Inbox" },
						pane: [
							{ type: "form", id: "task", appearance: "inline", fields: [{ type: "select", id: "state", label: "Workflow", value: "inbox", options: [{ value: "inbox", label: "Inbox" }, { value: "snoozed", label: "Snoozed" }] }] },
							{ type: "timeline", id: "updates", entries: [{ id: "u1", at: NOW, text: "Started" }] },
							{ type: "list", id: "links", items: [{ id: "l1", title: "Spec" }] },
							{ type: "table", id: "subtasks", columns: [{ key: "title", title: "Subtask" }], rows: [{ id: "s1", cells: { title: "Find a store" } }] },
						],
					},
					{ id: "13", cells: { title: "Call mum", state: "Inbox" }, details: [{ label: "State", value: "Inbox" }] },
					{ id: "14", cells: { title: "Plain", state: "Done" } },
				],
			},
		],
		dialog: { id: "new", title: "New task", children: [{ type: "form", id: "draft", fields: [{ type: "text", id: "title", label: "Title", value: "Plan" }] }] },
	};
	const kept = keepDetails(tree, [{ id: "12", title: "Buy milk" }, { id: "13", title: "Call mum" }, { id: "14", title: "Plain" }], NOW, { dialog: "new" });
	const place = (marks: PreviewMark[]) => placeMarks(marks, kept);
	const at = (placed: Map<string, PlacedMark[]>, key: string) => placed.get(key)?.map((m) => m.at);

	test("a target's own field, entry, item, nested row and cell, in its pane", () => {
		const { placed, unmatched } = place([
			{ kind: "change", row: "12", form: "task", field: "state", from: "Inbox", to: "Snoozed" },
			{ kind: "remove", row: "12", timeline: "updates", entry: "u1" },
			{ kind: "add", row: "12", list: "links", item: "l1" },
			{ kind: "change", row: "s1", column: "title", from: "Find a store", to: "Find a shop" },
			{ kind: "remove", row: "s1" },
		]);
		expect(at(placed, "12")).toEqual([{ form: "task", field: "state" }, { timeline: "updates", entry: "u1" }, { list: "links", item: "l1" }, { row: "s1", column: "title" }, { row: "s1" }]);
		expect(placed.get("12")![0]).toEqual({ kind: "change", from: "Inbox", to: "Snoozed", at: { form: "task", field: "state" } });
		expect(unmatched).toEqual([]);
	});

	test("a column is the details item of its title, else the whole target with it; a bare row is the whole target", () => {
		const { placed } = place([
			{ kind: "change", row: "13", column: "state", from: "Inbox", to: "Done" },
			{ kind: "change", row: "14", column: "state", from: "Done", to: "Inbox" },
			{ kind: "remove", row: "12" },
		]);
		expect(at(placed, "13")).toEqual([{ detail: "State" }]);
		// The cells-fallback has a details item per column title too.
		expect(at(placed, "14")).toEqual([{ detail: "State" }]);
		expect(at(placed, "12")).toEqual([{ whole: true }]);
		expect(at(place([{ kind: "change", row: "12", column: "state" }]).placed, "12")).toEqual([{ whole: true, label: "State" }]);
	});

	test("marks without a target row match wherever they name something, the dialog included", () => {
		const { placed } = place([
			{ kind: "change", form: "task", field: "state" },
			{ kind: "add", form: "draft", field: "title", to: "Plan" },
		]);
		expect(at(placed, "12")).toEqual([{ form: "task", field: "state" }]);
		expect(at(placed, DIALOG_MARKS)).toEqual([{ form: "draft", field: "title" }]);
	});

	test("marks that match nothing are listed when they say something, and dropped otherwise", () => {
		const { placed, unmatched } = place([
			{ kind: "change", list: "summary", item: "open", note: "Open tasks", from: "3", to: "2" },
			{ kind: "change", row: "12", form: "task", field: "missing", to: "x" },
			{ kind: "remove", row: "nowhere" },
			{ kind: "change", form: "task" },
		]);
		expect(placed.size).toBe(0);
		expect(unmatched).toEqual([
			{ kind: "change", list: "summary", item: "open", note: "Open tasks", from: "3", to: "2" },
			{ kind: "change", row: "12", form: "task", field: "missing", to: "x" },
		]);
	});

	test("ToolBelt's fill marks: display text of the value now and the new one, option labels, sensitive masked, never secret fields", () => {
		const select: Field = { type: "select", id: "state", label: "Workflow", value: "inbox", options: [{ value: "inbox", label: "Inbox" }, { value: "snoozed", label: "Snoozed" }] };
		const pin: Field = { type: "text", id: "pin", label: "PIN", value: "1234", sensitive: true };
		const key: Field = { type: "text", id: "key", label: "API key", value: "", secret: "api" };
		const picked: PickedForm = {
			form: "task",
			title: "Task",
			row: { id: "12", title: "Buy milk" },
			entries: [
				{ field: select, label: "Workflow", value: "snoozed", shown: "Snoozed", payload: {} },
				{ field: pin, label: "PIN", value: "9", shown: "••••••", payload: {} },
				{ field: key, label: "API key", value: "x", shown: "x", payload: {} },
			],
			notes: [],
		};
		expect(fillMarks(picked, NOW)).toEqual([
			{ kind: "change", row: "12", form: "task", field: "state", from: "Inbox", to: "Snoozed" },
			{ kind: "change", row: "12", form: "task", field: "pin", from: "••••••", to: "••••••" },
		]);
	});

	test("light Markdown: paragraphs, lists, emphasis and code; links and images as text, headings as paragraphs", () => {
		const blocks = lightMarkdown(parseMarkdown("# Heading\n\nSee [the docs](https://example.com) and ![a map](map.png).\n\n- **bold** and *it* and `code`\n\n> quoted\n\n---"));
		expect(blocks).toEqual([
			{ t: "paragraph", children: [{ t: "text", text: "Heading" }] },
			{ t: "paragraph", children: [{ t: "text", text: "See " }, { t: "text", text: "the docs" }, { t: "text", text: " and " }, { t: "text", text: "a map" }, { t: "text", text: "." }] },
			{ t: "list", ordered: false, start: 1, items: [[{ t: "paragraph", children: [{ t: "strong", children: [{ t: "text", text: "bold" }] }, { t: "text", text: " and " }, { t: "em", children: [{ t: "text", text: "it" }] }, { t: "text", text: " and " }, { t: "code", text: "code" }] }]] },
			{ t: "paragraph", children: [{ t: "text", text: "quoted" }] },
		]);
	});
});

describe("the core asks for a preview while it asks the person", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ acting: true });
	});
	afterAll(async () => {
		await world.stop();
	});
	const core = () => world.agents.core;
	// The approval's one step, as `change`.
	const change = async (p: (c: ChangeStep) => boolean = () => true) => {
		const a = await until(() => core().state().approvals.find((a) => a.change && p(a.change.steps[0]!)), 5000, "the approval");
		return { ...a, change: a.change!.steps[0]! };
	};
	const answer = (id: string, allow: boolean) => world.agents.handle({ operation: "answer", id, allow, scope: "once" });
	const details = (id: string, target?: string) => world.agents.handle({ operation: "approvalDetails", id, ...(target ? { target } : {}) }) as ApprovalDetails | null;

	test("describing, then the prose and marks; View details gets the marks; the agent's result has the prose; the audit only that one was shown", async () => {
		// The plugin answers fast: slow the host down to see "describing" first.
		const host = world.host;
		const real = host.preview.bind(host);
		let asked = 0;
		host.preview = async (...args: Parameters<typeof real>) => (asked++, await Bun.sleep(300), real(...args));
		try {
			const s = core().openSession("describing-agent", "interactive");
			const pending = core().call(s, "run_action", { plugin: "errands", action: "done", row: "e1", format: "json" });
			const first = await change();
			expect(first.change!.preview).toEqual({ state: "describing" });
			expect(details(first.id, "e1")!.marks).toBeUndefined();
			const ready = await change((c) => c.preview?.state === "ready");
			expect(ready.change!.preview).toEqual({ state: "ready", text: "Marks **Buy light bulbs** done; it moves from *Open* to *Done*.", unmatched: [] });
			expect(ready.change!.targets).toEqual([{ id: "e1", title: "Buy light bulbs", details: true, marks: 1 }]);
			expect(details(ready.id, "e1")!.marks).toEqual([{ kind: "change", from: "Open", to: "Done", note: "Section", at: { whole: true } }]);
			answer(ready.id, true);
			const result = await pending;
			expect(result.isError).toBeUndefined();
			expect(JSON.parse(result.text).preview).toEqual({ shown: true, text: "Marks **Buy light bulbs** done; it moves from *Open* to *Done*." });
			expect(asked).toBe(1);
			const audit = world.audit().filter((e) => e.session === s.id);
			expect(audit.find((e) => e.operation === "change_approval")).toMatchObject({ action: "done", approval: "once", preview: "shown" });
			expect(JSON.stringify(audit)).not.toContain("Marks **");
			// A preview isn't a change: the journal has only the event.
			expect(world.journal().filter((e) => e.actor.kind === "agent").map((e) => e.name)).toEqual(["done"]);
			core().closeSession(s);
		} finally {
			host.preview = real;
		}
	});

	test("a change on a field and an addition, matched in the item's drawer", async () => {
		const s = core().openSession("urgent-agent", "interactive");
		const pending = core().call(s, "run_action", { plugin: "errands", action: "urgent", row: "e2" });
		const a = await change((c) => c.preview?.state === "ready");
		expect(a.change!.targets[0]!.marks).toBe(2);
		expect(details(a.id, "e2")!.marks).toEqual([
			{ kind: "change", from: "Normal", to: "High", at: { form: "details", field: "priority" } },
			{ kind: "add", to: "Urgent", at: { form: "details", field: "note" } },
		]);
		answer(a.id, true);
		const result = await pending;
		expect(result.text).toContain("The person allowed it in ToolBelt.\nThe person was shown what Errands says this change does:\n  Makes **Pick up dry cleaning** urgent:\n  - priority *High*\n  - a note saying `Urgent`\n");
		core().closeSession(s);
	});

	test("a removal of the whole item; a bulk action's mark that matches nothing is listed under the prose", async () => {
		const s = core().openSession("bulk-agent", "interactive");
		const removing = core().call(s, "run_action", { plugin: "errands", action: "remove", row: "e4" });
		const r = await change((c) => c.preview?.state === "ready");
		expect(details(r.id, "e4")!.marks).toEqual([{ kind: "remove", at: { whole: true } }]);
		answer(r.id, false);
		await removing;
		const bulk = core().call(s, "run_action", { plugin: "errands", action: "done-all", rows: ["e2", "e4"] });
		const b = await change((c) => c.preview?.state === "ready");
		const preview = b.change!.preview as Extract<ChangeStep["preview"], { state: "ready" }>;
		expect(preview.text).toBe("Marks 2 errands done:\n\n- Pick up dry cleaning\n- Order birthday cake");
		expect(preview.unmatched).toEqual([{ kind: "change", list: "summary", item: "open", note: "Open errands", from: expect.any(String), to: expect.any(String) }]);
		expect(b.change!.targets.map((t) => t.marks)).toEqual([1, 1]);
		answer(b.id, false);
		expect((await bulk).text).toContain("The person didn't allow this. Nothing was done. Don't ask again unless they ask you to. The person was shown what Errands says this change does: Marks 2 errands done: - Pick up dry cleaning - Order birthday cake");
		expect(world.audit().filter((e) => e.session === s.id && e.operation === "change_approval").at(-1)).toMatchObject({ approval: "denied", preview: "shown" });
		core().closeSession(s);
	});

	test("one failure line for a decline (with its reason), no preview for a payload (with the action's describe) and a timeout", async () => {
		const s = core().openSession("failing-agent", "interactive");
		// Pay declines, giving a reason; it declares no describe.
		const paying = core().call(s, "run_action", { plugin: "errands", action: "pay", row: "e2" });
		const p = await change((c) => c.preview?.state === "unavailable");
		expect(p.change!.preview).toEqual({ state: "unavailable", reason: "The amount comes from the store at checkout." });
		answer(p.id, false);
		expect((await paying).text).toContain("The person was told Errands couldn't describe this change (The amount comes from the store at checkout.).");
		expect(world.audit().filter((e) => e.session === s.id).find((e) => e.operation === "change_approval")).toMatchObject({ preview: "unavailable" });

		// Add errand: null for its payload; the dialog shows the action's describe.
		await core().call(s, "run_action", { plugin: "errands", action: "new-errand" });
		await core().call(s, "fill_form", { plugin: "errands", form: "draft", values: { title: "Buy stamps" } });
		const adding = core().call(s, "run_action", { plugin: "errands", action: "add" });
		const d = await change((c) => c.preview?.state === "unavailable");
		expect(d.change!.preview).toEqual({ state: "unavailable", describe: "Adds the dialog's errand to the list" });
		answer(d.id, false);
		await adding;

		// Open map answers after 2.5 s: the host gives up at 2 s, without a reason.
		const started = Date.now();
		const opening = core().call(s, "run_action", { plugin: "errands", action: "open-map" });
		const o = await change((c) => c.preview?.state === "unavailable");
		expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
		expect(o.change!.preview).toEqual({ state: "unavailable" });
		answer(o.id, false);
		expect((await opening).text).toContain("The person was told Errands couldn't describe this change.");
		await Bun.sleep(700); // the late answer arrives and is ignored
		core().closeSession(s);
	});

	test("ToolBelt marks a form fill itself: each field from its value now to the new one", async () => {
		const s = core().openSession("filling-agent", "interactive");
		const pending = core().call(s, "fill_form", { plugin: "errands", form: "details", row: "e4", values: { priority: "high", note: "Chocolate" } });
		const a = await change((c) => c.kind === "fill");
		expect(a.change!.preview).toBeUndefined();
		expect(a.change!.targets).toEqual([{ id: "e4", title: "Order birthday cake", details: true, marks: 2 }]);
		expect(details(a.id, "e4")!.marks).toEqual([
			{ kind: "change", from: "Normal", to: "High", at: { form: "details", field: "priority" } },
			{ kind: "change", from: "", to: "Chocolate", at: { form: "details", field: "note" } },
		]);
		answer(a.id, false);
		await pending;
		core().closeSession(s);
	});

	test("a field kept for the person: read as person only, refused before anything is sent, noted in list_screens; the person's edits work", async () => {
		const s = core().openSession("store-agent", "interactive");
		const read = await core().call(s, "read_screen", { plugin: "errands", details: true, acting: true });
		expect(read.text).toContain("Store [store] (person only: Ask the person to move an errand to another store.): Bakery");
		const json = await core().call(s, "read_screen", { plugin: "errands", details: true, acting: true, format: "json" });
		expect(JSON.stringify(json.data)).toContain('"id":"store","label":"Store"');
		expect(JSON.stringify(json.data)).toContain('"personOnly":true,"personOnlyDescribe":"Ask the person to move an errand to another store."');
		expect((await core().call(s, "list_screens", { plugin: "errands" })).text).toContain("details (write; person only, not fillable: store)");
		const before = world.journal().length;
		const refused = await core().call(s, "fill_form", { plugin: "errands", form: "details", row: "e4", values: { store: "hardware" } });
		expect(refused).toMatchObject({ isError: true, kind: "refused" });
		expect(refused.text).toBe("Store is the person's: agents can't fill it. Ask the person to move an errand to another store. Nothing was done.");
		expect(core().state().approvals).toEqual([]);
		expect(world.journal().length).toBe(before);
		expect(world.audit().filter((e) => e.session === s.id).at(-1)).toMatchObject({ operation: "fill_form", outcome: "denied", detail: "person-only field" });
		// The host refuses it too, should an event get that far.
		const actor = { kind: "agent" as const, client: "x", session: "s", mode: "interactive" as const };
		world.host.open("errands", "screen:list", "agent:test:list", {});
		await until(() => world.host.snapshot("errands", "screen:list", "agent:test:list")?.tree, 4000, "render");
		expect(world.host.agentEvent("errands", "screen:list", "agent:test:list", "field", { form: "details", field: "store", value: "bakery", rowId: "e4" }, actor, "none")).toEqual({ refused: 'field "store" of form "details" is the person\'s' });
		world.host.close("errands", "screen:list", "agent:test:list");
		// The person changes it as before.
		await world.person({ event: { screen: "errands/list", name: "field", payload: { form: "details", field: "store", value: "hardware", rowId: "e4" } } });
		expect(world.journal().at(-1)).toMatchObject({ name: "details.store", actor: { kind: "person" }, outcome: "ok" });
		core().closeSession(s);
	});
	test("no preview where nobody is asked: under a grant, in an autonomous session, or for an action without one", async () => {
		const host = world.host;
		const real = host.preview.bind(host);
		let asked = 0;
		host.preview = (...args: Parameters<typeof real>) => (asked++, real(...args));
		try {
			const auto = core().openSession("autonomous-agent", "autonomous");
			expect((await core().call(auto, "run_action", { plugin: "errands", action: "done", row: "e2" })).text).toContain("autonomous session can't ask");
			core().closeSession(auto);
			const s = core().openSession("granted-agent", "interactive");
			const first = core().call(s, "run_action", { plugin: "errands", action: "urgent", row: "e2" });
			const a = await change();
			world.agents.handle({ operation: "answer", id: a.id, allow: true, scope: "grant", duration: "hour" });
			await first;
			expect(asked).toBe(1);
			const granted = await core().call(s, "run_action", { plugin: "errands", action: "done", row: "e2" });
			expect(granted.text).toContain("Allowed by the person's grant");
			expect(granted.text).not.toContain("says this change does");
			expect(asked).toBe(1);
			world.agents.handle({ operation: "revokeWriteGrant", client: "granted-agent", plugin: "errands" });
			core().closeSession(s);
		} finally {
			host.preview = real;
		}
	});
});

// The renderer, server-rendered: it needs a few browser globals to load.
describe("the renderer draws marks and read-only values", () => {
	const g = globalThis as Record<string, unknown>;
	const added: string[] = [];
	const stub = (name: string, value: unknown) => {
		if (g[name] === undefined) (g[name] = value), added.push(name);
	};
	let Render: typeof import("../src/ui/renderer/Render");
	let Change: typeof import("../src/ui/ChangeApproval");
	beforeAll(async () => {
		const el = () => ({ appendChild() {}, setAttribute() {}, style: {}, dataset: {}, styleSheet: null, childNodes: [] });
		stub("location", new URL("http://localhost/"));
		stub("window", globalThis);
		stub("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
		stub("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
		stub("document", { documentElement: { dataset: {}, style: {} }, head: el(), body: el(), createElement: el, createTextNode: () => ({}), getElementsByTagName: () => [el()], addEventListener() {}, removeEventListener() {}, querySelector: () => null });
		stub("navigator", { userAgent: "" });
		stub("addEventListener", () => {});
		mock.module("electrobun/view", () => ({ Electroview: class { static defineRPC = () => ({}) } }));
		Render = await import("../src/ui/renderer/Render");
		Change = await import("../src/ui/ChangeApproval");
	});
	afterAll(() => {
		for (const name of added) delete g[name];
	});
	const html = (details: ApprovalDetails) => renderToStaticMarkup(<Render.ReadOnlyDetails details={details} surface="approval:test" />);
	/** The element with `data-mark`, up to its end, as markup. */
	const marked = (out: string, kind: string) => {
		const start = out.indexOf(`data-mark="${kind}"`);
		return start < 0 ? "" : out.slice(out.lastIndexOf("<", start), start + 6000);
	};

	const pane: Node[] = [
		{ type: "form", id: "task", appearance: "inline", fields: [{ type: "text", id: "title", label: "Title", value: "Buy milk" }, { type: "select", id: "state", label: "Workflow", value: "inbox", options: [{ value: "inbox", label: "Inbox" }] }, { type: "textarea", id: "body", label: "Notes", value: "**Two** lines\nhere", markdown: true }, { type: "textarea", id: "plain", label: "Plain", value: "one\ntwo" }] },
		{ type: "timeline", id: "updates", entries: [{ id: "u1", at: NOW, text: "Started" }] },
		{ type: "list", id: "links", items: [{ id: "l1", title: "Spec" }] },
		{ type: "table", id: "subtasks", columns: [{ key: "title", title: "Subtask" }, { key: "who", title: "Who" }], rows: [{ id: "s1", cells: { title: "Find a store", who: "Ann" } }] },
	];

	test("each kind of place carries its mark and its note: fields, entries, items, rows and cells", () => {
		const out = html({
			kind: "row",
			cut: false,
			row: { id: "12", cells: { title: "Buy milk" }, pane },
			marks: [
				{ kind: "change", from: "Inbox", to: "Snoozed", at: { form: "task", field: "state" } },
				{ kind: "add", to: "Urgent", at: { form: "task", field: "title" } },
				{ kind: "remove", from: "Started", at: { timeline: "updates", entry: "u1" } },
				{ kind: "change", note: "Moves to the top", at: { list: "links", item: "l1" } },
				{ kind: "change", from: "Ann", to: "Bo", at: { row: "s1", column: "who" } },
			],
		});
		expect(marked(out, "change")).toContain("Changes");
		expect(out.match(/data-mark="change"/g)).toHaveLength(3);
		expect(out).toMatch(/data-mark="change"[\s\S]*Inbox[\s\S]*aria-label="to"[\s\S]*Snoozed/);
		expect(marked(out, "add")).toContain("Added");
		expect(marked(out, "add")).toContain("Urgent");
		expect(out).toContain('data-entry="u1" data-mark="remove"');
		expect(marked(out, "remove")).toContain("Removed");
		expect(out).toContain('data-item-id="l1" data-active="false" data-mark="change"');
		expect(out).toContain("Moves to the top");
		expect(out).toMatch(/<td role="gridcell" data-mark="change"[^>]*>[\s\S]*Ann[\s\S]*Bo/);
		// Nothing marked draws as before.
		expect(html({ kind: "row", cut: false, row: { id: "12", cells: { title: "Buy milk" }, pane } })).not.toContain("data-mark");
	});

	test("details items by label", () => {
		const out = html({ kind: "row", cut: false, row: { id: "13", cells: { title: "Call mum" }, details: [{ label: "State", value: "Inbox" }, { label: "Owner", value: "Ann" }] }, marks: [{ kind: "change", from: "Inbox", to: "Done", at: { detail: "State" } }] });
		expect(out.match(/data-mark="change"/g)).toHaveLength(1);
		expect(marked(out, "change")).toContain("State");
		expect(marked(out, "change")).toContain("Done");
	});

	test("read-only values share one text size: Markdown carries data-md, and the stylesheet sets every read-only value to 14/20 px", () => {
		const out = html({ kind: "row", cut: false, row: { id: "12", cells: { title: "Buy milk" }, pane } });
		expect(out).toContain("data-read-only-details");
		expect(out).toMatch(/<div data-md="true"[^>]*>[\s\S]*<strong[^>]*>Two<\/strong>/);
		const css = readFileSync(join(import.meta.dir, "../src/ui/index.css"), "utf8");
		const rule = css.slice(css.indexOf("[data-read-only-details] :is("), css.indexOf("}", css.indexOf("[data-read-only-details] :is(")));
		for (const part of ["input", "textarea", '[data-slot="select-trigger"]', "[data-md]", "font-size: 0.875rem !important", "line-height: 1.25rem !important"]) expect(rule).toContain(part);
	});

	test("light Markdown renders no links or headings", () => {
		const out = renderToStaticMarkup(<Render.Markdown light text={"# Title\n\nOpen [the map](https://example.com) **now**."} />);
		expect(out).not.toContain("<a");
		expect(out).not.toContain('role="heading"');
		expect(out).toContain("the map");
		expect(out).toMatch(/<strong[^>]*>now<\/strong>/);
	});
	describe("the change approval's headline and details", () => {
		const base: ChangeStep = { kind: "run", screen: "Tasks", label: "Settle", effect: "write", targets: [{ id: "79", title: "Milk", details: true }], rowCount: 1 };
		const summary: PreviewSummary = {
			verb: "Settle",
			tone: "change",
			noun: "tasks",
			subjects: [{ title: "Milk", ref: "#79", context: [{ label: "Workflow", text: "Ready", will: "change" }, { label: "Area", text: "Groceries" }], details: [{ title: "Notes", rows: [{ label: "Note", value: "Two litres" }] }] }],
			changes: [{ field: "Workflow", kind: "set", from: "Ready", to: "Settled" }, { field: "Label", kind: "add", to: "Couldn't" }],
			scope: "Stays in Groceries.",
		};
		const ready = (extra: Partial<PreviewSummary> = {}): ChangeStep => ({ ...base, preview: { state: "ready", summary: { ...summary, ...extra }, unmatched: [] } });
		const text = (el: React.ReactElement) => renderToStaticMarkup(<TooltipProvider>{el}</TooltipProvider>).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

		test("a summary: the verb, the item with its number, its facts and what changes", () => {
			const out = text(<Change.StepSummary step={ready()} pluginName="OnTrack" />);
			for (const part of ["Settle", "Milk", "#79", "Ready", "Groceries", "Workflow", "Settled", "Couldn&#x27;t", "Stays in Groceries."]) expect(out).toContain(part);
		});

		test("several items: how many, each named", () => {
			const out = text(<Change.StepSummary step={ready({ subjects: [{ title: "Milk", ref: "#79" }, { title: "Bread", ref: "#80" }] })} pluginName="OnTrack" />);
			expect(out).toContain("2 tasks");
			for (const part of ["#79", "Milk", "#80", "Bread"]) expect(out).toContain(part);
		});

		test("without a summary: what ToolBelt resolved, the plugin's prose and the confirm question", () => {
			const step: ChangeStep = { ...base, kind: "fill", label: "Task", targets: [{ id: "79", title: "Milk", details: false }], fields: { values: [{ label: "Note", value: "Two litres" }] }, confirm: "Really?", preview: { state: "ready", text: "Sets **the note**.", unmatched: [] } };
			const out = text(<Change.StepSummary step={step} pluginName="OnTrack" />);
			for (const part of ["Change Note", "Milk", "Note", "Two litres", "OnTrack asks", "Really?", "OnTrack says", "the note"]) expect(out).toContain(part);
			expect(text(<Change.StepSummary step={{ ...base, preview: { state: "describing" } }} pluginName="OnTrack" />)).toContain("OnTrack is describing this change");
			const failed = text(<Change.StepSummary step={{ ...base, preview: { state: "unavailable", describe: "Settles a task", reason: "It changed" } }} pluginName="OnTrack" />);
			for (const part of ["OnTrack couldn’t describe this change", "Settles a task", "It changed"]) expect(failed).toContain(part);
		});

		test("a batch's step that waits for an earlier one to change its row says so; others don't", () => {
			const after = text(<Change.StepSummary step={{ ...base, label: "Start working on it", after: 1 }} pluginName="OnTrack" small />);
			expect(after).toContain("Start working on it");
			expect(after).toContain("Runs once step 1 has changed it. If it can’t run then, it and the steps after it don’t run; the steps before it stay done.");
			expect(text(<Change.StepSummary step={base} pluginName="OnTrack" small />)).not.toContain("Runs once step");
		});

		test("choices (agent.summary-choices): the question, the answer with what it does, and what it reaches, nested; in the summary and the details", () => {
			const deleting: ChangeStep = { ...base, label: "Delete task and subtasks", effect: "destructive" };
			const step: ChangeStep = {
				...deleting,
				preview: {
					state: "ready",
					unmatched: [],
					summary: {
						verb: "Delete 3 tasks",
						tone: "danger",
						subjects: [{ title: "Milk", ref: "#79", details: [{ rows: [{ label: "Workflow", value: "Inbox" }] }] }],
						changes: [],
						choices: [{ question: "#79 has 2 tasks under it. What happens to them?", answer: "Delete them too", description: "Both go with #79: 3 tasks in all.", tone: "danger", items: [{ title: "Find a store", ref: "#81" }, { title: "Pick a brand", ref: "#82", depth: 1 }], more: 4 }],
					},
				},
			};
			const html = renderToStaticMarkup(<TooltipProvider><Change.StepSummary step={step} pluginName="OnTrack" /></TooltipProvider>);
			const out = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
			for (const part of ["Delete 3 tasks", "#79", "Milk", "#79 has 2 tasks under it. What happens to them?", "Delete them too", "Both go with #79: 3 tasks in all.", "#81", "Find a store", "#82", "Pick a brand", "and 4 more"]) expect(out).toContain(part);
			// The one a level deeper is indented, and what goes is red.
			expect(html).toMatch(/padding-left:18px[^>]*>(?:<[^>]+>)*#82/);
			expect(html).toContain("text-red-700");
			const details = text(<Change.StepDetails step={step} pluginName="OnTrack" />);
			for (const part of ["which deletes these 7 items", "Picked in the dialog", "Delete them too", "Find a store"]) expect(details).toContain(part);
			// Keeping them: the same block, neither red nor a cross.
			const kept = renderToStaticMarkup(<TooltipProvider><Change.StepSummary step={{ ...step, preview: { ...step.preview!, state: "ready", unmatched: [], summary: { ...(step.preview as { summary: PreviewSummary }).summary, verb: "Delete", choices: [{ question: "#79 has 2 tasks under it. What happens to them?", answer: "Keep them", description: "Its 2 subtasks move to the top level.", items: [{ title: "Find a store", ref: "#81" }] }] } } }} pluginName="OnTrack" /></TooltipProvider>);
			const block = kept.slice(kept.indexOf('aria-label="#79 has'));
			expect(block).toContain("Keep them");
			expect(block).not.toContain("text-red-700");
			expect(block).not.toContain("lucide-x");
		});

		test("details: now and after, the item's facts and what ToolBelt checked", () => {
			const out = text(<Change.StepDetails step={ready()} pluginName="OnTrack" />);
			for (const part of ["Now", "After", "Ready", "Settled", "Notes", "Two litres", "The agent wants to press Settle on #79 Milk in OnTrack."]) expect(out).toContain(part);
		});

		test("details in a batch: headed by the step; a long value spans its row with the old one folded", () => {
			const out = text(<Change.StepDetails step={ready({ changes: [{ field: "Description", kind: "set", long: true, from: "Old words", to: "New words" }] })} pluginName="OnTrack" index={2} />);
			for (const part of ["2. Settle", "New description", "New words", "Old words"]) expect(out).toContain(part);
			// Only long values: no Now/After header row.
			expect(out).not.toContain(" After ");
		});

		test("details of new items and of several: a card for each, the same changes said once", () => {
			const created = text(<Change.StepDetails step={ready({ changes: [], subjects: [{ title: "Oat milk", new: true, details: [{ rows: [{ label: "Store", value: "Bakery" }] }] }] })} pluginName="OnTrack" />);
			for (const part of ["which adds this item", "Oat milk", "Store", "Bakery"]) expect(created).toContain(part);
			expect(created).not.toContain("The new item");
			// A step that only makes items: headed by what one is called, its description on the card and not as a change; labels as chips.
			const made: PreviewSummary = { ...summary, item: "task", changes: [{ field: "Description", kind: "set", long: true, to: "The words" }], subjects: [{ title: "Oat milk", new: true, details: [{ rows: [{ label: "Due", value: "None", muted: true }, { label: "Labels", value: "Project: ToolBelt", chips: [{ label: "Project", text: "ToolBelt" }] }, { label: "Description", value: "The words", long: true }] }] }] };
			const task = text(<Change.StepDetails step={{ ...base, preview: { state: "ready", text: "Adds **#7 Oat milk**.", summary: made, unmatched: [] } }} pluginName="OnTrack" />);
			for (const part of ["which adds this task", "None", "Project ToolBelt", "The words"]) expect(task).toContain(part);
			// A dialog's Save, in the words of what the agent did on the plugin's screen; its values aren't listed again.
			const saved = text(<Change.StepDetails step={{ ...base, label: "Save", targets: [], rowCount: 0, fields: { title: "New task", values: [{ label: "Name", value: "Oat milk" }] }, dialogDetails: true, preview: { state: "ready", summary: made, unmatched: [] } }} pluginName="OnTrack" client="Claude" onLook={() => {}} />);
			expect(saved).toContain("Claude filled in OnTrack’s New task form and wants to press Save");
			expect(saved).toContain("Look");
			expect(saved.indexOf("wants to press")).toBeLessThan(saved.indexOf("which adds this task"));
			// Nothing about a plain change to the plugin's data; a deletion says so.
			for (const part of ["Summary", "changes your data"]) expect(saved).not.toContain(part);
			expect(saved).not.toContain("Name");
			for (const part of ["What changes", "The new task", "New description", "OnTrack says", "#7", "Project: ToolBelt"]) expect(task).not.toContain(part);
			const many = text(<Change.StepDetails step={ready({ subjects: [{ title: "Milk", ref: "#79", details: [{ rows: [{ label: "Area", value: "Groceries" }] }] }, { title: "Bread", ref: "#80", details: [{ rows: [{ label: "Area", value: "Bakery" }] }] }] })} pluginName="OnTrack" />);
			for (const part of ["which changes these 2 tasks", "The same for each", "Unchanged", "Milk", "#79", "Bread", "#80", "Bakery"]) expect(many).toContain(part);
			expect(many).not.toContain("What changes");
			// A deletion: the item as it is under "which deletes", its number before its name, and no line about the effect.
			const gone = text(<Change.StepDetails step={{ ...ready({ tone: "danger", item: "task", changes: [], subjects: [{ title: "Milk", ref: "#79", details: [{ rows: [{ label: "Area", value: "Groceries" }] }] }] }), effect: "destructive" }} pluginName="OnTrack" />);
			for (const part of ["which deletes this task #79 Milk", "Groceries"]) expect(gone).toContain(part);
			expect(gone).not.toContain("can’t be undone");
			// Reaching outside the plugin is still said.
			expect(text(<Change.StepDetails step={{ ...base, effect: "external" }} pluginName="OnTrack" />)).toContain("It reaches outside OnTrack");
			// The headline too: the number, then the name.
			expect(text(<Change.StepHead step={ready()} pluginName="OnTrack" />)).toContain("#79 Milk");
			expect(gone).not.toContain("Unchanged");
			// Only additions add to the item; only removals take from it.
			const added = text(<Change.StepDetails step={ready({ item: "task", changes: [{ field: "Update", kind: "add", to: "Bought it", long: true }] })} pluginName="OnTrack" />);
			expect(added).toContain("which adds to this task");
			const taken = text(<Change.StepDetails step={ready({ item: "task", changes: [{ field: "Label", kind: "remove", to: "Personal" }] })} pluginName="OnTrack" />);
			expect(taken).toContain("which removes from this task");
			// A fill is named by its fields, and a row's own number leads its name without a summary too.
			const fill = <Change.StepDetails step={{ ...base, kind: "fill", label: "task", targets: [{ id: "79", title: "Milk", ref: "#79", details: true }], fields: { values: [{ label: "Labels", value: "Completion: Achieved" }] } }} pluginName="OnTrack" index={2} />;
			expect(text(fill)).toContain("2. Change Labels The agent wants to change Labels on #79 Milk in OnTrack.");
			expect(text(<Change.StepHead step={{ ...base, targets: [{ id: "79", title: "Milk", ref: "#79", details: true }] }} pluginName="OnTrack" />)).toContain("#79 Milk");
			// Which of a series a row is (its title cell's suffix) follows its name, as in its table: number, name, series.
			const series = { text: "Dec 2026", icon: "repeat", tooltip: "Monthly · occurrence 4" };
			const occurrence: ChangeStep = { ...base, targets: [{ id: "79", title: "Milk", ref: "#79", suffix: series, details: true }] };
			expect(text(<Change.StepHead step={occurrence} pluginName="OnTrack" />)).toContain("#79 Milk Dec 2026");
			expect(text(<Change.StepHead step={{ ...occurrence, preview: { state: "ready", summary, unmatched: [] } }} pluginName="OnTrack" />)).toContain("#79 Milk Dec 2026");
			const described = text(<Change.StepDetails step={{ ...occurrence, preview: { state: "ready", summary, unmatched: [] } }} pluginName="OnTrack" />);
			expect(described).toContain("on #79 Milk Dec 2026 in OnTrack");
			const pair: ChangeStep = { ...base, targets: [occurrence.targets[0]!, { id: "80", title: "Bread", ref: "#80", details: true }], rowCount: 2 };
			expect(text(<Change.StepSummary step={{ ...pair, preview: { state: "ready", summary: { ...summary, subjects: [{ title: "Milk", ref: "#79" }, { title: "Bread", ref: "#80" }] }, unmatched: [] } }} pluginName="OnTrack" />)).toMatch(/#79 Milk Dec 2026 .*#80 Bread/);
			// Nothing described: the sentence alone.
			const bare = text(<Change.StepDetails step={base} pluginName="OnTrack" />);
			expect(bare).not.toContain("which");
		});
	});
});
