import { expect, test } from "bun:test";
import { glance, IDENTITY_HUES, pluginHues } from "../src/shared/glance";
import type { Node } from "../src/shared/protocol";

test("no tree, no glance", () => {
	expect(glance(null)).toBeNull();
	expect(glance(undefined)).toBeNull();
});

test("figures, meters and the first item are read from nested nodes", () => {
	const tree: Node = {
		type: "stack",
		children: [
			{ type: "stats", items: [{ label: "Updates", value: "3", tone: "warning" }, { label: "Next check", value: "—", at: 1000 }] },
			{ type: "progress", label: "Macintosh HD", value: 1.4, tone: "default" },
			{ type: "stack", children: [{ type: "list", id: "a", items: [{ id: "1", title: "First", dot: "success", meta: "2m" }, { id: "2", title: "Second" }] }] },
		],
	};
	const g = glance(tree)!;
	expect(g.stats).toEqual([{ label: "Updates", value: "3", at: undefined, tone: "warning" }, { label: "Next check", value: "—", at: 1000, tone: undefined }]);
	expect(g.meters).toEqual([{ label: "Macintosh HD", value: 1, tone: "default" }]);
	expect(g.top).toEqual({ title: "First", dot: "success", unread: undefined, meta: "2m", metaAt: undefined });
	expect(g.count).toBe(2);
	expect(g.attention).toBe("warning");
	expect(g.empty).toBeNull();
});

test("an item with a danger dot comes first and decides the attention", () => {
	const g = glance({
		type: "list",
		id: "focus",
		items: [{ id: "1", title: "Calm", dot: "warning" }, { id: "2", title: "Overdue", dot: { color: "danger", label: "Overdue" } }, { id: "3", title: "Next", planned: true }],
	})!;
	expect(g.top?.title).toBe("Overdue");
	expect(g.attention).toBe("danger");
	expect(g.count).toBe(2);
});

test("hues that tell things apart are not warnings", () => {
	const g = glance({ type: "list", id: "l", items: [{ id: "1", title: "Server", dot: "red" }, { id: "2", title: "Agent", dot: { color: "amber", pulse: true } }] })!;
	expect(g.attention).toBeNull();
	expect(g.top?.title).toBe("Server");
});

test("an empty quick view says what its list or empty state says", () => {
	expect(glance({ type: "list", id: "l", items: [], empty: { title: "Inbox zero" } })!.empty).toBe("Inbox zero");
	expect(glance({ type: "empty", title: "Nothing watched yet" })!.empty).toBe("Nothing watched yet");
	const mixed = glance({ type: "stack", children: [{ type: "list", id: "a", items: [], empty: { title: "None" } }, { type: "list", id: "b", items: [{ id: "1", title: "One" }] }] })!;
	expect(mixed.empty).toBeNull();
	expect(mixed.top?.title).toBe("One");
});

test("a progress node without a value is something running", () => {
	const g = glance({ type: "stack", children: [{ type: "progress", label: "Scanning…", at: 5 }, { type: "progress" }] })!;
	expect(g.busy).toEqual({ label: "Scanning…", at: 5 });
	expect(g.meters).toEqual([]);
});

test("plugin hues are stable, distinct and independent of list order", () => {
	const ids = ["upkeep", "processes", "ontrack", "ondisk", "sdk-demo"];
	const hues = pluginHues(ids);
	expect(new Set(hues.values()).size).toBe(ids.length);
	expect(pluginHues([...ids].reverse())).toEqual(hues);
	for (const hue of hues.values()) expect(IDENTITY_HUES as readonly string[]).toContain(hue);
	// Removing a plugin doesn't move one that didn't share its hue.
	expect(pluginHues(["ontrack"]).get("ontrack")).toBe(hues.get("ontrack")!);
	// More plugins than hues still get one each.
	expect(pluginHues(Array.from({ length: 20 }, (_, i) => `p${i}`)).size).toBe(20);
});
