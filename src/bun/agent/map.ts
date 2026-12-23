// A plugin's interaction map: what its screens let an agent do, as text an agent reads once and
// then acts from without reading a screen for its structure. `declaredMap` computes it from what
// the plugin declares (`Declarations` in declared mode) and its vocabularies as they are now, and
// from nothing else: no screen is rendered, probed or counted to make it. The host checks every
// render against the same declaration (`renderProblem`), so what the map says is what the screens
// do. It names no row and gives no row's values: reads do that.
//
// Plugins that haven't declared get the generated map (generated-map.ts, temporary), which shares
// the rules and the way a field is written.
import { alternatives, entryChoices, isDeclared, listsOf, placeOf, rulesOf, whenFacts } from "../../shared/declared";
import { DECLARED_LIMITS, type ActionDeclaration, type Choice, type Declarations, type FactDeclaration, type Field, type FormFieldDeclaration, type Rule, type Vocabularies, type VocabularyEntry, type When } from "../../shared/protocol";
import { labelled } from "./names";
import { effectNote, fieldDescribe, fieldKind, fillable, NAMES_TAKEN, oneLine, personOnly, type Declared } from "./serialize";

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Long field descriptions a map already gave, by text → the field that gave it: a repeat points back. */
export type Told = Map<string, string>;

/** Values listed for one tag or option list, at most. */
export const VALUES_SHOWN = 12;

/**
 * What a field takes, as `fieldKind` says it, except tags: their values by name, never counted or
 * sampled, so a map stays the same while rows come and go.
 */
function kindOf(f: Field): string {
	if (f.type !== "tags" || (f.keys.length && f.keys.every((k) => k.flag))) return fieldKind(f);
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

/** The rules every map starts with, by what the agent may do in the plugin and the tool changes go through. */
export function mapRules(acting: boolean, change: string, lists = false): string[] {
	return [
		"Name a row by the person's own words for it (words from its title: a call says when they fit no row, or several) or by the id a read shows as {id: …}, so no read is needed to find a row. Read a screen for what its rows hold; this map already says what the screen offers, so never read one to learn that.",
		...(acting
			? [
					`Changes go through ${change}: an action by its label (with row for a row action, rows for several), a dialog's fields as values in the same call, text for an action that takes text, or values with row and no action to set a row's fields. Several changes in one plugin go together as steps in one call. null clears a date, an amount or a number.`,
					`A tag (a label${lists ? "" : ", a relation"}) is set as {"<tag>": "<value>"} in its field, and a value that is another row goes by words from that row's title. Changing tags of a row that exists needs old_values: each changed tag's value now, null for none; a refusal says what it holds.`,
					// How any list works, once; each list's own lines are under its table.
					...(lists ? ["A list on a row holds items and is never set: its lines below say how to add to it (several at once; never null or old_values) and what each item offers, run with row and item, the item by the person's words for it."] : []),
					"Changes ask the person in ToolBelt and wait for the answer.",
				]
			: ["Access is read only: say what the person can do in ToolBelt rather than claiming to have done it."]),
	];
}

// ── The declared map ─────────────────────────────────────────────────────

/** Values of one vocabulary entry, and choices of one fixed list, the map prints before it says how many more there are. */
const WORDS_SHOWN = 30;
const some = (items: string[]) => (items.length > WORDS_SHOWN ? `${items.slice(0, WORDS_SHOWN).join(", ")}, … ${items.length - WORDS_SHOWN} more` : items.join(", "));
const choiceList = (choices: Choice[]) => some(choices.map((c) => labelled(c.label, c.value)));
const hash = (text: string) => new Bun.CryptoHasher("sha1").update(text).digest("hex").slice(0, 8);
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);

/** After a screen's title in a map: the default screen, or where a settings screen shows. */
export const screenNote = (s: { default: boolean; settings?: boolean }) =>
	s.default ? " (the default screen)" : s.settings ? " (a settings screen: show_screen opens it in ToolBelt's Settings)" : "";

export type DeclaredMapInput = {
	plugin: { id: string; name: string; version: string };
	screens: { id: string; title: string; default: boolean; /** a settings screen: shown in ToolBelt's Settings */ settings?: boolean }[];
	declarations: Declarations;
	vocabularies: Vocabularies;
	/** The plugin is at `act`: actions, dialogs and fillable fields are listed. */
	acting: boolean;
	/** The tool changes go through, as the rules name it. */
	change: string;
};

