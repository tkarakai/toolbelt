// Capability `ui.tag-search`: a catalog with `search` lets the plugin rank its values for what the
// person types in a picker over it (`tag-search`, the SDK's `onTagSearch`), shown after the word
// matches in a group of their own.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost } from "../src/bun/host";
import { TAG_SEARCH_LIMITS, type Node, type PluginMessage, type TagCatalog } from "../src/shared/protocol";
import { CAPABILITIES } from "../src/shared/package";
import { validateMessage, validateTree } from "../src/shared/validation";
import { fakeHost } from "../src/sdk/testing";
import type { PluginDefinition } from "../src/sdk";
import { pickerSections, searchedSection, tagSearchQuery } from "../src/ui/renderer/pure";

const TASKS: TagCatalog = { details: { "#1 Milk": { title: "Milk" }, "#2 Bread": { title: "Bread", search: "flour loaf" }, "#3 Eggs": { title: "Eggs" } }, search: true };
const page = (catalogs: Record<string, TagCatalog> = { tasks: TASKS }): Node => ({
	type: "page",
	tagCatalogs: catalogs,
	children: [{ type: "form", id: "f", fields: [{ type: "tags", id: "rel", label: "Relations", value: [], keys: Object.keys(catalogs).map((c) => ({ key: c, label: c, catalog: c })) }] }],
});
const answer = (m: Record<string, unknown>) => ({ type: "tag-search", id: "1", ...m }) as PluginMessage;

describe("the contract", () => {
	test("a catalog may say it searches; older fields stay valid", () => {
		expect(() => validateTree(page())).not.toThrow();
		expect(() => validateTree(page({ tasks: { ...TASKS, search: "yes" as unknown as boolean } }))).toThrow("search");
		expect(CAPABILITIES).toContain("ui.tag-search");
	});

	test("an answer holds at most the limits", () => {
		expect(() => validateMessage(answer({ values: ["#1 Milk"], label: "By meaning", note: "why" }))).not.toThrow();
		expect(() => validateMessage(answer({}))).not.toThrow();
		expect(() => validateMessage(answer({ values: Array.from({ length: TAG_SEARCH_LIMITS.values + 1 }, (_, i) => `#${i}`) }))).toThrow("values");
		expect(() => validateMessage(answer({ values: [1] }))).toThrow();
		expect(() => validateMessage(answer({ label: "x".repeat(TAG_SEARCH_LIMITS.label + 1) }))).toThrow("label");
		expect(() => validateMessage(answer({ note: "x".repeat(TAG_SEARCH_LIMITS.note + 1) }))).toThrow("note");
		expect(() => validateMessage({ type: "tag-search", values: [] } as unknown as PluginMessage)).toThrow("id");
	});
});

describe("the picker (pure)", () => {
	const values = Object.keys(TASKS.details);

	test("asks only about a query long enough", () => {
		expect(tagSearchQuery("  mi ")).toBeNull();
		expect(tagSearchQuery(" dairy ")).toBe("dairy");
		expect(tagSearchQuery("x".repeat(TAG_SEARCH_LIMITS.query + 1))).toBeNull();
	});

	test("the search's values the words didn't match follow them, best first", () => {
		const matched = pickerSections(values, TASKS, [], {}, "milk");
		expect(matched.flatMap((s) => s.rows.map((r) => r.value))).toEqual(["#1 Milk"]);
		const s = searchedSection(matched, values, TASKS, {}, { values: ["#3 Eggs", "#1 Milk", "#7 Elsewhere", "#3 Eggs", "#2 Bread"], label: "By meaning" })!;
		expect(s).toMatchObject({ id: "searched", label: "By meaning", searched: true });
		// Not the word match again, nor a value the key doesn't take, nor a repeat.
		expect(s.rows.map((r) => r.value)).toEqual(["#3 Eggs", "#2 Bread"]);
		expect(s.rows[0]!.detail).toEqual({ title: "Eggs" });
	});

	test("values the key can't take now stay out; a note shows on its own; nothing adds no group", () => {
		const matched = pickerSections(values, TASKS, [], {}, "zzz");
		expect(matched).toEqual([]);
		expect(searchedSection(matched, values, TASKS, { "#3 Eggs": "Already its child" }, { values: ["#3 Eggs", "#2 Bread"] })!.rows.map((r) => r.value)).toEqual(["#2 Bread"]);
		expect(searchedSection(matched, values, TASKS, {}, { values: ["#3 Eggs"] })!.label).toBe("More matches");
		expect(searchedSection(matched, values, TASKS, {}, { values: [], note: "Finding by words only" })).toMatchObject({ note: "Finding by words only", rows: [] });
		expect(searchedSection(matched, values, TASKS, {}, { values: ["#9 Gone"] })).toBeNull();
		expect(searchedSection(matched, values, TASKS, {}, null)).toBeNull();
	});
});

