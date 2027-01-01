// The action resolver (docs/architecture.md, "Action resolver"): what a plugin's tree offers, and
// whether an event matches it. Pure code shared by the renderer, which builds every event payload
// through `payloadFor`, and the host, which checks every person's event (`checkEvent`) against
// the person's current tree before the plugin hears it. Agents resolve their addresses with
// `resolve`. It maps event names and payloads (`EventPayloads` in protocol.ts) back onto the tree,
// and `undeclared` finds action and form ids a tree uses without the plugin declaring them.
import { isRecurrence } from "./recurrence";
import { isTyped, plainText } from "./formats";
import { HUES, type Action, type PageSidebar, type Cell, type Dialog, type EventPayloads, type Facts, type Field, type Node, type Row, type TagValue, type TimelineEntry, type ViewDeclaration } from "./protocol";
import { flatSections, rowSection, tableGroups } from "./sections";
import { viewChange } from "./views";

export type FieldValue = EventPayloads["field"]["value"];

/**
 * Where an action event points in a tree. `row` is the row the action runs on: a table row, a
 * list item (with `list` to tell lists apart), or the row whose drawer (`pane`) holds the
 * timeline, composer, list or form that sends it. `card` is a boxed card's `id`. `list` with
 * `item` is a list's `open` action on that item; `form`, `field` and `tag` a `tags` field's
 * `open` on that pill, or its `create` for `tag.key` (with `text`, the typed search). `table`, `list` and `dialog` narrow where to look.
 */
export type ActionAddress = {
	kind: "action";
	action: string;
	row?: string;
	rows?: string[];
	table?: string;
	list?: string;
	item?: string;
	dialog?: string;
	card?: string;
	target?: string;
	timeline?: string;
	entry?: string;
	composer?: string;
	form?: string;
	field?: string;
	tag?: TagValue;
	text?: string;
	/** A page sidebar's (`ui.page-sidebar`): with `item`, that item's menu action; alone, its `add`. */
	sidebar?: string;
};

/** Where an action or field event points in a tree. */
export type Address =
	| ActionAddress
	/**
	 * `row`: the row whose drawer holds the form. `secret`: the renderer's mark on a Keychain-backed
	 * field. `currency`: a money field's currency beside an empty amount (`value` null).
	 */
	| { kind: "field"; form: string; field: string; row?: string; value: FieldValue; secret?: string; currency?: string }
	| { kind: "dialog-close"; dialog: string }
	| { kind: "reorder"; table: string; row: string; section: string; before: string | null; onto?: string }
	| { kind: "select"; table: string; row: string | null }
	| { kind: "sidebar-select"; sidebar: string; item: string }
	| { kind: "sidebar-reorder"; sidebar: string; item: string; before: string | null };

/** What an address or event resolved to in the tree. */
export type Resolved = {
	/** The event name sent to the plugin. */
	name: string;
	/** Exactly what the renderer sends. */
	payload: unknown;
	/** The action's definition in the tree. */
	action?: Action;
	/** Where it was found, in words: "row menu of 'Fix login' in table tasks". */
	place: string;
	/** The rows it acts on, with their titles. */
	rows: { id: string; title: string }[];
	confirm?: string;
};

export type Refused = { refused: string };

/** An action and its split-button alternatives (`Action.menu`), which send their own ids with the same payload. */
export const withAlternatives = (actions: Action[]): Action[] => actions.flatMap((a) => [a, ...(a.menu ?? [])]);

/** A timeline entry's actions; editing in place (`edit`) comes first. */
export const entryActions = (node: Extract<Node, { type: "timeline" }>, e: TimelineEntry): Action[] => {
	const all = [...(node.edit ? [node.edit] : []), ...(node.actions ?? [])];
	return e.actions ? all.filter((a) => a === node.edit || e.actions!.includes(a.id)) : all;
};

/**
 * Events from inside a row's drawer carry that row's id as `rowId` (replacing one the event
 * had). A list item's own action there names its item as the list's `open` does, `{ list, item }`.
 */
export const inPane = (payload: Record<string, unknown>, row: string | undefined): Record<string, unknown> =>
	row === undefined ? payload : { ...payload, rowId: row };

/**
 * The payload the renderer sends for an address, keys in the renderer's order. A row action's
 * `rowId` comes first; inside a drawer (timeline, composer, list `open`, tag `open`/`create`) it comes last,
 * where the drawer adds it.
 */
export function payloadFor(address: Address): Record<string, unknown> {
	switch (address.kind) {
		case "field":
			return {
				form: address.form,
				field: address.field,
				value: address.value,
				...(address.currency !== undefined ? { currency: address.currency } : {}),
				...(address.secret !== undefined ? { secret: address.secret } : {}),
				...(address.row !== undefined ? { rowId: address.row } : {}),
			};
		case "dialog-close":
			return { dialog: address.dialog };
		case "select":
			return { table: address.table, rowId: address.row };
		case "sidebar-select":
			return { sidebar: address.sidebar, item: address.item };
		case "sidebar-reorder":
			return { sidebar: address.sidebar, item: address.item, before: address.before };
		case "reorder":
			return address.onto !== undefined
				? { table: address.table, rowId: address.row, section: address.section, before: null, onto: address.onto }
				: { table: address.table, rowId: address.row, section: address.section, before: address.before };
	}
	const a = address;
	// A page sidebar's item action, or its `add`: `{ sidebar, item }` / `{ sidebar }`.
	if (a.sidebar !== undefined) return { sidebar: a.sidebar, ...(a.item !== undefined ? { item: a.item } : {}), ...(a.text !== undefined ? { text: a.text } : {}) };
	const tail = a.timeline !== undefined || a.composer !== undefined || a.item !== undefined || a.form !== undefined;
	const rowId = a.row ?? a.card;
	const p: Record<string, unknown> = {};
	if (rowId !== undefined && !tail) p.rowId = rowId;
	if (a.rows !== undefined) p.rowIds = [...a.rows];
	if (a.target !== undefined) p.target = a.target;
	if (a.timeline !== undefined) (p.timeline = a.timeline), (p.entryId = a.entry);
	if (a.item !== undefined) (p.list = a.list), (p.item = a.item);
	if (a.form !== undefined) (p.form = a.form), (p.field = a.field), (p.key = a.tag?.key), a.tag?.value !== undefined && (p.value = a.tag.value);
	if (a.composer !== undefined) p.composer = a.composer;
	if (a.dialog !== undefined) p.dialog = a.dialog;
	if (a.text !== undefined) p.text = a.text;
	if (rowId !== undefined && tail) p.rowId = rowId;
	return p;
}

