// An approval's View details (docs/agent-interface.md, Approvals): what each target's details drawer
// and a dialog showed when the agent asked, kept for the life of the approval (pane, else details,
// else the cells; capped and marked cut), fetched only while it's pending, a longer wait while the
// person inspects (at most `inspectMs`), the destructive re-check of what the person looked at, and
// the renderer's read-only mode that draws it (no events, no editable controls, no actions).
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { capped, detailsDigest, findTarget, keepDetails, rowName, withOccurrences, DETAILS_VALUES } from "../src/bun/agent/act";
import { shownForAgents } from "../src/bun/agent/core";
import { summaryLines } from "../src/shared/summary";
import type { ApprovalDetails } from "../src/shared/agents";
import type { Node, Row } from "../src/shared/protocol";
import { withoutActions } from "../src/ui/renderer/read-only";
import { createWorld, until, type World } from "./agent-scenarios/harness";

const NOW = Date.UTC(2026, 10, 29, 12);

const table = (rows: Row[]): Node => ({
	type: "page",
	children: [{ type: "table", id: "tasks", columns: [{ key: "title", title: "Task" }, { key: "owner", title: "Owner" }, { key: "due", title: "Due" }], actions: [{ id: "done", label: "Done" }], rows }],
	dialog: { id: "new", title: "New task", children: [{ type: "form", id: "draft", fields: [{ type: "text", id: "title", label: "Title", value: "Plan" }] }], actions: [{ id: "save", label: "Save", primary: true }] },
});

describe("which of a series a row is, in what agents are told", () => {
	const rent = { id: "1", title: "Pay rent", ref: "#1", suffix: { text: "Oct 2026", icon: "repeat" }, details: true };
	const milk = { id: "12", title: "Milk", ref: "#12", details: true };

	test("a row's name: its number, its title and its occurrence", () => {
		expect(rowName(rent)).toBe("#1 Pay rent (Oct 2026)");
		expect(rowName(milk)).toBe("#12 Milk");
		expect(rowName({ id: "7", title: "" })).toBe("7");
	});

	test("a plugin's words get the occurrence after the row's number and title, once", () => {
		const rows = [rent, milk];
		expect(withOccurrences("Reopens **#1 Pay rent**: it moves", rows)).toBe("Reopens **#1 Pay rent (Oct 2026)**: it moves");
		expect(withOccurrences("Settled #1", rows)).toBe("Settled #1 (Oct 2026)");
		expect(withOccurrences("Relates **#1 Pay rent** to **#12 Milk**", rows)).toBe("Relates **#1 Pay rent (Oct 2026)** to **#12 Milk**");
		// #10 and #12 aren't #1; text that already says which one is left as it is.
		expect(withOccurrences("#12, #10 and #1.", rows)).toBe("#12, #10 and #1 (Oct 2026).");
		expect(withOccurrences("#1 Pay rent (Oct 2026) and #1 · Oct 2026", rows)).toBe("#1 Pay rent (Oct 2026) and #1 · Oct 2026");
	});

	test("what the person was shown, as the agent is told it", () => {
		const summary = { verb: "Reopen", subjects: [{ title: "Pay rent", ref: "#1" }, { title: "Milk", ref: "#12" }], changes: [{ field: "Part of", kind: "set" as const, to: "#1 Pay rent" }], scope: "#1 stays in its series." };
		const told = shownForAgents({ text: "Reopens **#1 Pay rent** and **#12 Milk**.", summary, rows: [rent, milk] });
		expect(told.text).toBe("Reopens **#1 Pay rent (Oct 2026)** and **#12 Milk**.");
		expect(summaryLines(told.summary!)).toEqual(["Reopen: 2 items (#1 Pay rent (Oct 2026); #12 Milk)", "Part of → #1 Pay rent (Oct 2026)", "#1 (Oct 2026) stays in its series."]);
		// No row of a series: as it was.
		const plain = { text: "Settles **#12 Milk**.", rows: [milk] };
		expect(shownForAgents(plain)).toBe(plain);
	});
});

