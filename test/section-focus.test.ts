// Section focus (`ui.section-focus`): the view state, what a focused table shows, the event's
// check, and the SDK applying it for the person only.
import { expect, test } from "bun:test";
import { definePlugin } from "../src/sdk";
import { checkEvent, isRefused } from "../src/shared/actions";
import type { HostMessage, Node, PluginMessage, Row, Section, ViewDeclaration } from "../src/shared/protocol";
import { RESERVED_EVENTS } from "../src/shared/protocol";
import { CAPABILITIES } from "../src/shared/package";
import { focusSections } from "../src/shared/sections";
import { validateDeclarations, validateTree, validateViewState } from "../src/shared/validation";
import { applyView, cleanView, MAX_FOCUS, resolveView, viewChange, withoutFocus } from "../src/shared/views";

const sections: Section[] = [
	{ id: "inbox", label: "Inbox" },
	{ id: "progressing", label: "Progressing", sections: [{ id: "todo", label: "To do" }, { id: "working", label: "Working on" }, { id: "stalled", label: "Stalled", collapsed: true }] },
	{ id: "settled", label: "Settled", collapsed: true },
];
const row = (id: string, group: Row["group"]): Row => ({ id, cells: {}, group });
const rows = [row("1", "inbox"), row("2", "todo"), row("3", "todo"), row("4", "working"), row("5", "stalled"), row("6", "settled"), row("7", ["working", "Home"])];
const declared: ViewDeclaration = { search: true, arrange: { order: ["state"], grouped: ["state"] }, filters: { state: [] }, focus: { tasks: [], other: [] } };
const table = (focus?: string[]): Node => ({ type: "table", id: "tasks", columns: [{ key: "t", title: "Task" }], sections, rows, ...(focus ? { focus } : {}) });
const page = (focus?: string[]): Node => ({ type: "page", children: [table(focus)] });

test("the capability and the event are part of the contract", () => {
	expect(CAPABILITIES as readonly string[]).toContain("ui.section-focus");
	expect(RESERVED_EVENTS as readonly string[]).toContain("section-focus");
	validateViewState({ focus: { tasks: ["todo"] }, lastFocus: { tasks: ["todo"] } });
	validateDeclarations({ views: { "screen:a": declared }, actions: {}, forms: {} });
	validateTree({ ...table(["todo"]), lastFocus: ["todo"] });
	expect(() => validateViewState({ focus: { tasks: "todo" } })).toThrow();
});

test("cleanView keeps a focus only for declared tables, as section ids", () => {
	expect(cleanView(declared, { focus: { tasks: ["todo", "todo", "", "working"], nope: ["x"] }, lastFocus: { tasks: ["todo"] } })).toEqual({ focus: { tasks: ["todo", "working"] }, lastFocus: { tasks: ["todo"] } });
	// An empty focus says nothing for a table that starts unfocused; it does for one that starts focused.
	expect(cleanView(declared, { focus: { tasks: [] } })).toEqual({});
	expect(cleanView({ focus: { tasks: ["todo"] } }, { focus: { tasks: [] } })).toEqual({ focus: { tasks: [] } });
	expect(cleanView(declared, { focus: { tasks: [1, 2] } })).toEqual({});
	expect(cleanView(declared, { focus: { tasks: Array.from({ length: MAX_FOCUS + 1 }, (_, i) => `s${i}`) } })).toEqual({});
	expect(cleanView({ search: true }, { focus: { tasks: ["todo"] } })).toEqual({});
	expect(withoutFocus({ search: "x", focus: { tasks: ["todo"] }, lastFocus: { tasks: ["todo"] } })).toEqual({ search: "x" });
});

test("viewChange: entering remembers the focus, leaving keeps it as the last one", () => {
	const entered = viewChange(declared, { search: "x" }, "section-focus", { table: "tasks", sections: ["todo", "working", "todo"] });
	expect(entered).toEqual({ search: "x", focus: { tasks: ["todo", "working"], other: [] }, lastFocus: { tasks: ["todo", "working"] } });
	const left = viewChange(declared, entered!, "section-focus", { table: "tasks", sections: [] });
	expect(left).toEqual({ search: "x", focus: { tasks: [], other: [] }, lastFocus: { tasks: ["todo", "working"] } });
	// One focused table per surface.
	expect(viewChange(declared, entered!, "section-focus", { table: "other", sections: ["a"] })?.focus).toEqual({ tasks: [], other: ["a"] });
	// Not for an undeclared table, or a plugin that declares no focus.
	expect(viewChange(declared, {}, "section-focus", { table: "nope", sections: ["a"] })).toBeNull();
	expect(viewChange({ search: true }, {}, "section-focus", { table: "tasks", sections: ["a"] })).toBeNull();
});