export type DeclaredMap = {
	/** The whole map: its static part, then the vocabulary. */
	text: string;
	/** The id of everything but the vocabulary: it changes with the plugin's version or the agent's access. */
	stamp: string;
	/** The vocabulary alone (what `part: "vocabulary"` returns), and its id; null when the plugin declares none. */
	vocabulary: { text: string; stamp: string } | null;
};

/** A dialog's fields longer than this are given with the first action that opens it; the others point there. */
const DIALOG_ONCE = 300;

/** A field as the map words it, its closing bracket still to come, and the things it shows only under. */
type FieldText = { text: string; only: string[] };

const orList = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : (words[0] ?? ""));

/**
 * A rule in the map's words, by the facts' and values' labels, valued facts first: `state Inbox or
 * To do; not archived`. A rule that takes all but one or two of a fact's values names those
 * instead: `any state but Settled`. A list of rules reads `either (state Inbox) or (state Scheduled
 * or Settled; not accepted)`: each rule in brackets as it reads alone, any one of them passing.
 */
export function ruleText(when: When, facts: Record<string, FactDeclaration> | undefined): string {
	const rules = [...new Set(rulesOf(when).map((rule) => oneRuleText(rule, facts)))];
	// A rule with nothing to say passes every holder, and so does a list that has one.
	return rules.includes("") ? "" : alternatives(rules);
}

/**
 * A rule as the things it asks, each in the map's words: all of them must hold. A list of rules
 * (any one passing) is one thing to ask, as `ruleText` words it.
 */
export function ruleClauses(when: When, facts: Record<string, FactDeclaration> | undefined): string[] {
	const rules = rulesOf(when);
	if (rules.length === 1) return oneRuleClauses(rules[0]!, facts);
	const text = ruleText(when, facts);
	return text ? [text] : [];
}

function oneRuleText(when: Rule, facts: Record<string, FactDeclaration> | undefined): string {
	return oneRuleClauses(when, facts).join("; ");
}

function oneRuleClauses(when: Rule, facts: Record<string, FactDeclaration> | undefined): string[] {
	const valued: string[] = [];
	const flags: string[] = [];
	for (const [id, values] of Object.entries(when)) {
		const f = facts?.[id];
		const name = f?.label ?? id;
		if (!f?.values) {
			if (!(values.includes(true) && values.includes(false))) flags.push(values.includes(true) ? name : `not ${name}`);
			continue;
		}
		const label = (v: unknown) => f.values!.find((c) => c.value === v)?.label ?? String(v);
		const others = f.values.filter((c) => !values.includes(c.value));
		if (!others.length) continue;
		valued.push(others.length <= 2 && values.length > others.length ? `any ${name} but ${orList(others.map((c) => c.label))}` : `${name} ${orList(values.map(label))}`);
	}
	return [...valued, ...flags];
}

/** A holder's facts as the map lists them once: each with its values, and what a computed one means. */
function factsLine(facts: Record<string, FactDeclaration> | undefined): string {
	return Object.entries(facts ?? {})
		.map(([id, f]) => `${labelled(f.label ?? id, id)}${f.values ? ` (${choiceList(f.values)})` : f.vocabulary !== undefined ? ` (one of the ${JSON.stringify(f.vocabulary)} in Vocabulary)` : ""}${f.describe ? `: ${clip(oneLine(f.describe).replace(/\.$/, ""), 200)}` : ""}`)
		.join("; ");
}

/** One vocabulary entry: its label and id, its values, whether it takes any text, and what it means. */
function entryText(e: VocabularyEntry, bare = false): string {
	// The person's words can be any length: a long one is clipped here, and an agent names it by the words it starts with.
	const word = (s: string) => clip(oneLine(s), DECLARED_LIMITS.word);
	return `${labelled(word(e.label), word(e.id))}${bare ? "" : entryTakes(e)}${e.describe ? `: ${clip(oneLine(e.describe).replace(/\.$/, ""), 200)}` : ""}`;
}