// ── What a tree offers ───────────────────────────────────────────────────

type Table = Extract<Node, { type: "table" }>;
type Control = Extract<Node, { type: "segmented" | "choice" }>;

/** Where in a tree an action is offered. */
export type OfferKind = "toolbar" | "dialog" | "row" | "detail" | "bulk" | "card" | "section" | "item" | "open" | "tag" | "entry" | "composer" | "floating" | "suggestion" | "sidebar";

/** A place the renderer sends an action event from, with the payload it sends. */
type Offer = {
	name: string;
	kind: OfferKind;
	action: Action;
	place: string;
	/** The payload without its optional parts. */
	base: Record<string, unknown>;
	/** Values `target` may take (a row's `targets` for the action). */
	targets?: string[];
	/** The event carries what was written (`input` actions, composers, timeline edits). */
	text: boolean;
	/** Bulk actions: the table whose rows `rowIds` names. */
	bulk?: Map<string, string>;
	rows: { id: string; title: string }[];
	table?: string;
	list?: string;
	dialog?: string;
	holder: Holder;
	/** An item's own action: the item, and the declared list its node names (`of`). */
	item?: ListedItem;
	of?: string;
	/** A page sidebar's item action or `add` (kind `sidebar`): the sidebar's id. */
	sidebar?: string;
};

/** An item of a list in a row's drawer (a `list` node's item, a `timeline`'s entry) as agents name it: its id and its words. */
export type ListedItem = { id: string; text: string };

/** A list item's words: its section's heading (`group`), then its number and title: "Part of → #130 Donation list". */
export const listItemText = (item: { title: string; prefix?: { text: string } }, group?: string) => `${group ? `${group} → ` : ""}${item.prefix?.text ? `${item.prefix.text} ` : ""}${item.title}`.replace(/\s+/g, " ").trim();

/** A timeline entry's words: its text on one line. */
export const entryText = (e: TimelineEntry) => `${e.title ? `${e.title}: ` : ""}${e.text}`.replace(/\s+/g, " ").trim();

/**
 * What holds an action or a form: the page itself, a row (its drawer, or its own actions) of a
 * table, or the open dialog. With the holder's facts as rendered (declared mode).
 */
export type Holder = { kind: "page"; facts?: Facts } | { kind: "row"; table: string; row: string; facts?: Facts } | { kind: "dialog"; dialog: string; facts?: Facts } | { kind: "sidebar"; sidebar: string; item: string; facts?: Facts };

type FieldSpot = { form: string; field: Field | Control; row?: string; place: string; dialog?: string; /** A `form` node's title; absent for page controls. */ title?: string; control: boolean; holder: Holder };

type Offered = {
	offers: Offer[];
	fields: FieldSpot[];
	tables: { node: Table; pane?: string; titles: Map<string, string> }[];
	pages: Extract<Node, { type: "page" }>[];
	/** Every page sidebar (`ui.page-sidebar`). */
	sidebars: PageSidebar[];
	/** Every action id the tree uses, offered now or not (a table's actions without rows), with a place. */
	actionIds: Map<string, string>;
	/** Every form id (`form` nodes), and every control (`segmented`, `choice`) id, with a place. */
	formIds: Map<string, string>;
	controlIds: Map<string, string>;
	/** Every `form` node, with what holds it (a form without fields has no field spot). */
	forms: { id: string; holder: Holder; place: string }[];
	/** Every row drawer the tree carries (a lazy one that wasn't sent isn't here). */
	panes: { table: string; row: string; facts?: Facts }[];
	/** Every `list` and `timeline` node that names a declared list (`of`): its items in order, each with the action ids it offers. */
	lists: { of: string; node: string; holder: Holder; items: (ListedItem & { actions: string[] })[] }[];
};

const cellText = (cell: Cell | undefined): string =>
	cell === undefined || cell === null ? "" : typeof cell === "object" ? plainText(isTyped(cell) ? cell : cell.text) : String(cell);
const quote = (s: string) => JSON.stringify(s.length > 64 ? `${s.slice(0, 63)}…` : s);

