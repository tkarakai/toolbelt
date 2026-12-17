// Test plugin for `ui.tag-search` (test/tag-search.test.ts): a drawer whose relation picker is
// over a catalog with `search`, and one over a catalog without it. Its search answers by the query:
// "slow" too late, "boom" with an error, "note" with only a note, anything else with values (one
// the catalog doesn't detail and a repeat among them).
import { definePlugin, type TagCatalog } from "../../../../src/sdk";

const tasks: TagCatalog = { details: { "#1 Milk": { title: "Milk" }, "#2 Bread": { title: "Bread" }, "#3 Eggs": { title: "Eggs" } }, search: true };
const plain: TagCatalog = { details: { Ann: {}, Bo: {} } };

definePlugin({
	forms: { f: { effect: "write" } },
	render: {
		"screen:main": () => ({
			type: "page",
			tagCatalogs: { tasks, plain },
			children: [
				{
					type: "form",
					id: "f",
					fields: [{ type: "tags", id: "rel", label: "Relations", value: [], keys: [{ key: "needs", label: "Needs", catalog: "tasks" }, { key: "who", label: "Who", catalog: "plain" }] }],
				},
			],
		}),
	},
	onTagSearch: async (catalog, query) => {
		if (query === "slow") await Bun.sleep(3000);
		if (query === "boom") throw new Error("boom");
		if (query === "note") return { values: [], note: "Finding by words only: the model is off" };
		return { values: ["#3 Eggs", "#9 Gone", "#1 Milk", "#3 Eggs"], label: `By meaning (${catalog})` };
	},
});
