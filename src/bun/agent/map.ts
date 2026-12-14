// A plugin's interaction map: what its screens let an agent do, as text an agent reads once and
// then acts from without reading a screen for its structure. It's made from what the plugin
// declares (actions, forms, views) and from what its screens render: filters, toolbar actions and
// the dialogs they open, each table's row actions by the section a row is in, a row's forms, and
// the forms and actions on the page. It names no row and gives no row's values: reads do that.
import type { Action, Field, GroupLabel, Node, Row, Section } from "../../shared/protocol";
import { offerings } from "../../shared/actions";
import { formForAgents, forAgents, openDialog } from "./act";
import { labelled } from "./names";
import { effectNote, fieldDescribe, fieldKind, fillable, oneLine, personOnly, type Declared } from "./serialize";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const labelOf = (g: GroupLabel) => (typeof g === "string" ? g : g.label);
const idOf = (g: GroupLabel) => (typeof g === "string" ? g : (g.id ?? g.label));

/** Long field descriptions a map already gave, by text → the field that gave it: a repeat points back. */
export type Told = Map<string, string>;

/** Values listed for one tag or option list, at most. */
const VALUES_SHOWN = 12;

/**
 * What a field takes, as `fieldKind` says it, except tags: their values by name, never counted or
 * sampled, so a map stays the same while rows come and go.
 */
function kindOf(f: Field): string {
	if (f.type !== "tags") return fieldKind(f);
	const keys = f.keys.map((k) => `${labelled(k.label, k.key)}${k.flag ? " (true or false)" : !k.values?.length ? "" : k.values.length > VALUES_SHOWN ? " (one of many: name it by its words)" : ` (${k.values.join(", ")}${k.freeform ? ", or any" : ""})`}`);
	return `tags, set with {"<tag>": "<value>"}: ${keys.join(", ")}`;
}

/** The most of a field's `describe` a map gives (characters). */
const FIELD_DESCRIBE = 400;

/**
 * A field as the map lists it: its label (its id where they differ) and what it takes, then what
 * the plugin's declaration says to agents about it (`fields.<id>.describe`): what its values
 * mean, which a label alone doesn't say (a tag "Parent" makes the row a subtask).
 */
export function fieldSpec(f: Field, declared: Declared, form: string, told?: Told): string | null {
	const name = labelled(oneLine(f.label || f.id), f.id);
	const kept = personOnly(declared, form, f.id);
	if (kept) return `${name} (person only${kept.describe ? `: ${clip(oneLine(kept.describe), 160)}` : ""})`;
	if (!fillable(f)) return null;
	const said = fieldDescribe(declared, form, f.id).replace(/\.$/, "");
	const kind = said ? `${kindOf(f)}. ${clip(said, FIELD_DESCRIBE)}` : kindOf(f);
	if (told && kind.length > 70) {
		const before = told.get(kind);
		if (before) return `${name} (as ${before} above)`;
		told.set(kind, JSON.stringify(oneLine(f.label || f.id)));
	}
	return `${name} (${kind})`;
}

/** The open dialog's fillable fields with what each takes, as the map lists them with the action that opens it. Null without a dialog. */
export function dialogSpec(tree: Node, declared: Declared, told?: Told): string | null {
	const dialog = openDialog(tree);
	if (!dialog) return null;
	const fields = offerings(tree)
		.fields.filter((f): f is typeof f & { field: Field } => !f.control && f.dialog === dialog.id && formForAgents(declared, f.form))
		.map((f) => fieldSpec(f.field, declared, f.form, told))
		.filter((s): s is string => s !== null);
	const unique = [...new Set(fields)];
	return unique.length ? unique.join("; ") : "no fields";
}

/** Section ids → their label paths, as a table declares them. */
function sectionLabels(sections: Section[] | undefined, parent: string[] = [], map = new Map<string, string[]>()) {
	for (const s of sections ?? []) {
		map.set(s.id, [...parent, s.label]);
		sectionLabels(s.sections, [...parent, s.label], map);
	}
	return map;
}