describe("what an approval keeps for View details", () => {
	const tree = table([
		{ id: "p", cells: { title: "With a pane", owner: "Ann" }, pane: [{ type: "form", id: "f", appearance: "inline", fields: [{ type: "text", id: "note", label: "Note", value: "hi" }] }], actions: ["done"] },
		{ id: "d", cells: { title: "With details" }, details: [{ label: "Where", value: "Desk" }], stats: [{ label: "CPU", value: "3%", spark: [1, 2] }] },
		{ id: "c", cells: { title: { text: "Only cells", sub: "second line" }, owner: "Bo", due: { text: "", at: NOW + 7_200_000 } }, children: [{ id: "c1", cells: { title: "Nested" } }] },
	]);

	test("a target goes by its row's words alone, its number apart: never its sub line, which changes by itself", () => {
		const numbered = table([{ id: "117", cells: { title: { text: "Flowers", prefix: { text: "#117" }, sub: "Settled today, 2:05 PM" } } }]);
		expect(keepDetails(numbered, [{ id: "117", title: "[#117] Flowers — Settled today, 2:05 PM" }], NOW).targets).toEqual([{ id: "117", title: "Flowers", ref: "#117", details: true }]);
		// The pill after its title says which of a series it is.
		const occurrence = table([{ id: "118", cells: { title: { text: "Rent", prefix: { text: "#118" }, suffix: { text: "Dec 2026", icon: "repeat", tooltip: "Monthly · occurrence 4" } } } }]);
		expect(keepDetails(occurrence, [{ id: "118", title: "Rent" }], NOW).targets).toEqual([{ id: "118", title: "Rent", ref: "#118", suffix: { text: "Dec 2026", icon: "repeat", tooltip: "Monthly · occurrence 4" }, details: true }]);
	});

	test("a row's pane, else its details and stats, else its cells under their column titles", () => {
		const kept = keepDetails(tree, [{ id: "p", title: "With a pane" }, { id: "d", title: "With details" }, { id: "c", title: "" }, { id: "c1", title: "Nested" }, { id: "gone", title: "Gone" }], NOW);
		expect(kept.targets).toEqual([
			{ id: "p", title: "With a pane", details: true },
			{ id: "d", title: "With details", details: true },
			{ id: "c", title: "Only cells", details: true },
			{ id: "c1", title: "Nested", details: true },
			{ id: "gone", title: "Gone", details: false },
		]);
		const row = (id: string) => (kept.rows.get(id)!.details as Extract<ApprovalDetails, { kind: "row" }>).row;
		// The pane as the drawer shows it, the cells for its header; no actions or children.
		expect(row("p")).toEqual({ id: "p", cells: { title: "With a pane", owner: "Ann" }, pane: [{ type: "form", id: "f", appearance: "inline", fields: [{ type: "text", id: "note", label: "Note", value: "hi" }] }] });
		expect(row("d")).toEqual({ id: "d", cells: { title: "With details" }, details: [{ label: "Where", value: "Desk" }], stats: [{ label: "CPU", value: "3%", spark: [1, 2] }] });
		expect(row("c").details).toEqual([
			{ label: "Task", value: "Only cells — second line" },
			{ label: "Owner", value: "Bo" },
			{ label: "Due", value: expect.stringContaining("in 2h") },
		]);
		expect(row("c").children).toBeUndefined();
		expect(kept.rows.has("gone")).toBe(false);
		expect(kept.dialog).toBeUndefined();
		for (const k of kept.rows.values()) expect(k.details.cut).toBe(false);
	});

	test("a dialog's content for its main action; a list item's title and time", () => {
		const kept = keepDetails(tree, [], NOW, { dialog: "new" });
		expect(kept.dialog).toMatchObject({ kind: "dialog", cut: false, dialog: { id: "new", title: "New task", children: [{ type: "form", id: "draft" }] } });
		expect(keepDetails(tree, [], NOW, { dialog: "other" }).dialog).toBeUndefined();
		const list: Node = { type: "list", id: "l", items: [{ id: "i1", title: "Item", subtitle: "Sub", metaAt: NOW - 60_000 }] };
		const item = keepDetails(list, [{ id: "i1", title: "Item" }], NOW).rows.get("i1")!.details as Extract<ApprovalDetails, { kind: "row" }>;
		expect(item.row.details).toEqual([{ label: "Title", value: "Item — Sub" }, { label: "When", value: expect.stringContaining("1m ago") }]);
	});

	test("each target is capped at the complexity budget, and a cut one says so", () => {
		const entries = Array.from({ length: DETAILS_VALUES }, (_, i) => ({ id: `e${i}`, at: NOW, text: `entry ${i}` }));
		const big = table([{ id: "b", cells: { title: "Busy" }, pane: [{ type: "timeline", id: "t", entries }, { type: "text", text: "x".repeat(200_000) }] }]);
		const kept = keepDetails(big, [{ id: "b", title: "Busy" }], NOW).rows.get("b")!;
		expect(kept.details.cut).toBe(true);
		const pane = (kept.details as Extract<ApprovalDetails, { kind: "row" }>).row.pane!;
		const timeline = pane[0] as Extract<Node, { type: "timeline" }>;
		expect(timeline.entries.length).toBeGreaterThan(0);
		expect(timeline.entries.length).toBeLessThan(entries.length);
		// Nodes keep their shape: a list that ran out of budget is empty, not missing.
		expect(JSON.stringify(pane).length).toBeLessThan(JSON.stringify(entries).length);
		expect(capped({ a: [1, 2, 3] }, 3)).toEqual({ value: { a: [1] }, cut: true });
		expect(capped("y".repeat(100_001)).cut).toBe(true);
		expect(capped({ a: [1, 2] }, 10)).toEqual({ value: { a: [1, 2] }, cut: false });
	});

	test("the digest follows what the drawer shows, not live figures or actions", () => {
		const digest = (row: Row) => detailsDigest(findTarget(table([row]), row.id));
		const base: Row = { id: "d", cells: { title: "T" }, details: [{ label: "Where", value: "Desk" }], stats: [{ label: "CPU", value: "3%" }] };
		expect(digest(base)).toBe(digest({ ...base, stats: [{ label: "CPU", value: "90%" }], actions: ["done"] }));
		expect(digest(base)).not.toBe(digest({ ...base, details: [{ label: "Where", value: "Garage" }] }));
		const cells: Row = { id: "c", cells: { title: { text: "T", spark: [1, 2] } } };
		expect(digest(cells)).toBe(digest({ ...cells, cells: { title: { text: "T", spark: [5, 9] } } }));
		expect(digest(cells)).not.toBe(digest({ ...cells, cells: { title: "U" } }));
		expect(detailsDigest(null)).toBe("");
	});
});