/** Everything a tree offers the person: actions, fields, tables and pages. */
function offered(tree: Node): Offered {
	const out: Offered = { offers: [], fields: [], tables: [], pages: [], sidebars: [], actionIds: new Map(), formIds: new Map(), controlIds: new Map(), forms: [], panes: [], lists: [] };
	const uses = (ids: Map<string, string>, id: string, place: string) => void (ids.has(id) || ids.set(id, place));
	const usesActions = (actions: Action[] | undefined, place: string) => withAlternatives(actions ?? []).forEach((a) => uses(out.actionIds, a.id, place));
	type Ctx = { pane?: { row: string; title: string; table: string; facts?: Facts }; dialog?: Dialog; page?: Facts };
	const holderOf = (ctx: Ctx): Holder =>
		ctx.pane ? { kind: "row", table: ctx.pane.table, row: ctx.pane.row, ...(ctx.pane.facts ? { facts: ctx.pane.facts } : {}) } : ctx.dialog ? { kind: "dialog", dialog: ctx.dialog.id, ...(ctx.dialog.facts ? { facts: ctx.dialog.facts } : {}) } : { kind: "page", ...(ctx.page ? { facts: ctx.page } : {}) };
	const inDrawer = (ctx: Ctx, place: string) => (ctx.pane ? `${place} in the drawer of ${quote(ctx.pane.title || ctx.pane.row)}` : place);
	const paneRows = (ctx: Ctx) => (ctx.pane ? [{ id: ctx.pane.row, title: ctx.pane.title }] : []);
	const offer = (ctx: Ctx, o: Omit<Offer, "base" | "rows" | "text" | "place" | "holder"> & { base: Record<string, unknown>; place: string; text?: boolean; rows?: Offer["rows"]; holder?: Holder }) => {
		uses(out.actionIds, o.name, inDrawer(ctx, o.place));
		out.offers.push({ ...o, base: inPane(o.base, ctx.pane?.row), place: inDrawer(ctx, o.place), text: o.text ?? !!o.action.input, rows: o.rows ?? paneRows(ctx), ...(ctx.dialog ? { dialog: ctx.dialog.id } : {}), holder: o.holder ?? holderOf(ctx) });
	};
	const control = (c: Control, ctx: Ctx) => {
		const place = inDrawer(ctx, `control ${quote(c.label ?? c.id)}`);
		uses(out.controlIds, c.id, place);
		out.fields.push({ form: c.id, field: c, row: ctx.pane?.row, place, control: true, ...(ctx.dialog ? { dialog: ctx.dialog.id } : {}), holder: holderOf(ctx) });
	};

	const table = (node: Table, ctx: Ctx) => {
		// `contextSelect`: a context row acts as the row it stands for, and its events name that row.
		const standFor = new Map<string, string>();
		const titles = new Map<string, string>();
		const key = node.columns[0]?.key;
		const index = (rows: Row[]) =>
			rows.forEach((r) => {
				if (node.contextSelect && r.context !== undefined) standFor.set(r.id, r.context);
				if (!titles.has(r.id) || r.context === undefined) titles.set(r.id, key ? cellText(r.cells[key]) : "");
				if (r.children) index(r.children);
			});
		index(node.rows);
		const as = (id: string) => standFor.get(id) ?? id;
		out.tables.push({ node, pane: ctx.pane?.row, titles });
		const all = node.actions ?? [];
		if (node.tagOpen) uses(out.actionIds, node.tagOpen.id, inDrawer(ctx, `table ${quote(node.id)}`));
		usesActions(all, inDrawer(ctx, `table ${quote(node.id)}`));
		const visit = (r: Row) => {
			const id = as(r.id);
			const title = titles.get(r.id) ?? "";
			const rows = [{ id, title }];
			const acts = r.actions ? all.filter((a) => r.actions!.includes(a.id)) : all;
			// `tagOpen` (`ui.cell-tag-open`): each pill with a value, sent with its row.
			if (node.tagOpen)
				for (const tag of cellTags(r)) offer(ctx, { name: node.tagOpen.id, kind: "tag", action: node.tagOpen, place: `pill ${quote(tag.text)} of row ${quote(title || r.id)} in table ${quote(node.id)}`, base: { table: node.id, rowId: id, tag: tag.value }, rows, table: node.id, text: false });
			for (const a of acts)
				for (const x of [a, ...(a.menu ?? [])]) {
					const targets = [...(r.targets?.[x.id] ?? []), ...(x !== a ? (r.targets?.[a.id] ?? []) : [])].map((t) => t.id);
					offer(ctx, { name: x.id, kind: "row", action: x, place: `row ${quote(title || r.id)} in table ${quote(node.id)}`, base: { rowId: id }, targets, rows, table: node.id, holder: { kind: "row", table: node.id, row: id, ...(r.facts ? { facts: r.facts } : {}) } });
				}
			if (r.pane) {
				out.panes.push({ table: node.id, row: id, ...(r.facts ? { facts: r.facts } : {}) });
				for (const n of r.pane) walk(n, { ...ctx, pane: { row: id, title, table: node.id, ...(r.facts ? { facts: r.facts } : {}) } });
			}
			else
				for (const d of r.details ?? [])
					for (const a of d.actions ?? []) {
						const on = d.actionRow !== undefined ? as(d.actionRow) : id;
						offer(ctx, {
							name: a.id,
							kind: "detail",
							action: a,
							place: `detail ${quote(d.label)} of row ${quote(title || r.id)} in table ${quote(node.id)}`,
							base: { rowId: on, ...(d.target !== undefined ? { target: d.target } : {}) },
							rows: [{ id: on, title: titles.get(d.actionRow ?? r.id) ?? "" }],
							table: node.id,
							holder: { kind: "row", table: node.id, row: id, ...(r.facts ? { facts: r.facts } : {}) },
						});
					}
			r.children?.forEach(visit);
		};
		node.rows.forEach(visit);
		// `Section.more`: what a section leaves out, sent with the table and section.
		for (const s of flatSections(node.sections))
			if (s.more) offer(ctx, { name: s.more.id, kind: "section", action: s.more, place: `section ${quote(s.label)} of table ${quote(node.id)}`, base: { table: node.id, section: s.id }, rows: [], table: node.id, text: false });
		// `groupAdd` (`ui.group-add`): a button on each group header that takes it, sent with the table and the group's path.
		if (node.groupAdd)
			for (const g of tableGroups(node.sections, node.rows))
				if (g.add) offer(ctx, { name: node.groupAdd.id, kind: "section", action: node.groupAdd, place: `group ${quote(g.label)} of table ${quote(node.id)}`, base: { table: node.id, groups: g.path }, rows: [], table: node.id, text: false });
		for (const a of withAlternatives(node.bulkActions ?? []))
			offer(ctx, { name: a.id, kind: "bulk", action: a, place: `bulk actions of table ${quote(node.id)}`, base: {}, bulk: titles, rows: [], table: node.id });
	};

	// A page sidebar (`ui.page-sidebar`): each item's menu, sent with the sidebar and the item, and its `add`.
	const sidebar = (node: PageSidebar, ctx: Ctx) => {
		out.sidebars.push(node);
		const all = node.actions ?? [];
		usesActions(all, `sidebar ${quote(node.id)}`);
		for (const it of node.items) {
			const acts = it.actions ? all.filter((a) => it.actions!.includes(a.id)) : all;
			for (const a of withAlternatives(acts))
				offer(ctx, { name: a.id, kind: "sidebar", action: a, place: `item ${quote(it.title)} in sidebar ${quote(node.id)}`, base: { sidebar: node.id, item: it.id }, rows: [{ id: it.id, title: it.title }], sidebar: node.id, holder: { kind: "sidebar", sidebar: node.id, item: it.id, ...(it.facts ? { facts: it.facts } : {}) } });
		}
		if (node.add) offer(ctx, { name: node.add.id, kind: "sidebar", action: node.add, place: `the add button of sidebar ${quote(node.id)}`, base: { sidebar: node.id }, rows: [], sidebar: node.id });
	};

	const walk = (node: Node, ctx: Ctx): void => {
		switch (node.type) {
			case "page":
				out.pages.push(node);
				if (node.facts) ctx = { ...ctx, page: node.facts };
				for (const a of withAlternatives(node.actions ?? [])) offer(ctx, { name: a.id, kind: "toolbar", action: a, place: "toolbar", base: {} });
				node.controls?.forEach((c) => control(c, ctx));
				if (node.sidebar) sidebar(node.sidebar, ctx);
				node.children.forEach((c) => walk(c, ctx));
				if (node.dialog) {
					const d = node.dialog;
					const inDialog = { ...ctx, pane: undefined, dialog: d };
					// Dialog buttons send directly: no confirmation or input step.
					for (const a of withAlternatives(d.actions ?? [])) offer(inDialog, { name: a.id, kind: "dialog", action: a, place: `dialog ${quote(d.title)}`, base: { dialog: d.id }, text: false });
					d.children.forEach((c) => walk(c, inDialog));
				}
				return;
			case "floating":
				for (const a of node.actions ?? []) offer(ctx, { name: a.id, kind: "floating", action: a, place: "floating window", base: {}, text: false });
				for (const s of node.suggestions ?? []) offer(ctx, { name: s.id, kind: "suggestion", action: { id: s.id, label: s.label }, place: "suggestions", base: {}, text: false });
				node.children.forEach((c) => walk(c, ctx));
				return;
			case "stack":
				node.children.forEach((c) => walk(c, ctx));
				return;
			case "card":
				usesActions(node.actions, inDrawer(ctx, `card ${quote(node.title ?? node.id ?? "")}`));
				if (ctx.pane)
					// A drawer section: plain buttons, sent with the drawer's row.
					for (const a of node.actions ?? []) offer(ctx, { name: a.id, kind: "section", action: a, place: `section ${quote(node.title ?? node.id ?? "")}`, base: {} });
				else
					for (const a of withAlternatives(node.actions ?? []))
						offer(ctx, { name: a.id, kind: "card", action: a, place: `card ${quote(node.title ?? node.id ?? "")}`, base: node.id !== undefined ? { rowId: node.id } : {} });
				node.pinned?.forEach((c) => walk(c, ctx));
				node.children.forEach((c) => walk(c, ctx));
				return;
			case "table":
				return table(node, ctx);
			case "list":
				if (node.open) uses(out.actionIds, node.open.id, inDrawer(ctx, `list ${quote(node.id)}`));
				if (node.of !== undefined) out.lists.push({ of: node.of, node: `list ${quote(node.id)}`, holder: holderOf(ctx), items: node.items.map((it) => ({ id: it.id, text: listItemText(it, node.group), actions: withAlternatives(it.actions ?? []).map((a) => a.id) })) });
				for (const it of node.items) {
					const listed = node.of !== undefined ? { of: node.of, item: { id: it.id, text: listItemText(it, node.group) } } : {};
					for (const a of withAlternatives(it.actions ?? []))
						offer(ctx, { name: a.id, kind: "item", action: a, place: `item ${quote(it.title)} in list ${quote(node.id)}`, base: ctx.pane ? { list: node.id, item: it.id } : { rowId: it.id }, rows: [{ id: it.id, title: it.title }], list: node.id, ...listed });
					if (node.open)
						offer(ctx, { name: node.open.id, kind: "open", action: node.open, place: `item ${quote(it.title)} in list ${quote(node.id)}`, base: { list: node.id, item: it.id }, text: false, rows: [{ id: it.id, title: it.title }], list: node.id, ...listed });
				}
				return;
			case "form":
				uses(out.formIds, node.id, inDrawer(ctx, `form ${quote(node.id)}`));
				out.forms.push({ id: node.id, holder: holderOf(ctx), place: inDrawer(ctx, `form ${quote(node.id)}`) });
				for (const f of node.fields) {
					if (f.type === "tags" && f.open) uses(out.actionIds, f.open.id, inDrawer(ctx, `field ${quote(f.label || f.id)} of form ${quote(node.id)}`));
					if (f.type === "tags" && f.create) uses(out.actionIds, f.create.id, inDrawer(ctx, `field ${quote(f.label || f.id)} of form ${quote(node.id)}`));
					out.fields.push({ form: node.id, field: f, row: ctx.pane?.row, place: inDrawer(ctx, `field ${quote(f.label || f.id)} of form ${quote(node.id)}`), control: false, ...(node.title ? { title: node.title } : {}), ...(ctx.dialog ? { dialog: ctx.dialog.id } : {}), holder: holderOf(ctx) });
					if (f.type === "tags" && f.open)
						for (const t of f.value)
							offer(ctx, { name: f.open.id, kind: "tag", action: f.open, place: `field ${quote(f.label || f.id)} of form ${quote(node.id)}`, base: { form: node.id, field: f.id, key: t.key, value: t.value }, text: false });
					// `create`: from the Add value picker of each key that takes a value, with the typed search or without.
					if (f.type === "tags" && f.create)
						for (const k of f.keys.filter((k) => !k.flag))
							for (const text of [false, true])
								offer(ctx, { name: f.create.id, kind: "tag", action: f.create, place: `key ${quote(k.label)} of field ${quote(f.label || f.id)} of form ${quote(node.id)}`, base: { form: node.id, field: f.id, key: k.key }, text });
				}
				return;
			case "conversation":
				if (node.more) offer(ctx, { name: node.more.id, kind: "section", action: node.more, place: `earlier messages of conversation ${quote(node.id)}`, base: {}, text: false });
				return;
			case "timeline":
				usesActions([...(node.edit ? [node.edit] : []), ...(node.actions ?? [])], inDrawer(ctx, `timeline ${quote(node.id)}`));
				if (node.of !== undefined) out.lists.push({ of: node.of, node: `timeline ${quote(node.id)}`, holder: holderOf(ctx), items: node.entries.map((e) => ({ id: e.id, text: entryText(e), actions: entryActions(node, e).map((a) => a.id) })) });
				for (const e of node.entries)
					for (const a of entryActions(node, e))
						offer(ctx, { name: a.id, kind: "entry", action: a, place: `entry ${quote(e.id)} of timeline ${quote(node.id)}`, base: { timeline: node.id, entryId: e.id }, text: a === node.edit || !!a.input, ...(node.of !== undefined ? { of: node.of, item: { id: e.id, text: entryText(e) } } : {}) });
				return;
			case "composer":
				offer(ctx, { name: node.action.id, kind: "composer", action: node.action, place: `composer ${quote(node.id)}`, base: { composer: node.id }, text: true });
				if (node.voice?.note?.action) offer(ctx, { name: node.voice.note.action.id, kind: "composer", action: node.voice.note.action, place: `voice note of composer ${quote(node.id)}`, base: { composer: node.id }, text: false });
				return;
			case "segmented":
			case "choice":
				return control(node, ctx);
			default:
				return;
		}
	};
	walk(tree, {});
	return out;
}

