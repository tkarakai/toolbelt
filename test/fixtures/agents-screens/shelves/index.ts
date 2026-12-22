// Agent fixture in declared mode with rows on two screens: readers (the default screen) and the
// books they have. A reader's drawer lists their books by the books' own ids, so a book's id is
// on the default screen too, as an item of a list and not as a row with the book's fields. Mark
// is a row action of both tables, Tidy an action of the books' screen alone. For calls that name
// no screen.
import type { Node } from "../../../../src/shared/protocol";
import { declarePlugin, definePlugin } from "../../../../src/sdk";

const readers = [
	{ id: "1", name: "Ada", nick: "", marked: false },
	{ id: "2", name: "Ben", nick: "", marked: false },
];
const books = [
	{ id: "7", title: "Dune", due: "", reader: "1", marked: false },
	{ id: "8", title: "Emma", due: "", reader: "2", marked: false },
];

export const ui = declarePlugin({
	purpose: "A lending shelf: readers and the books they have.",
	surfaces: {
		"screen:readers": { purpose: "Every reader; the drawer lists the books they have.", tables: { readers: { row: "A reader, titled by name.", forms: ["reader"] } } },
		"screen:books": { purpose: "Every book, with when it is due back.", tables: { books: { row: "A book, titled by its title.", forms: ["book"] } } },
	},
	actions: {
		mark: { effect: "write", label: "Mark", on: ["rows:readers", "rows:books"] },
		// On the books' screen alone: a call that names no screen runs it there.
		tidy: { effect: "write", label: "Tidy", on: "toolbar:books", describe: "Clears every book's mark." },
	},
	forms: {
		reader: { effect: "write", fields: { nick: { label: "Nickname", type: "text" } } },
		book: { effect: "write", fields: { due: { label: "Due", type: "text" } } },
	},
});

const readersPage = (): Node => ({
	type: "page",
	children: [
		{
			type: "table",
			id: "readers",
			columns: [{ key: "name", title: "Reader" }],
			actions: ui.rowActions("readers"),
			rows: readers.map((r) =>
				ui.row("readers", {
					id: r.id,
					cells: { name: `${r.name}${r.marked ? " ✓" : ""}` },
					pane: [
						ui.form("reader", { appearance: "inline", values: { nick: r.nick } }),
						{ type: "card", title: "Has", children: [{ type: "list", id: "has", items: books.filter((b) => b.reader === r.id).map((b) => ({ id: b.id, title: b.title })) }] },
					],
				}),
			),
		},
	],
});
const booksPage = (): Node => ({
	type: "page",
	actions: ui.toolbar("books"),
	children: [
		{
			type: "table",
			id: "books",
			columns: [{ key: "title", title: "Book" }, { key: "due", title: "Due" }],
			actions: ui.rowActions("books"),
			rows: books.map((b) => ui.row("books", { id: b.id, cells: { title: `${b.title}${b.marked ? " ✓" : ""}`, due: b.due }, pane: [ui.form("book", { appearance: "inline", values: { due: b.due } })] })),
		},
	],
});

definePlugin({
	declared: ui,
	render: { "screen:readers": () => readersPage(), "screen:books": () => booksPage() },
	onEvent(surface, name, payload, ctx) {
		const rows = surface === "screen:books" ? books : readers;
		const row = rows.find((x) => x.id === payload?.rowId);
		if (name === "mark" && row) row.marked = true;
		else if (name === "tidy") for (const b of books) b.marked = false;
		else if (name === "field" && row) (row as Record<string, unknown>)[payload.field] = payload.value;
		else return false;
		ctx.invalidate();
	},
});