/** What one vocabulary entry takes: nothing but on or off (a flag), its values, or any text. */
function entryTakes(e: VocabularyEntry): string {
	const word = (s: string) => clip(oneLine(s), DECLARED_LIMITS.word);
	const values = entryChoices(e).map((c) => ({ value: word(c.value), label: word(c.label) }));
	return e.flag ? " (true or false)" : values.length ? ` (${choiceList(values)}${e.freeform ? ", or any" : ""})` : e.freeform ? " (any text)" : "";
}

/** Every entry of a vocabulary is a flag: its fields take names alone. */
const allFlags = (entries: VocabularyEntry[] | undefined) => !!entries?.length && entries.every((e) => e.flag);

/**
 * A vocabulary's entries as the map lists them. Entries that all take the same thing (a list of
 * names, or people who each take the same percentages) say it once, before them: the list then
 * grows by a name per entry, not by a sentence.
 */
function entriesText(entries: VocabularyEntry[]): string {
	const shown = entries.slice(0, WORDS_SHOWN);
	const more = entries.length > WORDS_SHOWN ? `; … ${entries.length - WORDS_SHOWN} more` : "";
	const takes = new Set(entries.map(entryTakes));
	const same = takes.size === 1 && entries.length > 1 ? [...takes][0]!.trim() : "";
	if (allFlags(entries)) return `${shown.map((e) => entryText(e, true)).join("; ")}${more}`;
	if (same) return `each ${same.replace(/^\(|\)$/g, "") === "any text" ? "takes any text" : `takes ${same.replace(/^\(|\)$/g, "")}`}: ${shown.map((e) => entryText(e, true)).join("; ")}${more}`;
	return `${shown.map((e) => entryText(e)).join("; ")}${more}`;
}

/**
 * What a declared field takes, in the words reads use for a rendered one; vocabularies and rows
 * are named, not listed. `facts`: its holder's, for choices that follow one (`entryFrom`).
 */
function declaredKind(d: FormFieldDeclaration, lists?: Map<string, { list: { label: string } }>, facts?: Record<string, FactDeclaration>, vocabularies?: Vocabularies, said?: Set<string>): string {
	const inVocabulary = (name: string) => `the ${JSON.stringify(name)} in Vocabulary`;
	const row = (table: string) => `a row of ${table}, by the person's words for it`;
	switch (d.type) {
		case "select":
		case "combobox": {
			const any = d.type === "combobox" && d.freeform ? "text or " : "";
			const source = d.options!;
			if (Array.isArray(source)) return `${any}one of: ${choiceList(source)}`;
			if ("rows" in source) return `${any}${row(source.rows)}`;
			// Fixed choices beside the vocabulary's, then the vocabulary's: its entries, or the values of the entry a fact names.
			const also = source.also?.length ? `${choiceList(source.also)}, or ` : "";
			if (source.entryFrom === undefined) return `${any}${also}one of ${inVocabulary(source.vocabulary)}`;
			const fact = facts?.[source.entryFrom];
			return `${any}${also}one of the values of ${oneLine(fact?.label ?? source.entryFrom)} in ${inVocabulary(source.vocabulary)}`;
		}
		case "tags":
			// A field that adds to a list holds nothing: its tags are items to add.
			if (d.adds !== undefined) return `adds items to the list ${lists?.get(d.adds)?.list.label ?? d.adds} as {"<tag>": "<value>"}, several of one tag as a list of values: ${inVocabulary(d.keys!.vocabulary)}${d.values ? `, each taking ${row(d.values.rows)}` : ""}`;
			// Names alone (every entry a flag): said as names, which is how a model writes them anyway.
			if (!d.values && allFlags(vocabularies?.[d.keys!.vocabulary])) {
				// How names are passed is said with the first such field.
				const first = !said?.has("names");
				said?.add("names");
				return `${said && !first ? "names" : NAMES_TAKEN}: ${inVocabulary(d.keys!.vocabulary)}`;
			}
			return `tags, set with {"<tag>": "<value>"}: ${inVocabulary(d.keys!.vocabulary)}${d.values ? `, each taking ${row(d.values.rows)}` : ""}`;
		default: {
			// The same words a read gives a rendered field of this type, in full the first time a map
			// has that type and shortly after it: how an amount or a number is written is said once.
			const full = fieldKind({ type: d.type, id: "", label: "", value: null, ...(d.time === false ? { time: false } : {}), ...(d.none !== undefined ? { none: d.none } : {}), ...(d.choices?.length ? { choices: d.choices } : {}) } as unknown as Field);
			// (That null clears one is said with the first of each, and in the map's rules.)
			const short = d.type === "money" ? "an amount" : d.type === "number" ? "a number" : d.type === "datetime" ? full.replace(/, or null to clear$/, "") : d.type === "recurrence" && !d.choices?.length ? `a repeat rule in words${d.none ? `, or null (${d.none})` : ""}` : undefined;
			if (!short || !said || d.type === undefined) return full;
			const type = d.type === "datetime" && d.time === false ? "date" : d.type;
			if (said.has(type)) return short;
			said.add(type);
			return full;
		}
	}
}

