// Capability `ui.catalog-values`: a `tags` key with a catalog may leave out its values and take
// the catalog's; a catalog no key names isn't sent.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginHost } from "../src/bun/host";
import { PERSON } from "../src/shared/protocol";
import { lazyPane, type Node, type TagKey } from "../src/sdk";
import { fakeHost } from "../src/sdk/testing";
import { CAPABILITIES } from "../src/shared/package";
import { validateTree } from "../src/shared/validation";
import { keyValues, withCatalogValues, withoutUnusedCatalogs } from "../src/shared/catalogs";
import { fieldKind } from "../src/bun/agent/serialize";

const PEOPLE = { details: { Ann: { title: "Ann Lee" }, Bo: { title: "Bo Chan" } } };
const who = (extra: Partial<TagKey> = {}): TagKey => ({ key: "who", label: "Who", catalog: "people", ...extra });
const form = (key: TagKey): Node => ({ type: "form", id: "f", fields: [{ type: "tags", id: "who", label: "Who", value: [], keys: [key] }] });
const page = (children: Node[], catalogs: Record<string, typeof PEOPLE> = { people: PEOPLE }): Node => ({ type: "page", tagCatalogs: catalogs, children });
const keyOf = (tree: unknown): TagKey => JSON.parse(JSON.stringify(tree)).children.flatMap(function find(n: any): any[] {
	return [...(n.type === "form" ? n.fields.flatMap((f: any) => f.keys ?? []) : []), ...(n.children ?? []).flatMap(find), ...(n.rows ?? []).flatMap((r: any) => (r.pane ?? []).flatMap(find))];
})[0];

function plugin() {
	return fakeHost({
		forms: { f: { effect: "write" } },
		render: {
			"screen:main": () =>
				page([
					{ type: "table", id: "items", columns: [{ key: "name", title: "Name" }], rows: [{ id: "r1", cells: { name: "One" }, pane: lazyPane(() => [form(who())]) }] },
				]),
		},
	});
}

test("a key's values come from its catalog, which goes only while a key in the tree names it", async () => {
	const host = plugin();
	await host.hello();
	await host.open("screen:main");
	// The drawer isn't asked for: no key names the catalog, so it stays home.
	expect((host.tree("screen:main") as { tagCatalogs?: unknown }).tagCatalogs).toBeUndefined();
	await host.panes("screen:main", { items: ["r1"] });
	const tree = host.tree("screen:main")!;
	expect((tree as { tagCatalogs?: unknown }).tagCatalogs).toEqual({ people: PEOPLE });
	expect(keyOf(tree).values).toBeUndefined();
	expect(() => validateTree(tree)).not.toThrow();
	expect(host.invalid).toEqual([]);
	host.close();
});

test("hosts without the capability get the catalog's values listed on the key", async () => {
	const host = plugin();
	await host.hello(CAPABILITIES.filter((c) => c !== "ui.catalog-values"));
	await host.open("screen:main");
	await host.panes("screen:main", { items: ["r1"] });
	expect(keyOf(host.tree("screen:main")).values).toEqual(["Ann", "Bo"]);
	host.close();
});

test("filling values in copies only what changes and keeps given values", () => {
	const given = page([form(who({ values: ["Cy"] }))]);
	expect(withCatalogValues(given)).toBe(given);
	const noCatalog = page([form(who({ catalog: "nobody" }))]);
	expect(withCatalogValues(noCatalog)).toBe(noCatalog);
	const filled = withCatalogValues(page([form(who()), { type: "text", text: "hi" }]));
	expect(keyOf(filled).values).toEqual(["Ann", "Bo"]);
	expect(keyValues(who(), { people: PEOPLE })).toEqual(["Ann", "Bo"]);
	expect(keyValues(who({ values: [] }), { people: PEOPLE })).toEqual([]);
	// Unused catalogs go; used ones stay as they are.
	const two = page([form(who())], { people: PEOPLE, other: PEOPLE });
	expect((withoutUnusedCatalogs(two) as { tagCatalogs?: object }).tagCatalogs).toEqual({ people: PEOPLE });
	const used = page([form(who())]);
	expect(withoutUnusedCatalogs(used)).toBe(used);
	// Agents read the values.
	const field = (filled as any).children[0].fields[0];
	expect(fieldKind(field)).toContain("Who (Ann, Bo)");
});

test("the host gives agents trees whose keys list their catalog's values (the catalog fixture)", async () => {
	const data = mkdtempSync(join(tmpdir(), "toolbelt-catalog-"));
	const host = new PluginHost({ dirs: [join(import.meta.dir, "fixtures", "catalog-values")], bun: process.execPath, host: { name: "test", version: "0" }, data });
	host.subscribe({ plugins: () => {}, tree: () => {}, toast: () => {} });
	host.start();
	try {
		const until = async <T>(check: () => T | undefined | null | false) => {
			for (const end = Date.now() + 5000; Date.now() < end; await Bun.sleep(20)) {
				const v = check();
				if (v) return v;
			}
			throw new Error("timed out");
		};
		await until(() => host.list()[0]?.state === "running");
		host.open("catalog", "screen:main");
		host.setPanes("catalog", "screen:main", PERSON, "view:1", { items: ["r2"] });
		const tree = await until(() => {
			const t = host.snapshot("catalog", "screen:main")?.tree;
			return t && JSON.stringify(t).includes('"tagCatalogs"') ? t : null;
		});
		expect(keyOf(tree).values).toEqual(["Ann", "Bo"]);
		// The same tree object each read, until the next render.
		expect(host.snapshot("catalog", "screen:main")?.tree).toBe(tree);
	} finally {
		await host.stopPlugin("catalog");
	}
});