test("regrouping ends a focus: the section ids mean something else", () => {
	const next = viewChange(declared, { focus: { tasks: ["todo"] }, lastFocus: { tasks: ["todo"] }, search: "x" }, "filter-arrange", { order: ["state"], grouped: [] });
	expect(next).toEqual({ search: "x", arrange: { order: ["state"], grouped: [] } });
	// A table that starts focused is told to drop it, or its default would come back.
	const starts: ViewDeclaration = { ...declared, focus: { tasks: ["todo"] } };
	expect(viewChange(starts, {}, "filter-arrange", { order: ["state"], grouped: [] })?.focus).toEqual({ tasks: [] });
});

test("applyView writes the focus into declared tables, only when asked to", () => {
	const view = resolveView(declared, { focus: { tasks: ["todo"] } }, "person");
	expect(view.focus).toEqual({ tasks: ["todo"], other: [] });
	const plain = applyView(page(), view, declared) as Extract<Node, { type: "page" }>;
	expect((plain.children[0] as { focus?: string[] }).focus).toBeUndefined();
	const filled = applyView(page(), view, declared, { last: { tasks: ["todo", "working"] } }) as Extract<Node, { type: "page" }>;
	expect(filled.children[0]).toMatchObject({ focus: ["todo"], lastFocus: ["todo", "working"] });
	// An unfocused declared table carries an empty focus: the host offers to focus on it.
	const idle = applyView(page(), resolveView(declared, {}, "person"), declared, {}) as Extract<Node, { type: "page" }>;
	expect((idle.children[0] as { focus?: string[]; lastFocus?: string[] }).focus).toEqual([]);
	expect((idle.children[0] as { lastFocus?: string[] }).lastFocus).toBeUndefined();
});

test("focusSections keeps the focused sections, their rows and their place in the tree", () => {
	const two = focusSections(sections, rows, ["working", "todo"]);
	expect(two.shown.map((s) => s.id)).toEqual(["todo", "working"]); // declared order
	expect(two.rows.map((r) => r.id)).toEqual(["2", "3", "4", "7"]);
	// The section around them stays in the tree without a header, so keys and paths don't change.
	expect(two.sections).toEqual([{ id: "progressing", label: "Progressing", collapsed: false, sections: [{ id: "todo", label: "To do" }, { id: "working", label: "Working on" }] }]);
	expect(two.bare).toEqual(["progressing"]);

	// A section brings everything nested in it; one inside another focused section adds nothing.
	const all = focusSections(sections, rows, ["progressing", "todo"]);
	expect(all.shown.map((s) => s.id)).toEqual(["progressing"]);
	expect(all.rows.map((r) => r.id)).toEqual(["2", "3", "4", "5", "7"]);
	// Its rows all sit in sub-sections: its own header would only repeat the focus.
	expect(all.bare).toEqual(["progressing"]);
	const direct = focusSections(sections, [...rows, row("8", "progressing")], ["progressing"]);
	expect(direct.bare).toEqual([]);

	// Focused sections start open; ids the table doesn't have are left out.
	const settled = focusSections(sections, rows, ["settled", "gone"]);
	expect(settled.sections).toEqual([{ id: "settled", label: "Settled", collapsed: false }]);
	expect(settled.rows.map((r) => r.id)).toEqual(["6"]);
	const gone = focusSections(sections, rows, ["gone"]);
	expect(gone).toEqual({ shown: [], sections: [], bare: [], rows: [] });
});

test("the host checks a focus against the table's declared sections", () => {
	const refused = (r: ReturnType<typeof checkEvent>) => (isRefused(r) ? r.refused : null);
	expect(refused(checkEvent(page([]), "section-focus", { table: "tasks", sections: ["todo", "working"] }, declared))).toBeNull();
	expect(refused(checkEvent(page(["todo"]), "section-focus", { table: "tasks", sections: [] }, declared))).toBeNull();
	expect(refused(checkEvent(page([]), "section-focus", { table: "tasks", sections: ["nope"] }, declared))).toContain("isn't in table");
	expect(refused(checkEvent(page([]), "section-focus", { table: "tasks", sections: "todo" }, declared))).toContain("section ids");
	// A table without a focus in its tree (an agent's instance, an older SDK) takes none.
	expect(refused(checkEvent(page(), "section-focus", { table: "tasks", sections: ["todo"] }, declared))).toContain("no section focus");
	expect(refused(checkEvent(page([]), "section-focus", { table: "tasks", sections: ["todo"] }, { search: true }))).toContain("no section focus");
});

