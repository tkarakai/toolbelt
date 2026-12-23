// A page's own sidebar (capability `ui.page-sidebar`, docs/plugins.md, "A page sidebar"): what
// validation takes, the selection as view state, how the host checks its events, what declared mode
// checks, the SDK's fake host helpers, and what agents read and do with it (the notebooks fixture,
// test/fixtures/page-sidebar).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { declarationProblem, declarePlugin, renderProblem, selectedOf, type Node, type PageSidebar, type PluginDefinition, type View } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { checkEvent, offerings, payloadFor } from "../src/shared/actions";
import { CAPABILITIES } from "../src/shared/package";
import { MAX_SIDEBAR_ITEMS, PERSON, RESERVED_EVENTS, type Declarations } from "../src/shared/protocol";
import { validateTree } from "../src/shared/validation";
import { applyView, cleanView, resolveView, viewChange } from "../src/shared/views";
import { treeText } from "../src/bun/agent/serialize";
import { createWorld, type World } from "./agent-scenarios/harness";

const sidebar = (extra: Partial<PageSidebar> = {}): PageSidebar => ({
	id: "books",
	title: "Notebooks",
	items: [
		{ id: "garden", title: "Garden journal", icon: "sprout", hue: "green", count: 3 },
		{ id: "recipes", title: "Recipes", count: 2, actions: ["duplicate"] },
		{ id: "travel", title: "Travel plans", count: 0, dot: "warning" },
	],
	actions: [
		{ id: "duplicate", label: "Duplicate" },
		{ id: "delete", label: "Delete notebook", tone: "destructive", confirm: "Delete it?" },
	],
	add: { id: "new-book", label: "New notebook" },
	reorder: true,
	...extra,
});
const page = (sb: PageSidebar = sidebar()): Node => ({ type: "page", sidebar: sb, children: [{ type: "text", text: "notes" }] });

describe("validation", () => {
	test("is a capability and a reserved pair of events", () => {
		expect(CAPABILITIES).toContain("ui.page-sidebar");
		expect(RESERVED_EVENTS).toContain("sidebar-select");
		expect(RESERVED_EVENTS).toContain("sidebar-reorder");
	});

	test("takes a sidebar, and refuses repeated ids, a selection that isn't an item and too many items", () => {
		expect(() => validateTree(page())).not.toThrow();
		expect(() => validateTree(page(sidebar({ selected: "recipes", items: [...sidebar().items.slice(0, 2), { id: "x", title: "X", count: "four" }] })))).not.toThrow();
		expect(() => validateTree(page(sidebar({ items: [{ id: "a", title: "A" }, { id: "a", title: "B" }] })))).toThrow();
		expect(() => validateTree(page(sidebar({ selected: "nope" })))).toThrow();
		expect(() => validateTree(page(sidebar({ items: Array.from({ length: MAX_SIDEBAR_ITEMS + 1 }, (_, i) => ({ id: `b${i}`, title: `B ${i}` })) })))).toThrow();
		expect(() => validateTree(page(sidebar({ items: [{ id: "a", title: "A", hue: "plaid" as never }] })))).toThrow();
		expect(() => validateTree(page(sidebar({ items: [] })))).not.toThrow();
	});
});

describe("the selection is view state", () => {
	const declared = { sidebar: { books: null } };
	test("the SDK applies sidebar-select and fills selected, falling back to the first item", () => {
		const state = viewChange(declared, {}, "sidebar-select", { sidebar: "books", item: "recipes" });
		expect(state).toEqual({ sidebar: { books: "recipes" } });
		const view = resolveView(declared, state!, PERSON);
		expect(view.sidebar).toEqual({ books: "recipes" });
		expect((applyView(page(), view, declared) as { sidebar: PageSidebar }).sidebar.selected).toBe("recipes");
		// Unset or stale: the first item.
		expect((applyView(page(), resolveView(declared, {}, PERSON), declared) as { sidebar: PageSidebar }).sidebar.selected).toBe("garden");
		expect((applyView(page(), resolveView(declared, { sidebar: { books: "gone" } }, PERSON), declared) as { sidebar: PageSidebar }).sidebar.selected).toBe("garden");
		// An undeclared sidebar's selection is the plugin's own.
		expect(viewChange({}, {}, "sidebar-select", { sidebar: "books", item: "recipes" })).toBeNull();
		expect(cleanView(declared, { sidebar: { books: "recipes", other: "x" } })).toEqual({ sidebar: { books: "recipes" } });
		expect(selectedOf(sidebar().items, null)?.id).toBe("garden");
	});
	test("a declared start item is the default", () => {
		expect(resolveView({ sidebar: { books: "travel" } }, {}, PERSON).sidebar).toEqual({ books: "travel" });
	});
});