describe("the core keeps details while it asks", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ acting: true });
	});
	afterAll(async () => {
		await world.stop();
	});
	const asked = () => until(() => world.agents.core.state().approvals.find((a) => a.change), 4000, "the approval");

	test("a target's drawer and a dialog's content, only while the approval is pending; the state carries no subtrees", async () => {
		const core = world.agents.core;
		const s = core.openSession("looking-agent", "interactive");
		const pending = core.call(s, "run_action", { plugin: "errands", action: "remove", row: "e4" });
		const a = await asked();
		expect(a.change!.steps[0]!.targets).toEqual([{ id: "e4", title: "Order birthday cake", details: true, ...(a.change!.steps[0]!.preview?.state === "ready" ? { marks: 1 } : {}) }]);
		expect(a.change!.steps[0]!.dialogDetails).toBeUndefined();
		expect(JSON.stringify(core.state())).not.toContain('"pane"');
		const details = world.agents.handle({ operation: "approvalDetails", id: a.id, target: "e4" }) as ApprovalDetails;
		expect(details).toMatchObject({ kind: "row", cut: false, row: { id: "e4", cells: { title: "Order birthday cake" }, pane: [{ type: "form", id: "details" }] } });
		expect(world.agents.handle({ operation: "approvalDetails", id: a.id, target: "e1" })).toBeNull();
		expect(world.agents.handle({ operation: "approvalDetails", id: a.id })).toBeNull();
		expect(world.agents.handle({ operation: "approvalDetails", id: "nope", target: "e4" })).toBeNull();
		world.agents.handle({ operation: "answer", id: a.id, allow: false });
		expect((await pending).text).toContain("didn't allow");
		expect(world.agents.handle({ operation: "approvalDetails", id: a.id, target: "e4" })).toBeNull();

		// A dialog's Save keeps the dialog.
		await core.call(s, "run_action", { plugin: "errands", action: "new-errand" });
		await core.call(s, "fill_form", { plugin: "errands", form: "draft", values: { title: "Buy stamps" } });
		const save = core.call(s, "run_action", { plugin: "errands", action: "add" });
		const d = await asked();
		expect(d.change!.steps[0]!.dialogDetails).toBe(true);
		const dialog = world.agents.handle({ operation: "approvalDetails", id: d.id }) as Extract<ApprovalDetails, { kind: "dialog" }>;
		expect(dialog).toMatchObject({ kind: "dialog", cut: false, dialog: { id: "new-errand", title: "New errand" } });
		expect(dialog.dialog.children[0]).toMatchObject({ type: "form", id: "draft", fields: expect.arrayContaining([expect.objectContaining({ id: "title", value: "Buy stamps" })]) });
		world.agents.handle({ operation: "answer", id: d.id, allow: false });
		await save;
		core.closeSession(s);
	});

	test("after Allow, a destructive action refuses when a target's details changed; a write doesn't compare them", async () => {
		const core = world.agents.core;
		const s = core.openSession("careful-agent", "interactive");
		const note = (row: string, value: string) => world.person({ event: { screen: "errands/list", name: "field", payload: { form: "details", field: "note", value, rowId: row } } });
		const removing = core.call(s, "run_action", { plugin: "errands", action: "remove", row: "e2" });
		const a = await asked();
		await note("e2", "it's at the counter");
		await Bun.sleep(100);
		world.agents.handle({ operation: "answer", id: a.id, allow: true, scope: "once" });
		const refused = await removing;
		expect(refused).toMatchObject({ isError: true, kind: "refused" });
		expect(refused.text).toContain('"Pick up dry cleaning" changed since the person looked; nothing was done.');
		expect((await world.state()).removed).toEqual([]);
		expect(world.audit().filter((e) => e.operation === "run_action").at(-1)).toMatchObject({ action: "remove", approval: "changed", detail: "details changed after approval", outcome: "denied" });

		// Mark done is a write: a drawer that changed meanwhile doesn't refuse it.
		const marking = core.call(s, "run_action", { plugin: "errands", action: "done", row: "e1" });
		const b = await asked();
		await note("e1", "the 60 W ones");
		await Bun.sleep(100);
		world.agents.handle({ operation: "answer", id: b.id, allow: true, scope: "once" });
		const done = await marking;
		expect(done.isError).toBeUndefined();
		expect(done.text).toContain('Done: ran "Mark done"');
		core.closeSession(s);
	});
});