/** The section a row is in, as reads head it ("Progressing › Working on"); "" without one. */
function sectionOf(row: Row, declared: Map<string, string[]>): string {
	const g = row.group;
	if (g === undefined) return "";
	const path = Array.isArray(g) ? g : [g];
	if (!path.length) return "";
	const first = declared.get(idOf(path[0]));
	return [...(first ?? [labelOf(path[0])]), ...path.slice(1).map((x) => declared.get(idOf(x))?.at(-1) ?? labelOf(x))].join(" › ");
}

export type MapInput = {
	screen: { id: string; title: string; default: boolean };
	/** The screen as it starts, and with its search and filters cleared (the same tree when nothing hides rows). */
	tree: Node;
	wide: Node;
	declared: Declared;
	/** The plugin is at `act`: actions, dialogs and fillable fields are listed. */
	acting: boolean;
	/** The trees with the dialog each `view` action opened, by `<table or "">\n<action id>`. */
	dialogs: Map<string, Node>;
	/** Per table, a row whose drawer is in `wide`: its forms stand for every row's. */
	samples: Map<string, string>;
	/** Shared by a plugin's screens. */
	told: Told;
};

/** An action's name in the map: its label, with its id where the label alone wouldn't do. */
const actionName = (a: Action, shared: Set<string>) => (shared.has(a.label.toLowerCase()) ? `${a.label} [${a.id}]` : labelled(a.label, a.id));

/** One action, a line: what it does, what it takes, whether it asks, and the fields of the dialog it opens. */
function actionLine(a: Action, o: MapInput, table: string, shared: Set<string>): string {
	const d = o.declared.actions[a.id];
	const note = effectNote(d?.effect, a.confirm !== undefined);
	const does = d?.describe ? clip(oneLine(d.describe).split(/(?<=[.!?])\s/)[0].replace(/\.$/, ""), 110) : "";
	const opened = o.dialogs.get(`${table}\n${a.id}`);
	const dialog = opened ? dialogSpec(opened, o.declared, o.told) : null;
	const menu = (a.menu ?? []).filter((m) => forAgents(o.declared, m.id));
	const parts = [
		does,
		a.input ? "Takes text" : "",
		/asks/.test(note) ? "Asks the person every time" : "",
		dialog ? `Opens a dialog; its values: ${dialog}` : "",
		menu.length ? `Or one of: ${menu.map((m) => labelled(m.label, m.id)).join(", ")}` : "",
	].filter(Boolean);
	return `- ${actionName(a, shared)}${parts.length ? `: ${parts.join(". ")}.` : ""}`;
}

/** Labels two of these actions share: those are named with their ids. */
function sharedLabels(actions: Action[]): Set<string> {
	const seen = new Map<string, Set<string>>();
	for (const a of actions) seen.set(a.label.toLowerCase(), (seen.get(a.label.toLowerCase()) ?? new Set()).add(a.id));
	return new Set([...seen].filter(([, ids]) => ids.size > 1).map(([label]) => label));
}