describe("the host's check", () => {
	test("selects and reorders items that are there, only when the sidebar reorders", () => {
		const tree = page();
		expect(checkEvent(tree, "sidebar-select", payloadFor({ kind: "sidebar-select", sidebar: "books", item: "travel" }))).not.toHaveProperty("refused");
		expect(checkEvent(tree, "sidebar-select", { sidebar: "books", item: "gone" })).toHaveProperty("refused");
		expect(checkEvent(tree, "sidebar-reorder", payloadFor({ kind: "sidebar-reorder", sidebar: "books", item: "travel", before: "garden" }))).not.toHaveProperty("refused");
		expect(checkEvent(tree, "sidebar-reorder", { sidebar: "books", item: "travel", before: null })).not.toHaveProperty("refused");
		expect(checkEvent(tree, "sidebar-reorder", { sidebar: "books", item: "travel", before: "travel" })).toHaveProperty("refused");
		expect(checkEvent(page(sidebar({ reorder: false })), "sidebar-reorder", { sidebar: "books", item: "travel", before: null })).toHaveProperty("refused");
	});
	test("offers each item the menu actions it lists, and the add without an item", () => {
		const tree = page();
		const at = (action: string, item?: string) => checkEvent(tree, action, payloadFor({ kind: "action", action, sidebar: "books", ...(item ? { item } : {}) }));
		expect(at("delete", "garden")).not.toHaveProperty("refused");
		expect(at("duplicate", "recipes")).not.toHaveProperty("refused");
		expect(at("delete", "recipes")).toHaveProperty("refused");
		expect(at("delete", "gone")).toHaveProperty("refused");
		expect(at("new-book")).not.toHaveProperty("refused");
		expect(offerings(tree).actions.filter((o) => o.kind === "sidebar").map((o) => `${o.name}:${o.rows[0]?.id ?? ""}`)).toEqual(["duplicate:garden", "delete:garden", "duplicate:recipes", "duplicate:travel", "delete:travel", "new-book:"]);
	});
	test("agents read the items, the one shown, and what they offer", () => {
		const text = treeText(page(sidebar({ selected: "recipes" })), { acting: true }).text;
		expect(text).toContain('Sidebar Notebooks [books]: 3 items, showing "Recipes". Pick the item the screen shows with view {"sidebar": {"books": "<item>"}}.');
		expect(text).toContain("- Recipes (2) (shown) — actions: Duplicate");
		expect(text).toContain("- Garden journal [garden] (3) — actions: Duplicate, Delete notebook (asks)");
		expect(text).toContain("Sidebar add: New notebook");
		expect(text).toContain('Sidebar items move with action "Move"');
	});
});