describe("inspecting details waits longer, up to a limit", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ acting: true }, { approvalMs: 400, inspectMs: 1200 });
	});
	afterAll(async () => {
		await world.stop();
	});

	test("each signal moves the end to approvalMs from then, never past inspectMs after asking; stopping keeps what's left", async () => {
		const core = world.agents.core;
		const s = core.openSession("patient-agent", "interactive");
		const started = Date.now();
		const pending = core.call(s, "run_action", { plugin: "errands", action: "remove", row: "e4" });
		const a = await until(() => core.state().approvals.find((x) => x.change), 4000, "the approval");
		expect(a.expires - a.at).toBe(400);
		// Inspecting past the first end: still waiting, with a later end.
		const ends: number[] = [];
		while (Date.now() - a.at < 1500) {
			const state = world.agents.handle({ operation: "inspecting", id: a.id }) as ReturnType<typeof core.state>;
			const now = state.approvals.find((x) => x.id === a.id);
			if (!now) break;
			ends.push(now.expires);
			await Bun.sleep(100);
		}
		const result = await pending;
		const waited = Date.now() - started;
		expect(result.text).toContain("didn't answer");
		expect(Math.max(...ends)).toBe(a.at + 1200);
		expect(ends.every((e, i) => i === 0 || e >= ends[i - 1]!)).toBe(true);
		expect(waited).toBeGreaterThanOrEqual(1150);
		expect(waited).toBeLessThan(2500);
		expect(world.audit().filter((e) => e.operation === "change_approval").at(-1)).toMatchObject({ approval: "timed out" });

		// Signals for a view question, or one that's gone, change nothing.
		expect(() => world.agents.handle({ operation: "inspecting", id: a.id })).not.toThrow();
		core.closeSession(s);
	});
});

