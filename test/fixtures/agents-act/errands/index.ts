// Agent scenario fixture (test/agent-scenarios, B1.3 "Agents act"): an errand list agents may act
// on (`agent.access: "act"`). It has an action of every effect, one with `confirm`, a dialog with a
// draft form (`view`, per instance) and a row drawer form (`write`, with a sensitive field), an
// action kept from agents (`agent: false`), a toast with Undo, a bulk action, an action that
// returns `data`, one that copies text and one that navigates. Approval previews (`onPreview`):
// Mark done marks the errand's move (a change), Make urgent its priority (a change on a field) and
// a note (an addition), Remove the errand (a removal), the bulk Mark done adds a mark nothing on
// screen shows (unmatched), Pay declines with a reason, Add errand has no preview for its payload
// (null), and Open map answers too late (a timeout). The drawer's Store field is the person's
// (`fields.store.agent: false`); its Labels tags field takes agents' changes with old values, and says what its
// tags mean (`fields.labels.describe`, which the map gives). The fixture-only `debug` screen
// shows its state as JSON for the harness's `expect.state`: how many times each event ran, the
// errands, what was removed and paid, and the open drafts. Its search finds errands by title and,
// as a plugin searching by meaning would, by words their titles don't say (`MEANINGS`), listed
// after the rest under "By meaning"; a search with "slowly" in it takes `SLOW_MS` to draw. The
// drawer's and the New errand dialog's Related field is a relation: its keys take other errands by
// their titles, as a task's relations do, so a value named by meaning is looked for with that search.
import type { Node, TagValue } from "../../../../src/shared/protocol";
import { definePlugin, type View } from "../../../../src/sdk";

type Errand = { id: string; title: string; store: string; done: boolean; note: string; priority: string; code: string; labels: TagValue[]; related: TagValue[] };
const STORES = [
	{ value: "hardware", label: "Hardware store" },
	{ value: "cleaners", label: "Dry cleaners" },
	{ value: "library", label: "Library" },
	{ value: "bakery", label: "Bakery" },
];
const errand = (id: string, title: string, store: string, done = false, related: TagValue[] = []): Errand => ({ id, title, store, done, note: "", priority: "normal", code: "", labels: [], related });
let errands: Errand[] = [
	errand("e1", "Buy light bulbs", "hardware"),
	errand("e2", "Pick up dry cleaning", "cleaners"),
	errand("e3", "Return library books", "library", true),
	errand("e4", "Order birthday cake", "bakery"),
];
let next = 5;
const counts: Record<string, number> = {};
const removed: string[] = [];
const paid: string[] = [];
/** Each instance's New errand dialog draft, while it's open. */
const drafts = new Map<string, { title: string; store: string; urgent: boolean; related: TagValue[] }>();

const storeLabel = (v: string) => STORES.find((s) => s.value === v)?.label ?? v;
/** Words a search may say for an errand whose title doesn't: what searching by meaning finds. */
const MEANINGS: Record<string, string[]> = { e1: ["lamp", "lighting"], e2: ["suit", "laundry"], e3: ["novels"], e4: ["party", "celebration", "bulbs"] };
const SLOW_MS = 1500;
/** The Related field's keys: errands by their titles, every errand (done ones too) but `self`'s; Together with can't take a done one. */
const relatedKeys = (self?: string) => {
	const values = errands.filter((e) => e.id !== self).map((e) => e.title);
	const done = Object.fromEntries(errands.filter((e) => e.id !== self && e.done).map((e) => [e.title, "Done already"]));
	return [
		{ key: "after", label: "After", values, multiple: true },
		{ key: "with", label: "Together with", values, ...(Object.keys(done).length ? { unavailable: done } : {}) },
	];
};