describe("declared mode", () => {
	const declaration = () => ({
		purpose: "Notes in notebooks.",
		surfaces: {
			"screen:notes": {
				purpose: "One notebook's notes.",
				sidebar: { id: "books", label: "Notebooks", item: "A notebook.", facts: { empty: { label: "has no notes" } }, reorder: true },
			},
		},
		actions: {
			"new-book": { effect: "write" as const, label: "New notebook", on: "page:notes" },
			clear: { effect: "write" as const, label: "Clear notes", on: "sidebar:books", when: { empty: false } },
			delete: { effect: "destructive" as const, label: "Delete notebook", on: "sidebar:books", confirm: "Delete it?", tone: "destructive" as const },
		},
	});

	test("draws items with the actions their facts pass, and refuses a render that offers more", () => {
		const ui = declarePlugin(declaration());
		const d = ui.declarations as Declarations;
		expect(declarationProblem(d, ["notes"])).toBeNull();
		const full = ui.sidebarItem("books", { id: "a", title: "A", facts: { empty: false } });
		const empty = ui.sidebarItem("books", { id: "b", title: "B", facts: { empty: true } });
		expect(full.actions).toEqual(["clear", "delete"]);
		expect(empty.actions).toEqual(["delete"]);
		expect(() => ui.sidebarItem("books", { id: "c", title: "C" })).toThrow("needs its facts");
		const tree = (items = [full, empty], reorder = true): Node => ({ type: "page", sidebar: { id: "books", items, actions: ui.sidebarActions("books"), add: ui.action("new-book"), reorder }, children: [] });
		expect(renderProblem(tree(), "screen:notes", d)).toBeNull();
		expect(renderProblem(tree([full, { ...empty, actions: ["clear", "delete"] }]), "screen:notes", d)).toContain("clear");
		expect(renderProblem(tree([full, empty], false), "screen:notes", d)).toContain("reorder");
	});

	test("a declaration's places name a declared sidebar", () => {
		const bad = declaration();
		(bad.actions.clear as { on: string }).on = "sidebar:shelves";
		const ui = (() => {
			try {
				return declarePlugin(bad);
			} catch (e) {
				return (e as Error).message;
			}
		})();
		expect(String(typeof ui === "string" ? ui : declarationProblem(ui.declarations as Declarations, ["notes"]))).toContain("sidebar");
	});
});

describe("the SDK's fake host", () => {
	let books = ["garden", "recipes", "travel"];
	const events: string[] = [];
	const def = (): PluginDefinition => ({
		actions: { "new-book": { effect: "write" }, delete: { effect: "destructive" } },
		views: { "screen:notes": { sidebar: { books: null } } },
		render: {
			"screen:notes": (_ctx, view: View) => {
				const items = books.map((id) => ({ id, title: id }));
				return { type: "page", sidebar: { id: "books", items, selected: selectedOf(items, view.sidebar.books)?.id, actions: [{ id: "delete", label: "Delete", tone: "destructive", confirm: "Sure?" }], add: { id: "new-book", label: "New notebook" }, reorder: true }, children: [{ type: "text", text: `showing ${selectedOf(items, view.sidebar.books)?.id}` }] };
			},
		},
		onEvent(_s, name, payload, ctx) {
			events.push(`${name} ${JSON.stringify(payload)}`);
			if (name === "sidebar-reorder") {
				const rest = books.filter((b) => b !== payload.item);
				rest.splice(payload.before === null ? rest.length : rest.indexOf(payload.before), 0, payload.item);
				books = rest;
			} else if (name === "delete") books = books.filter((b) => b !== payload.item);
			else if (name === "new-book") books = [...books, "new"];
			else return false;
			ctx.invalidate();
		},
	});

	test("selects, reorders and runs an item's menu and the add, as the host checks them", async () => {
		const host = fakeHost(def());
		await host.hello();
		await host.open("screen:notes");
		expect(host.sidebar("screen:notes")?.selected).toBe("garden");
		await host.selectItem("screen:notes", "travel");
		await host.idle();
		expect(host.sidebar("screen:notes")?.selected).toBe("travel");
		// The view, not an event the plugin handles.
		expect(events.some((e) => e.startsWith("sidebar-select"))).toBe(false);
		await host.reorderItem("screen:notes", "travel", "garden");
		await host.idle();
		expect(host.sidebar("screen:notes")?.items.map((i) => i.id)).toEqual(["travel", "garden", "recipes"]);
		await host.itemAction("screen:notes", "delete", "recipes");
		await host.itemAction("screen:notes", "new-book", null);
		await host.idle();
		expect(host.sidebar("screen:notes")?.items.map((i) => i.id)).toEqual(["travel", "garden", "new"]);
		expect(events).toContain('delete {"sidebar":"books","item":"recipes"}');
		expect(events).toContain('new-book {"sidebar":"books"}');
		await expect(host.selectItem("screen:notes", "gone")).rejects.toThrow("the host would refuse");
		// An agent's instance keeps its own selection.
		await host.open("screen:notes", "agent:a");
		expect(host.sidebar("screen:notes", "agent:a")?.selected).toBe("travel");
		host.close();
	});
});