function tableLines(node: Extract<Node, { type: "table" }>, o: MapInput): string[] {
	const lines = [`Table ${node.id}: columns ${node.columns.map((c) => c.title || c.key).join(" · ")}.`];
	if (!o.acting) return lines;
	const all = (node.actions ?? []).filter((a) => forAgents(o.declared, a.id));
	const shared = sharedLabels(all);
	const declaredSections = sectionLabels(node.sections);
	// How many rows of each section offer each action, and how many rows each section has.
	const offered = new Map<string, Map<string, number>>();
	const total = new Map<string, number>();
	const visit = (r: Row) => {
		const section = sectionOf(r, declaredSections);
		total.set(section, (total.get(section) ?? 0) + 1);
		for (const a of all)
			if (!r.actions || r.actions.includes(a.id)) {
				const m = offered.get(a.id) ?? new Map<string, number>();
				offered.set(a.id, m.set(section, (m.get(section) ?? 0) + 1));
			}
		r.children?.forEach(visit);
	};
	node.rows.forEach(visit);
	if (all.length) {
		lines.push("Row actions (pass row):", ...all.map((a) => actionLine(a, o, node.id, shared)));
		if (!total.size) lines.push("No rows now, so which of them a row offers isn't known.");
		else {
			const everywhere = all.filter((a) => [...total].every(([s, n]) => offered.get(a.id)?.get(s) === n));
			const never = all.filter((a) => !offered.has(a.id));
			const rest = all.filter((a) => !everywhere.includes(a) && !never.includes(a));
			const parts: string[] = [];
			if (everywhere.length) parts.push(`Every row: ${everywhere.map((a) => actionName(a, shared)).join(", ")}`);
			for (const [s, n] of total) {
				const here = rest.filter((a) => offered.get(a.id)?.has(s));
				if (here.length) parts.push(`${s ? `In ${s}` : "Rows in no section"}: ${here.map((a) => `${actionName(a, shared)}${offered.get(a.id)!.get(s)! < n ? " (some rows)" : ""}`).join(", ")}`);
			}
			const empty = [...declaredSections.values()].map((p) => p.join(" › ")).filter((s) => !total.has(s));
			if (never.length) parts.push(`No row now${empty.length ? ` (sections without rows now: ${empty.join(", ")})` : ""}: ${never.map((a) => actionName(a, shared)).join(", ")}`);
			if (rest.length || never.length) lines.push(`Which rows offer them, by the section a row is in. ${parts.join(". ")}.`);
		}
	}
	const bulk = (node.bulkActions ?? []).filter((a) => forAgents(o.declared, a.id));
	if (bulk.length) lines.push(`On several rows at once (pass rows): ${bulk.map((a) => actionName(a, sharedLabels(bulk))).join(", ")}.`);
	return lines;
}