function list(view: View): Node {
	const status = view.filters.status ?? [];
	const query = view.search.toLowerCase();
	const listed = errands.filter((e) => !status.length || status.includes(e.done ? "done" : "open"));
	const shown = listed.filter((e) => !query || e.title.toLowerCase().includes(query));
	const meant = query ? listed.filter((e) => !shown.includes(e) && MEANINGS[e.id]?.some((w) => query.includes(w))) : [];
	const draft = drafts.get(view.instance);
	return {
		type: "page",
		search: { placeholder: "Search errands" },
		summary: `${errands.filter((e) => !e.done).length} open`,
		filters: [
			{
				id: "status",
				label: "Status",
				options: [
					{ value: "open", label: "Open", count: errands.filter((e) => !e.done).length },
					{ value: "done", label: "Done", count: errands.filter((e) => e.done).length },
				],
				selected: status,
				default: { values: ["open"], label: "Open" },
			},
		],
		actions: [
			{ id: "new-errand", label: "New errand", primary: true },
			{ id: "open-map", label: "Open map" },
			{ id: "copy-list", label: "Copy list" },
			{ id: "show-debug", label: "Show state" },
		],
		children: [
			{
				type: "table",
				id: "errands",
				columns: [{ key: "title", title: "Errand" }, { key: "store", title: "Store" }],
				actions: [
				{ id: "done", label: "Mark done" },
				{ id: "urgent", label: "Make urgent" },
					{ id: "pay", label: "Pay", confirm: "Pay for this errand now?" },
					{ id: "remove", label: "Remove", tone: "destructive" },
					{ id: "reset-code", label: "Reset door code" },
				],
				bulkActions: [{ id: "done-all", label: "Mark done" }],
				sections: [{ id: "open", label: "Open" }, { id: "done", label: "Done" }, ...(meant.length ? [{ id: "meaning", label: "By meaning" }] : [])],
				rows: [...shown, ...meant].map((e) => ({
					id: e.id,
					group: meant.includes(e) ? "meaning" : e.done ? "done" : "open",
					cells: { title: e.title, store: storeLabel(e.store) },
					actions: e.done ? ["remove"] : undefined,
					pane: [
						{
							type: "form",
							id: "details",
							appearance: "inline",
							fields: [
								{ type: "text", id: "note", label: "Note", value: e.note },
								{ type: "select", id: "priority", label: "Priority", value: e.priority, options: ["low", "normal", "high"].map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) })) },
								{ type: "text", id: "code", label: "Door code", value: e.code, sensitive: true },
								{ type: "select", id: "store", label: "Store", value: e.store, options: STORES },
								{ type: "tags", id: "labels", label: "Labels", value: e.labels, keys: [{ key: "assignee", label: "Assignee", values: ["Ann", "Bob"], freeform: true }, { key: "area", label: "Area", values: ["Home", "Work"] }] },
								{ type: "tags", id: "related", label: "Related", value: e.related, keys: relatedKeys(e.id) },
							],
						},
					],
				})),
			},
		],
		dialog: draft
			? {
					id: "new-errand",
					title: "New errand",
					children: [
						{
							type: "form",
							id: "draft",
							fields: [
								{ type: "text", id: "title", label: "Title", value: draft.title },
								{ type: "select", id: "store", label: "Store", value: draft.store, options: STORES },
								{ type: "switch", id: "urgent", label: "Urgent", value: draft.urgent },
								{ type: "tags", id: "related", label: "Related", value: draft.related, keys: relatedKeys() },
							],
						},
					],
					actions: [{ id: "add", label: "Add errand", primary: true, disabled: !draft.title.trim() }],
				}
			: undefined,
	};
}

/** What the harness checks: no instance ids, so two sessions' drafts read the same everywhere. */
const state = () => ({
	counts,
	errands: errands.map(({ id, title, done, note, priority, labels, related }) => ({ id, title, done, note, priority, ...(labels.length ? { labels } : {}), ...(related.length ? { related } : {}) })),
	removed,
	paid,
	drafts: [...drafts.values()].map((d) => d.title).sort(),
});