describe("agents", () => {
	let world: World;
	beforeAll(async () => {
		world = await createWorld({ acting: true }, { dirs: [join(import.meta.dir, "fixtures", "page-sidebar")] });
	});
	afterAll(async () => {
		await world.stop();
	});
	const session = (name: string) => world.agents.core.openSession(name, "interactive");
	const call = (s: ReturnType<typeof session>, tool: string, args: Record<string, unknown>) => world.agents.core.call(s, tool, args);

	test("read the map, pick an item with their view, run an item's action and move one", { timeout: 20_000 }, async () => {
		const s = session("sidebar-agent");
		const map = await call(s, "read_map", { plugin: "notebooks" });
		expect(map.text).toContain('Sidebar Notebooks [books]: each item is A notebook, titled by its name. Pick the item the screen shows with view.sidebar {"books": "<item>"} (it starts on the first)');
		expect(map.text).toContain("Each item's actions (pass row: the item).");
		expect(map.text).toContain("- Clear notes [clear-book]: Items: not has no notes.");
		expect(map.text).toContain('- Move [sidebar-reorder]: puts an item elsewhere in the sidebar (pass row: the item, target: the item it goes before, or "end").');
		expect(map.text).toContain("New notebook");

		const first = await call(s, "read_screen", { plugin: "notebooks" });
		expect(first.text).toContain('showing "Garden journal"');
		expect(first.text).toContain("Sow the peas");
		const picked = await call(s, "read_screen", { plugin: "notebooks", view: { sidebar: { books: "Recipes" } } });
		expect(picked.isError).toBeFalsy();
		expect(picked.text).toContain('showing "Recipes"');
		expect(picked.text).toContain("Lentil soup");
		const unknown = await call(s, "read_screen", { plugin: "notebooks", view: { sidebar: { books: "Poems" } } });
		expect(unknown.isError).toBe(true);
		// The person's screen keeps its own item.
		expect(world.host.personView("notebooks", "screen:notes").sidebar?.books).toBeUndefined();

		// An item's action, by the item's title as its row.
		const clearing = call(s, "change", { plugin: "notebooks", screen: "notes", action: "Clear notes", row: "Recipes" });
		await world.approve("once", undefined, () => {});
		const cleared = await clearing;
		expect(cleared.isError).toBeFalsy();
		const after = await call(s, "read_screen", { plugin: "notebooks" });
		expect(after.text).toContain("- Recipes (0)");
		// Not offered where the item's facts don't pass its rule.
		const again = await call(s, "change", { plugin: "notebooks", screen: "notes", action: "Clear notes", row: "travel" });
		expect(again.isError).toBe(true);

		// Moving: a target is needed, by id or title, or "end".
		const missing = await call(s, "change", { plugin: "notebooks", screen: "notes", action: "Move", row: "club" });
		expect(missing.isError).toBe(true);
		expect(missing.text).toContain('needs target');
		const moving = call(s, "change", { plugin: "notebooks", screen: "notes", action: "Move", row: "Book club", target: "Garden journal" });
		await world.approve("once", undefined, () => {});
		expect((await moving).isError).toBeFalsy();
		let order = "";
		for (let i = 0; i < 50 && !/\[club\][\s\S]*\[garden\]/.test(order); i++) order = (await Promise.all([call(s, "read_screen", { plugin: "notebooks" }), Bun.sleep(20)]))[0].text;
		expect(order).toMatch(/\[club\][\s\S]*\[garden\]/);
		// Agents choose with their view, not the person's select.
		expect(world.host.agentEvent("notebooks", "screen:notes", "agent:x", "sidebar-select", { sidebar: "books", item: "travel" }, { kind: "agent", client: "t", session: "s", mode: "interactive" }, "none")).toHaveProperty("refused");
	});
});