// ── Checking events ──────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: unknown, b: unknown) => a === b || (typeof a === "object" && a !== null && JSON.stringify(a) === JSON.stringify(b));
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const refuse = (refused: string): Refused => ({ refused });
const nonEmpty = (v: unknown) => typeof v === "string" && v.trim() !== "";

/** The payload's keys are exactly these (absent optional ones allowed). */
function onlyKeys(p: Record<string, unknown>, required: string[], optional: string[] = []): string | null {
	for (const k of required) if (!(k in p)) return `its payload has no ${k}`;
	for (const k of Object.keys(p)) if (!required.includes(k) && !optional.includes(k)) return `its payload has an unexpected ${quote(k)}`;
	return null;
}

function fits(o: Offer, p: Record<string, unknown>, ignore: "target" | "text" | null = null): boolean {
	for (const [k, v] of Object.entries(o.base)) if (v !== undefined && !same(p[k], v)) return false;
	for (const k of Object.keys(p)) {
		if (o.base[k] !== undefined) continue;
		if (k === "target" && (ignore === "target" || o.targets?.includes(p.target as string))) continue;
		if (k === "text" && (ignore === "text" || o.text)) continue;
		if (k === "rowIds" && o.bulk) continue;
		return false;
	}
	if (o.text && ignore !== "text" && !nonEmpty(p.text)) return false;
	if (o.bulk && !(strings(p.rowIds) && p.rowIds.length > 0 && p.rowIds.every((id) => o.bulk!.has(id)))) return false;
	return true;
}

