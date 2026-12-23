// Agents acting (docs/agent-interface.md, "Acting"): pure helpers over a plugin tree. Which action or
// form an agent's names point to (`pickAction`, `pickForm`), field values in the shape each type
// takes (`coerce`), a dialog's current values for the approval, and what changed between two
// renders of the agent's acting instance (`changes`), what each target's details drawer shows
// for the approval's View details (`keepDetails`), and where an approval preview's marks sit in it
// (`placeMarks`, with ToolBelt's own for a form fill, `fillMarks`). No host state; the core runs them.
import { parseRecurrence, recurrenceProblem } from "../../shared/recurrence";
import { createHash } from "node:crypto";
import { fieldValueFits, offerings, type FieldOffering, type Offering } from "../../shared/actions";
import { sameFieldValue, type FieldExpect } from "../../shared/expect";
import { factsNamed, isDeclared, listsOf, passes, whenText } from "../../shared/declared";
import { HUES, PREVIEW_LIMITS, type ActionDeclaration, type Cell, type Column, type Declarations, type Effect, type Facts, type Field, type Node, type PageSidebar, type PreviewMark, type Row, type Section, type When } from "../../shared/protocol";
import { LIMITS } from "../../shared/package";
import type { ApprovalDetails, ChangeTarget, MarkPlace, PlacedMark, TargetSuffix } from "../../shared/agents";
import { labelled, unbracket } from "./names";
import { ruleText } from "./map";
import { currencyOf, isTyped, parseMoney, parseNumber, plainText } from "../../shared/formats";
import { cellText, choices, txt, fieldText, fillable, fieldKind, oneLine, personOnly, recurrenceChoices, redact, type Declared } from "./serialize";

/** Why a pick failed: the message for the agent, a fixed reason for the audit log (no text). */
export type Refusal = { refused: string; reason: string; missing?: MissingValue[] };
/**
 * A tag value no value of its key fits by its words (`coerce`): when the key's values are rows (a
 * relation), the caller may ask the screen's own search for those words before refusing.
 * `field` is the field as a refusal names it.
 */
export type MissingValue = { field: string; key: { key: string; label: string; values: string[]; unavailable?: Record<string, string> }; value: string };
/** The row isn't in the tree: the caller explains which part of the view hides it. */
export type MissingRow = { missingRow: string };

const norm = (s: string) => s.trim().toLowerCase();

/** How many letters to add, drop or change to make one word the other. */
export function editDistance(a: string, b: string): number {
	const d = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let prev = d[0];
		d[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const t = d[j];
			d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = t;
		}
	}
	return d[b.length];
}

/**
 * Where a declared plugin takes fields that a row's own forms don't have: the action whose dialog
 * has them all, in words for a refusal ("" when none or several dialogs do, or it isn't declared).
 */
function dialogFor(declared: Declared, keys: string[]): string {
	if (!isDeclared(declared) || !keys.length) return "";
	const has = (form: string, key: string) => Object.entries(declared.forms[form]?.fields ?? {}).some(([id, f]) => f.agent !== false && (norm(id) === norm(key) || (f.label !== undefined && norm(f.label) === norm(key))));
	const dialogs = Object.entries(declared.dialogs ?? {}).filter(([, d]) => d.agent !== false && keys.every((key) => (d.forms ?? []).some((form) => has(form, key))));
	const openers = Object.entries(declared.actions).filter(([, a]) => a.agent !== false && a.opens !== undefined && dialogs.some(([id]) => id === a.opens));
	if (!openers.length) return "";
	const said = openers.slice(0, 3).map(([id, a]) => {
		const list = a.on?.find((place) => place.startsWith("items:"));
		return `${labelled(a.label ?? id, id)}${list ? ` (on an item of the list ${listNamed(declared, list.slice("items:".length)).label}: pass row and item)` : ""}`;
	});
	return `${keys.length === 1 ? "It is a field" : "They are fields"} of the dialog that ${said.join(" or ")} opens: pass that action with ${keys.length === 1 ? "it" : "them"} as values.`;
}

/** Every field's id and label a plugin declares, in lower case: what counts as a field's name in it. */
const namesOf = new WeakMap<object, Set<string>>();
function fieldNames(declared: Declared): Set<string> {
	const made = namesOf.get(declared);
	if (made) return made;
	const names = new Set<string>();
	for (const form of Object.values(declared.forms ?? {}))
		for (const [id, f] of Object.entries(form.fields ?? {})) {
			names.add(norm(id));
			if (f.label) names.add(norm(f.label));
		}
	namesOf.set(declared, names);
	return names;
}
const quote = (s: string) => JSON.stringify(s.length > 64 ? `${s.slice(0, 63)}…` : s);
const list = (names: string[]) => (names.length ? names.join(", ") : "none");