// The renderer in read-only mode, server-rendered: it needs a few browser globals to load.
describe("the renderer's read-only mode", () => {
	const g = globalThis as Record<string, unknown>;
	const added: string[] = [];
	const stub = (name: string, value: unknown) => {
		if (g[name] === undefined) (g[name] = value), added.push(name);
	};
	let ReadOnlyDetails: typeof import("../src/ui/renderer/Render").ReadOnlyDetails;
	let Render: typeof import("../src/ui/renderer/Render").Render;
	beforeAll(async () => {
		const el = () => ({ appendChild() {}, setAttribute() {}, style: {}, dataset: {}, styleSheet: null, childNodes: [] });
		stub("location", new URL("http://localhost/"));
		stub("window", globalThis);
		stub("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
		stub("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
		stub("document", { documentElement: { dataset: {}, style: {} }, head: el(), body: el(), createElement: el, createTextNode: () => ({}), getElementsByTagName: () => [el()], addEventListener() {}, removeEventListener() {}, querySelector: () => null });
		stub("navigator", { userAgent: "" });
		stub("addEventListener", () => {});
		// The renderer's store imports Electrobun's view API, which comes from the Hutch devkit, not
		// node_modules (CI's test job has no devkit). The browser path never uses it.
		mock.module("electrobun/view", () => ({ Electroview: class { static defineRPC = () => ({}) } }));
		({ ReadOnlyDetails, Render } = await import("../src/ui/renderer/Render"));
	});
	afterAll(() => {
		for (const name of added) delete g[name];
	});

	const pane: Node[] = [
		{ type: "form", id: "f", appearance: "inline", fields: [{ type: "text", id: "title", label: "", value: "Ship it", heading: true }, { type: "text", id: "note", label: "Note", value: "by Friday" }, { type: "text", id: "pin", label: "PIN", value: "4321", sensitive: true }, { type: "textarea", id: "body", label: "Body", value: "**bold** text", markdown: true }, { type: "select", id: "status", label: "Status", value: "todo", options: [{ value: "todo", label: "To do" }] }] },
		{ type: "card", id: "more", title: "More", collapsible: true, actions: [{ id: "archive", label: "Archive" }], children: [{ type: "text", text: "inside" }] },
		{ type: "timeline", id: "log", edit: { id: "edit", label: "Edit" }, actions: [{ id: "delete-entry", label: "Delete entry", tone: "destructive" }], entries: [{ id: "x", at: NOW, text: "first" }] },
		{ type: "composer", id: "reply", action: { id: "reply", label: "Reply" } },
		{ type: "list", id: "links", open: { id: "open-link", label: "Open" }, items: [{ id: "l1", title: "Spec", actions: [{ id: "unlink", label: "Unlink" }] }] },
		{ type: "segmented", id: "mode", value: "a", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
	];
	const html = (details: ApprovalDetails) => renderToStaticMarkup(<ReadOnlyDetails details={details} surface="approval:test" />);

	test("a card without a title or buttons draws no header (no stray 0 from an empty button list)", () => {
		const out = renderToStaticMarkup(<Render node={{ type: "card", id: "problem", tone: "warning", actions: [], children: [{ type: "text", text: "Agents can't reach ToolBelt yet." }] }} emit={() => {}} />);
		expect(out).toContain("reach ToolBelt");
		expect(out).not.toMatch(/>0</);
		expect(out).not.toContain('data-slot="card-header"');
		// A `//` comment written between JSX tags renders as text.
		expect(out).not.toContain("//");
	});

	test("withoutActions takes out every action, drag, open, edit and composer", () => {
		const t = withoutActions({ type: "table", id: "t", columns: [], reorder: true, enter: "done", bulkActions: [{ id: "x", label: "X" }], actions: [{ id: "y", label: "Y", menu: [{ id: "z", label: "Z" }] }], rows: [{ id: "r", cells: {}, actions: ["y"], details: [{ label: "L", value: "V", actions: [{ id: "peek", label: "Peek" }] }] }] });
		expect(t as unknown).toEqual({ type: "table", id: "t", columns: [], rows: [{ id: "r", cells: {}, details: [{ label: "L", value: "V" }] }] });
		expect(withoutActions(pane)).toHaveLength(pane.length - 1);
		const text = JSON.stringify(withoutActions(pane));
		for (const gone of ["archive", "delete-entry", '"edit"', "reply", "open-link", "unlink"]) expect(text).not.toContain(gone);
		// A collapsible card keeps its own `open`.
		expect(withoutActions({ type: "card", open: true, children: [] })).toEqual({ type: "card", open: true, children: [] });
	});

	test("a pane: values shown, every control disabled, sensitive values masked, Markdown formatted, no actions or composer", () => {
		const out = html({ kind: "row", cut: false, row: { id: "r", cells: { title: "Ship it" }, pane } });
		expect(out).toContain("Ship it");
		expect(out).toContain("by Friday");
		expect(out).toMatch(/<strong[^>]*>bold<\/strong>/);
		// A sensitive value stays a password field, as on the person's screen.
		expect(out).toMatch(/<input type="password"[^>]*id="f-pin"/);
		// Forms and page controls sit in disabled fieldsets: nothing in them takes input or focus.
		expect(out).toContain('<fieldset disabled="" data-read-only="true" class="contents">');
		const inputs = out.match(/<(input|textarea|select)\b[^>]*>/g) ?? [];
		expect(inputs.length).toBeGreaterThan(0);
		for (const input of inputs) expect(out.slice(out.lastIndexOf("<fieldset", out.indexOf(input)), out.indexOf(input))).toContain("disabled");
		expect(out).not.toContain('role="button"');
		for (const label of ["Archive", "Delete entry", "Edit", "Reply", "Unlink", "Open"]) expect(out).not.toContain(`aria-label="${label}"`);
		expect(out).not.toContain("Write a");
		// Collapsing a card is presentation: its button stays.
		expect(out).toContain("More");
		expect(out).toContain("aria-expanded");
	});

	test("an addOnly tags field is an action: it goes, with a form it leaves empty", () => {
		const related: Node = { type: "form", id: "task-related", appearance: "inline", fields: [{ type: "tags", id: "related", label: "", value: [], keys: [{ key: "blocks", label: "Blocks" }], addOnly: true, add: { label: "Add relationship", primary: true } }] };
		const labels: Node = { type: "form", id: "task", appearance: "inline", fields: [{ type: "tags", id: "add", label: "", value: [], keys: [{ key: "k", label: "K" }], addOnly: true }, { type: "text", id: "name", label: "Name", value: "Milk" }] };
		const kept = withoutActions([related, labels]) as Node[];
		expect(kept).toEqual([{ type: "form", id: "task", appearance: "inline", fields: [{ type: "text", id: "name", label: "Name", value: "Milk" }] }]);
		expect(html({ kind: "row", cut: false, row: { id: "r", cells: { title: "Milk" }, pane: [related] } })).not.toContain("Add relationship");
	});

	test("every field draws its value alone: nothing opens, adds, removes, clears or drags", () => {
		const fields: Node = {
			type: "form",
			id: "task",
			appearance: "inline",
			fields: [
				{ type: "select", id: "state", label: "Workflow", value: "todo", options: [{ value: "todo", label: "To do" }, { value: "done", label: "Done" }] },
				{ type: "tags", id: "labels", label: "Labels", value: [{ key: "area", value: "Home" }, { key: "urgent" }], keys: [{ key: "area", label: "Area", values: ["Home", "Work"] }, { key: "urgent", label: "Urgent", flag: true }, { key: "other", label: "Other" }] },
				{ type: "tags", id: "none", label: "None set", value: [], keys: [{ key: "area", label: "Area" }] },
				{ type: "options", id: "steps", label: "Steps", value: [{ text: "One", color: "red" }, { text: "Two" }], reorder: true, colors: true },
				{ type: "datetime", id: "due", label: "Due", value: "2026-12-24" },
				{ type: "duration", id: "estimate", label: "Estimate", value: 90, presets: [{ value: 30 }], none: "None" },
				{ type: "recurrence", id: "repeat", label: "Repeats", value: { freq: "weekly", interval: 1, byDay: [{ day: "mo" }] }, none: "Doesn't repeat" },
			],
		};
		const out = html({ kind: "row", cut: false, row: { id: "r", cells: { title: "Milk" }, pane: [fields] } });
		// Values show (a select's text is Radix's, drawn on the client).
		for (const value of ["Area: Home", "Urgent", 'value="One"', 'value="Two"', "Dec 24", "Every Monday"]) expect(out).toContain(value);
		// The select is Radix-disabled too (it opens on pointerdown, which a disabled fieldset doesn't stop).
		expect(out).toMatch(/<button[^>]*role="combobox"[^>]*data-disabled=""[^>]*data-slot="select-trigger"|<button[^>]*data-slot="select-trigger"[^>]*data-disabled=""/);
		// No affordance to change anything.
		for (const label of ["Change Area", "Remove Area", "Remove Urgent", "Remove One", "Add to Steps", "Clear Due", "Clear Repeats", "Estimate: choose"]) expect(out).not.toContain(`aria-label="${label}"`);
		expect(out).not.toContain(">Add<");
		expect(out).not.toContain("Drag to move");
		expect(out).not.toContain('placeholder="Add…"');
		// A tags field with nothing set says so; duration parts take no focus.
		expect(out).toContain(">None<");
		expect(out).not.toMatch(/role="spinbutton"[^>]*tabindex|tabindex="0"[^>]*role="spinbutton"/);
	});

	test("a page's choice control is Radix-disabled and draws no chevron", () => {
		const choice: Node = { type: "choice", id: "group", label: "Group", value: "a", options: [{ value: "a", label: "Area" }] };
		const out = html({ kind: "dialog", cut: false, dialog: { id: "d", title: "D", children: [choice] } });
		expect(out).toContain("Group");
		expect(out).toContain('data-disabled=""');
		expect(out).not.toContain("lucide-chevron-down");
	});

	test("details and a dialog render read-only, with no action buttons", () => {
		const details = html({ kind: "row", cut: false, row: { id: "d", cells: { title: "Row title" }, details: [{ label: "Where", value: "Desk", actions: [{ id: "peek", label: "Peek", icon: "eye" }] }] } });
		expect(details).toContain("Row title");
		expect(details).toContain("Desk");
		expect(details).not.toContain('aria-label="Peek"');
		const dialog = html({ kind: "dialog", cut: false, dialog: { id: "new", title: "New task", children: [{ type: "form", id: "draft", fields: [{ type: "text", id: "title", label: "Title", value: "Plan" }, { type: "switch", id: "urgent", label: "Urgent", value: true }] }], actions: [{ id: "save", label: "Save", primary: true }] } });
		expect(dialog).toContain('value="Plan"');
		expect(dialog).toContain("<fieldset disabled");
		expect(dialog).not.toContain(">Save<");
	});
});