definePlugin({
	views: { "screen:list": { search: true, filters: { status: ["open"] } } },
	actions: {
		"new-errand": { effect: "view" },
		add: { effect: "write", describe: "Adds the dialog's errand to the list", preview: true },
		done: { effect: "write", preview: true },
		urgent: { effect: "write", preview: true },
		undo: { effect: "write" },
		"done-all": { effect: "write", preview: true },
		pay: { effect: "write", preview: true },
		remove: { effect: "destructive", preview: true },
		"open-map": { effect: "external", preview: true },
		"copy-list": { effect: "view" },
		"show-debug": { effect: "view" },
		"reset-code": { effect: "write", agent: false },
	},
	forms: { draft: { effect: "view" }, details: { effect: "write", fields: { store: { agent: false, describe: "Ask the person to move an errand to another store." }, labels: { describe: "assignee is who runs the errand, area where it is run." } } } },
	render: {
		"screen:list": async (_ctx, view) => {
			if (view.search.toLowerCase().includes("slowly")) await Bun.sleep(SLOW_MS);
			return list(view);
		},
		"screen:debug": () => ({ type: "page", children: [{ type: "text", text: JSON.stringify(state()) }] }),
	},
	async onPreview(_surface, name, payload) {
		const e = errands.find((x) => x.id === payload.rowId);
		const priority = (p: string) => p[0].toUpperCase() + p.slice(1);
		if (name === "done" && e) return { text: `Marks **${e.title}** done; it moves from *Open* to *Done*.`, marks: [{ kind: "change", row: e.id, from: "Open", to: "Done", note: "Section" }] };
		if (name === "urgent" && e)
			return {
				text: `Makes **${e.title}** urgent:\n\n- priority *High*\n- a note saying \`Urgent\``,
				marks: [
					{ kind: "change", row: e.id, form: "details", field: "priority", from: priority(e.priority), to: "High" },
					e.note ? { kind: "change", row: e.id, form: "details", field: "note", from: e.note, to: `${e.note} (urgent)` } : { kind: "add", row: e.id, form: "details", field: "note", to: "Urgent" },
				],
			};
		if (name === "remove" && e) return { text: `Removes **${e.title}** from the list for good.`, marks: [{ kind: "remove", row: e.id }, ...(e.note ? [{ kind: "remove" as const, row: e.id, form: "details", field: "note", from: e.note }] : [])] };
		if (name === "done-all") {
			const titles = (payload.rowIds as string[]).map((id) => errands.find((x) => x.id === id)?.title ?? id);
			const open = errands.filter((x) => !x.done).length;
			return {
				text: `Marks ${titles.length} errands done:\n\n${titles.map((t) => `- ${t}`).join("\n")}`,
				marks: [...(payload.rowIds as string[]).map((id) => ({ kind: "change" as const, row: id, from: "Open", to: "Done" })), { kind: "change", list: "summary", item: "open", note: "Open errands", from: String(open), to: String(open - titles.length) }],
			};
		}
		if (name === "pay") return { unavailable: "The amount comes from the store at checkout." };
		if (name === "open-map") {
			await Bun.sleep(2500);
			return { text: "Opens the map." };
		}
		return null;
	},
	onEvent(_surface, name, payload, ctx, { instance }) {
		counts[name] = (counts[name] ?? 0) + 1;
		const find = (id: unknown) => errands.find((e) => e.id === id);
		let result: { data: unknown } | undefined;
		if (name === "new-errand") drafts.set(instance, { title: "", store: "hardware", urgent: false, related: [] });
		else if (name === "dialog-close") drafts.delete(instance);
		else if (name === "field" && payload.form === "draft") {
			const draft = drafts.get(instance);
			if (draft) (draft as Record<string, unknown>)[payload.field] = payload.value;
		} else if (name === "field" && payload.form === "details") {
			const e = find(payload.rowId);
			if (e) (e as Record<string, unknown>)[payload.field] = payload.value;
		} else if (name === "add") {
			const draft = drafts.get(instance);
			if (!draft) throw new Error("No draft is open");
			const id = `e${next++}`;
			errands.push(errand(id, draft.title, draft.store, false, draft.related));
			drafts.delete(instance);
			result = { data: { id } };
		} else if (name === "done") {
			const e = find(payload.rowId);
			if (e) {
				e.done = true;
				ctx.toast(`Marked “${e.title}” done`, "success", { id: "undo", label: "Undo", payload: { id: e.id } });
			}
		} else if (name === "urgent") {
			const e = find(payload.rowId);
			if (e) {
				e.priority = "high";
				e.note = e.note ? `${e.note} (urgent)` : "Urgent";
			}
		} else if (name === "undo") {
			const e = find(payload.id);
			if (e) e.done = false;
		} else if (name === "done-all") for (const id of payload.rowIds) find(id) && (find(id)!.done = true);
		else if (name === "pay") paid.push(payload.rowId);
		else if (name === "remove") {
			errands = errands.filter((e) => e.id !== payload.rowId);
			removed.push(payload.rowId);
		} else if (name === "copy-list") ctx.copy(errands.filter((e) => !e.done).map((e) => e.title).join(", "));
		else if (name === "show-debug") ctx.navigate("debug");
		else if (name === "reset-code") {
			const e = find(payload.rowId);
			if (e) e.code = "";
		}
		ctx.invalidate();
		return result;
	},
});
