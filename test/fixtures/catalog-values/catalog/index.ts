// Test plugin for `ui.catalog-values` (test/catalog-values.test.ts): rows whose drawers (sent when
// asked, `ui.lazy-panes`) hold a `tags` field whose key takes its catalog's values.
import { definePlugin, lazyPane } from "../../../../src/sdk";

definePlugin({
	forms: { f: { effect: "write" } },
	render: {
		"screen:main": () => ({
			type: "page",
			tagCatalogs: { people: { details: { Ann: { title: "Ann Lee" }, Bo: { title: "Bo Chan" } } } },
			children: [
				{
					type: "table",
					id: "items",
					columns: [{ key: "name", title: "Name" }],
					rows: ["r1", "r2"].map((id) => ({
						id,
						cells: { name: id },
						pane: lazyPane(() => [{ type: "form", id: "f", fields: [{ type: "tags", id: "who", label: "Who", value: [], keys: [{ key: "who", label: "Who", catalog: "people" }] }] }]),
					})),
				},
			],
		}),
	},
});
