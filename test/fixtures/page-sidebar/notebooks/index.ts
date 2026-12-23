// A page sidebar fixture in declared mode (`ui.page-sidebar`): notebooks in the page's sidebar,
// the chosen notebook's notes in a table beside it. Its sidebar is declared (`surface.sidebar`),
// its selection is view state the SDK applies (`views[…].sidebar`), its items carry a fact that
// gates one menu action, one menu action is destructive and asks first, the sidebar can be
// reordered, and its add (New notebook) is a page action. Preview loads it with
// PREVIEW_PLUGIN_DIRS=test/fixtures/page-sidebar; host and agent tests run it too.
import type { Node } from "../../../../src/shared/protocol";
import { declarePlugin, definePlugin, selectedOf, type View } from "../../../../src/sdk";

type Book = { id: string; title: string; icon: string; hue: "green" | "amber" | "sky" | "violet" | "rose"; notes: string[] };
let books: Book[] = [
	{ id: "garden", title: "Garden journal", icon: "sprout", hue: "green", notes: ["Sow the peas", "Prune the roses", "Order seed potatoes"] },
	{ id: "recipes", title: "Recipes", icon: "chef-hat", hue: "amber", notes: ["Lentil soup", "Rye bread"] },
	{ id: "travel", title: "Travel plans", icon: "map", hue: "sky", notes: [] },
	{ id: "club", title: "Book club", icon: "book-open", hue: "violet", notes: ["Next meeting: chapter 7"] },
];
let next = 1;

export const ui = declarePlugin({
	purpose: "Notes kept in notebooks.",
	surfaces: {
		"screen:notes": {
			purpose: "One notebook's notes; the sidebar lists the notebooks.",
			sidebar: { id: "books", label: "Notebooks", item: "A notebook, titled by its name.", facts: { empty: { label: "has no notes" } }, reorder: true },
			tables: { notes: { row: "A note." } },
		},
	},
	actions: {
		"new-book": { effect: "write", label: "New notebook", on: "page:notes", describe: "Adds an empty notebook at the end." },
		"new-note": { effect: "write", label: "New note", on: "toolbar:notes", text: true, input: { placeholder: "The note" }, describe: "Adds a note to the notebook shown." },
		"duplicate-book": { effect: "write", label: "Duplicate", on: "sidebar:books", icon: "copy" },
		"clear-book": { effect: "write", label: "Clear notes", on: "sidebar:books", when: { empty: false }, icon: "eraser" },
		"delete-book": { effect: "destructive", label: "Delete notebook", on: "sidebar:books", confirm: "Delete this notebook and its notes?", tone: "destructive", icon: "trash-2" },
	},
});

function notes(view: View): Node {
	const items = books.map((b) => ui.sidebarItem("books", { id: b.id, title: b.title, icon: b.icon, hue: b.hue, count: b.notes.length, facts: { empty: b.notes.length === 0 } }));
	const book = books.find((b) => b.id === selectedOf(items, view.sidebar.books)?.id);
	return {
		type: "page",
		actions: book ? ui.toolbar("notes") : [],
		sidebar: { id: "books", title: "Notebooks", items, selected: book?.id, actions: ui.sidebarActions("books"), add: ui.action("new-book"), reorder: true },
		children: [
			book
				? { type: "table", id: "notes", columns: [{ key: "text", title: book.title }], rows: book.notes.map((text, i) => ({ id: `${book.id}:${i}`, cells: { text } })), empty: { title: "No notes yet" } }
				: { type: "text", text: "No notebooks." },
		],
	};
}

definePlugin({
	declared: ui,
	views: { "screen:notes": { sidebar: { books: null } } },
	render: { "screen:notes": (_ctx, view) => notes(view) },
	onEvent(_surface, name, payload, ctx, { view }) {
		const book = (id: unknown) => books.find((b) => b.id === id);
		if (name === "new-book") books = [...books, { id: `book-${next}`, title: `Notebook ${next++}`, icon: "notebook", hue: "rose", notes: [] }];
		else if (name === "new-note") {
			const b = book(selectedOf(books, view.sidebar.books)?.id);
			if (b && typeof payload?.text === "string") b.notes = [...b.notes, payload.text];
		} else if (name === "duplicate-book" && book(payload?.item)) {
			const b = book(payload.item)!;
			books.splice(books.indexOf(b) + 1, 0, { ...b, id: `book-${next++}`, title: `${b.title} copy`, notes: [...b.notes] });
		} else if (name === "clear-book" && book(payload?.item)) book(payload.item)!.notes = [];
		else if (name === "delete-book") books = books.filter((b) => b.id !== payload?.item);
		else if (name === "sidebar-reorder") {
			const b = book(payload.item);
			if (!b) return false;
			const rest = books.filter((x) => x !== b);
			const at = payload.before === null ? rest.length : rest.findIndex((x) => x.id === payload.before);
			rest.splice(at < 0 ? rest.length : at, 0, b);
			books = rest;
		} else return false;
		ctx.invalidate();
	},
});