/** A word without a possessive ending, so "Daniel's" fits a title that says "Daniel". */
export const bareWord = (word: string) => word.replace(/['’]s?$/, "");

/** Words a name is said with that say nothing of which row it is: "the passport task", "my notes on it". */
export const FILLER_WORDS = new Set(["a", "an", "the", "my", "our", "this", "that", "of", "for", "to", "on", "in", "from", "about", "with", "and", "one", "task", "tasks", "item", "items", "row", "rows", "entry", "entries"]);

/** Endings a word takes as it's used: a plural, a tense. */
const INFLECTIONS = new Set(["", "s", "es", "ed", "d", "ing", "e", "y", "ies", "ied"]);
/** Endings that make another word of the same stem: "renewal", "cancellation", "payment". */
const DERIVATIONS = new Set(["al", "als", "ion", "ions", "ation", "ations", "ment", "ments", "er", "ers", "ance", "ence"]);
/** No ending, or a last letter that is one only beside a longer ending. */
const BARE = new Set(["", "e", "y"]);
/** The letters a stem keeps before an inflection, and before a derivation (which a short stem doesn't carry: "state" isn't "station"). */
const STEM = { inflected: 3, derived: 5 };

/**
 * Whether two lower-case words are forms of one word: the same, or one stem (the letters they
 * share from the start) with a common ending each: "renewal" and "renew", "tasks" and "task",
 * "cancellation" and "cancel", "scheduling" and "schedule". The stem keeps three letters before an
 * inflection and five before a derivation, so "renew" isn't "review" and "state" isn't "station";
 * a doubled last letter belongs to the ending ("planning", "plan"); and a last "e" or "y" is an
 * ending only beside a longer one ("schedule" and "scheduling", "reply" and "replies"), so "plan"
 * isn't "plane", "part" isn't "party" and "store" isn't "story". Rules over letters, not a
 * dictionary: the same words always give the same answer.
 */
export function sameWord(a: string, b: string): boolean {
	if (a === b) return true;
	let p = 0;
	while (p < a.length && p < b.length && a[p] === b[p]) p++;
	const ending = (w: string) => {
		const rest = w.slice(p);
		return rest.length > 1 && rest[0] === w[p - 1] && !INFLECTIONS.has(rest) && !DERIVATIONS.has(rest) ? rest.slice(1) : rest;
	};
	if (p < STEM.inflected) return false;
	const [x, y] = [ending(a), ending(b)];
	if (BARE.has(x) && BARE.has(y)) return false;
	const kind = (e: string) => (INFLECTIONS.has(e) ? STEM.inflected : DERIVATIONS.has(e) ? STEM.derived : Infinity);
	return p >= Math.max(kind(x), kind(y));
}

const lettersOf = (s: string) => s.match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether a name has a word said for it: the word as written anywhere in it, or one of its words
 * in another form (`sameWord`). Both in lower case.
 */
export function hasWord(name: string, word: string): boolean {
	if (name.includes(word)) return true;
	const said = lettersOf(word).join("");
	return said.length > 0 && lettersOf(name).some((w) => sameWord(w, said));
}

/**
 * The words that say which row a name means, in lower case: without possessive endings, and
 * without the filler ("the", "task") when anything else is left.
 */
export function tellingWords(wanted: string): string[] {
	const words = wanted.trim().toLowerCase().split(/\s+/).map(bareWord).filter(Boolean);
	const telling = words.filter((x) => !FILLER_WORDS.has(x));
	return telling.length ? telling : words;
}

/**
 * How a name can fit what was said for it, strictest first, both in lower case: the same, starting
 * with it, containing it, containing each of its words in any order ("DNS switch" for "#12 Switch
 * DNS to the new host"; a possessive goes without its ending), and last having each of its telling
 * words in some form ("passport renewal" and "the passport task" for "Renew passport"). The first
 * way that fits any name decides: one name is the match, several are the candidates to choose
 * from, so a looser way never picks among names a stricter one found.
 */
export function nameFits(wanted: string): ((name: string) => boolean)[] {
	const w = wanted.trim().toLowerCase();
	const words = w.split(/\s+/).map(bareWord).filter(Boolean);
	const telling = tellingWords(w);
	return [(n) => n === w, (n) => n.startsWith(w), (n) => n.includes(w), (n) => words.every((x) => n.includes(x)), (n) => telling.every((x) => hasWord(n, x))];
}

/**
 * The names a wanted one fits, best fit first (`nameFits`), as a row goes by words from its title.
 * One result is a match; several are the candidates to choose from. Without `forms` a word fits
 * only as written: for values where any text is taken, so a new one isn't read as an old one.
 */
export function pickNamed(names: string[], wanted: string, forms = true): string[] {
	const w = norm(wanted);
	if (!w) return [];
	if (names.includes(wanted)) return [wanted];
	for (const fits of nameFits(w).slice(0, forms ? undefined : -1)) {
		const found = names.filter((n) => fits(norm(n)));
		if (found.length) return [...new Set(found)];
	}
	return [];
}

/**
 * The built-in event that moves an item of a page sidebar (`ui.page-sidebar`). Agents run it as
 * an action, "Move", on a sidebar with `reorder`: `row` the item, `target` the item it goes
 * before (by id or title) or "end".
 */
export const SIDEBAR_MOVE = "sidebar-reorder";
/** What running an action does, for approvals: its declared effect; moving a sidebar's item writes. */
export const actionEffect = (declared: Declared, name: string): Effect => (name === SIDEBAR_MOVE ? "write" : (Object.hasOwn(declared.actions, name) ? declared.actions[name].effect : undefined) ?? "view");

/** Moving each item of a page's `reorder` sidebar, as offerings agents pick from (`SIDEBAR_MOVE`). */
export function sidebarMoves(tree: Node): Offering[] {
	const sb = tree.type === "page" ? tree.sidebar : undefined;
	if (!sb?.reorder) return [];
	return sb.items.map((it) => ({
		name: SIDEBAR_MOVE,
		kind: "sidebar" as const,
		action: { id: SIDEBAR_MOVE, label: "Move" },
		place: `item ${quote(it.title)} in sidebar ${quote(sb.id)}`,
		payload: { sidebar: sb.id, item: it.id },
		rows: [{ id: it.id, title: it.title }],
		targets: [...sb.items.filter((x) => x.id !== it.id).map((x) => x.id), "end"],
		text: false,
		sidebar: sb.id,
	}));
}

/** Offer kinds agents act through: screens only (no floating window or suggestions). */
const ON_SCREENS = (o: Offering) => o.kind !== "floating" && o.kind !== "suggestion";
/** Whether agents may run an action id: not declared `agent: false`. */
export const forAgents = (declared: Declared, id: string) => !Object.hasOwn(declared.actions, id) || declared.actions[id].agent !== false;
/** Whether agents may fill a form: declared, and not `agent: false`. */
export const formForAgents = (declared: Declared, id: string) => Object.hasOwn(declared.forms, id) && declared.forms[id].agent !== false;

/** Every row, list item and page sidebar item id in a tree. */
export function rowIds(tree: unknown, ids = new Set<string>()): Set<string> {
	if (Array.isArray(tree)) for (const v of tree) rowIds(v, ids);
	else if (tree && typeof tree === "object") {
		const o = tree as Record<string, unknown>;
		const rows = (list: Row[]) => list.forEach((r) => (ids.add(r.id), r.children && rows(r.children)));
		if (o.type === "table" && Array.isArray(o.rows)) rows(o.rows as Row[]);
		if (o.type === "list" && Array.isArray(o.items)) for (const i of o.items as { id: string }[]) ids.add(i.id);
		// A page sidebar's items (`ui.page-sidebar`) are named as rows are.
		if (o.type === "page" && o.sidebar && typeof o.sidebar === "object") for (const i of (o.sidebar as PageSidebar).items) ids.add(i.id);
		for (const v of Object.values(o)) if (v && typeof v === "object") rowIds(v, ids);
	}
	return ids;
}

/**
 * The ids of a screen's own rows: its tables' rows and the items of lists that stand on the page,
 * without what a row's drawer lists (a thing's arrangements, by the arrangements' ids). `rowIds`
 * has those too.
 */
export function ownRowIds(tree: unknown, ids = new Set<string>()): Set<string> {
	if (Array.isArray(tree)) for (const v of tree) ownRowIds(v, ids);
	else if (tree && typeof tree === "object") {
		const o = tree as Record<string, unknown>;
		const rows = (list: Row[]) => list.forEach((r) => (ids.add(r.id), r.children && rows(r.children)));
		if (o.type === "table" && Array.isArray(o.rows)) return rows(o.rows as Row[]), ids;
		if (o.type === "list" && Array.isArray(o.items)) for (const i of o.items as { id: string }[]) ids.add(i.id);
		for (const v of Object.values(o)) if (v && typeof v === "object") ownRowIds(v, ids);
	}
	return ids;
}

/** A row's table and its facts (declared mode), wherever in the tree the table is; undefined when no table has the row. */
export function rowIn(tree: unknown, id: string): { table: string; facts?: Facts } | undefined {
	if (Array.isArray(tree)) {
		for (const v of tree) {
			const found = rowIn(v, id);
			if (found) return found;
		}
		return undefined;
	}
	if (!tree || typeof tree !== "object") return undefined;
	const o = tree as Record<string, unknown>;
	if (o.type === "table" && typeof o.id === "string" && Array.isArray(o.rows)) {
		const find = (rows: Row[]): Row | undefined => {
			for (const r of rows) {
				if (r.id === id || r.context === id) return r;
				const nested = r.children ? find(r.children) : undefined;
				if (nested) return nested;
			}
			return undefined;
		};
		const found = find(o.rows as Row[]);
		if (found) return { table: o.id, ...(found.facts ? { facts: found.facts } : {}) };
	}
	for (const v of Object.values(o)) {
		if (!v || typeof v !== "object") continue;
		const found = rowIn(v, id);
		if (found) return found;
	}
	return undefined;
}

/**
 * Declared mode: why a row doesn't offer an action its table declares, in the rule's own words and
 * the row's facts the rule names (a true-or-false fact the row leaves out is false). The action is
 * one of the row's own (`rows:`) or of its drawer (`details:`). Empty when the declaration has no
 * such action with a rule, or the row's facts pass it.
 */
export function ruleRefusal(tree: Node, declared: Declared, wanted: string, row: string): string {
	if (!isDeclared(declared as Declarations)) return "";
	const at = rowIn(tree, row);
	if (!at) return "";
	const places = [`rows:${at.table}`, `details:${at.table}`];
	return Object.entries(declared.actions)
		.filter(([id, a]) => a.agent !== false && a.when && a.on?.some((place) => places.includes(place)) && (id === wanted || norm(id) === norm(wanted) || norm(a.label ?? "") === norm(wanted)) && !passes(a.when, at.facts))
		.map(([id, a]) => {
			const has = Object.entries(factsNamed(a.when!, at.facts)).map(([fact, value]) => `${fact}: ${JSON.stringify(value)}`);
			return ` ${labelled(a.label ?? id, id)} is for rows where ${whenText(a.when!)}; this row has ${has.join(", ")}.`;
		})
		.join("");
}

/**
 * Declared mode: the one action on this row's table's rows that `wanted` names (by id or label)
 * and that the row's facts don't call for now. A batch plans such a step after an earlier step
 * that changes the row, and resolves it when its turn comes (docs/agent-interface.md, "Batches").
 * Null when the name is no such action, or names several.
 */
export function ruledOutRowAction(tree: Node, declared: Declared, wanted: string, row: string): { name: string; action: ActionDeclaration; table: string; title: string } | null {
	if (!isDeclared(declared as Declarations)) return null;
	const at = rowIn(tree, row);
	if (!at) return null;
	const said = unbracket(wanted, Object.keys(declared.actions));
	const found = Object.entries(declared.actions).filter(([id, a]) => a.agent !== false && a.when && a.on?.includes(`rows:${at.table}`) && (id === said || norm(id) === norm(said) || norm(a.label ?? "") === norm(said)) && !passes(a.when, at.facts));
	if (found.length !== 1) return null;
	const [name, action] = found[0];
	return { name, action, table: at.table, title: rowTitles(tree).find((r) => r.id === row)?.title ?? row };
}

/** The open dialog of a page tree, if any. */
export const openDialog = (tree: Node) => (tree.type === "page" ? (tree.dialog ?? null) : null);

/**
 * The open dialog's fields an agent can fill, as a toolbar action's line lists them: `dialog
 * "New task": Name, Workflow, Due` (forms joined by "; "). Null without a dialog or fillable fields.
 */
export function dialogFields(tree: Node, declared: Declared): string | null {
	const dialog = openDialog(tree);
	if (!dialog) return null;
	const fields = offerings(tree)
		.fields.filter((f): f is FieldOffering & { field: Field } => !f.control)
		.filter((f) => f.dialog === dialog.id && formForAgents(declared, f.form) && fillable(f.field) && !personOnly(declared, f.form, f.field.id));
	if (!fields.length) return null;
	const forms = [...new Set(fields.map((f) => f.form))];
	const lists = forms.map((form) => [...new Set(fields.filter((f) => f.form === form).map((f) => oneLine(f.field.label || f.field.id)))].join(", "));
	return `dialog ${JSON.stringify(oneLine(dialog.title))}: ${lists.join("; ")}`;
}

/**
 * Of the keys given, those naming a field (by id or label) that dialog `dialog` declares with a
 * `when`, on the field or on its form, which it doesn't show now: each with its rule in words.
 */
export function hiddenFields(declared: Declared, dialog: string, keys: string[]): { key: string; only: string }[] {
	const d = declared as Declarations;
	if (!isDeclared(d)) return [];
	const spec = d.dialogs?.[dialog];
	if (!spec) return [];
	const fields = (spec.forms ?? []).flatMap((form) =>
		Object.entries(d.forms[form]?.fields ?? {}).map(([id, f]) => ({ id, label: f.label, rules: [d.forms[form]?.when, f.when].filter((w): w is When => w !== undefined) })),
	);
	return keys.flatMap((key) => {
		const k = norm(unbracket(key, fields.map((f) => f.id)));
		const found = fields.find((f) => f.rules.length && (norm(f.id) === k || (f.label !== undefined && norm(f.label) === k)));
		return found ? [{ key, only: found.rules.map((w) => ruleText(w, spec.facts)).filter(Boolean).join(" and ") || "its dialog's facts allow it" }] : [];
	});
}

/**
 * For an open dialog that asks nothing now: what the values given say, when all they can mean is
 * "press its button". A dialog with nothing to fill has only that to do, and a call with values
 * asks for it; a model that won't send an empty `{}` names a field the dialog asks in another case
 * (what happens to the subtasks, of a task that has none) or makes up a go-ahead
 * (`"confirm": true`, the button by its name). Each such value with why it was left out; null when
 * the dialog asks something, or a value says anything else.
 */
export function pressesOnly(tree: Node, declared: Declared, dialog: string, values: Record<string, unknown>, names: string[]): string[] | null {
	const keys = Object.keys(values);
	if (!keys.length) return null;
	if (offerings(tree).fields.some((f) => f.dialog === dialog && !f.control && fillable(f.field as Field) && !personOnly(declared, f.form, f.field.id))) return null;
	const hidden = new Map(hiddenFields(declared, dialog, keys).map((h) => [h.key, h.only]));
	const goAhead = new Set(["confirm", "confirmed", "confirmation", "yes", "ok", "okay", "true", "press", "submit", ...names.map(norm)]);
	const notes: string[] = [];
	for (const key of keys) {
		const only = hidden.get(key);
		if (only !== undefined) {
			notes.push(`${quote(key)} isn't asked now (it shows only when ${only}): it was left out`);
			continue;
		}
		const v = values[key];
		if (!goAhead.has(norm(key)) || !(v === true || (typeof v === "string" && goAhead.has(norm(v))))) return null;
		notes.push(`${quote(key)} isn't a field (the dialog asks nothing): its button was pressed`);
	}
	return notes;
}

/** A field with nothing in it: no choice picked, no text, no date, no tags. */
export function isEmptyField(f: Field): boolean {
	switch (f.type) {
		case "select":
			return !f.options.some((o) => o.value === f.value);
		case "text":
		case "textarea":
		case "combobox":
		case "datetime":
			return typeof f.value !== "string" || !f.value.trim();
		case "tags":
			return !f.value.length;
		default:
			return (f as { value?: unknown }).value === null || (f as { value?: unknown }).value === undefined;
	}
}

/**
 * The fields of dialog `dialog` its plugin declares `required` (`agent.required-fields`) that it
 * shows now with nothing in them: what keeps its button from running. A field the dialog doesn't
 * show (its `when` fails) isn't asked for.
 */
export function missingRequired(tree: Node, declared: Declared, dialog: string): Field[] {
	const d = declared as Declarations;
	if (!isDeclared(d)) return [];
	return offerings(tree)
		.fields.filter((f): f is FieldOffering & { field: Field } => !f.control && f.dialog === dialog)
		.filter((f) => d.forms[f.form]?.fields?.[f.field.id]?.required === true && isEmptyField(f.field))
		.map((f) => f.field);
}

/** What a required field takes, for the refusal that asks for it: its choices' labels, or nothing. */
export const requiredText = (f: Field) => `${labelled(oneLine(f.label || f.id), f.id)}${f.type === "select" ? ` (one of: ${f.options.map((o) => JSON.stringify(o.label)).join(", ")})` : ""}`;

/** `item`: an item of one of the row's lists (declared mode), by its id or the person's words for it; with `row`. */
export type ActionInput = { action: string; row?: string; rows?: string[]; item?: string; table?: string; dialog?: string; target?: string; text?: string };
export type Picked = {
	offering: Offering;
	/** The event's payload: the renderer's, with `rowIds`, `target` and `text` where given. */
	payload: Record<string, unknown>;
	rows: { id: string; title: string }[];
	/** How names were read ("action "settle" for "Settle""). */
	notes: string[];
	/** The item of a row's list it acts on: its words, and the list's label. */
	item?: { id: string; text: string; list: string };
};

/** Items a refusal lists, at most. */
export const ITEMS_SHOWN = 8;

/** A declared list's label and what an item is; its id where the declaration has none. */
export function listNamed(declared: Declared, id: string): { label: string; item?: string } {
	const list = isDeclared(declared as Declarations) ? listsOf(declared as Declarations & { surfaces: NonNullable<Declarations["surfaces"]> }).get(id)?.list : undefined;
	return list ? { label: list.label, item: list.item } : { label: id };
}

/** The labels of the actions a declared list's items offer agents ("Edit, Delete"), for a refusal that points there. */
export function itemActionsOf(declared: Declared, list: string): string[] {
	return Object.entries(declared.actions)
		.filter(([, a]) => a.agent !== false && a.on?.includes(`items:${list}`))
		.map(([id, a]) => a.label ?? id);
}

const itemList = (items: { id: string; text: string }[]) => `${items.slice(0, ITEMS_SHOWN).map((i) => `"${oneLine(i.text).slice(0, 80)}" {item: ${i.id}}`).join(", ")}${items.length > ITEMS_SHOWN ? `, … ${items.length - ITEMS_SHOWN} more` : ""}`;

/**
 * An action on an item of one of a row's lists (declared mode): the item by its id, else by the
 * person's words for it (`pickNamed`, as rows go by words from their titles) among every item of
 * the row's drawer that offers the action, however many a read lists. Words that fit several
 * items are refused with them; words that fit none, with the items that come closest.
 */
function pickItemAction(tree: Node, declared: Declared, input: ActionInput & { item: string }, offered: Offering[]): Picked | Refusal | MissingRow {
	const nothing = "Nothing was done.";
	if (input.row === undefined) return { refused: `item names an item of a row's list: pass row too (the row whose list it is in). ${nothing}`, reason: "needs a row" };
	if (!rowIds(tree).has(input.row)) return { missingRow: input.row };
	const pool = offered.filter((o) => o.item?.row === input.row && o.kind !== "open");
	const lists = [...new Set(pool.map((o) => o.item!.of))];
	const labelOf = (o: Offering) => labelled(o.action.label, o.name);
	if (!pool.length) return { refused: `Row ${quote(input.row)} has no list items to act on now. ${nothing}`, reason: "no such item" };
	const wanted = pool.some((o) => o.name === input.action) ? input.action : unbracket(input.action, pool.map((o) => o.name));
	let named = pool.filter((o) => o.name === wanted);
	if (!named.length) named = pool.filter((o) => norm(o.name) === norm(wanted) || norm(o.action.label) === norm(wanted));
	if (!named.length) {
		const each = lists.map((l) => `${listNamed(declared, l).label}: ${[...new Set(pool.filter((o) => o.item!.of === l).map(labelOf))].join(", ")}`);
		return { refused: `No item of row ${quote(input.row)} offers ${quote(wanted)}. Its items' actions: ${each.join("; ")}. ${nothing}`, reason: "unknown action" };
	}
	const items = [...new Map(named.map((o) => [`${o.item!.of}\n${o.item!.id}`, o.item!])).values()];
	const said = input.item.trim();
	let found = items.filter((i) => i.id === said);
	if (!found.length) {
		const texts = pickNamed(items.map((i) => i.text), said);
		found = items.filter((i) => texts.includes(i.text));
	}
	const of = (list: string[]) => list.map((l) => listNamed(declared, l).label).join(" or ");
	const where = of([...new Set(named.map((o) => o.item!.of))]);
	if (found.length > 1) return { refused: `${quote(said)} fits ${found.length} items of ${where} on row ${quote(input.row)}: ${itemList(found)}. Pass the one meant by more of its words or by its id (ask the person if you can't tell). ${nothing}`, reason: "ambiguous item" };
	if (!found.length) {
		// The items with the most of its words, else the first ones: an agent can ask which without a read.
		const words = [...new Set(tellingWords(said))].filter((x) => x.length > 2);
		const scored = items.map((i) => ({ i, n: words.filter((x) => hasWord(i.text.toLowerCase(), x)).length })).filter((x) => x.n > 0);
		const most = Math.max(0, ...scored.map((x) => x.n));
		const near = scored.filter((x) => x.n === most).map((x) => x.i);
		return { refused: `${quote(said)} fits no item of ${where} on row ${quote(input.row)}. ${near.length ? "Closest" : `Its ${items.length} item${items.length === 1 ? "" : "s"}`}: ${itemList(near.length ? near : items)}. ${nothing}`, reason: "no such item" };
	}
	const item = found[0];
	let places = named.filter((o) => o.item!.id === item.id && o.item!.of === item.of);
	const what = labelOf(places[0]);
	// One label on two of the item's actions: whether text was passed says which.
	if (new Set(places.map((o) => o.name)).size > 1) {
		const wantsText = typeof input.text === "string" && input.text.trim() !== "";
		const fitting = places.filter((o) => o.text === wantsText);
		if (new Set(fitting.map((o) => o.name)).size === 1) places = fitting;
		else return { refused: `${quote(wanted)} names more than one action of that item: ${[...new Set(places.map(labelOf))].join(", ")}. Pass the id in brackets. ${nothing}`, reason: "ambiguous action" };
	}
	const o = places.find((x) => !x.action.disabled);
	if (!o) return { refused: `${what} is disabled right now (${places[0].place}). ${nothing}`, reason: "disabled" };
	if (o.text && !(typeof input.text === "string" && input.text.trim())) return { refused: `${what} needs text: pass text. ${nothing}`, reason: "needs text" };
	if (!o.text && input.text !== undefined) return { refused: `${what} takes no text. ${nothing}`, reason: "takes no text" };
	const notes = [...(norm(o.name) !== norm(wanted) && norm(o.action.label) !== norm(wanted) ? [`action ${quote(o.name)} for ${quote(wanted)}`] : []), ...(item.id !== said ? [`item {item: ${item.id}} "${oneLine(item.text).slice(0, 80)}" for "${said}"`] : [])];
	return { offering: o, payload: { ...o.payload, ...(o.text ? { text: input.text } : {}) }, rows: o.rows, notes, item: { id: item.id, text: item.text, list: listNamed(declared, item.of).label } };
}

/**
 * The action an agent names, where it's offered in the tree: by id, else by id or label ignoring
 * case (a label two actions share where the address can't tell them apart is refused with their
 * ids). `rows` addresses bulk actions,
 * `row` row actions (and a bulk action on that one row); without rows, an open dialog is searched
 * first, then the page and its cards. An action offered in several places is refused with them.
 */
export function pickAction(tree: Node, declared: Declared, input: ActionInput): Picked | Refusal | MissingRow {
	const all = [...offerings(tree).actions, ...sidebarMoves(tree)].filter(ON_SCREENS);
	const hidden = all.filter((o) => !forAgents(declared, o.name));
	const usable = all.filter((o) => forAgents(declared, o.name));
	if (input.item !== undefined) return pickItemAction(tree, declared, { ...input, item: input.item }, usable);
	// An item's own actions go by `item`: without it they aren't among a row's or the screen's actions
	// (an update's Delete isn't its task's). Named without one, the refusal says what to pass.
	const offered = usable.filter((o) => !o.item);
	{
		const said = unbracket(input.action, usable.map((o) => o.name));
		const fits = (o: Offering) => o.name === said || norm(o.name) === norm(said) || norm(o.action.label) === norm(said);
		const onItems = usable.filter((o) => o.item && o.kind !== "open" && fits(o));
		if (onItems.length && !offered.some(fits)) {
			const here = onItems.filter((o) => o.item!.row === input.row);
			const items = [...new Map(here.map((o) => [`${o.item!.of}\n${o.item!.id}`, o.item!])).values()];
			const list = listNamed(declared, (here[0] ?? onItems[0]).item!.of).label;
			return {
				refused: `${labelled(onItems[0].action.label, onItems[0].name)} acts on one item of the list ${list}: pass row and item (the item, by the person's words for it).${items.length ? ` Items on this row: ${itemList(items)}.` : ""}${input.row !== undefined ? " To set the row's own fields rather than an item's, leave action out: pass row and values." : ""} Nothing was done.`,
				reason: "needs an item",
			};
		}
	}
	const notes: string[] = [];
	// As a read prints it ("Add update [write-update]"): the id, else the label.
	const wanted = offered.some((o) => o.name === input.action) ? input.action : unbracket(input.action, offered.map((o) => o.name));
	const labelOf = (id: string) => offered.find((o) => o.name === id)?.action.label ?? id;
	let name: string;
	if (offered.some((o) => o.name === wanted)) name = wanted;
	else {
		const matching = offered.filter((o) => norm(o.name) === norm(wanted) || norm(o.action.label) === norm(wanted));
		const idsOf = (os: Offering[]) => [...new Set(os.map((o) => o.name))];
		let ids = idsOf(matching);
		if (ids.length > 1) {
			// A label actions share in different places (a row's "Done" and the bulk "Done"): the address
			// says which kind is meant. `row`: that row's actions, else bulk ones covering it; `rows`: bulk
			// ones, else (one row) its own; neither: actions on no row.
			const own = (id: string) => matching.filter((o) => o.kind !== "bulk" && o.rows[0]?.id === id);
			const bulk = matching.filter((o) => o.kind === "bulk");
			const tiers =
				input.row !== undefined
					? [own(input.row), bulk.filter((o) => o.bulk?.has(input.row!))]
					: input.rows
						? [bulk, input.rows.length === 1 ? own(input.rows[0]) : []]
						: [matching.filter((o) => o.kind !== "bulk" && !o.rows.length)];
			const tier = tiers.find((t) => t.length);
			if (tier) ids = idsOf(tier);
		}
		// Two actions under one label, one taking text and one opening a dialog for it ("Add update"):
		// whether the agent passed text says which one it means.
		if (ids.length > 1) {
			const wantsText = typeof input.text === "string" && input.text.trim() !== "";
			const here = matching.filter((o) => ids.includes(o.name) && !o.action.disabled && (input.row === undefined || o.kind === "bulk" || o.rows[0]?.id === input.row));
			const fitting = idsOf(here.filter((o) => o.text === wantsText));
			if (fitting.length === 1) ids = fitting;
		}
		if (ids.length > 1) return { refused: `${quote(wanted)} names more than one action: ${ids.map((id) => labelled(labelOf(id), id)).join(", ")}. Pass the id in brackets.`, reason: "ambiguous action" };
		if (!ids.length) {
			if (hidden.some((o) => o.name === wanted || norm(o.name) === norm(wanted) || norm(o.action.label) === norm(wanted)))
				return { refused: `${quote(wanted)} isn't offered to agents: the plugin keeps it for the person. Nothing was done.`, reason: "not offered to agents" };
			// What can be run instead, each with what the plugin says it does: a label alone doesn't say
			// which one "mark it done" means. With a row, that row's actions; else the screen's.
			const usable = offered.filter((o) => !o.action.disabled);
			const onRow = input.row !== undefined ? usable.filter((o) => o.rows[0]?.id === input.row) : [];
			const does = (id: string) => {
				const d = Object.hasOwn(declared.actions, id) ? declared.actions[id].describe : undefined;
				return d ? ` (${oneLine(d).split(/(?<=[.!?])\s/)[0].replace(/\.$/, "").slice(0, 100)})` : "";
			};
			const names = [...new Set((onRow.length ? onRow : usable).map((o) => `${labelled(o.action.label, o.name)}${does(o.name)}`))];
			// Declared mode: an action of a list's items, on a row that has none now.
			const ofList = Object.entries(declared.actions).find(([id, a]) => a.agent !== false && a.on?.some((place) => place.startsWith("items:")) && (id === wanted || norm(id) === norm(wanted) || norm(a.label ?? "") === norm(wanted)));
			if (ofList) {
				const list = listNamed(declared, ofList[1].on!.find((place) => place.startsWith("items:"))!.slice("items:".length)).label;
				return { refused: `${labelled(ofList[1].label ?? ofList[0], ofList[0])} acts on one item of the list ${list}: pass row and item (the item, by the person's words for it).${input.row !== undefined ? ` Row ${quote(input.row)} has no such item now. To set the row's own fields rather than an item's, leave action out: pass row and values.` : ""} Nothing was done.`, reason: "needs an item" };
			}
			// Declared mode: an action of this table that this row's facts don't call for (one in its drawer is in no tree then).
			const why = input.row !== undefined ? ruleRefusal(tree, declared, wanted, input.row) : "";
			if (why) return { refused: `${quote(wanted)} isn't offered for row ${quote(input.row!)}.${why} Its actions: ${list(names.slice(0, 30))}. Nothing was done.`, reason: "not offered for that row" };
			return { refused: `${onRow.length ? `Row ${quote(input.row!)}` : "This screen"} offers no action ${quote(wanted)}${input.row && !onRow.length ? ` (or not for row ${quote(input.row)})` : ""}. Nothing was done. Actions ${onRow.length ? "on this row" : "here"}: ${list(names.slice(0, 30))}.`, reason: "unknown action" };
		}
		name = ids[0];
		// A name that differs only in case needs no note.
		if (norm(name) !== norm(wanted)) notes.push(`action ${quote(name)} for ${quote(wanted)}`);
	}
	let named = offered.filter((o) => o.name === name);
	const label = labelOf(name);
	const what = labelled(label, name);
	if (input.table !== undefined) {
		named = named.filter((o) => o.table === input.table || o.list === input.table);
		if (!named.length) return { refused: `${what} isn't offered in table ${quote(input.table)}. Nothing was done.`, reason: "not offered there" };
	}
	const present = rowIds(tree);
	let candidates: Offering[];
	let bulkRows: string[] | null = null;
	if (input.rows) {
		candidates = named.filter((o) => o.kind === "bulk");
		// One row and no bulk action: the row's own action.
		if (!candidates.length && input.rows.length === 1) return pickAction(tree, declared, { ...input, rows: undefined, row: input.rows[0] });
		if (!candidates.length) return { refused: `${what} isn't a bulk action here: pass one row as row.${named.some((o) => o.rows.length) ? "" : " It acts on no rows."} Nothing was done.`, reason: "not a bulk action" };
		const missing = input.rows.find((id) => !present.has(id));
		if (missing !== undefined) return { missingRow: missing };
		candidates = candidates.filter((o) => input.rows!.every((id) => o.bulk?.has(id)));
		if (!candidates.length) return { refused: `${what} can't act on all of those rows together (they're in different tables, or the bulk action doesn't cover them). Nothing was done.`, reason: "rows not in one table" };
		bulkRows = input.rows;
	} else if (input.row !== undefined) {
		candidates = named.filter((o) => o.kind !== "bulk" && o.rows[0]?.id === input.row);
		if (!candidates.length) {
			const bulk = named.filter((o) => o.kind === "bulk" && o.bulk?.has(input.row!));
			if (bulk.length) {
				candidates = bulk;
				bulkRows = [input.row];
			}
		}
		if (!candidates.length) {
			if (!present.has(input.row)) return { missingRow: input.row };
			const mine = [...new Set(offered.filter((o) => !o.action.disabled && o.rows[0]?.id === input.row && o.kind !== "bulk").map((o) => labelled(o.action.label, o.name)))];
			// Declared mode: the row's facts and the action's rule say why, exactly.
			const why = ruleRefusal(tree, declared, name, input.row);
			return { refused: `${what} isn't offered for row ${quote(input.row)}.${why} Its actions: ${list(mine)}. Nothing was done.`, reason: "not offered for that row" };
		}
	} else {
		const loose = named.filter((o) => o.kind !== "bulk" && !o.rows.length);
		const dialog = openDialog(tree);
		// The open dialog can be named by its id or its title.
		if (input.dialog !== undefined && dialog && dialog.id !== input.dialog && (norm(dialog.id) === norm(input.dialog) || norm(dialog.title) === norm(input.dialog))) input = { ...input, dialog: dialog.id };
		if (input.dialog !== undefined) {
			if (dialog?.id !== input.dialog) return { refused: `No dialog ${quote(input.dialog)} is open in your acting copy${dialog ? ` (dialog ${quote(dialog.id)} is)` : ""}. Nothing was done.`, reason: "dialog not open" };
			candidates = loose.filter((o) => o.dialog === input.dialog);
		} else {
			const inDialog = loose.filter((o) => o.dialog !== undefined);
			candidates = inDialog.length ? inDialog : loose;
		}
		if (!candidates.length) {
			if (named.some((o) => o.kind === "bulk")) return { refused: `${what} acts on rows: pass rows (or row) with their ids. Nothing was done.`, reason: "needs rows" };
			if (named.some((o) => o.rows.length)) return { refused: `${what} acts on a row: pass row with its id (as read_screen shows it in {id: …}). Nothing was done.`, reason: "needs a row" };
			return { refused: `${what} isn't offered ${input.dialog !== undefined ? "in that dialog" : "there"}. Nothing was done.`, reason: "not offered there" };
		}
	}
	const enabled = candidates.filter((o) => !o.action.disabled);
	if (!enabled.length) return { refused: `${what} is disabled right now (${candidates[0].place}). Nothing was done.`, reason: "disabled" };
	// The same action twice in one place (a row menu and an inline button) is one place; one that
	// takes text and one that doesn't (a tag field's create, with a typed search or without) are two.
	let places = [...new Map(enabled.map((o) => [`${o.place}\n${JSON.stringify(o.payload)}\n${o.text}`, o])).values()];
	// Places that differ in taking text (a row's menu item and the composer in its drawer, sharing
	// an id): whether the agent passed text says which one it means.
	if (places.length > 1) {
		const wantsText = typeof input.text === "string" && input.text.trim() !== "";
		const fitting = places.filter((o) => o.text === wantsText);
		if (fitting.length) places = fitting;
	}
	if (places.length > 1)
		return {
			refused: `${what} is offered in several places: ${places.slice(0, 6).map((o) => o.place).join("; ")}. Pass ${places.some((o) => o.dialog) ? "dialog" : "table"} to pick one. Nothing was done.`,
			reason: "offered in several places",
		};
	const o = places[0];
	// Moving a sidebar's item: the item it goes before, by id or title, or "end".
	if (o.name === SIDEBAR_MOVE) {
		const sb = tree.type === "page" ? tree.sidebar : undefined;
		const items = (sb?.items ?? []).filter((it) => it.id !== o.rows[0]?.id);
		const said = input.target?.trim();
		const before = said === undefined ? undefined : norm(said) === "end" ? null : (items.find((it) => it.id === said) ?? (items.filter((it) => norm(it.title) === norm(said)).length === 1 ? items.find((it) => norm(it.title) === norm(said)) : undefined))?.id;
		if (before === undefined)
			return { refused: `${what} needs target: the item it goes before (${items.map((it) => labelled(it.title, it.id)).join(", ") || "none"}), or "end".${said !== undefined ? ` ${quote(said)} is none of them.` : ""} Nothing was done.`, reason: said === undefined ? "needs a target" : "unknown target" };
		return { offering: o, payload: { ...o.payload, before }, rows: o.rows, notes: [...notes, ...(before !== null && before !== said ? [`target {item: ${before}} for ${quote(said!)}`] : [])] };
	}
	if (input.target !== undefined && !o.targets.includes(input.target))
		return { refused: `${what} has no target ${quote(input.target)}.${o.targets.length ? ` Its targets: ${o.targets.join(", ")}.` : " It takes none."} Nothing was done.`, reason: "unknown target" };
	if (o.text && !(typeof input.text === "string" && input.text.trim())) return { refused: `${what} needs text: pass text. Nothing was done.`, reason: "needs text" };
	if (!o.text && input.text !== undefined) return { refused: `${what} takes no text. Nothing was done.`, reason: "takes no text" };
	const payload: Record<string, unknown> = { ...o.payload, ...(bulkRows ? { rowIds: bulkRows } : {}), ...(input.target !== undefined ? { target: input.target } : {}), ...(o.text ? { text: input.text } : {}) };
	const rows = bulkRows ? bulkRows.map((id) => ({ id, title: o.bulk?.get(id) ?? "" })) : o.rows;
	return { offering: o, payload, rows, notes };
}

/** A form's fields with their values as the person reads them (sensitive and secret values masked). */
export function formValues(fields: Field[], now: number) {
	return fields.map((f) => ({ label: f.label || f.id, value: oneLine(fieldText(f, now)).trim() }));
}

/** The open dialog's title and its forms' current values, for the approval of its action. */
export function dialogValues(tree: Node, dialog: string, now: number): { title: string; values: { label: string; value: string }[] } | null {
	const d = openDialog(tree);
	if (!d || d.id !== dialog) return null;
	const fields: Field[] = [];
	const walk = (n: unknown): void => {
		if (Array.isArray(n)) return n.forEach(walk);
		if (!n || typeof n !== "object") return;
		const o = n as { type?: string; fields?: Field[] };
		if (o.type === "form" && Array.isArray(o.fields)) fields.push(...o.fields);
		else for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
	};
	walk(d.children);
	return { title: d.title, values: formValues(fields, now) };
}

// ── View details: what each target's drawer showed when the agent asked ──

/** Values one target's (or a dialog's) kept details may hold, at most: a fifth of a tree's `LIMITS.nodes`. */
export const DETAILS_VALUES = LIMITS.nodes / 5;
/** The longest text kept in one value. */
export const DETAILS_TEXT = 100_000;

/**
 * A copy of `value` within `budget` values, counted as the protocol's complexity limit counts
 * them: lists keep their first items while the budget lasts (then end empty), and text longer
 * than `DETAILS_TEXT` is cut. Objects keep every key, so nodes keep their shape. `cut` says
 * whether anything was left out.
 */
export function capped<T>(value: T, budget = DETAILS_VALUES): { value: T; cut: boolean } {
	let left = budget;
	let cut = false;
	const walk = (v: unknown): unknown => {
		left--;
		if (typeof v === "string" && v.length > DETAILS_TEXT) return (cut = true), `${v.slice(0, DETAILS_TEXT)}…`;
		if (Array.isArray(v)) {
			const out: unknown[] = [];
			for (const x of v) {
				if (left <= 0) {
					cut = true;
					break;
				}
				out.push(walk(x));
			}
			return out;
		}
		if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
		return v;
	};
	return { value: walk(value) as T, cut };
}

type ListItem = Extract<Node, { type: "list" }>["items"][number];
/** A target as the tree has it: a table row with its table's columns, or a list item. */
type Found = { row: Row; columns: Column[] } | { item: ListItem };

/**
 * Finds rows and list items in a tree, indexed once (a bulk action names up to 200): `find(id,
 * table)` gives the row (tables first, `table` first among them when given), a row itself before a
 * context row standing in for it (`ui.row-tree`), else a list item.
 */
export function targetFinder(tree: Node): (id: string, table?: string) => Found | null {
	const rows = new Map<string, Found[]>();
	const standIns = new Map<string, Found[]>();
	const items = new Map<string, Found>();
	const add = (map: Map<string, Found[]>, id: string, f: Found) => (map.get(id) ?? map.set(id, []).get(id)!).push(f);
	const tableOf = new WeakMap<Found, string>();
	const walk = (n: unknown): void => {
		if (Array.isArray(n)) return n.forEach(walk);
		if (!n || typeof n !== "object") return;
		const o = n as { type?: string };
		if (o.type === "table" && Array.isArray((o as { rows?: unknown }).rows)) {
			const t = o as Extract<Node, { type: "table" }>;
			const visit = (list: Row[]) =>
				list.forEach((r) => {
					const f: Found = { row: r, columns: t.columns };
					tableOf.set(f, t.id);
					if (r.context === undefined) add(rows, r.id, f);
					else add(standIns, r.context, f);
					if (r.children) visit(r.children);
				});
			visit(t.rows);
		}
		if (o.type === "list" && Array.isArray((o as { items?: unknown }).items))
			for (const i of (o as Extract<Node, { type: "list" }>).items) if (!items.has(i.id)) items.set(i.id, { item: i });
		for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
	};
	walk(tree);
	const pick = (found: Found[] | undefined, table?: string) => (found ? (found.find((f) => tableOf.get(f) === table) ?? found[0]) : undefined);
	return (id, table) => pick(rows.get(id), table) ?? pick(standIns.get(id), table) ?? items.get(id) ?? null;
}

/** The row or list item `id` in a tree (see `targetFinder`). */
export const findTarget = (tree: Node, id: string, table?: string): Found | null => targetFinder(tree)(id, table);

/**
 * What a target's details drawer shows, as the approval keeps it: the row's `pane`, else its
 * `details` and `stats`, else its cells as details under their column titles (a list item's
 * title, subtitle and time likewise). The row's cells stay for the drawer's header; its actions,
 * children and the rest are left out.
 */
export function detailsRow(found: Found, now: number): Row {
	const row: Row = "row" in found ? found.row : { id: found.item.id, cells: { title: { text: found.item.title, ...(found.item.subtitle ? { sub: found.item.subtitle } : {}), ...(found.item.icon ? { icon: found.item.icon } : {}), ...(found.item.prefix ? { prefix: found.item.prefix } : {}), ...(found.item.suffix ? { suffix: found.item.suffix } : {}), ...(found.item.tags ? { tags: found.item.tags } : {}) }, ...(found.item.metaAt !== undefined ? { meta: { text: "", at: found.item.metaAt } } : found.item.meta ? { meta: found.item.meta } : {}) }, ...(found.item.dot ? { dot: found.item.dot } : {}) };
	const columns: Column[] = "row" in found ? found.columns : [{ key: "title", title: "Title" }, { key: "meta", title: "When" }];
	const base: Row = { id: row.id, cells: row.cells, ...(row.dot ? { dot: row.dot } : {}) };
	if (row.pane) return { ...base, pane: row.pane };
	if (row.details?.length) return { ...base, details: row.details, ...(row.stats ? { stats: row.stats } : {}) };
	const details = columns
		.map((c) => {
			const cell = row.cells[c.key];
			const value = cellText(cell, now);
			const deco = cell && typeof cell === "object" && !isTyped(cell) ? cell : undefined;
			const tone = deco?.tone;
			return { label: c.title || c.key, value, ...(c.mono || deco?.mono ? { mono: true } : {}), ...(tone ? { tone } : {}) };
		})
		.filter((d) => d.value);
	return { ...base, details, ...(row.stats ? { stats: row.stats } : {}) };
}

/**
 * A digest of what a target's drawer shows, for the destructive re-check: its pane, details or
 * cells as the plugin sent them (times as moments, not "2h ago"). Live figures are left out, so a
 * process's CPU doesn't count as a change: `stats` and sparklines.
 */
export function detailsDigest(found: Found | null): string {
	if (!found) return "";
	const row = "row" in found ? found.row : null;
	const source = row ? (row.pane ? { pane: row.pane } : row.details?.length ? { details: row.details } : { cells: row.cells }) : { item: (found as { item: ListItem }).item };
	const json = JSON.stringify(source, (key, value) => (key === "spark" || key === "actions" ? undefined : value));
	return createHash("sha256").update(json).digest("hex");
}

/** A target's kept details, their digest, and its table's column titles by key (for marks naming a cell). */
export type KeptTarget = { details: ApprovalDetails; digest: string; columns: Record<string, string> };
/**
 * What an approval keeps for View details: each target's drawer, and a dialog's content; once
 * placed, the marks in each (by target id, the dialog's under `DIALOG_MARKS`).
 */
export type KeptDetails = { targets: ChangeTarget[]; rows: Map<string, KeptTarget>; dialog?: ApprovalDetails; marks?: Map<string, PlacedMark[]> };
/** The key of a dialog's marks in `KeptDetails.marks`. */
export const DIALOG_MARKS = "\0dialog";

/**
 * Keeps, for the life of an approval, what each target's drawer and the open dialog (`dialog`, for
 * its main action) show in the acting instance's tree, each within `DETAILS_VALUES`.
 */
export function keepDetails(tree: Node, rows: { id: string; title: string }[], now: number, options: { table?: string; dialog?: string } = {}): KeptDetails {
	const kept = new Map<string, KeptTarget>();
	const find = targetFinder(tree);
	// A table row goes by its first cell's words, its number (the cell's prefix) apart.
	const names = new Map(rowTitles(tree).map((r) => [r.id, r]));
	const targets = rows.map((r) => {
		const found = find(r.id, options.table);
		const name = names.get(r.id);
		if (found && !kept.has(r.id)) {
			const { value, cut } = capped(detailsRow(found, now));
			const columns = "row" in found ? Object.fromEntries(found.columns.map((c) => [c.key, c.title || c.key])) : { title: "Title", meta: "When" };
			kept.set(r.id, { details: { kind: "row", row: value, cut }, digest: detailsDigest(found), columns });
		}
		return { id: r.id, title: name?.title || r.title || r.id, ...(name?.ref ? { ref: name.ref } : {}), ...(name?.suffix ? { suffix: name.suffix } : {}), details: !!found };
	});
	const open = options.dialog !== undefined ? openDialog(tree) : null;
	if (open && open.id === options.dialog) {
		const { value, cut } = capped(open);
		return { targets, rows: kept, dialog: { kind: "dialog", dialog: value, cut } };
	}
	return { targets, rows: kept };
}

// ── Approval previews: where marks sit in what the approval kept ──────

/** Whether a table's rows (and their children) include `id`. */
const hasRow = (rows: Row[] | undefined, id: string): boolean => !!rows?.some((r) => r.id === id || hasRow(r.children, id));

/**
 * Where a mark sits in kept content (a pane, or a dialog's children): its form field, timeline
 * entry, list item, or a table row (a cell with `column`) or list item named by `row`. Null when
 * the content has none of it.
 */
function locate(content: unknown, m: PreviewMark): MarkPlace | null {
	let found: MarkPlace | null = null;
	const walk = (n: unknown): void => {
		if (found || !n || typeof n !== "object") return;
		if (Array.isArray(n)) return n.forEach(walk);
		const o = n as Record<string, unknown> & { type?: string; id?: string };
		const has = (key: string, id: string | undefined) => id !== undefined && Array.isArray(o[key]) && (o[key] as { id?: string }[]).some((x) => x.id === id);
		if (m.form !== undefined && m.field !== undefined) {
			if (o.type === "form" && o.id === m.form && has("fields", m.field)) found = { form: m.form, field: m.field };
		} else if (m.timeline !== undefined && m.entry !== undefined) {
			if (o.type === "timeline" && o.id === m.timeline && has("entries", m.entry)) found = { timeline: m.timeline, entry: m.entry };
		} else if (m.list !== undefined && m.item !== undefined) {
			if (o.type === "list" && o.id === m.list && has("items", m.item)) found = { list: m.list, item: m.item };
		} else if (m.row !== undefined) {
			if (o.type === "table" && hasRow(o.rows as Row[], m.row) && (m.column === undefined || (o.columns as Column[]).some((c) => c.key === m.column)))
				found = { row: m.row, ...(m.column !== undefined ? { column: m.column } : {}) };
			else if (o.type === "list" && typeof o.id === "string" && m.column === undefined && has("items", m.row)) found = { list: o.id, item: m.row };
		}
		if (!found) for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
	};
	walk(content);
	return found;
}

/** Whether a mark names something inside a target's details: a field, an entry or an item. */
const inner = (m: PreviewMark) => (m.form !== undefined && m.field !== undefined) || (m.timeline !== undefined && m.entry !== undefined) || (m.list !== undefined && m.item !== undefined);

/**
 * Matches marks against what an approval kept. A mark whose `row` is a target belongs to that
 * target: its field, entry or item in the target's pane; else its `column` as the details item of
 * that column's title (or the whole target, labelled with it); else the whole target. Other marks
 * match wherever the targets' panes and the dialog have what they name (every place that does).
 * Marks that match nothing but say something (`from`, `to` or `note`) are `unmatched`; others go.
 */
export function placeMarks(marks: PreviewMark[], kept: KeptDetails): { placed: Map<string, PlacedMark[]>; unmatched: PreviewMark[] } {
	const placed = new Map<string, PlacedMark[]>();
	const unmatched: PreviewMark[] = [];
	const put = (key: string, m: PreviewMark, at: MarkPlace) =>
		(placed.get(key) ?? placed.set(key, []).get(key)!).push({ kind: m.kind, ...(m.from !== undefined ? { from: m.from } : {}), ...(m.to !== undefined ? { to: m.to } : {}), ...(m.note !== undefined ? { note: m.note } : {}), at });
	const content = (d: ApprovalDetails) => (d.kind === "dialog" ? d.dialog.children : d.row.pane);
	for (const m of marks) {
		let hit = false;
		const target = m.row !== undefined ? kept.rows.get(m.row) : undefined;
		if (target && target.details.kind === "row") {
			const row = target.details.row;
			if (inner(m)) {
				const at = row.pane ? locate(row.pane, { ...m, row: undefined, column: undefined }) : null;
				if (at) (put(m.row!, m, at), (hit = true));
			} else if (m.column !== undefined) {
				const label = target.columns[m.column] ?? m.column;
				put(m.row!, m, row.details?.some((d) => d.label === label) ? { detail: label } : { whole: true, label });
				hit = true;
			} else (put(m.row!, m, { whole: true }), (hit = true));
		} else {
			for (const [id, t] of kept.rows) {
				const at = locate(content(t.details), m);
				if (at) (put(id, m, at), (hit = true));
			}
			const at = kept.dialog ? locate(content(kept.dialog), m) : null;
			if (at) (put(DIALOG_MARKS, m, at), (hit = true));
		}
		if (!hit && (m.from !== undefined || m.to !== undefined || m.note !== undefined)) unmatched.push(m);
	}
	return { placed, unmatched };
}

/** Text cut to `PREVIEW_LIMITS.value` characters. */
const short = (s: string) => (s.length > PREVIEW_LIMITS.value ? `${s.slice(0, PREVIEW_LIMITS.value - 1)}…` : s);

/**
 * ToolBelt's own marks for a form fill: each field changes from its current value's display text
 * to the new one's (option labels, not values). Secret fields never get one; sensitive values
 * show masked.
 */
export function fillMarks(picked: PickedForm, now: number): PreviewMark[] {
	return picked.entries
		.filter((e) => !((e.field.type === "text" && e.field.secret !== undefined) || (e.field.type === "environment" && e.field.secretPrefix !== undefined)))
		.map((e) => ({
			kind: "change" as const,
			...(picked.row ? { row: picked.row.id } : {}),
			form: picked.form,
			field: e.field.id,
			from: short(oneLine(fieldText(e.field, now)).trim()),
			to: short(e.shown),
		}));
}

type TagsField = Extract<Field, { type: "tags" }>;
/** The tag of a tags field a name means: its key, else its key or label in any case ("Priority [priority]" as a read prints it). */
export function tagKeyOf(field: TagsField, given: string) {
	const keyName = field.keys.some((k) => k.key === given) ? given : unbracket(given, field.keys.map((k) => k.key));
	return field.keys.find((k) => k.key === keyName) ?? field.keys.find((k) => norm(k.key) === norm(keyName) || norm(k.label) === norm(keyName));
}

/** One tag's values in a tags value, as old_values gives them: null for none, true for a flag, one value, or a list. */
function tagNow(key: TagsField["keys"][number], value: unknown): unknown {
	const mine = (Array.isArray(value) ? (value as { key: string; value?: string }[]) : []).filter((t) => t.key === key.key);
	if (!mine.length) return null;
	if (key.flag) return true;
	const values = mine.map((t) => t.value ?? "");
	return values.length === 1 && !key.multiple ? values[0] : values;
}

/** Whether a tag's old value as an agent gives it (`tagNow`'s shapes, or words such as "none") is what the field holds now. */
function sameTag(key: TagsField["keys"][number], old: unknown, value: unknown): boolean {
	const now = (Array.isArray(value) ? (value as { key: string; value?: string }[]) : []).filter((t) => t.key === key.key);
	const empty = old === null || old === false || (Array.isArray(old) && !old.length) || (typeof old === "string" && ["", "none", "null", "off", "false", "no"].includes(norm(old)) && !key.values?.some((v) => norm(v) === norm(old)));
	if (empty) return !now.length;
	if (key.flag) return now.length > 0;
	const given = (Array.isArray(old) ? old : [old]).map((v) => (typeof v === "number" ? String(v) : v));
	if (!given.every((v): v is string => typeof v === "string")) return false;
	const wanted = new Set(given.map((v) => {
		const known = pickNamed(key.values ?? [], v.trim());
		return norm(known.length === 1 ? known[0] : v);
	}));
	const held = new Set(now.map((t) => norm(t.value ?? "")));
	return wanted.size === held.size && [...wanted].every((v) => held.has(v));
}

/** A value from an agent in the shape `field` takes: options by value or label, switches from words, tags from "Key: value". */
export function coerce(field: Field, raw: unknown): { value: unknown } | { refused: string; missing?: MissingValue[] } {
	const name = labelled(field.label || field.id, field.id);
	const fits = (value: unknown) => (fieldValueFits(field, value) ? { value } : { refused: `${name} takes ${fieldKind(field)}; ${JSON.stringify(raw)} doesn't fit.` });
	const text = typeof raw === "number" || typeof raw === "boolean" ? String(raw) : raw;
	switch (field.type) {
		case "select":
		case "combobox": {
			if (typeof text !== "string") return fits(raw);
			if (field.options.some((o) => o.value === text)) return { value: text };
			const wanted = unbracket(text, field.options.map((o) => o.value));
			const matches = field.options.filter((o) => norm(o.value) === norm(wanted) || norm(o.label) === norm(wanted));
			if (matches.length === 1) return { value: matches[0].value };
			if (matches.length > 1) return { refused: `${JSON.stringify(text)} names more than one option of ${name}: ${matches.map((o) => labelled(o.label, o.value)).join(", ")}. Pass the value in brackets.` };
			if (field.type === "combobox" && field.freeform) return { value: text };
			return { refused: `${name} has no option ${JSON.stringify(text)}. Its options: ${field.options.map((o) => labelled(o.label, o.value)).join(", ")}.` };
		}
		case "switch": {
			if (typeof raw === "boolean") return { value: raw };
			const word = typeof raw === "string" ? norm(raw) : "";
			if (["true", "on", "yes", "1"].includes(word)) return { value: true };
			if (["false", "off", "no", "0"].includes(word)) return { value: false };
			return fits(raw);
		}
		case "recurrence": {
			// A choice that isn't a rule ("As soon as I settle it"), by its value or label, as a select's options go.
			const listed = field.choices ?? [];
			if (typeof raw === "string" && listed.length) {
				if (listed.some((c) => c.value === raw)) return { value: raw };
				const wanted = unbracket(raw, listed.map((c) => c.value));
				const picked = listed.find((c) => norm(c.value) === norm(wanted) || norm(c.label) === norm(wanted));
				if (picked) return { value: picked.value };
			}
			if (raw === null || (typeof raw === "string" && ["none", "null", "", norm(field.none ?? "none")].includes(norm(raw)))) return fits(null);
			if (typeof raw === "string") {
				const rule = parseRecurrence(raw);
				const or = listed.length ? `, one of: ${recurrenceChoices(listed)}` : "";
				return rule ? fits(rule) : { refused: `${name} can't read ${JSON.stringify(raw)} as a repeat rule. Try "every 2 weeks on mon", "monthly on the 2nd tue" or "dec 10 yearly"${or}, or pass a rule object.` };
			}
			const problem = recurrenceProblem(raw);
			return problem ? { refused: `${name} takes ${fieldKind(field)}; ${problem}.` } : fits(raw);
		}
		case "datetime":
			// Cleared as the person's clear button does it: an empty value.
			if (raw === null || (typeof raw === "string" && ["none", "null"].includes(norm(raw)))) return fits("");
			return fits(raw);
		case "duration": {
			if (raw === null || (typeof raw === "string" && ["none", "null", ""].includes(norm(raw)))) return fits(null);
			const n = typeof raw === "string" ? Number(raw) : raw;
			return typeof n === "number" && Number.isFinite(n) ? fits(Math.round(n)) : fits(raw);
		}
		case "money": {
			if (raw === null || (typeof raw === "string" && ["none", "null", ""].includes(norm(raw)))) return fits(null);
			// Agents write amounts in the form that can't be misread: "1234.50 EUR" (`fieldKind`).
			const current = field.value?.currency ?? field.currency;
			const read = (given: string, code?: string) => {
				const named = (code ?? /(?:^|[^A-Za-z])([A-Za-z]{3})(?:$|[^A-Za-z])/.exec(given)?.[1] ?? "").toUpperCase();
				const currency = currencyOf(named) ? named : current;
				const minor = parseMoney(given.replace(new RegExp(`\\b${currency}\\b`, "i"), "").trim(), currency, { region: "US" });
				return minor === null
					? { refused: `${name} can't read ${JSON.stringify(raw)} as an amount in ${currency}: write plain digits with "." before the decimals (at most ${currencyOf(currency)?.decimals ?? 2}) and the code, such as "1234.50 ${currency}".` }
					: fits({ minor, currency });
			};
			if (typeof raw === "number") return read(String(raw));
			if (typeof raw === "string") return read(raw);
			if (raw && typeof raw === "object" && !Array.isArray(raw)) {
				const o = raw as Record<string, unknown>;
				const code = typeof o.currency === "string" ? o.currency.toUpperCase() : undefined;
				if (Number.isSafeInteger(o.minor)) return fits({ minor: o.minor, currency: code ?? current });
				if (typeof o.amount === "number" || typeof o.amount === "string") return read(String(o.amount), code);
			}
			return fits(raw);
		}
		case "number": {
			if (raw === null || (typeof raw === "string" && ["none", "null", ""].includes(norm(raw)))) return fits(null);
			if (typeof raw === "number") return fits(raw);
			if (typeof raw === "string") {
				const plain = field.unit && raw.trim().toLowerCase().endsWith(field.unit.toLowerCase()) ? raw.trim().slice(0, -field.unit.length) : raw;
				const n = parseNumber(plain, { region: "US" }, field.decimals);
				return n === null ? { refused: `${name} can't read ${JSON.stringify(raw)} as a number: write plain digits with "." as the decimal mark${field.decimals !== undefined ? `, at most ${field.decimals} decimals` : ""}.` } : fits(n);
			}
			return fits(raw);
		}
		case "color": {
			const hue = typeof text === "string" ? HUES.find((h) => h === norm(text)) : undefined;
			return hue ? { value: hue } : { refused: `${name} takes one of: ${HUES.join(", ")}.` };
		}
		case "tags": {
			const keyOf = (given: string) => tagKeyOf(field, given);
			// Names alone (every tag a flag): who is in a role, which kinds something takes.
			const names = field.keys.length > 0 && field.keys.every((k) => k.flag);
			const noKey = (keyName: string) => ({
				refused: `${name} has no tag ${JSON.stringify(keyName)}. Its tags: ${field.keys.map((k) => labelled(k.label, k.key)).join(", ")}.${names ? ` It takes those names only: one that isn't there yet has to be made first, where the map says they come from; then make this call again.` : ""}`,
			});
			/** A tag's value as the key knows it: exactly, in any case, or the one value starting with it, containing it ("#6" for "#6 Renew passport"), containing each of its words in any order or, unless the tag takes any text, having each in some form ("passport renewal"). */
			const valueOf = (key: (typeof field.keys)[number], value: string): { value: string } | { refused: string } | { missing: MissingValue } => {
				const known = pickNamed(key.values ?? [], value, !key.freeform);
				if (known.length === 1) return { value: known[0] };
				if (!key.values?.length || key.freeform) return { value };
				return known.length
					? { refused: `${JSON.stringify(value)} fits more than one value of tag ${labelled(key.label, key.key)}: ${choices(known)}. Pass one in full.` }
					: { missing: { field: name, key: { key: key.key, label: key.label, values: key.values, ...(key.unavailable ? { unavailable: key.unavailable } : {}) }, value } };
			};
			// Values no value of their key fits are refused together, after every other check, so a
			// relation's several values are looked for at once (`MissingValue`).
			const missing: MissingValue[] = [];
			const unknown = () => ({
				refused: missing.map((m) => `Tag ${labelled(m.key.label, m.key.key)} of ${name} has no value ${JSON.stringify(m.value)}. Its values: ${choices(m.key.values)}.`).join(" "),
				missing,
			});
			// An object sets the tags it names and keeps the rest: {"Priority": "High", "Urgent": true,
			// "Project": null}. A key that takes several values gains the ones given.
			if (raw && typeof raw === "object" && !Array.isArray(raw)) {
				let next = field.value.map((t) => ({ key: t.key, ...(t.value !== undefined ? { value: t.value } : {}) }));
				for (const [keyName, given] of Object.entries(raw as Record<string, unknown>)) {
					const key = keyOf(keyName);
					if (!key) {
						// {"Insurer": "Harbor Mutual"} in a field of names alone: the names are its value (a
						// model writes the field's own label as the tag). Each has to be one of the field's.
						const meant = (Array.isArray(given) ? given : [given]).flatMap((g) => (typeof g === "string" ? g.split(",").map((x) => x.trim()).filter(Boolean) : [g]));
						if (names && meant.length && meant.every((g): g is string => typeof g === "string")) {
							for (const g of meant) {
								const k = keyOf(g);
								if (!k) return noKey(g);
								if (!next.some((t) => t.key === k.key)) next.push({ key: k.key });
							}
							continue;
						}
						return noKey(keyName);
					}
					const off = given === null || given === false || (typeof given === "string" && ["", "none", "null", "off", "false", "no"].includes(norm(given)) && (key.flag || !key.values?.some((v) => norm(v) === norm(given))));
					if (off) {
						next = next.filter((t) => t.key !== key.key);
						continue;
					}
					if (key.flag) {
						if (!next.some((t) => t.key === key.key)) next.push({ key: key.key });
						continue;
					}
					const wanted = (Array.isArray(given) ? given : [given]).map((v) => (typeof v === "number" ? String(v) : v));
					if (!wanted.length || !wanted.every((v): v is string => typeof v === "string" && v.trim() !== "")) return { refused: `Tag ${labelled(key.label, key.key)} of ${name} needs a value${key.values?.length ? `: ${choices(key.values)}` : ""}, or null to remove it.` };
					if (wanted.length > 1 && !key.multiple) return { refused: `Tag ${labelled(key.label, key.key)} of ${name} takes one value.` };
					if (!key.multiple) next = next.filter((t) => t.key !== key.key);
					for (const w of wanted) {
						const v = valueOf(key, w.trim());
						if ("refused" in v) return v;
						if ("missing" in v) missing.push(v.missing);
						else if (!next.some((t) => t.key === key.key && t.value === v.value)) next.push({ key: key.key, value: v.value });
					}
				}
				return missing.length ? unknown() : fits(next);
			}
			const items = typeof raw === "string" ? raw.split(",").map((s) => s.trim()).filter(Boolean) : Array.isArray(raw) ? raw : null;
			if (!items) return fits(raw);
			const out: { key: string; value?: string }[] = [];
			for (const item of items) {
				let keyName: string;
				let value: string | undefined;
				if (typeof item === "string") {
					const at = item.indexOf(":");
					keyName = at < 0 ? item : item.slice(0, at).trim();
					value = at < 0 ? undefined : item.slice(at + 1).trim();
				} else if (item && typeof item === "object" && typeof (item as { key?: unknown }).key === "string") {
					keyName = (item as { key: string }).key;
					const v = (item as { value?: unknown }).value;
					value = typeof v === "string" ? v : undefined;
				} else return fits(raw);
				let key = keyOf(keyName);
				// A bare value ("High") names its tag when only one tag has it.
				if (!key && value === undefined) {
					const owners = field.keys.filter((k) => k.values?.some((v) => norm(v) === norm(keyName)));
					if (owners.length === 1) {
						key = owners[0];
						value = keyName;
					}
				}
				if (!key) return noKey(keyName);
				if (key.flag) out.push({ key: key.key });
				else {
					if (value === undefined || value === "") return { refused: `Tag ${labelled(key.label, key.key)} of ${name} needs a value ("${key.label}: value")${key.values?.length ? `: ${choices(key.values)}` : ""}.` };
					const v = valueOf(key, value);
					if ("refused" in v) return v;
					if ("missing" in v) missing.push(v.missing);
					else out.push({ key: key.key, value: v.value });
				}
			}
			return missing.length ? unknown() : fits(out);
		}
		case "options": {
			const items = typeof raw === "string" ? raw.split(",").map((s) => s.trim()).filter(Boolean) : raw;
			return fits(Array.isArray(items) ? items.map((i) => (typeof i === "string" ? { text: i } : i)) : items);
		}
		case "environment": {
			if (typeof raw === "string")
				try {
					return fits(JSON.parse(raw));
				} catch {
					return fits(raw);
				}
			return fits(raw);
		}
		default:
			return fits(text);
	}
}

/**
 * `old`: each field's (or tag's) value as the agent read it, named as in `values`; a change is
 * refused when its field no longer holds it. A write form's tags need it (`addOnly` ones don't).
 */
export type FormInput = { form?: string; row?: string; values: Record<string, unknown>; old?: Record<string, unknown> };
export type PickedForm = {
	form: string;
	/** The form's title, else its id. */
	title: string;
	row?: { id: string; title: string };
	dialog?: string;
	/**
	 * One field event per value, in the order given. `expect`: what the change is made from, for the
	 * plugin to check again (a write form's tags, and fields `old` names).
	 */
	entries: { field: Field; label: string; value: unknown; shown: string; payload: Record<string, unknown>; expect?: FieldExpect; /** One item added to this list (its label): sent and reported on its own. */ adds?: string }[];
	notes: string[];
};

/**
 * The list a tags field adds to, when it only adds: as its form declares it (`adds`), else a field
 * drawn as an Add button (`addOnly`), which names no list. Null for a field that holds its value.
 */
export function addsTo(declared: Declared, form: string, field: Field): { list?: string; label: string } | null {
	if (field.type !== "tags") return null;
	const decl = Object.hasOwn(declared.forms, form) ? declared.forms[form].fields?.[field.id] : undefined;
	if (decl?.adds !== undefined) return { list: decl.adds, label: listNamed(declared, decl.adds).label };
	return field.addOnly ? { label: decl?.label ?? (field.label || field.id) } : null;
}

/** A value as old_values takes it, for a refusal: as `tagNow` gives a tag's, else the value itself. */
const oldText = (v: unknown) => JSON.stringify(v === undefined || v === "" ? null : v);

/**
 * Checks what old_values says a field held (`old`) against the acting copy, and what the change is
 * made from (`expect`) for the plugin to check again. A write form's tags field (not `addOnly`)
 * needs the old value of each tag it changes, or of the whole field when it's set whole: tags are
 * merged into the field's other tags here, so the plugin must refuse them if any changed meanwhile.
 */
function oldValues(field: Field, raw: unknown, old: { whole?: unknown; tags?: Map<string, unknown> } | undefined, write: boolean, now: number): { expect?: FieldExpect } | Refusal {
	const name = labelled(field.label || field.id, field.id);
	const changed = (what: string, held: string, given: string) => ({
		refused: `${what} is ${held} now, not ${given} as old_values says: someone changed it since you read it. Nothing was done. Read the row again and decide whether your change still makes sense.`,
		reason: "old value differs",
	});
	if (old && "whole" in old) {
		const given = old.whole;
		let same: boolean;
		// None: null or "" (and for tags, words such as "none").
		if (given === null || given === "" || (field.type === "tags" && typeof given === "string" && ["none", "null"].includes(norm(given)))) same = sameFieldValue(field, null, field.value);
		else if (field.type === "tags") {
			const c = coerce({ ...field, value: [] }, given);
			same = "value" in c && sameFieldValue(field, c.value, field.value);
		} else {
			const c = coerce(field, given);
			const text = (v: unknown) => oneLine(fieldText({ ...field, value: v } as Field, now)).trim();
			same = "value" in c ? sameFieldValue(field, c.value, field.value) || text(c.value) === text(field.value) : typeof given === "string" && norm(given) === norm(text(field.value));
		}
		if (!same) return changed(name, JSON.stringify(oneLine(fieldText(field, now)).trim()), oldText(given));
		return { expect: { value: field.value } };
	}
	if (field.type !== "tags" || (!write && !old) || field.addOnly) return old?.tags ? { expect: { value: field.value } } : {};
	// The tags this change sets: those an object names, else all of them (the field is set whole).
	const touched = raw && typeof raw === "object" && !Array.isArray(raw) ? Object.keys(raw as Record<string, unknown>).map((k) => tagKeyOf(field, k)!).filter(Boolean) : null;
	if (!touched) {
		// Set whole with old values by tag ({"Labels": {"Assignee": "Ann"}}): every tag must hold what they say, a tag they leave out none.
		if (old?.tags) {
			for (const k of field.keys) {
				const given = old.tags.has(k.key) ? old.tags.get(k.key) : null;
				if (!sameTag(k, given, field.value)) return changed(`Tag ${labelled(k.label, k.key)} of ${name}`, oldText(tagNow(k, field.value)), oldText(given));
			}
			return { expect: { value: field.value } };
		}
		if (!write) return {};
		return { refused: `${name} is set whole, so old_values needs its whole value now: ${JSON.stringify({ [field.label || field.id]: Object.fromEntries(field.keys.filter((k) => tagNow(k, field.value) !== null).map((k) => [k.label, tagNow(k, field.value)])) })}. Or set only the tags you change ({"Tag": value}), each with its old value. Nothing was done.`, reason: "old value missing" };
	}
	const missing = touched.filter((k) => !old?.tags?.has(k.key));
	if (missing.length && write)
		return {
			refused: `Changing a tag of ${name} needs old_values with each tag's value as you read it, so a change someone made meanwhile isn't overwritten. Now: ${JSON.stringify(Object.fromEntries(missing.map((k) => [k.label, tagNow(k, field.value)])))}. Pass those as old_values if that's what you meant to change. Nothing was done.`,
			reason: "old value missing",
		};
	for (const [key, given] of old?.tags ?? []) {
		const k = field.keys.find((x) => x.key === key)!;
		if (!touched.some((t) => t.key === key)) return { refused: `old_values names tag ${quote(k.label)} of ${name}, which values doesn't set: give old_values only for the tags you change. Nothing was done.`, reason: "old value not set" };
		if (!sameTag(k, given, field.value)) return changed(`Tag ${labelled(k.label, k.key)} of ${name}`, oldText(tagNow(k, field.value)), oldText(given));
	}
	return { expect: { value: field.value, keys: touched.map((k) => k.key) } };
}

/**
 * The form and fields an agent names, by id or label ignoring case, with each value checked and
 * put in its field's shape before anything is sent. A form in a row's drawer needs `row`. Page
 * controls are view state, not forms; secret and sensitive fields aren't offered to agents.
 */
/**
 * What a picked entry changes: for a tags field, the tags it adds and removes (its value is the
 * whole list, built on the tags the field held); for any other field, the value it sends.
 */
function entryChange(e: PickedForm["entries"][number]): unknown {
	const base = { field: e.payload.field, adds: e.adds ?? null };
	if (e.field.type !== "tags" || e.adds !== undefined || !Array.isArray(e.payload.value)) return { ...base, value: e.payload.value };
	const keyOf = (t: unknown) => JSON.stringify([(t as { key?: unknown }).key, (t as { value?: unknown }).value ?? null]);
	const now = (Array.isArray(e.field.value) ? e.field.value : []).map(keyOf);
	const after = (e.payload.value as unknown[]).map(keyOf);
	const less = (a: string[], b: string[]) => {
		const left = [...b];
		return a.filter((x) => {
			const i = left.indexOf(x);
			if (i < 0) return true;
			left.splice(i, 1);
			return false;
		}).sort();
	};
	return { ...base, added: less(after, now), removed: less(now, after) };
}

/**
 * The same fill, picked again: the same form and row, and each field changed the same way. A tags
 * field counts what it adds and removes, so a tag an earlier step of a batch set on the field is
 * no difference: the fill sent then keeps it.
 */
export function sameFill(a: PickedForm, b: PickedForm): boolean {
	if (a.form !== b.form || a.row?.id !== b.row?.id || a.entries.length !== b.entries.length) return false;
	return JSON.stringify(a.entries.map(entryChange)) === JSON.stringify(b.entries.map(entryChange));
}

export function pickForm(tree: Node, declared: Declared, input: FormInput, now: number): PickedForm | Refusal | MissingRow {
	const fields = offerings(tree).fields.filter((f): f is FieldOffering & { field: Field } => !f.control);
	const notes: string[] = [];
	const forms = [...new Map(fields.map((f) => [`${f.form}\n${f.row ?? ""}`, f])).values()];
	// A dialog's untitled form goes by the dialog's title.
	const dialog = openDialog(tree);
	const titleOf = (f: FieldOffering) => f.title ?? (f.dialog !== undefined && dialog?.id === f.dialog ? dialog.title : f.form);
	const at = forms.filter((f) => (input.row === undefined ? f.row === undefined : f.row === input.row));
	const fillableForms = <T extends FieldOffering>(list: T[]) => list.filter((f) => formForAgents(declared, f.form));
	const fieldsOf = (f: FieldOffering) => fields.filter((x) => x.form === f.form && x.row === f.row);
	type Spot = (typeof fields)[number];
	/** The field a key names in a form: by id, by label, or a tags field one of whose tags has that name ("Priority"). */
	const spotsFor = (own: Spot[], given: string) => {
		const exact = own.filter((f) => f.field.id === given);
		if (exact.length) return { fields: exact, tag: false };
		// As a read prints it ("Name [name]"): the id, else the label.
		const key = unbracket(given, own.map((f) => f.field.id));
		// A field drawn without a label (a lone Add button) goes by its declared one.
		const declaredLabel = (f: Spot) => (Object.hasOwn(declared.forms, f.form) ? declared.forms[f.form].fields?.[f.field.id]?.label : undefined);
		const named = own.filter((f) => norm(f.field.id) === norm(key) || (f.field.label && norm(f.field.label) === norm(key)) || (!f.field.label && declaredLabel(f) !== undefined && norm(declaredLabel(f)!) === norm(key)));
		if (named.length) return { fields: named, tag: false };
		const tagged = own.filter((f) => f.field.type === "tags" && fillable(f.field) && !personOnly(declared, f.form, f.field.id) && f.field.keys.some((k) => norm(k.key) === norm(key) || norm(k.label) === norm(key)));
		if (tagged.length) return { fields: tagged, tag: true };
		// A name a letter off ("Renevs automatically": a small model's slip, which it repeats when
		// refused) that is no field's name anywhere in the plugin: the one field here it is closest to.
		// A name that is a field's elsewhere (one this dialog shows later) is never read as another.
		const k = norm(key);
		if (k.length < 4 || fieldNames(declared).has(k)) return { fields: [], tag: false };
		// A name cut short ("Rene" for Renews, the same slip): the one field here whose name starts with it.
		const begun = own.filter((f) => fillable(f.field) && !personOnly(declared, f.form, f.field.id) && (norm(f.field.id).startsWith(k) || (!!f.field.label && norm(f.field.label).startsWith(k))));
		if (begun.length === 1) return { fields: [begun[0]], tag: false };
		if (k.length < 5) return { fields: [], tag: false };
		const limit = k.length >= 12 ? 2 : 1;
		const near = own
			.filter((f) => fillable(f.field) && !personOnly(declared, f.form, f.field.id))
			.map((f) => ({ f, d: Math.min(editDistance(k, norm(f.field.id)), f.field.label ? editDistance(k, norm(f.field.label)) : Infinity) }))
			.filter((x) => x.d <= limit);
		const closest = near.filter((x) => x.d === Math.min(...near.map((y) => y.d)));
		return { fields: closest.length === 1 ? [closest[0].f] : [], tag: false };
	};
	let chosen = input.form === undefined ? undefined : at.find((f) => f.form === input.form);
	if (!chosen && input.form !== undefined) {
		const ids = [...new Set(at.filter((f) => norm(f.form) === norm(input.form!) || norm(titleOf(f)) === norm(input.form!)).map((f) => f.form))];
		if (ids.length > 1) return { refused: `${quote(input.form)} names more than one form: ${ids.map((id) => labelled(titleOf(at.find((f) => f.form === id)!), id)).join(", ")}. Pass the id in brackets.`, reason: "ambiguous form" };
		if (ids.length === 1) {
			chosen = at.find((f) => f.form === ids[0]);
			if (norm(ids[0]) !== norm(input.form)) notes.push(`form ${quote(ids[0])} for ${quote(input.form)}`);
		}
	}
	// No form named, or a name that isn't one: the form there that has every field given, when it's the only one.
	if (!chosen && Object.keys(input.values).length) {
		const open = dialog ? fillableForms(at).filter((f) => f.dialog === dialog.id) : [];
		const pool = open.length ? open : fillableForms(at);
		const having = pool.filter((f) => Object.keys(input.values).every((key) => spotsFor(fieldsOf(f), key).fields.length));
		if (having.length === 1) {
			chosen = having[0];
			if (input.form !== undefined) notes.push(`form ${quote(having[0].form)} for ${quote(input.form)}`);
		} else if (input.form === undefined) {
			const names = pool.map((f) => labelled(titleOf(f), f.form));
			if (input.row !== undefined && !rowIds(tree).has(input.row)) return { missingRow: input.row };
			// A field the open dialog declares but doesn't show now (its `when` fails): why it isn't there, and how to go on without it.
			const hidden = having.length ? [] : dialog ? hiddenFields(declared, dialog.id, Object.keys(input.values)) : [];
			if (hidden.length)
				return {
					refused: `${hidden.map((h) => `${quote(h.key)} isn't asked in dialog ${quote(dialog!.title)} now: it shows only when ${h.only}`).join("; ")}. Leave ${hidden.length === 1 ? "it" : "them"} out${hidden.length === Object.keys(input.values).length ? "; values {} presses the dialog's button with nothing filled" : ""}. Nothing was done.`,
					reason: "field not shown",
				};
			// An open dialog that asks nothing now: whatever was passed isn't one of its fields, and {} is how to press its button.
			if (dialog && !having.length && open.every((f) => !fieldsOf(f).some((x) => fillable(x.field))))
				return {
					refused: `Dialog ${quote(dialog.title)} asks nothing now, so ${Object.keys(input.values).map(quote).join(", ")} ${Object.keys(input.values).length === 1 ? "isn't a field" : "aren't fields"} of it. Pass values {} to press its button with nothing filled. Nothing was done.`,
					reason: "dialog asks nothing",
				};
			// Fields of a dialog an action opens (a term's due day, set on the arrangement's row): which action takes them.
			const opener = !having.length && !dialog && input.row !== undefined ? dialogFor(declared, Object.keys(input.values)) : "";
			if (opener) return { refused: `Row ${quote(input.row!)} has no such fields of its own. ${opener} Nothing was done.`, reason: "unknown form" };
			return {
				refused: having.length > 1
					? `More than one form here has those fields: ${having.map((f) => labelled(titleOf(f), f.form)).join(", ")}. Pass form. Nothing was done.`
					: `No form ${input.row !== undefined ? `in row ${quote(input.row)}'s drawer` : dialog ? "in the open dialog" : "on this screen"} has all of the fields ${Object.keys(input.values).map(quote).join(", ")}.${names.length ? ` Forms here: ${pool.map((f) => `${labelled(titleOf(f), f.form)} (${fieldsOf(f).filter((x) => fillable(x.field) && !personOnly(declared, f.form, x.field.id)).map((x) => x.field.label || x.field.id).join(", ")})`).join("; ")}.` : input.row === undefined && !dialog ? " A row's form needs row." : ""} Nothing was done.`,
				reason: having.length > 1 ? "ambiguous form" : "unknown form",
			};
		}
	}
	if (!chosen) {
		const wanted = input.form ?? "";
		const elsewhere = forms.find((f) => f.form === wanted || norm(f.form) === norm(wanted) || norm(titleOf(f)) === norm(wanted));
		if (input.row === undefined && elsewhere?.row !== undefined) return { refused: `Form ${quote(wanted)} is in each row's drawer: pass row with the row's id. Nothing was done.`, reason: "needs a row" };
		if (input.row !== undefined && !rowIds(tree).has(input.row)) return { missingRow: input.row };
		const names = fillableForms(at).map((f) => labelled(titleOf(f), f.form));
		return {
			refused: `${input.row !== undefined ? `Row ${quote(input.row)}'s drawer has` : "This screen has"} no form ${quote(wanted)} agents can fill.${names.length ? ` Forms here: ${names.join(", ")}.` : ""} Nothing was done.`,
			reason: "unknown form",
		};
	}
	if (!formForAgents(declared, chosen.form)) return { refused: `Form ${quote(chosen.form)} isn't offered to agents: the plugin keeps it for the person. Nothing was done.`, reason: "not offered to agents" };
	const own = fields.filter((f) => f.form === chosen!.form && f.row === chosen!.row);
	const entries: PickedForm["entries"] = [];
	const keys = Object.keys(input.values);
	if (!keys.length) return { refused: "values is empty: give at least one field and its value. Nothing was done.", reason: "no values" };
	// A tag given inside another tags field ({"Labels": {"Parent": …}}, where Parent is a tag of Related) is
	// set on the one field of the form that has it: beside that field's own tags when the call names
	// it too, else as a tag named like a field. A name no other field has stays, to be refused there.
	const given: Record<string, unknown> = { ...input.values };
	const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
	const spotOf = (key: string) => {
		const found = spotsFor(own, key);
		return found.fields.length === 1 && !found.tag ? found.fields[0] : undefined;
	};
	for (const key of keys) {
		const spot = spotOf(key);
		const raw = given[key];
		if (!spot || spot.field.type !== "tags" || !plain(raw)) continue;
		const kept: Record<string, unknown> = { ...raw };
		for (const tag of Object.keys(raw)) {
			if (tagKeyOf(spot.field, tag)) continue;
			const homes = spotsFor(own.filter((f) => f !== spot), tag);
			const home = homes.tag && homes.fields.length === 1 ? homes.fields[0] : undefined;
			if (!home || home.field.type !== "tags" || Object.hasOwn(given, tag)) continue;
			const named = Object.keys(given).find((k) => spotOf(k) === home);
			const there = named === undefined ? undefined : given[named];
			if (named !== undefined && (!plain(there) || Object.keys(there).some((k) => tagKeyOf(home.field as TagsField, k) === tagKeyOf(home.field as TagsField, tag)))) continue;
			if (named !== undefined) given[named] = { ...(there as Record<string, unknown>), [tag]: raw[tag] };
			else given[tag] = raw[tag];
			delete kept[tag];
			notes.push(`tag ${quote(tag)} of field ${quote(home.field.id)}, not of ${quote(spot.field.id)}`);
		}
		if (Object.keys(kept).length) given[key] = kept;
		else delete given[key];
	}
	// Tags named as fields ("Priority": "High") are set together on their tags field, keeping its other tags.
	const tagSets = new Map<string, Record<string, unknown>>();
	const values: [string, unknown, Spot][] = [];
	for (const key of Object.keys(given)) {
		const found = spotsFor(own, key);
		if (found.fields.length > 1) return { refused: `${quote(key)} names more than one field: ${found.fields.map((f) => labelled(f.field.label || f.field.id, f.field.id)).join(", ")}. Pass the id in brackets. Nothing was done.`, reason: "ambiguous field" };
		const spot = found.fields[0];
		if (!spot) return { refused: `Form ${quote(chosen.form)} has no field ${quote(key)}. Its fields: ${own.filter((f) => fillable(f.field) && !personOnly(declared, chosen!.form, f.field.id)).map((f) => labelled(f.field.label || f.field.id, f.field.id)).join(", ")}. Nothing was done.`, reason: "unknown field" };
		if (found.tag) {
			if (values.some(([, , f]) => f === spot)) return { refused: `Two keys name the field ${quote(spot.field.id)}; pass it once. Nothing was done.`, reason: "field named twice" };
			const set = tagSets.get(spot.field.id) ?? {};
			if (!tagSets.has(spot.field.id)) notes.push(`field ${quote(spot.field.id)} for its tag ${quote(key)}`);
			set[key] = given[key];
			tagSets.set(spot.field.id, set);
			continue;
		}
		if (norm(spot.field.id) !== norm(key)) notes.push(`field ${quote(spot.field.id)} for ${quote(key)}`);
		if (tagSets.has(spot.field.id) || values.some(([, , f]) => f === spot)) return { refused: `Two keys name the field ${quote(spot.field.id)}; pass it once. Nothing was done.`, reason: "field named twice" };
		values.push([key, given[key], spot]);
	}
	for (const [id, set] of tagSets) values.push([id, set, own.find((f) => f.field.id === id)!]);
	// What old_values says each field (or tag) held: per field id, the whole value or its tags' by tag key.
	const olds = new Map<string, { whole?: unknown; tags?: Map<string, unknown> }>();
	for (const [key, raw] of Object.entries(input.old ?? {})) {
		const found = spotsFor(own, key);
		const spot = found.fields.length === 1 ? found.fields[0] : undefined;
		if (!spot || !values.some(([, , f]) => f === spot)) return { refused: `old_values names ${quote(key)}, which values doesn't set: give old_values only for the fields (or tags) you change. Nothing was done.`, reason: "old value not set" };
		const old = olds.get(spot.field.id) ?? {};
		olds.set(spot.field.id, old);
		const field = spot.field;
		// A tags field's old value as an object names its tags: {"Labels": {"Priority": "High"}}.
		const byTag = found.tag ? { [key]: raw } : field.type === "tags" && raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
		if (field.type === "tags" && byTag) {
			for (const [name, v] of Object.entries(byTag)) {
				const k = tagKeyOf(field, name);
				if (!k) return { refused: `old_values: ${labelled(field.label || field.id, field.id)} has no tag ${quote(name)}. Nothing was done.`, reason: "old value not set" };
				(old.tags ??= new Map()).set(k.key, v);
			}
		} else old.whole = raw;
	}
	const write = declared.forms[chosen.form]?.effect === "write";
	for (const [key, raw, spot] of values) {
		const kept = personOnly(declared, chosen.form, spot.field.id);
		if (kept) {
			const why = kept.describe?.trim();
			return { refused: `${labelled(spot.field.label || spot.field.id, spot.field.id)} is the person's: agents can't fill it.${why ? ` ${why}${/[.!?…]$/.test(why) ? "" : "."}` : ""} Nothing was done.`, reason: "person-only field" };
		}
		if (!fillable(spot.field)) return { refused: `${labelled(spot.field.label || spot.field.id, spot.field.id)} is a secret or sensitive field: agents can't fill it. Ask the person to. Nothing was done.`, reason: "secret field" };
		// A field that adds to a list: it never removes, replaces or reads back, so it takes no null and no old_values.
		const adding = addsTo(declared, chosen.form, spot.field);
		if (adding && spot.field.type === "tags") {
			const tags = spot.field;
			const name = labelled(declared.forms[chosen.form]?.fields?.[tags.id]?.label ?? (tags.label || tags.id), tags.id);
			const off = (v: unknown) => v === null || v === false || (Array.isArray(v) && !v.length) || (typeof v === "string" && ["", "none", "null", "off", "false", "no"].includes(norm(v)));
			const removes = plain(raw) ? Object.values(raw).some(off) : off(raw);
			if (removes || olds.has(tags.id)) {
				const acts = adding.list !== undefined ? itemActionsOf(declared, adding.list) : [];
				return {
					refused: `${name} only adds to the list ${adding.label}: it never removes or replaces an item, and takes no ${removes ? "null" : "old_values"}. ${acts.length ? `To remove or change an item, run the item's own action (${acts.join(", ")}) with row and item, the item by the person's words for it` : "An item is removed with its own action"}. Nothing was done.`,
					reason: "adds only",
				};
			}
			if (write) {
				// Each addition on its own, as the person's Add button sends them: several of one relation are taken, whatever the field's keys say.
				const added = coerce({ ...tags, value: [], keys: tags.keys.map((k) => (k.flag ? k : { ...k, multiple: true })) }, raw);
				if ("refused" in added) return { refused: `${added.refused} Nothing was done.`, reason: "value doesn't fit", ...(added.missing ? { missing: added.missing } : {}) };
				const list = added.value as { key: string; value?: string }[];
				if (!list.length) return { refused: `${name} needs at least one item to add: {"<${tags.keys[0]?.label ?? "tag"}>": "<value>"}. Nothing was done.`, reason: "no values" };
				for (const tag of list) {
					const key = tags.keys.find((k) => k.key === tag.key);
					const shown = `${key?.label ?? tag.key}${tag.value !== undefined ? ` → ${oneLine(tag.value)}` : ""}`;
					entries.push({ field: tags, label: adding.label, value: [tag], shown, payload: { form: chosen.form, field: tags.id, value: [tag], ...(chosen.row !== undefined ? { rowId: chosen.row } : {}) }, adds: adding.label });
				}
				continue;
			}
		}
		const coerced = coerce(spot.field, raw);
		if ("refused" in coerced) return { refused: `${coerced.refused} Nothing was done.`, reason: "value doesn't fit", ...(coerced.missing ? { missing: coerced.missing } : {}) };
		const field = spot.field;
		const shown = oneLine(fieldText({ ...field, value: coerced.value } as Field, now)).trim();
		// An option named by its label reads as its value.
		if ((field.type === "select" || field.type === "combobox") && typeof raw === "string" && norm(String(coerced.value)) !== norm(raw))
			notes.push(`${quote(field.id)}: ${JSON.stringify(coerced.value)} for ${JSON.stringify(raw)}`);
		void key;
		const checked = oldValues(field, raw, olds.get(field.id), write, now);
		if ("refused" in checked) return checked;
		entries.push({ field, label: field.label || field.id, value: coerced.value, shown, payload: { form: chosen.form, field: field.id, value: coerced.value, ...(chosen.row !== undefined ? { rowId: chosen.row } : {}) }, ...(checked.expect ? { expect: checked.expect } : {}) });
	}
	const rowTitle = chosen.row !== undefined ? rowTitleIn(tree, chosen.row) : "";
	return {
		form: chosen.form,
		title: titleOf(chosen),
		...(chosen.row !== undefined ? { row: { id: chosen.row, title: rowTitle } } : {}),
		...(chosen.dialog !== undefined ? { dialog: chosen.dialog } : {}),
		entries,
		notes,
	};
}

/** A cell's words alone. */
const plainTitle = (cell: Cell | undefined) => (cell && typeof cell === "object" && !isTyped(cell) ? oneLine(txt(cell.text)) : cellText(cell, 0, false));

/**
 * Every table row's id, title (its first cell's text), number (that cell's prefix) and the pill
 * after its title (that cell's suffix: which of a series it is, "Dec 2026"), child rows included.
 */
export function rowTitles(tree: Node): { id: string; title: string; ref?: string; suffix?: TargetSuffix }[] {
	const out: { id: string; title: string; ref?: string; suffix?: TargetSuffix }[] = [];
	const walk = (n: unknown): void => {
		if (!n || typeof n !== "object") return;
		if (Array.isArray(n)) return n.forEach(walk);
		const o = n as Record<string, unknown>;
		if (o.type === "table" && Array.isArray(o.rows) && Array.isArray(o.columns)) {
			const first = (o.columns as Column[])[0]?.key;
			const rows = (list: Row[]) => {
				for (const r of list) {
					const found = first ? r.cells[first] : undefined;
					const cell = found && typeof found === "object" && !isTyped(found) ? found : found && typeof found === "object" ? plainText(found) : found;
					const ref = cell && typeof cell === "object" && cell.prefix?.text ? oneLine(cell.prefix.text) : undefined;
					const tag = cell && typeof cell === "object" ? cell.suffix : undefined;
					const suffix: TargetSuffix | undefined = tag?.text ? { text: oneLine(tag.text), ...(tag.icon ? { icon: tag.icon } : {}), ...(tag.tooltip ? { tooltip: oneLine(tag.tooltip) } : {}) } : undefined;
					out.push({ id: r.id, title: plainTitle(cell), ...(ref ? { ref } : {}), ...(suffix ? { suffix } : {}) });
					if (r.children) rows(r.children);
				}
			};
			rows(o.rows as Row[]);
			return;
		}
		// A page sidebar's items (`ui.page-sidebar`): an agent names one as it names a row.
		if (o.type === "page" && o.sidebar && typeof o.sidebar === "object") for (const i of (o.sidebar as PageSidebar).items) out.push({ id: i.id, title: oneLine(i.title) });
		// A row's drawer isn't searched: its tables are the row's own.
		for (const [k, v] of Object.entries(o)) if (k !== "pane" && k !== "sidebar" && v && typeof v === "object") walk(v);
	};
	walk(tree);
	return out;
}

/** A row as agents are told of it: its number, its title and which of a series it is ("#12 Rent (Dec 2026)"). */
export const rowName = (r: { id?: string; title: string; ref?: string; suffix?: TargetSuffix }) => `${r.ref ? `${r.ref} ` : ""}${r.title || r.id || ""}${r.suffix ? ` (${r.suffix.text})` : ""}`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Text a plugin wrote for agents ("Reopens **#1 Pay rent**", "Settled #1") with which of a
 * series each numbered row is after its number, and its title when the text has it: "Reopens
 * **#1 Pay rent (Oct 2026)**". Text that already says it after the row is left as it is.
 */
export function withOccurrences(text: string, rows: { title: string; ref?: string; suffix?: TargetSuffix }[]): string {
	const seen = new Set<string>();
	for (const r of rows) {
		if (!r.ref || !r.suffix || seen.has(r.ref)) continue;
		seen.add(r.ref);
		const said = r.suffix.text;
		const title = r.title ? `(?:\\s+${escapeRe(r.title)})?` : "";
		text = text.replace(new RegExp(`(?<![\\w#])${escapeRe(r.ref)}${title}(?![\\w])`, "g"), (m: string, at: number, all: string) => (all.slice(at + m.length).replace(/^[\s*_([·:—–-]+/, "").startsWith(said) ? m : `${m} (${said})`));
	}
	return text;
}

/** A row's title (its first cell's words, as `rowTitles` has them: never its sub line, tags or status, which change by themselves), or a list item's. */
function rowTitleIn(tree: Node, id: string): string {
	let title = "";
	const walk = (n: unknown): void => {
		if (title || !n || typeof n !== "object") return;
		if (Array.isArray(n)) return n.forEach(walk);
		const o = n as Record<string, unknown>;
		if (o.type === "table" && Array.isArray(o.rows)) {
			const key = (o.columns as { key: string }[] | undefined)?.[0]?.key;
			const find = (rows: Row[]): void => rows.forEach((r) => (r.id === id && !title ? (title = key ? plainTitle(r.cells[key]) : id) : r.children && find(r.children)));
			find(o.rows as Row[]);
		}
		if (o.type === "list" && Array.isArray(o.items)) for (const i of o.items as { id: string; title: string }[]) if (i.id === id) title = i.title;
		for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
	};
	walk(tree);
	return title;
}

// ── What changed between two renders ────────────────────────────────────

type Seen = { line: string; where: string };

/** Section labels of a table by id, sub-sections as "Upcoming › This week". */
function sectionLabels(sections: Section[] | undefined, parent = "", map = new Map<string, string>()) {
	for (const s of sections ?? []) {
		const label = parent && parent !== s.label ? `${parent} › ${s.label}` : s.label;
		map.set(s.id, label);
		sectionLabels(s.sections, label, map);
	}
	return map;
}

/** Every row, list item and form field of a tree, as lines in the serializer's format. */
function inventory(tree: Node, now: number) {
	const rows = new Map<string, Seen>();
	const fields = new Map<string, Seen & { label: string; form: string }>();
	const walk = (n: unknown, pane?: string): void => {
		if (!n || typeof n !== "object") return;
		if (Array.isArray(n)) return n.forEach((c) => walk(c, pane));
		const o = n as Record<string, unknown>;
		if (o.type === "table" && Array.isArray(o.rows)) {
			const t = o as Extract<Node, { type: "table" }>;
			const labels = sectionLabels(t.sections);
			const visit = (r: Row) => {
				const cells = t.columns.map((c) => cellText(r.cells[c.key], now, false)).filter(Boolean);
				const group = r.group === undefined ? "" : typeof r.group === "string" ? r.group : r.group.map((g) => (typeof g === "string" ? g : (g.id ?? g.label))).join(" › ");
				const where = group ? (labels.get(group) ?? (typeof r.group === "string" ? group : (r.group as unknown[]).map((g) => (typeof g === "string" ? (labels.get(g) ?? g) : (g as { label: string }).label)).join(" › "))) : "";
				rows.set(`${t.id}\n${r.id}`, { line: `${cells.join(" · ")}  {id: ${r.id}}`, where });
				if (r.pane) walk(r.pane, r.id);
				r.children?.forEach(visit);
			};
			t.rows.forEach(visit);
			return;
		}
		if (o.type === "list" && Array.isArray(o.items)) {
			const l = o as Extract<Node, { type: "list" }>;
			for (const i of l.items) rows.set(`${l.id}\n${i.id}`, { line: `${oneLine(i.title)}${i.subtitle ? ` — ${oneLine(txt(i.subtitle))}` : ""}  {id: ${i.id}}`, where: "" });
			return;
		}
		if (o.type === "form" && Array.isArray(o.fields)) {
			const f = o as Extract<Node, { type: "form" }>;
			for (const field of f.fields)
				fields.set(`${f.id}\n${pane ?? ""}\n${field.id}`, { line: oneLine(fieldText(field, now)).trim(), where: pane ?? "", label: field.label || field.id, form: f.id });
			return;
		}
		for (const v of Object.values(o)) if (v && typeof v === "object") walk(v, pane);
	};
	walk(tree);
	return { rows, fields, dialog: openDialog(tree)?.title ?? null, summary: tree.type === "page" ? plainText(tree.summary) : "" };
}

/** At most this many lines of changes in a result, then a pointer to read the screen. */
export const CHANGE_LINES = 40;

/**
 * What changed between two renders of an instance, in the serializer's row format: rows added,
 * removed and changed (with the section a row moved between), field values, the summary and a
 * dialog opened or closed. Secret and sensitive values stay masked. At most `CHANGE_LINES` lines.
 */
export function changes(before: Node, after: Node, now: number, focus?: Set<string>): { lines: string[]; more: number } {
	// With a focus (the rows a call acted on), other rows that merely read differently now (a time
	// that passed, a count) are counted, not listed, and a changed row says what it is now.
	const aside = (key: string) => focus !== undefined && !focus.has(key.split("\n")[1] ?? "");
	let others = 0;
	const a = inventory(redact(before), now);
	const b = inventory(redact(after), now);
	const lines: string[] = [];
	if (a.dialog !== b.dialog) {
		if (a.dialog && b.dialog) lines.push(`Dialog "${a.dialog}" closed and "${b.dialog}" opened.`);
		else lines.push(b.dialog ? `Dialog "${b.dialog}" opened.` : `Dialog "${a.dialog}" closed.`);
	}
	if (a.summary !== b.summary && b.summary) lines.push(`Summary: ${b.summary} (was: ${a.summary || "none"})`);
	for (const [key, row] of b.rows) {
		const was = a.rows.get(key);
		if (!was) lines.push(`+ added: ${row.line}${row.where ? ` (in ${row.where})` : ""}`);
		else if (was.line !== row.line || was.where !== row.where) {
			if (aside(key) && was.where === row.where) others++;
			else lines.push(`~ ${row.line}${was.where !== row.where ? ` (moved from ${was.where || "no section"} to ${row.where || "no section"})` : ""}${was.line !== row.line && !focus ? ` (was: ${was.line})` : ""}`);
		}
	}
	for (const [key, row] of a.rows) if (!b.rows.has(key)) lines.push(`- removed: ${row.line}${row.where ? ` (from ${row.where})` : ""}`);
	for (const [key, field] of b.fields) {
		const was = a.fields.get(key);
		if (was && was.line !== field.line && !(focus !== undefined && field.where && !focus.has(field.where))) lines.push(`~ field ${field.label} [${key.split("\n")[2]}] of form ${field.form}${field.where ? ` (row ${field.where})` : ""}: ${JSON.stringify(was.line)} → ${JSON.stringify(field.line)}`);
	}
	if (others) lines.push(`(${others} other row${others === 1 ? " reads" : "s read"} differently now)`);
	return { lines: lines.slice(0, CHANGE_LINES), more: Math.max(0, lines.length - CHANGE_LINES) };
}