function matchAction(found: Offered, name: string, p: Record<string, unknown>, address?: ActionAddress, unique = false): Resolved | Refused {
	let named = found.offers.filter((o) => o.name === name);
	if (address?.table !== undefined) named = named.filter((o) => o.table === address.table);
	if (address?.list !== undefined) named = named.filter((o) => o.list === address.list);
	if (address?.dialog !== undefined) named = named.filter((o) => o.dialog === address.dialog);
	if (!named.length) return refuse(`${quote(name)} isn't offered on this screen`);
	const fitting = named.filter((o) => fits(o, p));
	const enabled = fitting.filter((o) => !o.action.disabled);
	if (unique && new Set(enabled.map((o) => o.place)).size > 1)
		return refuse(`${quote(name)} is offered in several places (${[...new Set(enabled.map((o) => o.place))].slice(0, 5).join("; ")})`);
	const o = enabled[0];
	if (o) {
		const rows = o.bulk ? (p.rowIds as string[]).map((id) => ({ id, title: o.bulk!.get(id) ?? "" })) : o.rows;
		return { name, payload: p, action: o.action, place: o.place, rows, ...(o.action.confirm !== undefined ? { confirm: o.action.confirm } : {}) };
	}
	if (fitting.length) return refuse(`${quote(name)} is disabled (${fitting[0]!.place})`);
	// Why nothing fits, most specific first.
	if (typeof p.rowId === "string" && !named.some((o) => o.base.rowId === p.rowId)) {
		const known = found.offers.some((o) => o.base.rowId === p.rowId) || found.tables.some((t) => t.titles.has(p.rowId as string));
		return refuse(known ? `${quote(name)} isn't offered for row ${quote(p.rowId)}` : `row ${quote(p.rowId)} isn't on the screen`);
	}
	if (typeof p.sidebar === "string" && typeof p.item === "string" && !named.some((o) => o.base.sidebar === p.sidebar && o.base.item === p.item)) {
		const sb = found.sidebars.find((x) => x.id === p.sidebar);
		return refuse(!sb ? `sidebar ${quote(p.sidebar)} isn't on the screen` : sb.items.some((it) => it.id === p.item) ? `${quote(name)} isn't offered for item ${quote(p.item)} of sidebar ${quote(sb.id)}` : `item ${quote(p.item)} isn't in sidebar ${quote(sb.id)}`);
	}
	if (named.some((o) => o.bulk) && "rowIds" in p) {
		const missing = strings(p.rowIds) ? p.rowIds.find((id) => !named.some((o) => o.bulk?.has(id))) : undefined;
		return refuse(missing !== undefined ? `row ${quote(missing)} isn't on the screen` : `${quote(name)} needs the rows it acts on`);
	}
	if (p.target !== undefined && named.some((o) => fits(o, p, "target"))) return refuse(`target ${quote(String(p.target))} isn't offered for ${quote(name)}`);
	if (named.some((o) => fits(o, p, "text"))) return refuse(named.some((o) => o.text) ? `${quote(name)} needs text` : `${quote(name)} takes no text`);
	return refuse(`${quote(name)} isn't offered there (${named[0]!.place})`);
}