/** One screen's part of the map. */
export function screenMap(o: MapInput): string[] {
	const { tree, wide, declared } = o;
	const lines = [`## Screen ${JSON.stringify(o.screen.id)}: ${o.screen.title}${o.screen.default ? " (the default screen)" : ""}`];
	if (tree.type !== "page") return [...lines, "Not a page of filters, tables and forms: read it to see what it shows."];
	if (tree.search) lines.push("Search: view.search takes words.");
	for (const f of tree.filters ?? []) {
		const hidden = f.selected.length ? f.options.filter((x) => !f.selected.includes(x.value)).map((x) => x.label) : [];
		const options = f.options.length > 2 * VALUES_SHOWN ? [...f.options.slice(0, VALUES_SHOWN).map((x) => labelled(x.label, x.value)), `${f.options.length - VALUES_SHOWN} more`] : f.options.map((x) => labelled(x.label, x.value));
		lines.push(`Filter ${labelled(f.label, f.id)}: ${options.join(", ")}.${hidden.length ? ` It starts without ${hidden.join(", ")}: name them, or pass [] for all.` : ""}`);
	}
	for (const c of tree.controls ?? []) if ("options" in c && Array.isArray(c.options)) lines.push(`Control ${labelled(c.label ?? c.id, c.id)}: ${c.options.map((x) => labelled(x.label, x.value)).join(", ")}.`);
	if (o.acting) {
		const toolbar = (tree.actions ?? []).filter((a) => forAgents(declared, a.id));
		if (toolbar.length) lines.push("Toolbar actions (no row):", ...toolbar.map((a) => actionLine(a, o, "", sharedLabels(toolbar))));
	}
	const found = offerings(wide);
	const tables: Extract<Node, { type: "table" }>[] = [];
	const collect = (n: unknown): void => {
		if (!n || typeof n !== "object") return;
		if (Array.isArray(n)) return n.forEach(collect);
		const node = n as Node & Record<string, unknown>;
		// A table's rows carry their drawers, with tables of their own: those aren't the screen's.
		if (node.type === "table") return void tables.push(node as Extract<Node, { type: "table" }>);
		for (const [k, v] of Object.entries(node)) if (k !== "dialog" && v && typeof v === "object") collect(v);
	};
	collect(wide.type === "page" ? wide.children : []);
	for (const t of tables) {
		lines.push(...tableLines(t, o));
		if (!o.acting) continue;
		const sample = o.samples.get(t.id);
		const forms = new Map<string, string[]>();
		for (const f of found.fields) {
			if (f.control || f.dialog !== undefined || f.row === undefined || f.row !== sample || !formForAgents(declared, f.form)) continue;
			const spec = fieldSpec(f.field as Field, declared, f.form, o.told);
			if (spec) forms.set(f.form, [...(forms.get(f.form) ?? []), spec]);
		}
		for (const [form, fields] of forms) lines.push(`A row's fields, form ${form} (${declared.forms[form]?.effect === "write" ? "saves as it changes" : "a draft"}): ${[...new Set(fields)].join("; ")}.`);
		// What a row's drawer offers besides its row actions (an update's actions, a composer).
		const inner = [...new Map(found.actions.filter((a) => a.rows[0]?.id === sample && a.kind !== "row" && a.kind !== "bulk" && a.table === undefined && forAgents(declared, a.name)).map((a) => [a.name, a])).values()];
		if (sample !== undefined && inner.length) lines.push(`In a row's details: ${inner.map((a) => `${labelled(a.action.label, a.name)}${a.text ? " (takes text)" : ""}`).join(", ")}.`);
	}
	if (o.acting) {
		// Forms and actions on the page itself: settings, cards.
		const forms = new Map<string, string[]>();
		for (const f of found.fields) {
			if (f.control || f.dialog !== undefined || f.row !== undefined || !formForAgents(declared, f.form)) continue;
			const spec = fieldSpec(f.field as Field, declared, f.form, o.told);
			if (spec) forms.set(f.form, [...(forms.get(f.form) ?? []), spec]);
		}
		for (const [form, fields] of forms) lines.push(`Form ${form} on the screen (no row; ${declared.forms[form]?.effect === "write" ? "saves as it changes" : "a draft"}): ${[...new Set(fields)].join("; ")}.`);
		const onPage = [...new Map(found.actions.filter((a) => (a.kind === "card" || a.kind === "section") && !a.rows.length && a.table === undefined && a.dialog === undefined && forAgents(declared, a.name)).map((a) => [a.name, a])).values()];
		if (onPage.length) lines.push("Other actions on the screen (no row):", ...onPage.map((a) => actionLine(a.action, o, "", new Set())));
	}
	if (lines.length === 1) lines.push("Text to read; nothing to filter or act on.");
	return lines;
}

/** The rules every map starts with, by what the agent may do in the plugin and the tool changes go through. */
export function mapRules(acting: boolean, change: string): string[] {
	return [
		"Name a row by the person's own words for it (words from its title: a call says when they fit no row, or several) or by the id a read shows as {id: …}, so no read is needed to find a row. Read a screen for what its rows hold; this map already says what the screen offers, so never read one to learn that.",
		...(acting
			? [
					`Changes go through ${change}: an action by its label (with row for a row action, rows for several), a dialog's fields as values in the same call, text for an action that takes text, or values with row and no action to set a row's fields. Several changes in one plugin go together as steps in one call.`,
					'A tag (a label, a relation) is set as {"<tag>": "<value>"} in its field, and a value that is another row goes by words from that row\'s title. Changing tags of a row that exists needs old_values: each changed tag\'s value now, null for none; a refusal says what it holds.',
					"Changes ask the person in ToolBelt and wait for the answer.",
				]
			: ["Access is read only: say what the person can do in ToolBelt rather than claiming to have done it."]),
	];
}