describe("the SDK (fake host)", () => {
	const plugin = (onTagSearch?: PluginDefinition["onTagSearch"], catalogs?: Record<string, TagCatalog>) =>
		fakeHost({ forms: { f: { effect: "write" } }, render: { "screen:main": () => page(catalogs) }, ...(onTagSearch && { onTagSearch }) });

	test("onTagSearch gets the catalog, the query and where it came from; the answer is the host's", async () => {
		const asked: unknown[] = [];
		const host = plugin((catalog, query, _ctx, info) => {
			asked.push({ catalog, query, info });
			return { values: ["#3 Eggs", "#9 Gone", "#3 Eggs", ...Array.from({ length: 30 }, () => "#1 Milk")], label: "By meaning" };
		});
		await host.hello();
		await host.open("screen:main");
		expect(await host.tagSearch("tasks", "  dairy  ")).toEqual({ values: ["#3 Eggs", "#1 Milk"], label: "By meaning" });
		expect(asked).toEqual([{ catalog: "tasks", query: "dairy", info: { surface: "screen:main", instance: "person" } }]);
		// Too short, or a catalog without `search`: ToolBelt doesn't ask.
		expect(await host.tagSearch("tasks", "da")).toBeNull();
		expect(asked).toHaveLength(1);
		expect(host.invalid).toEqual([]);
		host.close();
	});

	test("a catalog without search, no handler, null or a thrown error add nothing", async () => {
		const plain = plugin(() => ({ values: ["#1 Milk"] }), { tasks: { ...TASKS, search: false } });
		await plain.hello();
		await plain.open("screen:main");
		expect(await plain.tagSearch("tasks", "dairy")).toBeNull();
		plain.close();
		for (const def of [undefined, () => null, () => Promise.reject(new Error("down"))] as PluginDefinition["onTagSearch"][]) {
			const host = plugin(def);
			await host.hello();
			await host.open("screen:main");
			expect(await host.tagSearch("tasks", "dairy")).toBeNull();
			expect(host.invalid).toEqual([]);
			host.close();
		}
	});

	test("a heading and note too long are cut to fit; a note alone is an answer", async () => {
		const host = plugin(() => ({ values: [], label: "L".repeat(100), note: `  ${"n".repeat(300)} ` }));
		await host.hello();
		await host.open("screen:main");
		const a = (await host.tagSearch("tasks", "dairy"))!;
		expect(a.values).toEqual([]);
		expect(a.label).toHaveLength(TAG_SEARCH_LIMITS.label);
		expect(a.note).toHaveLength(TAG_SEARCH_LIMITS.note);
		expect(a.note!.endsWith("…")).toBe(true);
		expect(host.invalid).toEqual([]);
		host.close();
	});

	test("a search runs alongside a slow event", async () => {
		let release!: () => void;
		const host = fakeHost({
			actions: { wait: { effect: "write" } },
			forms: { f: { effect: "write" } },
			render: { "screen:main": () => page() },
			onEvent: () => new Promise<void>((resolve) => (release = resolve)),
			onTagSearch: () => ({ values: ["#2 Bread"] }),
		});
		await host.hello();
		await host.open("screen:main");
		const slow = host.event("screen:main", "wait", {});
		expect(await host.tagSearch("tasks", "baking", { timeout: 500 })).toEqual({ values: ["#2 Bread"] });
		release();
		await slow;
		host.close();
	});
});

describe("the host (finder fixture)", () => {
	let data: string;
	let host: PluginHost;
	const settled: string[] = [];
	const until = async <T>(check: () => T | undefined | null | false) => {
		for (const end = Date.now() + 5000; Date.now() < end; await Bun.sleep(20)) {
			const v = check();
			if (v) return v;
		}
		throw new Error("timed out");
	};
	beforeAll(async () => {
		data = mkdtempSync(join(tmpdir(), "toolbelt-tag-search-"));
		host = new PluginHost({ dirs: [join(import.meta.dir, "fixtures", "tag-search")], bun: process.execPath, host: { name: "test", version: "0" }, data });
		host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {}, settled: (e) => settled.push(e.name) });
		host.start();
		await until(() => host.list()[0]?.state === "running");
		host.open("finder", "screen:main");
		await until(() => host.snapshot("finder", "screen:main")?.tree);
	});
	afterAll(async () => {
		await host.stopPlugin("finder");
		rmSync(data, { recursive: true, force: true });
	});

	test("asks the plugin and keeps the values its screen's catalog details, each once", async () => {
		expect(await host.tagSearch("finder", "screen:main", "tasks", " dairy ")).toEqual({ values: ["#3 Eggs", "#1 Milk"], label: "By meaning (tasks)" });
		expect(await host.tagSearch("finder", "screen:main", "tasks", "note")).toEqual({ values: [], note: "Finding by words only: the model is off" });
		// A search changes nothing: no event settles, so nothing is journaled.
		expect(settled).toEqual([]);
	});

	test("doesn't ask for a catalog without search, one not shown, a short query or another plugin", async () => {
		expect(await host.tagSearch("finder", "screen:main", "plain", "dairy")).toBeNull();
		expect(await host.tagSearch("finder", "screen:main", "nowhere", "dairy")).toBeNull();
		expect(await host.tagSearch("finder", "screen:main", "constructor", "dairy")).toBeNull();
		expect(await host.tagSearch("finder", "screen:other", "tasks", "dairy")).toBeNull();
		expect(await host.tagSearch("finder", "screen:main", "tasks", "mi")).toBeNull();
		expect(await host.tagSearch("nobody", "screen:main", "tasks", "dairy")).toBeNull();
	});

	test("an error is nothing to add, and a late answer is dropped", async () => {
		expect(await host.tagSearch("finder", "screen:main", "tasks", "boom")).toBeNull();
		const started = Date.now();
		expect(await host.tagSearch("finder", "screen:main", "tasks", "slow")).toBeNull();
		expect(Date.now() - started).toBeLessThan(TAG_SEARCH_LIMITS.ms + 500);
		// The plugin keeps working after its late answer arrives (and is ignored).
		await Bun.sleep(1200);
		expect(await host.tagSearch("finder", "screen:main", "tasks", "dairy")).toMatchObject({ values: ["#3 Eggs", "#1 Milk"] });
		expect(host.list()[0]?.state).toBe("running");
	}, 10_000);
});