/** Whether a field event's value has the shape its field's type takes. */
function valueFits(field: Field | Control, value: unknown): boolean {
	const str = typeof value === "string";
	switch (field.type) {
		case "segmented":
		case "choice":
		case "select":
			return str && field.options.some((o) => o.value === value);
		case "text":
			return str || (field.secret !== undefined && (value === null || value === false));
		case "textarea":
		case "datetime":
		case "combobox":
			return str;
		case "switch":
			return typeof value === "boolean";
		case "color":
			return str && (HUES as readonly string[]).includes(value);
		case "duration":
			return value === null || (typeof value === "number" && Number.isFinite(value));
		case "money":
			// Exact minor units of the field's currency, or one the person may pick.
			return value === null || (isRecord(value) && Object.keys(value).length === 2 && Number.isSafeInteger(value.minor) && typeof value.currency === "string" && (value.currency === field.currency || (field.currencies ?? []).includes(value.currency)));
		case "number":
			return value === null || (typeof value === "number" && Number.isFinite(value) && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max));
		case "recurrence":
			return value === null ? field.none !== undefined : typeof value === "string" ? (field.choices ?? []).some((c) => c.value === value) : isRecurrence(value);
		case "tags":
			return Array.isArray(value) && value.every((t) => isRecord(t) && typeof t.key === "string" && (t.value === undefined || typeof t.value === "string"));
		case "options":
			return Array.isArray(value) && value.every((o) => isRecord(o) && typeof o.text === "string" && (o.key === undefined || typeof o.key === "string") && (o.color === undefined || typeof o.color === "string"));
		case "environment":
			return (
				Array.isArray(value) &&
				value.every((e) => isRecord(e) && typeof e.key === "string" && typeof e.value === "string" && typeof e.selected === "boolean" && typeof e.secret === "boolean")
			);
	}
}

const secretOf = (f: Field | Control) => (f.type === "text" ? f.secret : f.type === "environment" ? f.secretPrefix : undefined);

function checkField(found: Offered, p: Record<string, unknown>, declared?: ViewDeclaration): Resolved | Refused {
	const bad = onlyKeys(p, ["form", "field", "value"], ["rowId", "secret", "currency"]);
	if (bad) return refuse(bad);
	if (typeof p.form !== "string" || typeof p.field !== "string") return refuse("its form and field must be text");
	if (p.rowId !== undefined && typeof p.rowId !== "string") return refuse("its rowId must be text");
	const named = found.fields.filter((s) => s.form === p.form && s.field.id === p.field);
	const spot = named.find((s) => s.row === p.rowId);
	if (!spot) {
		// A page control the SDK keeps in the view, even when the tree doesn't show it.
		if (p.rowId === undefined && p.secret === undefined && viewChange(declared, {}, "field", p)) return { name: "field", payload: p, place: `control ${quote(p.field)}`, rows: [] };
		if (!named.length) return refuse(`field ${quote(`${p.form}.${p.field}`)} isn't on the screen`);
		return refuse(p.rowId === undefined ? `field ${quote(`${p.form}.${p.field}`)} is in a row's drawer` : `field ${quote(`${p.form}.${p.field}`)} isn't in the drawer of row ${quote(p.rowId as string)}`);
	}
	if (p.secret !== undefined && p.secret !== secretOf(spot.field)) return refuse(`field ${quote(`${p.form}.${p.field}`)} isn't a secret field`);
	if (!valueFits(spot.field, p.value)) return refuse(`its value doesn't fit ${quote(`${p.form}.${p.field}`)} (a ${spot.field.type} field)`);
	if (p.currency !== undefined) {
		// A money field's currency beside an empty amount: one the field offers.
		const f = spot.field;
		if (f.type !== "money") return refuse(`field ${quote(`${p.form}.${p.field}`)} takes no currency`);
		if (p.value !== null) return refuse(`a currency goes with an empty amount only (${quote(`${p.form}.${p.field}`)})`);
		if (typeof p.currency !== "string" || (p.currency !== f.currency && !(f.currencies ?? []).includes(p.currency))) return refuse(`currency ${quote(String(p.currency))} isn't offered by ${quote(`${p.form}.${p.field}`)}`);
	}
	return { name: "field", payload: p, place: spot.place, rows: spot.row !== undefined ? [{ id: spot.row, title: "" }] : [] };
}

/** The table `id` as the tree has it (outside drawers, whose events carry another row). */
const tableOf = (found: Offered, id: unknown) => found.tables.find((t) => t.node.id === id && t.pane === undefined);