function harness() {
	const out: PluginMessage[] = [];
	let push: (m: HostMessage) => void = () => {};
	const input: AsyncIterable<Uint8Array> = {
		async *[Symbol.asyncIterator]() {
			const queue: HostMessage[] = [];
			let wake: (() => void) | null = null;
			push = (m) => (queue.push(m), wake?.());
			while (true) {
				if (!queue.length) await new Promise<void>((r) => (wake = r));
				wake = null;
				yield new TextEncoder().encode(JSON.stringify(queue.shift()) + "\n");
			}
		},
	};
	const write = (line: string) => !["hello", "ready", "declarations"].includes(JSON.parse(line).type) && out.push(JSON.parse(line));
	return { out, input, write, send: (m: HostMessage) => push(m) };
}
const tick = () => Bun.sleep(10);
const lastTable = (out: PluginMessage[], instance: string) => {
	const render = out.filter((m) => m.type === "render" && m.instance === instance).at(-1) as Extract<PluginMessage, { type: "render" }>;
	return (render.tree as Extract<Node, { type: "page" }>).children[0] as Extract<Node, { type: "table" }>;
};

test("SDK: the person's focus is applied, saved through the host and kept from agents", async () => {
	const h = harness();
	const seen: string[] = [];
	const focuses: string[][] = [];
	definePlugin(
		{
			views: { "screen:a": declared },
			render: { "screen:a": (_ctx, view) => (view.instance === "person" && focuses.push(view.focus.tasks ?? []), page()) },
			onEvent: (_s, name) => void seen.push(name),
		},
		{ write: h.write, input: h.input },
	);
	await tick();
	h.send({ type: "hello", protocol: 3, capabilities: ["ui.core", "ui.section-focus"], plugin: { id: "t" }, host: { name: "test", version: "0" } });
	h.send({ type: "open", surface: "screen:a", instance: "person", view: { lastFocus: { tasks: ["settled"] } } });
	h.send({ type: "open", surface: "screen:a", instance: "agent:x", view: { focus: { tasks: ["todo"] } } as never });
	await tick();
	// The person's table offers a focus and names the last one; an agent's carries nothing.
	expect(lastTable(h.out, "person")).toMatchObject({ focus: [], lastFocus: ["settled"] });
	expect(lastTable(h.out, "agent:x").focus).toBeUndefined();
	expect(lastTable(h.out, "agent:x").rows.length).toBe(rows.length);

	h.send({ type: "event", id: "e1", origin: "person", surface: "screen:a", instance: "person", name: "section-focus", payload: { table: "tasks", sections: ["todo", "working"] } });
	await tick();
	expect(seen).toEqual([]); // the SDK's, like a filter
	expect(h.out.filter((m) => m.type === "view").at(-1)).toEqual({ type: "view", surface: "screen:a", instance: "person", view: { focus: { tasks: ["todo", "working"] }, lastFocus: { tasks: ["todo", "working"] } } });
	// The plugin keeps sending every row; it can read the focus from the view.
	expect(lastTable(h.out, "person")).toMatchObject({ focus: ["todo", "working"], lastFocus: ["todo", "working"] });
	expect(lastTable(h.out, "person").rows.length).toBe(rows.length);
	expect(focuses.at(-1)).toEqual(["todo", "working"]);

	// An agent can't set one: on its own instance or the person's, the event isn't the SDK's.
	h.send({ type: "event", id: "e2", origin: "agent", agent: "x", surface: "screen:a", instance: "agent:x", name: "section-focus", payload: { table: "tasks", sections: ["todo"] } });
	h.send({ type: "event", id: "e3", origin: "agent", agent: "x", surface: "screen:a", instance: "person", name: "section-focus", payload: { table: "tasks", sections: [] } });
	await tick();
	expect(seen).toEqual(["section-focus", "section-focus"]);
	expect(lastTable(h.out, "person").focus).toEqual(["todo", "working"]);
	expect(lastTable(h.out, "agent:x").focus).toBeUndefined();

	// Regrouping ends it.
	h.send({ type: "event", id: "e4", origin: "person", surface: "screen:a", instance: "person", name: "filter-arrange", payload: { order: ["state"], grouped: [] } });
	await tick();
	expect(lastTable(h.out, "person").focus).toEqual([]);
	expect(lastTable(h.out, "person").lastFocus).toBeUndefined();
});

test("SDK: a host without the capability gets no focus in its trees and can't set one", async () => {
	const h = harness();
	const seen: string[] = [];
	definePlugin({ views: { "screen:a": declared }, render: { "screen:a": () => page() }, onEvent: (_s, name) => void seen.push(name) }, { write: h.write, input: h.input });
	await tick();
	h.send({ type: "hello", protocol: 3, capabilities: ["ui.core"], plugin: { id: "t" }, host: { name: "test", version: "0" } });
	h.send({ type: "open", surface: "screen:a", instance: "person", view: { focus: { tasks: ["todo"] } } });
	await tick();
	expect(lastTable(h.out, "person").focus).toBeUndefined();
	h.send({ type: "event", id: "e1", origin: "person", surface: "screen:a", instance: "person", name: "section-focus", payload: { table: "tasks", sections: ["todo"] } });
	await tick();
	expect(seen).toEqual(["section-focus"]);
});