/**
 * A plugin's map, from its declaration (in declared mode) and its vocabularies. Pure: the same
 * inputs give the same text.
 */
export function declaredMap(o: DeclaredMapInput): DeclaredMap {
	const d = o.declarations;
	if (!isDeclared(d)) throw new Error("declaredMap needs a declaration in declared mode");
	const told: Told = new Map();
	/** Field types whose way of writing a value the map has given in full. */
	const formats = new Set<string>();
	/** Whether the map has said what "required" asks of the agent. */
	let requiredSaid = false;
	const required = () => {
		const text = requiredSaid ? "; required (no default)" : "; required, no default: from the person's words, else ask them";
		requiredSaid = true;
		return text;
	};
	const usable = (id: string) => Object.hasOwn(d.actions, id) && d.actions[id].agent !== false;
	const on = (place: string) => Object.entries(d.actions).filter(([id, a]) => usable(id) && a.on?.includes(place));
	const formUsable = (id: string) => Object.hasOwn(d.forms, id) && d.forms[id].agent !== false;
	const lists = listsOf(d);

	/** A declared field: its label and id, what it takes, what the plugin says of it, and when it shows. */
	const field = (id: string, f: FormFieldDeclaration, facts: Record<string, FactDeclaration> | undefined): FieldText | null => {
		if (f.agent === false) {
			const name = f.label !== undefined ? labelled(oneLine(f.label), id) : id;
			return { text: `${name} (person only${f.describe ? `: ${clip(oneLine(f.describe), 160)}` : ""}`, only: [] };
		}
		if (f.type === undefined) return null;
		// A label that holds a live value ("{due}": Due, or Overdue) names nothing fixed: the field goes by its id.
		const fixed = f.label !== undefined && !/\{\w+\}/.test(f.label) ? f.label : id;
		const name = labelled(oneLine(fixed), id);
		const said = f.describe ? oneLine(f.describe).trim().replace(/\.$/, "") : "";
		const only = f.when ? ruleClauses(f.when, facts) : [];
		// A field the map gave before, with the same words and rule: it points back (decided before
		// the format is counted as said, so a repeat doesn't use up the full form).
		const key = `${f.type}|${JSON.stringify(f.options ?? f.keys ?? null)}|${f.required ? 1 : 0}|${said}|${only.join("; ")}`;
		const before = told.get(key);
		if (before) return { text: `${name} (as ${before} above`, only: [] };
		// Required (`agent.required-fields`): no default to fall back on, so it comes from the person's words or a question to them.
		const takes = `${declaredKind(f, lists, facts, o.vocabularies, formats)}${f.required ? required() : ""}`;
		const kind = said ? `${takes}. ${clip(said, FIELD_DESCRIBE)}` : takes;
		if (kind.length + only.join("; ").length > 60) told.set(key, JSON.stringify(oneLine(fixed)));
		return { text: `${name} (${kind}`, only };
	};
	/**
	 * A form's fields in a line. Fields in a row that show only under the same thing (a type) are
	 * said together, under it once: `{only when type Loan: Principal (…); Balloon amount (…; only
	 * when repayment Balloon)}`. A form whose fields follow a type says each type once, not on every
	 * field; what else one of them asks stays on it.
	 */
	const fieldsLine = (fields: FieldText[]): string => {
		const one = (x: FieldText, under: string[]) => {
			const rest = x.only.filter((c) => !under.includes(c));
			return `${x.text}${rest.length ? `; only when ${rest.join("; ")}` : ""})`;
		};
		const out: string[] = [];
		for (let i = 0; i < fields.length; ) {
			let shared = fields[i]!.only;
			let j = i + 1;
			for (; shared.length && j < fields.length; j++) {
				const both = shared.filter((c) => fields[j]!.only.includes(c));
				if (!both.length) break;
				shared = both;
			}
			if (j - i >= 2) out.push(`{only when ${shared.join("; ")}: ${fields.slice(i, j).map((x) => one(x, shared)).join("; ")}}`);
			else {
				out.push(one(fields[i]!, []));
				j = i + 1;
			}
			i = j;
		}
		return out.join("; ");
	};
	/** `held`: only the fields that hold a value (a row's own form); one that adds to a list is on its list's lines. */
	const formFields = (form: string, facts: Record<string, FactDeclaration> | undefined, held = false) =>
		Object.entries(d.forms[form].fields ?? {})
			.filter(([, f]) => !held || f.adds === undefined || f.agent === false)
			.map(([id, f]) => field(id, f, facts))
			.filter((x): x is FieldText => x !== null);
	/** The fields of the dialog an action opens, form by form; null when it opens none agents may fill. */
	/** Dialogs' forms the map has listed, by their ids → the action that listed them. */
	const listed = new Map<string, { by: string; length: number; ruled: boolean }>();
	const dialogValues = (id: string, by?: string): string | null => {
		const dialog = d.dialogs?.[id];
		if (!dialog || dialog.agent === false) return null;
		const forms = (dialog.forms ?? []).filter(formUsable);
		// The same form in another action's dialog (a term's Edit, Change from a date and Add term):
		// its fields are given once, each with the rule it shows under, and the others point there.
		const key = `${forms.join(" ")}|${JSON.stringify(dialog.facts ?? null)}`;
		const first = listed.get(key);
		if (first !== undefined && first.by !== by && first.length > DIALOG_ONCE) return `the fields of ${first.by} above${first.ruled ? ', each under its "only when"' : ""}`;
		const fields = forms.flatMap((form) => formFields(form, dialog.facts));
		const text = fields.length ? fieldsLine(fields) : "no fields";
		if (by !== undefined && first === undefined) listed.set(key, { by, length: text.length, ruled: fields.some((f) => f.only.length > 0) });
		return text;
	};

	/** When finishing a dialog asks the person first: one of its submit actions asks (`confirm`), by its rule over the dialog's facts. */
	const dialogAsks = (id: string): string => {
		const dialog = d.dialogs?.[id];
		if (!dialog || dialog.agent === false) return "";
		const asking = (dialog.submit ?? []).filter((s) => Object.hasOwn(d.actions, s) && d.actions[s].confirm);
		if (!asking.length) return "";
		const rules = asking.map((s) => (d.actions[s].when ? ruleText(d.actions[s].when!, dialog.facts) : "")).filter(Boolean);
		return rules.length === asking.length ? `Finishing it asks the person first when ${rules.join(", or when ")}` : "Finishing it asks the person every time";
	};

	/** Labels two actions of one list share: those are named with their ids. */
	const shared = (list: [string, ActionDeclaration][]) => {
		const seen = new Map<string, number>();
		for (const [, a] of list) seen.set((a.label ?? "").toLowerCase(), (seen.get((a.label ?? "").toLowerCase()) ?? 0) + 1);
		return new Set([...seen].filter(([, n]) => n > 1).map(([label]) => label));
	};
	const name = (id: string, a: ActionDeclaration, twice: Set<string>) => (a.label === undefined ? id : twice.has(a.label.toLowerCase()) || live(a) ? `${a.label} [${id}]` : labelled(a.label, id));
	/** Its label holds a live value ("Clear {count} done"), so no fixed words name it. */
	const live = (a: ActionDeclaration) => /\{\w+\}/.test(a.label ?? "");
	const does = (a: ActionDeclaration) => (a.describe ? clip(oneLine(a.describe).split(/(?<=[.!?])\s/)[0].replace(/\.$/, ""), 110) : "");

	/** One action, a line: what it does, what it takes, whether it asks, its dialog's fields, its alternates, and who offers it. */
	const line = (id: string, a: ActionDeclaration, twice: Set<string>, facts: Record<string, FactDeclaration> | undefined, who: string): string => {
		const dialog = a.opens !== undefined ? dialogValues(a.opens, labelled(oneLine(a.label ?? id), id)) : null;
		const alternates = (a.alternates ?? []).filter(usable);
		const parts = [
			does(a),
			live(a) ? "Its label holds a live value: name it by its id" : "",
			a.text ? "Takes text" : "",
			/asks/.test(effectNote(a.effect, !!a.confirm)) ? "Asks the person every time" : "",
			dialog ? `Opens a dialog; its values: ${dialog}` : "",
			dialog ? dialogAsks(a.opens!) : "",
			alternates.length ? `Or one of: ${alternates.map((alt) => labelled(d.actions[alt].label ?? alt, alt)).join(", ")} (those that apply now)` : "",
			a.when ? `${who}: ${ruleText(a.when, facts)}` : "",
		].filter(Boolean);
		return `- ${name(id, a, twice)}${parts.length ? `: ${parts.join(". ")}.` : ""}`;
	};

	const body: string[] = [];
	for (const screen of o.screens) {
		const surface = `screen:${screen.id}`;
		const s = d.surfaces[surface];
		if (!s) continue;
		body.push("", `## Screen ${JSON.stringify(screen.id)}: ${screen.title}${screenNote(screen)}. ${sentence(oneLine(s.purpose))}`);
		const view = Object.hasOwn(d.views, surface) ? d.views[surface] : undefined;
		if (view?.search) body.push("Search: view.search takes words.");
		for (const [id, f] of Object.entries(s.filters ?? {})) {
			const starts = view?.filters && Object.hasOwn(view.filters, id) ? view.filters[id] : [];
			const fixed = Array.isArray(f.options) ? f.options : null;
			const hidden = fixed && starts.length ? fixed.filter((x) => !starts.includes(x.value)).map((x) => x.label) : [];
			body.push(`Filter ${labelled(f.label, id)}: ${fixed ? choiceList(fixed) : `one for each of the ${JSON.stringify((f.options as { vocabulary: string }).vocabulary)} in Vocabulary`}.${hidden.length ? ` It starts without ${hidden.join(", ")}: name them, or pass [] for all.` : ""}`);
		}
		if (s.filtersFrom !== undefined) body.push(`More filters: one for each of the ${JSON.stringify(s.filtersFrom)} in Vocabulary, taking its values.`);
		for (const [id, c] of Object.entries(s.controls ?? {})) body.push(`Control ${labelled(c.label, id)}: ${Array.isArray(c.options) ? choiceList(c.options) : `one of the ${JSON.stringify(c.options.vocabulary)} in Vocabulary`}.`);
		// A page sidebar (`ui.page-sidebar`): its items, the one view.sidebar picks, and what an item's menu offers.
		const sb = s.sidebar;
		if (sb) {
			const starts = view?.sidebar && Object.hasOwn(view.sidebar, sb.id) ? view.sidebar[sb.id] : undefined;
			const pick = view?.sidebar && Object.hasOwn(view.sidebar, sb.id) ? ` Pick the item the screen shows with view.sidebar {${JSON.stringify(sb.id)}: "<item>"}${typeof starts === "string" ? ` (it starts on ${JSON.stringify(starts)})` : " (it starts on the first)"}; a read lists the items.` : "";
			body.push(`Sidebar ${labelled(sb.label, sb.id)}: each item is ${oneLine(sb.item).replace(/\.$/, "")}.${sb.describe ? ` ${sentence(clip(oneLine(sb.describe), FIELD_DESCRIBE))}` : ""}${pick}`);
		}
		const start = body.length;
		if (o.acting && sb) {
			const items = on(`sidebar:${sb.id}`);
			const ruled = new Set(items.flatMap(([, a]) => Object.keys(whenFacts(a.when))));
			const facts = Object.fromEntries(Object.entries(sb.facts ?? {}).filter(([id, f]) => f.values || ruled.has(id)));
			if (Object.keys(facts).length) body.push(`An item's facts: ${factsLine(facts)}.`);
			if (items.length) body.push(`Each item's actions (pass row: the item). ${items.some(([, a]) => a.when) ? 'One without "Items:" is on every item.' : "Every item offers them."}`, ...items.map(([id, a]) => line(id, a, shared(items), sb.facts, "Items")));
			if (sb.reorder) body.push(`- Move [sidebar-reorder]: puts an item elsewhere in the sidebar (pass row: the item, target: the item it goes before, or "end").`);
		}
		if (o.acting) {
			const toolbar = on(`toolbar:${screen.id}`);
			const other = on(`page:${screen.id}`);
			if (s.facts && Object.keys(s.facts).length && [...toolbar, ...other].some(([, a]) => a.when)) body.push(`The page's facts: ${factsLine(s.facts)}.`);
			if (toolbar.length) body.push("Toolbar actions (no row):", ...toolbar.map(([id, a]) => line(id, a, shared(toolbar), s.facts, "Only when")));
		}
		for (const [table, t] of Object.entries(s.tables ?? {})) {
			body.push(`Table ${table}${t.row ? `: ${sentence(oneLine(t.row))}` : "."}`);
			// Where the agent acts: the facts a rule below reads, and the valued ones (a row's state). One
			// that only decides what the person's screen draws needs no words here. A reader gets them all.
			const ruled = new Set(
				[
					...[...on(`rows:${table}`), ...on(`details:${table}`)].map(([, a]) => a.when),
					...(t.forms ?? []).filter(formUsable).flatMap((form) => [d.forms[form].when, ...Object.values(d.forms[form].fields ?? {}).filter((f) => f.agent !== false).map((f) => f.when)]),
				].flatMap((when) => Object.keys(whenFacts(when))),
			);
			const facts = Object.fromEntries(Object.entries(t.facts ?? {}).filter(([id, f]) => !o.acting || f.values || ruled.has(id)));
			if (Object.keys(facts).length) body.push(`A row's facts: ${factsLine(facts)}.`);
			if (!o.acting) continue;
			const rows = on(`rows:${table}`);
			if (rows.length) body.push(`Row actions (pass row). ${rows.some(([, a]) => a.when) ? 'One without "Rows:" is on every row; "Rows:" names the facts of the rows that offer it.' : "Every row offers them."}`, ...rows.map(([id, a]) => line(id, a, shared(rows), t.facts, "Rows")));
			const bulk = on(`bulk:${table}`);
			if (bulk.length) body.push(`On several rows at once (pass rows): ${bulk.map(([id, a]) => name(id, a, shared(bulk))).join(", ")}.`);
			for (const form of (t.forms ?? []).filter(formUsable)) {
				const fields = formFields(form, t.facts, true);
				const only = d.forms[form].when ? `, for rows: ${ruleText(d.forms[form].when!, t.facts)}` : "";
				if (fields.length) body.push(`A row's fields, form ${form} (${d.forms[form].effect === "write" ? "saves as it changes" : "a draft"}${only}): ${fieldsLine(fields)}.`);
			}
			// What adds to a list is on that list's lines, below.
			const inner = on(`details:${table}`).filter(([, a]) => a.adds === undefined);
			const inDetails = ([id, a]: [string, ActionDeclaration], all: [string, ActionDeclaration][]) => {
				const dialog = a.opens !== undefined ? dialogValues(a.opens, labelled(oneLine(a.label ?? id), id)) : null;
				const notes = [a.text ? "takes text" : "", does(a), /asks/.test(effectNote(a.effect, !!a.confirm)) ? "asks the person every time" : "", dialog ? `opens a dialog; its values: ${dialog}` : "", a.when ? `rows: ${ruleText(a.when, t.facts)}` : ""].filter(Boolean);
				return `${name(id, a, shared(all))}${notes.length ? ` (${notes.join("; ")})` : ""}`;
			};
			for (const [list, l] of Object.entries(t.lists ?? {})) {
				body.push(`List ${labelled(l.label, list)} on a row: each item is ${oneLine(l.item).replace(/\.$/, "")}.${l.describe ? ` ${sentence(clip(oneLine(l.describe), FIELD_DESCRIBE))}` : ""}`);
				const adding = [...on(`details:${table}`), ...on(`rows:${table}`)].filter(([, a]) => a.adds === list);
				// The field that adds to it: on a row, and in every dialog that has it.
				const fields = (t.forms ?? []).filter(formUsable).flatMap((form) => Object.entries(d.forms[form].fields ?? {}).filter(([, f]) => f.agent !== false && f.adds === list).map(([id, f]) => fieldsLine([field(id, f, t.facts)!])));
				const dialogs = Object.entries(d.dialogs ?? {})
					.filter(([, dialog]) => dialog.agent !== false && (dialog.forms ?? []).filter(formUsable).some((form) => Object.values(d.forms[form].fields ?? {}).some((f) => f.agent !== false && f.adds === list)))
					.map(([id, dialog]) => (dialog.title !== undefined && !/\{\w+\}/.test(dialog.title) ? dialog.title : id));
				const ways = [...fields.map((f) => `field ${f}, as values with row and no action${dialogs.length ? `, and in ${orList(dialogs)}` : ""}`), ...adding.map((entry) => `${inDetails(entry, adding)} with row`)];
				if (ways.length) body.push(`  Add: ${ways.join("; or ")}. Adds only.`);
				const items = on(`items:${list}`);
				if (items.length) body.push(`  Each item (pass row and item): ${items.map((entry) => inDetails(entry, items)).join(", ")}.`);
			}
			if (inner.length)
				body.push(
					`In a row's details (pass row${inner.some(([, a]) => a.when) ? '; "rows:" names the facts of the rows whose details offer it' : ""}): ${inner
						.map((entry) => inDetails(entry, inner))
						.join(", ")}.`,
				);
		}
		if (o.acting) {
			for (const form of (s.forms ?? []).filter(formUsable)) {
				const fields = formFields(form, s.facts);
				const only = d.forms[form].when ? `; only when ${ruleText(d.forms[form].when!, s.facts)}` : "";
				if (fields.length) body.push(`Form ${form} on the screen (no row; ${d.forms[form].effect === "write" ? "saves as it changes" : "a draft"}${only}): ${fieldsLine(fields)}.`);
			}
			const other = on(`page:${screen.id}`);
			if (other.length) body.push("Other actions on the screen, on the parts it has (no row):", ...other.map(([id, a]) => line(id, a, shared(other), s.facts, "Only when")));
		}
		if (body.length === start && !sb && !Object.keys(s.filters ?? {}).length && !view?.search) body.push("Text to read; nothing to filter or act on.");
	}

	const names = Object.keys(d.vocabularies ?? {});
	const words = names.map((n) => {
		const entries = o.vocabularies[n] ?? [];
		const about = d.vocabularies![n].describe;
		return `${n}${about ? ` (${clip(oneLine(about).replace(/\.$/, ""), 200)})` : ""}: ${entries.length ? entriesText(entries) : "none now"}.`;
	});
	const about = ` ${sentence(oneLine(d.purpose ?? ""))}`.replace(/^ \.$/, "");
	const title = `# Map of ${o.plugin.name} (plugin ${JSON.stringify(o.plugin.id)}) ${o.plugin.version}.${about}`;
	// The plugin's own advice comes last of the opening lines, next to what it is about.
	const guide = d.guide?.trim() ? [`How to work in ${o.plugin.name}, as the plugin says: ${sentence(oneLine(d.guide))}`] : [];
	const rules = [...mapRules(o.acting, o.change, lists.size > 0), ...guide];
	const stamp = hash([title, ...rules, ...body].join("\n"));
	const wordsStamp = names.length ? hash(words.join("\n")) : "";
	const ids = `Map ${stamp}: it stays right until this plugin is updated.${names.length ? ` Vocabulary ${wordsStamp}, at the end, is the person's own words (${names.join(", ")}) and changes as they edit them: read it alone with read_map {plugin: ${JSON.stringify(o.plugin.id)}, part: "vocabulary"}.` : ""}`;
	const section = names.length ? [`## Vocabulary ${wordsStamp}: the person's own words, as fields and filters above name them`, ...words] : [];
	return {
		text: [title, ids, ...rules, ...body, ...(section.length ? ["", ...section] : [])].join("\n"),
		stamp,
		vocabulary: names.length ? { text: [`# Vocabulary of ${o.plugin.name} (plugin ${JSON.stringify(o.plugin.id)}): the person's own words, as its map's fields and filters name them.`, `Map ${stamp}. Vocabulary ${wordsStamp}.`, ...words].join("\n"), stamp: wordsStamp } : null,
	};
}

/** Where an action is, in a refusal's words: the kind of place and what it names. */
export const placeText = (place: string) => {
	const at = placeOf(place);
	return at ? `${at.kind === "rows" ? "rows of" : at.kind === "bulk" ? "several rows of" : at.kind === "details" ? "a row's details in" : at.kind === "dialog" ? "dialog" : at.kind === "items" ? "items of list" : at.kind === "toolbar" ? "the toolbar of" : at.kind === "sidebar" ? "items of sidebar" : "the page of"} ${at.id}` : place;
};
