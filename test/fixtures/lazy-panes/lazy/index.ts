// Test plugin for `ui.lazy-panes` (test/lazy-panes.test.ts): a table of 200 rows whose drawers
// are built only when asked for (`lazyPane`). Each drawer says which row it is about.
import { definePlugin, lazyPane } from "../../../../src/sdk";

definePlugin({
	render: {
		"screen:main": () => ({
			type: "page",
			children: [
				{
					type: "table",
					id: "items",
					columns: [{ key: "name", title: "Name" }],
					rows: Array.from({ length: 200 }, (_, i) => ({
						id: `r${i}`,
						cells: { name: `Item ${i}` },
						pane: lazyPane(() => [{ type: "text", text: `drawer of r${i}` }]),
					})),
				},
			],
		}),
	},
});
