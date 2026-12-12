// Test plugin for agents acting in `lazyPane` drawers (test/lazy-panes.test.ts): each row's note
// is a `write` form in a drawer built only when asked for, so a batch filling several rows' notes
// needs every one of those drawers at once.
import { definePlugin, lazyPane } from "../../../../src/sdk";

const notes: Record<string, string> = { a: "", b: "", c: "" };

definePlugin({
	forms: { note: { effect: "write" } },
	render: {
		"screen:main": () => ({
			type: "page",
			children: [
				{
					type: "table",
					id: "items",
					columns: [{ key: "name", title: "Name" }],
					rows: Object.keys(notes).map((id) => ({
						id,
						cells: { name: `Item ${id}`, note: notes[id] },
						pane: lazyPane(() => [{ type: "form", id: "note", fields: [{ type: "text", id: "text", label: "Note", value: notes[id] }] }]),
					})),
				},
			],
		}),
	},
	onEvent(_surface, name, payload, ctx) {
		if (name === "field" && payload.form === "note" && typeof payload.rowId === "string") notes[payload.rowId] = String(payload.value);
		ctx.invalidate();
	},
});