function checkBuiltIn(found: Offered, name: string, p: Record<string, unknown>, declared?: ViewDeclaration): Resolved | Refused | null {
	const ok = (place: string, rows: Resolved["rows"] = []): Resolved => ({ name, payload: p, place, rows });
	const page = found.pages[0];
	switch (name) {
		case "field":
			return checkField(found, p, declared);
		case "dialog-close": {
			const bad = onlyKeys(p, ["dialog"]);
			if (bad) return refuse(bad);
			const d = found.pages.find((pg) => pg.dialog?.id === p.dialog)?.dialog;
			return d ? ok(`dialog ${quote(d.title)}`) : refuse(`dialog ${quote(String(p.dialog))} isn't open`);
		}
		case "select": {
			const bad = onlyKeys(p, ["table", "rowId"]);
			if (bad) return refuse(bad);
			const t = tableOf(found, p.table);
			if (!t?.node.selectEvents) return refuse(`table ${quote(String(p.table))} doesn't send selections`);
			if (p.rowId === null) return ok(`table ${quote(t.node.id)}`);
			const ids = selectable(t.node);
			return typeof p.rowId === "string" && ids.has(p.rowId) ? ok(`table ${quote(t.node.id)}`, [{ id: p.rowId, title: t.titles.get(p.rowId) ?? "" }]) : refuse(`row ${quote(String(p.rowId))} isn't on the screen`);
		}
		case "reorder": {
			const bad = onlyKeys(p, ["table", "rowId", "section", "before"], ["onto"]);
			if (bad) return refuse(bad);
			const t = tableOf(found, p.table);
			if (!t?.node.reorder) return refuse(`table ${quote(String(p.table))} can't be reordered`);
			// With `contextSelect`, a context row's events name the row it stands for, never itself.
			const ids = t.node.contextSelect ? selectable(t.node) : t.titles;
			const has = (id: unknown) => typeof id === "string" && ids.has(id);
			if (!has(p.rowId)) return refuse(`row ${quote(String(p.rowId))} isn't on the screen`);
			if (p.before !== null && !has(p.before)) return refuse(`row ${quote(String(p.before))} isn't on the screen`);
			const sections = new Set(["", ...flatSections(t.node.sections).map((s) => s.id), ...t.node.rows.map((r) => rowSection(r, t.node.sections))]);
			if (typeof p.section !== "string" || !sections.has(p.section)) return refuse(`section ${quote(String(p.section))} isn't in table ${quote(t.node.id)}`);
			if (p.onto !== undefined) {
				if (t.node.reorderOnto === undefined) return refuse(`table ${quote(t.node.id)} takes no drops onto rows`);
				if (p.before !== null || typeof p.onto !== "string" || !selectable(t.node).has(p.onto)) return refuse(`row ${quote(String(p.onto))} isn't on the screen`);
			}
			return ok(`table ${quote(t.node.id)}`, [{ id: p.rowId as string, title: t.titles.get(p.rowId as string) ?? "" }]);
		}
		case "search": {
			const bad = onlyKeys(p, ["query"]);
			if (bad) return refuse(bad);
			if (typeof p.query !== "string") return refuse("its query must be text");
			return page?.search || declared?.search ? ok("search") : refuse("this screen has no search");
		}
		case "filter": {
			const bad = onlyKeys(p, ["filter", "values"]);
			if (bad) return refuse(bad);
			if (!strings(p.values)) return refuse("its values must be text");
			const shown = found.pages.some((pg) => pg.filters?.some((f) => f.id === p.filter));
			return shown || viewChange(declared, {}, name, p) ? ok(`filter ${quote(String(p.filter))}`) : refuse(`filter ${quote(String(p.filter))} isn't on the screen`);
		}
		case "filter-arrange": {
			const bad = onlyKeys(p, ["order", "grouped"]);
			if (bad) return refuse(bad);
			if (!strings(p.order) || !strings(p.grouped) || !p.grouped.every((g) => (p.order as string[]).includes(g))) return refuse("its order and grouped must be filter ids");
			if (declared?.arrange) return ok("filters");
			const filters = found.pages.flatMap((pg) => pg.filters ?? []);
			if (!filters.some((f) => f.group)) return refuse("this screen's filters can't be arranged");
			const ids = new Set(filters.map((f) => f.id));
			return p.order.length === ids.size && p.order.every((id) => ids.has(id)) ? ok("filters") : refuse("its order doesn't list this screen's filters");
		}
		case "section-focus": {
			const bad = onlyKeys(p, ["table", "sections"]);
			if (bad) return refuse(bad);
			if (!strings(p.sections)) return refuse("its sections must be section ids");
			const t = tableOf(found, p.table);
			if (!t || t.node.focus === undefined || !declared?.focus || !Object.hasOwn(declared.focus, t.node.id)) return refuse(`table ${quote(String(p.table))} has no section focus`);
			const known = new Set(flatSections(t.node.sections).map((s) => s.id));
			const missing = p.sections.find((id) => !known.has(id));
			return missing === undefined ? ok(`table ${quote(t.node.id)}`) : refuse(`section ${quote(missing)} isn't in table ${quote(t.node.id)}`);
		}
		case "sidebar-select": {
			const bad = onlyKeys(p, ["sidebar", "item"]);
			if (bad) return refuse(bad);
			const s = found.sidebars.find((x) => x.id === p.sidebar);
			if (!s) return refuse(`sidebar ${quote(String(p.sidebar))} isn't on the screen`);
			const it = s.items.find((x) => x.id === p.item);
			return it ? ok(`sidebar ${quote(s.id)}`, [{ id: it.id, title: it.title }]) : refuse(`item ${quote(String(p.item))} isn't in sidebar ${quote(s.id)}`);
		}
		case "sidebar-reorder": {
			const bad = onlyKeys(p, ["sidebar", "item", "before"]);
			if (bad) return refuse(bad);
			const s = found.sidebars.find((x) => x.id === p.sidebar);
			if (!s?.reorder) return refuse(`sidebar ${quote(String(p.sidebar))} can't be reordered`);
			const it = s.items.find((x) => x.id === p.item);
			if (!it) return refuse(`item ${quote(String(p.item))} isn't in sidebar ${quote(s.id)}`);
			if (p.before !== null && (p.before === p.item || !s.items.some((x) => x.id === p.before))) return refuse(`item ${quote(String(p.before))} isn't another item of sidebar ${quote(s.id)}`);
			return ok(`sidebar ${quote(s.id)}`, [{ id: it.id, title: it.title }]);
		}
		case "sort": {
			const bad = onlyKeys(p, ["table", "key", "desc"]);
			if (bad) return refuse(bad);
			if ((typeof p.key !== "string" && p.key !== null) || typeof p.desc !== "boolean") return refuse("its key must be text (or null: unsorted) and desc true or false");
			const t = tableOf(found, p.table);
			// `key: null` returns a table to unsorted.
			const shown = t?.node.columns.some((c) => (p.key === null || c.key === p.key) && c.sortable);
			return shown || viewChange(declared, {}, name, p) ? ok(`table ${quote(String(p.table))}`) : refuse(p.key === null ? `table ${quote(String(p.table))} can't be sorted` : `table ${quote(String(p.table))} can't be sorted by ${quote(p.key)}`);
		}
	}
	return null;
}

/** The pills in a row's cells that open something (`Tag.value`). */
const cellTags = (r: Row) => Object.values(r.cells).flatMap((c) => (c && typeof c === "object" && "tags" in c ? (c.tags ?? []).filter((t) => t.value !== undefined) : []));

/** Ids a table's events can name a row by: its rows', and with `contextSelect`, what context rows stand for. */
function selectable(node: Table): Set<string> {
	const ids = new Set<string>();
	const walk = (rows: Row[]) => rows.forEach((r) => (ids.add(node.contextSelect && r.context !== undefined ? r.context : r.id), r.children && walk(r.children)));
	walk(node.rows);
	return ids;
}

function check(tree: Node, name: string, payload: unknown, declared?: ViewDeclaration, address?: ActionAddress): Resolved | Refused {
	const p = payload === undefined ? {} : payload;
	if (!isRecord(p)) return refuse("its payload isn't an object");
	const found = offered(tree);
	if (address) return matchAction(found, name, p, address, true);
	const builtIn = checkBuiltIn(found, name, p, declared);
	// A plugin may name an action like a built-in event ("select"): what the tree offers decides.
	if (builtIn && !isRefused(builtIn)) return builtIn;
	if (builtIn && !found.offers.some((o) => o.name === name)) return builtIn;
	return matchAction(found, name, p);
}

/**
 * Whether a person's event matches what the tree offers: an action event (named by the action id)
 * offered at that place and not disabled, or a built-in event (`field`, `select`, `reorder`,
 * `dialog-close`, `search`, `filter`, `filter-arrange`, `sort`, `section-focus`,
 * `sidebar-select`, `sidebar-reorder`) naming things the tree has. View
 * events the SDK applies itself pass when the view declaration covers them.
 */
export function checkEvent(tree: Node, name: string, payload: unknown, declared?: ViewDeclaration): Resolved | Refused {
	return check(tree, name, payload, declared);
}

/** Resolves an address in a tree: the event to send, and what it acts on. An action offered in several places is refused. */
export function resolve(tree: Node, address: Address, declared?: ViewDeclaration): Resolved | Refused {
	if (address.kind === "action") return check(tree, address.action, payloadFor(address), declared, address);
	return check(tree, address.kind, payloadFor(address), declared);
}

export const isRefused = (r: Resolved | Refused): r is Refused => "refused" in r;

/** Everything a tree offers, with what holds each part: what `renderProblem` (declared.ts) checks a render by. */
export const treeParts = (tree: Node) => offered(tree);
export type TreeParts = ReturnType<typeof treeParts>;

/**
 * An action as a tree offers it, for agents choosing what to run (src/bun/agent): its id and
 * definition, where it is, the payload the renderer would send (without `rowIds`, `target` or
 * `text`), the rows it acts on, and what it takes.
 */
export type Offering = {
	name: string;
	kind: OfferKind;
	action: Action;
	place: string;
	payload: Record<string, unknown>;
	rows: { id: string; title: string }[];
	/** Values `target` may take. */
	targets: string[];
	/** It carries text (`input` actions, composers, timeline edits). */
	text: boolean;
	/** Bulk actions: the rows `rowIds` may name, with their titles. */
	bulk?: Map<string, string>;
	table?: string;
	list?: string;
	/** The open dialog it's in. */
	dialog?: string;
	/** An item's own action in a row's drawer: the row, the item, and the declared list it is of. */
	item?: ListedItem & { of: string; row: string };
	/** A page sidebar's item action or `add` (kind `sidebar`): the sidebar's id. */
	sidebar?: string;
};

/** A field as a tree offers it: its form, where it is (a row's drawer, a dialog) and its definition. */
export type FieldOffering = { form: string; field: Field | Control; row?: string; dialog?: string; title?: string; control: boolean; place: string };

/** Every action and field a tree offers, in tree order. */
export function offerings(tree: Node): { actions: Offering[]; fields: FieldOffering[] } {
	const found = offered(tree);
	return {
		actions: found.offers.map((o) => ({
			name: o.name,
			kind: o.kind,
			action: o.action,
			place: o.place,
			payload: o.base,
			rows: o.rows,
			targets: o.targets ?? [],
			text: o.text,
			...(o.bulk ? { bulk: o.bulk } : {}),
			...(o.table !== undefined ? { table: o.table } : {}),
			...(o.list !== undefined ? { list: o.list } : {}),
			...(o.dialog !== undefined ? { dialog: o.dialog } : {}),
			...(o.item && o.of !== undefined && o.holder.kind === "row" ? { item: { ...o.item, of: o.of, row: o.holder.row } } : {}),
			...(o.sidebar !== undefined ? { sidebar: o.sidebar } : {}),
		})),
		fields: found.fields.map((f) => ({ ...f })),
	};
}

/** What a tree calls things, for naming journaled changes: action labels by id, field labels by `form.field`, row titles by id (the first seen wins). */
export type ScreenNames = { actions: Map<string, string>; fields: Map<string, string>; rows: Map<string, string> };

/** Adds what a tree calls its actions, fields and rows to `into` (names already there stay). */
export function screenNames(tree: Node, into: ScreenNames = { actions: new Map(), fields: new Map(), rows: new Map() }): ScreenNames {
	const found = offered(tree);
	const add = (m: Map<string, string>, k: string, v: string | undefined) => void (v && !m.has(k) && m.set(k, v));
	for (const o of found.offers) {
		add(into.actions, o.name, o.action.label);
		for (const r of o.rows) add(into.rows, r.id, r.title);
		for (const [id, title] of o.bulk ?? []) add(into.rows, id, title);
	}
	for (const t of found.tables) for (const [id, title] of t.titles) add(into.rows, id, title);
	for (const sb of found.sidebars) for (const it of sb.items) add(into.rows, it.id, it.title);
	for (const f of found.fields) if (!f.control) add(into.fields, `${f.form}.${f.field.id}`, f.field.label);
	return into;
}

/** Whether a field's value has the shape its type takes (as `checkEvent` checks field events). */
export const fieldValueFits = (field: Field | Control, value: unknown) => valueFits(field, value);

/**
 * Why a tree can't be shown with these declarations (null: it can): an action id the plugin didn't
 * declare in `actions`, wherever the tree carries one (toolbars, rows, bulk actions, split-button
 * alternatives, cards, details, dialogs, lists, tags, timelines, composers, floating actions and
 * suggestions), a `form` not declared in `forms`, or a control (`segmented`, `choice`) that is
 * neither a declared view control of the surface nor a declared form.
 */
export function undeclared(tree: Node, declared: { actions?: Record<string, unknown>; forms?: Record<string, unknown>; view?: ViewDeclaration }): string | null {
	const found = offered(tree);
	const has = (o: object | undefined, id: string) => !!o && Object.hasOwn(o, id);
	for (const [id, place] of found.actionIds) if (!has(declared.actions, id)) return `action ${quote(id)} (${place}) isn't declared in actions`;
	for (const [id, place] of found.formIds) if (!has(declared.forms, id)) return `form ${quote(id)} (${place}) isn't declared in forms`;
	for (const [id, place] of found.controlIds)
		if (!has(declared.view?.controls, id) && !has(declared.forms, id)) return `${place} isn't a declared view control or form`;
	return null;
}
