// The declared interaction map (docs/plugins.md, "Declaring the interaction map"): what a plugin
// in declared mode (`Declarations.surfaces`) says its screens offer, and the two checks that keep
// it true. `declarationProblem` checks the declaration against itself when it arrives;
// `renderProblem` checks every tree against it before it is shown. Pure code shared by the SDK
// (`declarePlugin`, `fakeHost`) and the host, which computes the map from the same declaration
// (src/bun/agent/map.ts).
import { treeParts, type Holder } from "./actions";
import type { ActionDeclaration, Choice, ChoiceSource, Declarations, FactDeclaration, SidebarDeclaration, Facts, FactValue, Field, FormFieldDeclaration, ListDeclaration, Node, Rule, Vocabularies, VocabularyEntry, When } from "./protocol";

const quote = (s: string) => JSON.stringify(s.length > 64 ? `${s.slice(0, 63)}…` : s);
const has = (o: object | undefined, id: string) => !!o && Object.hasOwn(o, id);

/** A plugin is in declared mode when its declarations have `surfaces`. */
export const isDeclared = (d: Pick<Declarations, "surfaces"> | null | undefined): d is Declarations & { surfaces: NonNullable<Declarations["surfaces"]> } => !!d && d.surfaces !== undefined;

/** A label template with its `{placeholders}` filled; one without a value stays as written. */
export const fillTemplate = (template: string, values: Record<string, string | number> = {}) => template.replace(/\{(\w+)\}/g, (whole, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : whole));

/** Whether text is a label template with its placeholders filled by anything. */
export function fitsTemplate(template: string, text: string): boolean {
	if (!template.includes("{")) return template === text;
	const pattern = template
		.split(/\{\w+\}/)
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join("[\\s\\S]+");
	return new RegExp(`^${pattern}$`).test(text);
}

/** A fact's value on a holder; a true-or-false fact (its rule lists only those) left out is false. */
const factOf = (facts: Facts | undefined, fact: string, values: readonly unknown[]) => (facts && Object.hasOwn(facts, fact) ? facts[fact] : values.every((v) => typeof v === "boolean") ? false : undefined);

/** The rules of a `when`: its list, or the one rule it is. */
export const rulesOf = (when: When | undefined): Rule[] => (when === undefined ? [] : Array.isArray(when) ? when : [when]);

/**
 * Whether a holder's facts pass a `when`: every listed fact of a rule is one of its values, and of
 * a list of rules any one passes. No `when` passes. A true-or-false fact a holder leaves out is
 * false, so long lists carry only what is true. The one evaluation the SDK's helpers, the host's
 * checks and its refusals share.
 */
export const passes = (when: When | undefined, facts: Facts | undefined): boolean => !when || rulesOf(when).some((rule) => Object.entries(rule).every(([fact, values]) => (values as unknown[]).includes(factOf(facts, fact, values))));

/** Several rules as one text: one alone as it is, more as `either (…) or (…)`. */
export const alternatives = (rules: string[]) => (rules.length === 1 ? rules[0] : `either ${rules.map((r) => `(${r})`).join(" or ")}`);

/**
 * A `when` in words, with facts and values by id: `state is "inbox" or "todo", archived is false`;
 * a list of rules as `either (state is "inbox") or (state is "snoozed", accepted is false)`.
 */
export const whenText = (when: When) =>
	alternatives(
		rulesOf(when).map((rule) =>
			Object.entries(rule)
				.map(([fact, values]) => `${fact} is ${values.map((v) => JSON.stringify(v)).join(" or ")}`)
				.join(", "),
		),
	);

/** The facts a `when` names, each with every value its rules list for it. */
export function whenFacts(when: When | undefined): Record<string, FactValue[]> {
	const out: Record<string, FactValue[]> = {};
	for (const rule of rulesOf(when)) for (const [fact, values] of Object.entries(rule)) out[fact] = [...(Object.hasOwn(out, fact) ? out[fact] : []), ...values];
	return out;
}

/** The value of each fact a `when` names on a holder (a true-or-false fact left out is false): what a refusal quotes next to the rule. */
export const factsNamed = (when: When, facts: Facts | undefined): Facts => Object.fromEntries(Object.entries(whenFacts(when)).map(([fact, values]) => [fact, factOf(facts, fact, values) ?? null])) as Facts;

const factsText = (facts: Facts | undefined) =>
	facts && Object.keys(facts).length
		? Object.entries(facts)
				.map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
				.join(", ")
		: "none";

/** The places an action may be `on`, by kind. */
export const PLACES = ["toolbar", "rows", "bulk", "details", "page", "dialog", "items", "sidebar"] as const;
export type PlaceKind = (typeof PLACES)[number];
export const placeOf = (place: string): { kind: PlaceKind; id: string } | null => {
	const at = place.indexOf(":");
	const kind = place.slice(0, at) as PlaceKind;
	return at > 0 && PLACES.includes(kind) && place.length > at + 1 ? { kind, id: place.slice(at + 1) } : null;
};

/** Whether agents may use an action or a form: declared, and not `agent: false`. */
const forAgents = (d: { agent?: boolean } | undefined) => !!d && d.agent !== false;

/** A vocabulary entry's values as choices. */
export const entryChoices = (e: VocabularyEntry): Choice[] => (e.values ?? []).map((v) => (typeof v === "string" ? { value: v, label: v } : v));

type Declared = Declarations & { surfaces: NonNullable<Declarations["surfaces"]> };

/** Table id → the surface that declares it. */
export function tablesOf(d: Declared): Map<string, string> {
	const out = new Map<string, string>();
	for (const [surface, s] of Object.entries(d.surfaces)) for (const table of Object.keys(s.tables ?? {})) out.set(table, surface);
	return out;
}

/** List id → the table that declares it, that table's surface, and the list. */
export function listsOf(d: Declared): Map<string, { table: string; surface: string; list: ListDeclaration }> {
	const out = new Map<string, { table: string; surface: string; list: ListDeclaration }>();
	for (const [surface, s] of Object.entries(d.surfaces)) for (const [table, t] of Object.entries(s.tables ?? {})) for (const [id, list] of Object.entries(t.lists ?? {})) out.set(id, { table, surface, list });
	return out;
}

/** Sidebar id → the surface that declares it, and its declaration (`ui.page-sidebar`). */
export function sidebarsOf(d: Declared): Map<string, { surface: string; sidebar: SidebarDeclaration }> {
	const out = new Map<string, { surface: string; sidebar: SidebarDeclaration }>();
	for (const [surface, s] of Object.entries(d.surfaces)) if (s.sidebar) out.set(s.sidebar.id, { surface, sidebar: s.sidebar });
	return out;
}

/** The facts the holder of a place declares; null for a place that names nothing declared. */
function placeFacts(d: Declared, place: string, tables: Map<string, string>): Record<string, FactDeclaration> | null {
	const at = placeOf(place);
	if (!at) return null;
	if (at.kind === "toolbar" || at.kind === "page") return has(d.surfaces, `screen:${at.id}`) ? (d.surfaces[`screen:${at.id}`].facts ?? {}) : null;
	if (at.kind === "dialog") return has(d.dialogs, at.id) ? (d.dialogs![at.id].facts ?? {}) : null;
	// An item carries no facts: every item of a list offers its actions.
	if (at.kind === "items") return listsOf(d).has(at.id) ? {} : null;
	// A page sidebar's items carry the facts its declaration lists.
	if (at.kind === "sidebar") return sidebarsOf(d).get(at.id)?.sidebar.facts ?? (sidebarsOf(d).has(at.id) ? {} : null);
	const surface = tables.get(at.id);
	if (surface === undefined) return null;
	return at.kind === "bulk" ? (d.surfaces[surface].facts ?? {}) : (d.surfaces[surface].tables![at.id].facts ?? {});
}

/** Why a rule doesn't fit the facts a holder declares; null when it does. */
function whenProblem(when: When | undefined, facts: Record<string, FactDeclaration>): string | null {
	for (const [fact, values] of Object.entries(whenFacts(when))) {
		if (!has(facts, fact)) return `names fact ${quote(fact)}, which its holder doesn't declare`;
		// A fact that names a vocabulary's entry takes the person's own words: no rule can list them.
		if (facts[fact].vocabulary !== undefined) return `names fact ${quote(fact)}, which names an entry of vocabulary ${quote(facts[fact].vocabulary!)}: a rule can't list the person's own words`;
		const allowed = facts[fact].values;
		for (const v of values) {
			if (allowed ? typeof v !== "string" || !allowed.some((c) => c.value === v) : typeof v !== "boolean")
				return `gives fact ${quote(fact)} the value ${JSON.stringify(v)}, which it doesn't take (${allowed ? allowed.map((c) => c.value).join(", ") : "true or false"})`;
		}
	}
	return null;
}

/** Why a list of rules can't be used: it is empty, or one of its rules is, which would pass every holder. A single rule is as before. */
const listProblem = (when: When | undefined): string | null =>
	!Array.isArray(when) ? null : !when.length ? "is an empty list: give it at least one rule, or leave when out" : when.some((rule) => !Object.keys(rule).length) ? "lists an empty rule, which every holder passes: name its facts, or leave when out" : null;

/**
 * Why a declaration in declared mode can't be used (null: it can), checked when it arrives: every
 * screen has a surface; the places, tables, dialogs, forms, alternates and vocabularies it names
 * exist; rules name declared facts and values; what agents use is labelled and typed. `screens`
 * are the manifest's screen ids.
 */
export function declarationProblem(d: Declarations, screens: string[]): string | null {
	if (!isDeclared(d)) return null;
	const vocab = (name: string) => has(d.vocabularies, name);
	for (const id of screens) if (!has(d.surfaces, `screen:${id}`)) return `screen ${quote(id)} has no surface in the declaration (surfaces["screen:${id}"])`;
	const tables = new Map<string, string>();
	for (const [surface, s] of Object.entries(d.surfaces)) {
		if (!surface.startsWith("screen:") || !screens.includes(surface.slice("screen:".length))) return `surface ${quote(surface)} isn't a screen of the manifest`;
		for (const table of Object.keys(s.tables ?? {})) {
			if (tables.has(table)) return `table ${quote(table)} is declared by ${quote(tables.get(table)!)} and ${quote(surface)}: table ids are unique in a plugin`;
			tables.set(table, surface);
		}
	}
	const sidebars = new Map<string, string>();
	for (const [surface, s] of Object.entries(d.surfaces)) {
		if (!s.sidebar) continue;
		if (sidebars.has(s.sidebar.id)) return `sidebar ${quote(s.sidebar.id)} is declared by ${quote(sidebars.get(s.sidebar.id)!)} and ${quote(surface)}: sidebar ids are unique in a plugin`;
		sidebars.set(s.sidebar.id, surface);
	}
	const lists = new Map<string, string>();
	for (const s of Object.values(d.surfaces))
		for (const [table, t] of Object.entries(s.tables ?? {}))
			for (const list of Object.keys(t.lists ?? {})) {
				if (lists.has(list)) return `list ${quote(list)} is declared by tables ${quote(lists.get(list)!)} and ${quote(table)}: list ids are unique in a plugin`;
				lists.set(list, table);
			}
	// A list of rules has rules, and none of them is empty.
	for (const [id, a] of Object.entries(d.actions)) {
		const problem = listProblem(a.when);
		if (problem) return `action ${quote(id)}'s rule ${problem}`;
	}
	for (const [id, form] of Object.entries(d.forms)) {
		const problem = listProblem(form.when);
		if (problem) return `form ${quote(id)}'s rule ${problem}`;
		for (const [fid, f] of Object.entries(form.fields ?? {})) {
			const problem = listProblem(f.when);
			if (problem) return `field ${quote(fid)} of form ${quote(id)}'s rule ${problem}`;
		}
	}
	// A fact takes fixed values, the id of a declared vocabulary's entry, or true and false.
	const factProblem = (where: string, facts: Record<string, FactDeclaration> | undefined): string | null => {
		for (const [id, f] of Object.entries(facts ?? {})) {
			if (f.vocabulary === undefined) continue;
			if (f.values !== undefined) return `fact ${quote(id)} of ${where} has values and a vocabulary: it takes one of its values, or names an entry of the vocabulary`;
			if (!vocab(f.vocabulary)) return `fact ${quote(id)} of ${where} names vocabulary ${quote(f.vocabulary)}, which isn't declared`;
		}
		return null;
	};
	for (const [surface, s] of Object.entries(d.surfaces)) {
		const problem = factProblem(`surface ${quote(surface)}`, s.facts) ?? Object.entries(s.tables ?? {}).map(([table, t]) => factProblem(`table ${quote(table)}`, t.facts)).find((p) => p !== null) ?? (s.sidebar ? factProblem(`sidebar ${quote(s.sidebar.id)}`, s.sidebar.facts) : null);
		if (problem) return problem;
	}
	for (const [id, dialog] of Object.entries(d.dialogs ?? {})) {
		const problem = factProblem(`dialog ${quote(id)}`, dialog.facts);
		if (problem) return problem;
	}
	// Which holders list each form, for the facts its rules may name.
	const formHolders = new Map<string, { where: string; facts: Record<string, FactDeclaration> }[]>();
	const holds = (form: string, where: string, facts: Record<string, FactDeclaration> | undefined) => formHolders.set(form, [...(formHolders.get(form) ?? []), { where, facts: facts ?? {} }]);
	for (const [surface, s] of Object.entries(d.surfaces)) {
		if (s.filtersFrom !== undefined && !vocab(s.filtersFrom)) return `surface ${quote(surface)} takes filters from vocabulary ${quote(s.filtersFrom)}, which isn't declared`;
		for (const [kind, list] of [["filter", s.filters], ["control", s.controls]] as const)
			for (const [id, f] of Object.entries(list ?? {})) {
				if (Array.isArray(f.options)) continue;
				if (!vocab(f.options.vocabulary)) return `${kind} ${quote(id)} of ${quote(surface)} takes its options from vocabulary ${quote(f.options.vocabulary)}, which isn't declared`;
				// A filter has no holder whose fact could name an entry, and nothing beside its vocabulary.
				const more = f.options as { entryFrom?: string; also?: Choice[] };
				if (more.entryFrom !== undefined || more.also !== undefined) return `${kind} ${quote(id)} of ${quote(surface)} takes a vocabulary's entries as its options: ${more.entryFrom !== undefined ? "entryFrom" : "also"} is for a form field's options`;
			}
		for (const form of s.forms ?? []) {
			if (!has(d.forms, form)) return `surface ${quote(surface)} lists form ${quote(form)}, which isn't declared in forms`;
			holds(form, surface, s.facts);
		}
		for (const [table, t] of Object.entries(s.tables ?? {}))
			for (const form of t.forms ?? []) {
				if (!has(d.forms, form)) return `table ${quote(table)} lists form ${quote(form)}, which isn't declared in forms`;
				holds(form, `table ${quote(table)}`, t.facts);
			}
	}
	for (const [id, dialog] of Object.entries(d.dialogs ?? {})) {
		if (dialog.agent === false) continue;
		if (dialog.title === undefined) return `dialog ${quote(id)} needs a title`;
		for (const form of dialog.forms ?? []) {
			if (!has(d.forms, form)) return `dialog ${quote(id)} lists form ${quote(form)}, which isn't declared in forms`;
			holds(form, `dialog ${quote(id)}`, dialog.facts);
		}
		for (const submit of dialog.submit ?? []) {
			if (!has(d.actions, submit)) return `dialog ${quote(id)} is submitted by ${quote(submit)}, which isn't declared in actions`;
			const rule = d.actions[submit].when;
			// Several ways to finish it: each says when it is the one, by the dialog's facts.
			if (dialog.submit!.length > 1 && !rule) return `dialog ${quote(id)} has several submit actions, so each needs a rule (when) over the dialog's facts: ${quote(submit)} has none`;
			const problem = whenProblem(rule, dialog.facts ?? {});
			if (problem) return `action ${quote(submit)}'s rule ${problem} (it submits dialog ${quote(id)})`;
		}
		if (!dialog.submit?.length && dialog.forms?.length) return `dialog ${quote(id)} has forms and needs submit: the action that finishes it`;
	}
	const alternates = new Set(Object.values(d.actions).flatMap((a) => a.alternates ?? []));
	const submits = new Set(Object.values(d.dialogs ?? {}).flatMap((dialog) => (dialog.agent === false ? [] : (dialog.submit ?? []))));
	for (const [id, a] of Object.entries(d.actions)) {
		const what = `action ${quote(id)}`;
		for (const place of a.on ?? []) {
			const facts = placeFacts(d, place, tables);
			if (!facts) return `${what} is on ${quote(place)}, which names no declared ${placeOf(place) ? (placeOf(place)!.kind === "dialog" ? "dialog" : placeOf(place)!.kind === "items" ? "list" : placeOf(place)!.kind === "sidebar" ? "sidebar" : placeOf(place)!.kind === "toolbar" || placeOf(place)!.kind === "page" ? "screen" : "table") : "place (toolbar:<screen>, rows:<table>, bulk:<table>, details:<table>, page:<screen>, dialog:<dialog>, items:<list> or sidebar:<sidebar>)"}`;
			const problem = whenProblem(a.when, facts);
			if (problem) return `${what}'s rule ${problem} (${place})`;
		}
		if (a.when && !a.on?.length && !alternates.has(id) && !submits.has(id)) return `${what} has a rule (when) but no place (on)`;
		if (a.opens !== undefined && !has(d.dialogs, a.opens)) return `${what} opens dialog ${quote(a.opens)}, which isn't declared in dialogs`;
		if (a.adds !== undefined) {
			if (!lists.has(a.adds)) return `${what} adds to list ${quote(a.adds)}, which no table declares`;
			const there = [`details:${lists.get(a.adds)}`, `rows:${lists.get(a.adds)}`];
			if (!(a.on ?? []).some((place) => there.includes(place))) return `${what} adds to list ${quote(a.adds)} and must be on a row of its table (details:${lists.get(a.adds)})`;
		}
		for (const alt of a.alternates ?? []) {
			if (!has(d.actions, alt)) return `${what} has the alternate ${quote(alt)}, which isn't declared in actions`;
			if (d.actions[alt].alternates?.length) return `${what}'s alternate ${quote(alt)} has alternates of its own: one level only`;
			if (forAgents(d.actions[alt]) && d.actions[alt].label === undefined) return `action ${quote(alt)} is an alternate and needs a label`;
		}
		if (forAgents(a) && a.label === undefined && (a.on ?? []).some((place) => placeOf(place)?.kind !== "dialog")) return `${what} needs a label: the map and its button name it by one`;
	}
	for (const [id, form] of Object.entries(d.forms)) {
		if (!forAgents(form)) continue;
		const holders = formHolders.get(id) ?? [];
		for (const h of holders) {
			const problem = whenProblem(form.when, h.facts);
			if (problem) return `form ${quote(id)}'s rule ${problem} (${h.where})`;
		}
		for (const [fid, f] of Object.entries(form.fields ?? {})) {
			if (f.agent === false) continue;
			const what = `field ${quote(fid)} of form ${quote(id)}`;
			if (f.label === undefined || f.type === undefined) return `${what} needs a label and a type (or agent: false)`;
			if ((f.type === "select" || f.type === "combobox") && f.options === undefined) return `${what} is a ${f.type} and needs options`;
			if (f.type === "tags" && f.keys === undefined) return `${what} is a tags field and needs keys: { vocabulary }`;
			if (f.choices !== undefined) {
				if (f.type !== "recurrence") return `${what} has choices, which only a recurrence field takes (a select takes options)`;
				const values = f.choices.map((c) => c.value);
				if (!f.choices.length || values.some((x) => !x) || new Set(values).size !== values.length) return `${what} needs choices with values, each once`;
			}
			if (f.adds !== undefined) {
				if (f.type !== "tags") return `${what} adds to a list and must be a tags field`;
				if (!lists.has(f.adds)) return `${what} adds to list ${quote(f.adds)}, which no table declares`;
				const elsewhere = holders.find((h) => h.where.startsWith("table ") && h.where !== `table ${quote(lists.get(f.adds!)!)}`);
				if (elsewhere) return `${what} adds to list ${quote(f.adds)} of table ${quote(lists.get(f.adds)!)}, but its form is in ${elsewhere.where}`;
			}
			const refs: (ChoiceSource | undefined)[] = [f.options, f.keys, f.values];
			for (const ref of refs) {
				if (!ref || Array.isArray(ref)) continue;
				if ("vocabulary" in ref && !vocab(ref.vocabulary)) return `${what} names vocabulary ${quote(ref.vocabulary)}, which isn't declared`;
				if ("rows" in ref && !tables.has(ref.rows)) return `${what} takes rows of table ${quote(ref.rows)}, which no surface declares`;
			}
			// Choices that follow a fact: every holder of the form carries it, naming an entry of the same vocabulary.
			const source = f.options;
			if (source && !Array.isArray(source) && "vocabulary" in source) {
				const values = (source.also ?? []).map((c) => c.value);
				if (new Set(values).size !== values.length) return `${what} lists a choice twice in also`;
				if (source.entryFrom !== undefined) {
					if (!holders.length) return `${what} takes its choices from the entry fact ${quote(source.entryFrom)} names, but no dialog, table or screen lists its form`;
					for (const h of holders) {
						if (!has(h.facts, source.entryFrom)) return `${what} takes its choices from the entry fact ${quote(source.entryFrom)} names, which ${h.where} doesn't declare`;
						const named = h.facts[source.entryFrom].vocabulary;
						if (named !== source.vocabulary) return `${what} takes its choices from an entry of vocabulary ${quote(source.vocabulary)}, but fact ${quote(source.entryFrom)} of ${h.where} ${named === undefined ? "names no vocabulary's entry (declare it with vocabulary)" : `names an entry of ${quote(named)}`}`;
					}
				}
			}
			for (const h of holders) {
				const problem = whenProblem(f.when, h.facts);
				if (problem) return `${what}'s rule ${problem} (${h.where})`;
			}
		}
	}
	return null;
}

/** Why a holder's rendered facts aren't what it declares; null when they are. */
function factsProblem(facts: Facts | undefined, declared: Record<string, FactDeclaration> | undefined, vocabularies: Vocabularies): string | null {
	const given = facts ?? {};
	for (const [id, f] of Object.entries(declared ?? {})) {
		// A true-or-false fact left out is false; one that names a vocabulary's entry left out names none.
		if (!Object.hasOwn(given, id)) {
			if (f.values) return `carries no fact ${quote(id)}`;
			continue;
		}
		const v = given[id];
		// One that names a vocabulary's entry: an entry there is now.
		if (f.vocabulary !== undefined) {
			if (typeof v !== "string" || !(vocabularies[f.vocabulary] ?? []).some((e) => e.id === v)) return `has fact ${quote(id)} = ${JSON.stringify(v)}, which is no entry of vocabulary ${quote(f.vocabulary)} now`;
			continue;
		}
		if (f.values ? typeof v !== "string" || !f.values.some((c) => c.value === v) : typeof v !== "boolean") return `has fact ${quote(id)} = ${JSON.stringify(v)}, which it doesn't take (${f.values ? f.values.map((c) => c.value).join(", ") : "true or false"})`;
	}
	for (const id of Object.keys(given)) if (!has(declared, id)) return `carries fact ${quote(id)}, which isn't declared`;
	return null;
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === new Set([...a, ...b]).size && new Set(b).size === new Set(a).size;
/** What two id lists don't share, in words. */
const difference = (shown: string[], declared: string[]) => {
	const extra = shown.filter((x) => !declared.includes(x));
	const missing = declared.filter((x) => !shown.includes(x));
	return [extra.length ? `shows ${extra.map(quote).join(", ")}, which the declaration doesn't have there` : "", missing.length ? `lacks ${missing.map(quote).join(", ")}, which the declaration has there` : ""].filter(Boolean).join(" and ");
};

/** Why rendered choices aren't the declared ones (by value, then label); null when they are. */
function choicesProblem(shown: { value: string; label: string }[], declared: Choice[]): string | null {
	const values = shown.map((o) => o.value);
	const wanted = declared.map((o) => o.value);
	if (!sameSet(values, wanted)) return difference(values, wanted);
	for (const o of shown) {
		const label = declared.find((x) => x.value === o.value)!.label;
		if (!fitsTemplate(label, o.label)) return `labels ${quote(o.value)} ${quote(o.label)}, declared ${quote(label)}`;
	}
	return null;
}

const fillable = (f: Field) => !((f.type === "text" && (f.secret !== undefined || f.sensitive)) || (f.type === "environment" && f.secretPrefix !== undefined));

/** Why a rendered field isn't what its declaration says; null when it is. `saved`: its form saves as it changes (`write`). */
function fieldProblem(f: Field, decl: FormFieldDeclaration, vocabularies: Vocabularies, saved: boolean, facts: Facts | undefined): string | null {
	if (f.type !== decl.type) return `is a ${f.type} field, declared ${decl.type}`;
	// A field that adds to a list holds nothing on a saved row: it is its Add button, and only that field is one.
	// One way: a plugin released before lists draws an Add button without naming a list, and still runs.
	if (f.type === "tags" && saved && decl.adds !== undefined && !f.addOnly) return `is declared to add to list ${quote(decl.adds)} and must be drawn as its Add button (addOnly)`;
	// A field drawn without a label (set in under another, a lone button) keeps its declared one for the map.
	if (decl.label !== undefined && f.label !== "" && !fitsTemplate(decl.label, f.label)) return `is labelled ${quote(f.label)}, declared ${quote(decl.label)}`;
	if (f.type === "select" || f.type === "combobox") {
		const source = decl.options!;
		if (f.type === "combobox" && !!f.freeform !== !!decl.freeform) return `${f.freeform ? "takes" : "doesn't take"} any text, declared otherwise (freeform)`;
		if (!Array.isArray(source) && "rows" in source) return null;
		if (Array.isArray(source)) {
			const problem = choicesProblem(f.options, source);
			return problem ? `${problem} (its declared options)` : null;
		}
		const entries = vocabularies[source.vocabulary] ?? [];
		let from = `vocabulary ${quote(source.vocabulary)} now`;
		let own: Choice[] = entries.map((e) => ({ value: e.id, label: e.label }));
		if (source.entryFrom !== undefined) {
			// The values of the entry its holder's fact names; a holder that leaves the fact out names none, and the field has no choices of the vocabulary's.
			const named = facts && Object.hasOwn(facts, source.entryFrom) ? facts[source.entryFrom] : undefined;
			const entry = entries.find((e) => e.id === named);
			if (named !== undefined && !entry) return `takes its choices from the entry fact ${quote(source.entryFrom)} names, and its holder's is ${JSON.stringify(named)}: no entry of vocabulary ${quote(source.vocabulary)} now`;
			own = entry ? entryChoices(entry) : [];
			from = entry ? `the values of ${quote(entry.id)} in ${from}` : `its holder carries no fact ${quote(source.entryFrom)}, so none of ${from}`;
		}
		// Fixed choices beside them; one with a value of both is the fixed one.
		const also = source.also ?? [];
		const problem = choicesProblem(f.options, [...also, ...own.filter((c) => !also.some((a) => a.value === c.value))]);
		return problem ? `${problem} (${from}${also.length ? ", with its declared also" : ""})` : null;
	}
	if (f.type === "datetime" && (f.time !== false) !== (decl.time !== false)) return `${f.time === false ? "takes no time" : "takes a time"}, declared otherwise (time)`;
	if ((f.type === "duration" || f.type === "recurrence") && (f.none !== undefined) !== (decl.none !== undefined)) return `${f.none !== undefined ? "can be none" : "can't be none"}, declared otherwise (none)`;
	if (f.type === "recurrence" && (f.choices?.length || decl.choices?.length)) {
		// Choices that aren't rules are declared as they are sent, as `none` is.
		const problem = choicesProblem(f.choices ?? [], decl.choices ?? []);
		if (problem) return `${problem} (its declared choices)`;
	}
	if (f.type === "tags") {
		const name = decl.keys!.vocabulary;
		const entries = vocabularies[name] ?? [];
		const keys = f.keys.map((k) => k.key);
		const ids = entries.map((e) => e.id);
		if (!sameSet(keys, ids)) return `${difference(keys, ids).replace(/the declaration (has|doesn't have) there/g, (_, has) => `vocabulary ${quote(name)} ${has === "has" ? "has" : "doesn't have"} now`)}`;
		for (const k of f.keys) {
			const e = entries.find((x) => x.id === k.key)!;
			const key = `key ${quote(k.key)}`;
			if (k.label !== e.label) return `labels ${key} ${quote(k.label)}, vocabulary ${quote(name)} ${quote(e.label)}`;
			if (!!k.flag !== !!e.flag) return `${key} ${k.flag ? "is" : "isn't"} a flag, vocabulary ${quote(name)} says otherwise`;
			if (decl.values || k.flag) continue;
			if (!!k.freeform !== !!e.freeform) return `${key} ${k.freeform ? "takes" : "doesn't take"} any text, vocabulary ${quote(name)} says otherwise`;
			const wanted = entryChoices(e).map((c) => c.value);
			if (!sameSet(k.values ?? [], wanted)) return `${key} ${difference(k.values ?? [], wanted).replace(/the declaration (has|doesn't have) there/g, (_, has) => `vocabulary ${quote(name)} ${has === "has" ? "has" : "doesn't have"} now`)}`;
		}
	}
	return null;
}

/** The declared forms a holder shows while its facts are these: those agents may use whose rule passes. */
const formsOf = (d: Declared, listed: string[] | undefined, facts: Facts | undefined) => (listed ?? []).filter((id) => forAgents(d.forms[id]) && passes(d.forms[id].when, facts));

/**
 * Why a tree of a plugin in declared mode can't be shown (null: it can): what it renders isn't
 * what the plugin declared. Rows carry their table's facts and offer exactly the actions whose
 * rule they pass; toolbars, bulk actions, dialogs, forms, fields, filters and controls are the
 * declared ones; every action is at a declared place with its declared label; a row's drawer, when
 * it is sent, offers exactly the `details:` actions its row's facts call for. What is `agent:
 * false`, and fields agents can't fill, aren't checked. Surfaces that aren't screens aren't either.
 */
export function renderProblem(tree: Node, surface: string, d: Declarations, vocabularies: Vocabularies = {}): string | null {
	if (!isDeclared(d) || !surface.startsWith("screen:")) return null;
	const s = d.surfaces[surface];
	if (!s) return `surface ${quote(surface)} isn't declared`;
	const screen = surface.slice("screen:".length);
	const parts = treeParts(tree);
	const tables = tablesOf(d);
	const action = (id: string): ActionDeclaration | undefined => (has(d.actions, id) ? d.actions[id] : undefined);
	const usable = (id: string) => forAgents(action(id));
	const declaredOn = (place: string) => Object.entries(d.actions).filter(([, a]) => forAgents(a) && a.on?.includes(place));
	const hereTable = (table: string) => tables.get(table) === surface;
	const dialog = parts.pages[0]?.dialog;
	const dialogDecl = dialog && has(d.dialogs, dialog.id) ? d.dialogs![dialog.id] : undefined;
	/** Inside a dialog the plugin keeps for the person: outside the checks. */
	const personal = (h: Holder) => h.kind === "dialog" && dialogDecl?.agent === false;

	if (dialog) {
		if (!dialogDecl) return `dialog ${quote(dialog.id)} isn't declared in dialogs`;
		if (dialogDecl.agent !== false) {
			if (!fitsTemplate(dialogDecl.title!, dialog.title)) return `dialog ${quote(dialog.id)} is titled ${quote(dialog.title)}, declared ${quote(dialogDecl.title!)}`;
			const problem = factsProblem(dialog.facts, dialogDecl.facts, vocabularies);
			if (problem) return `dialog ${quote(dialog.id)} ${problem}`;
			const shown = [...new Set(parts.forms.filter((f) => f.holder.kind === "dialog" && forAgents(d.forms[f.id])).map((f) => f.id))];
			const wanted = formsOf(d, dialogDecl.forms, dialog.facts);
			if (!sameSet(shown, wanted)) return `dialog ${quote(dialog.id)} ${difference(shown, wanted).replace(/"([^"]*)"/g, 'form "$1"')}`;
			// The submit actions its facts call for, and no other of them.
			for (const submit of dialogDecl.submit ?? []) {
				const rule = action(submit)?.when;
				const should = passes(rule, dialog.facts);
				if (should !== (dialog.actions ?? []).some((a) => a.id === submit))
					return should
						? `dialog ${quote(dialog.id)} lacks its submit action ${quote(submit)}${rule ? `, which its facts (${factsText(dialog.facts)}) call for: declared when ${whenText(rule)}` : ""}`
						: `dialog ${quote(dialog.id)} shows its submit action ${quote(submit)}, which its facts (${factsText(dialog.facts)}) don't call for: declared when ${whenText(rule!)}`;
			}
		}
	}

	// Every action, where it is offered: at a declared place, as declared.
	const alternateAt = (id: string, place: string) => Object.values(d.actions).some((a) => a.on?.includes(place) && a.alternates?.includes(id));
	for (const o of parts.offers) {
		if (o.kind === "floating" || o.kind === "suggestion" || !usable(o.name) || personal(o.holder)) continue;
		const a = action(o.name)!;
		const place =
			o.kind === "toolbar"
				? `toolbar:${screen}`
				: o.kind === "row"
					? `rows:${o.table}`
					: o.kind === "bulk"
						? `bulk:${o.table}`
						: o.kind === "detail"
							? `details:${o.table}`
							: o.holder.kind === "sidebar"
							? `sidebar:${o.holder.sidebar}`
							: o.of !== undefined && o.item && (o.kind === "item" || o.kind === "entry")
							? `items:${o.of}`
							: o.holder.kind === "dialog"
								? `dialog:${o.holder.dialog}`
								: o.holder.kind === "row"
									? `details:${o.holder.table}`
									: (o.kind === "item" || o.kind === "open") && o.list !== undefined && hereTable(o.list)
										? `rows:${o.list}`
										: `page:${screen}`;
		const submit = o.holder.kind === "dialog" && o.kind === "dialog" && !!dialogDecl?.submit?.includes(o.name);
		if (!a.on?.includes(place) && !alternateAt(o.name, place) && !submit) return `action ${quote(o.name)} (${o.place}) isn't declared on ${place}`;
		if (a.label !== undefined && !fitsTemplate(a.label, o.action.label)) return `action ${quote(o.name)} (${o.place}) is labelled ${quote(o.action.label)}, declared ${quote(a.label)}`;
		if ((o.action.confirm !== undefined) !== !!a.confirm) return `action ${quote(o.name)} (${o.place}) ${o.action.confirm !== undefined ? "asks first (confirm), which isn't declared" : "is declared to ask first (confirm) and doesn't"}`;
		if (o.kind !== "tag" && o.text !== !!a.text) return `action ${quote(o.name)} (${o.place}) ${o.text ? "takes text, which isn't declared (text: true)" : "is declared to take text and doesn't"}`;
		for (const m of o.action.menu ?? []) if (usable(m.id) && !a.alternates?.includes(m.id)) return `action ${quote(o.name)} (${o.place}) has ${quote(m.id)} on its menu, which isn't one of its declared alternates`;
		// Where its holder's facts decide it (a dialog's buttons, a row's drawer, the page's parts), they pass its rule.
		const ruled = o.holder.kind === "dialog" ? "the dialog's" : place.startsWith("details:") ? "its row's" : place.startsWith("page:") ? "the page's" : place.startsWith("sidebar:") ? "its item's" : null;
		if (ruled && !passes(a.when, o.holder.facts)) return `action ${quote(o.name)} (${o.place}) is offered though ${ruled} facts (${factsText(o.holder.facts)}) don't pass its rule: ${whenText(a.when!)}`;
	}

	// A row's lists: each drawn in the drawer of a row of the table that declares it, every item offering exactly the list's actions.
	const lists = listsOf(d);
	for (const l of parts.lists) {
		const decl = lists.get(l.of);
		if (!decl) return `${l.node} holds items of list ${quote(l.of)}, which no table declares`;
		if (l.holder.kind !== "row" || l.holder.table !== decl.table) return `${l.node} holds items of list ${quote(l.of)}, which belongs in the drawer of a row of table ${quote(decl.table)}`;
		const wanted = declaredOn(`items:${l.of}`).map(([id]) => id);
		for (const item of l.items) {
			const shown = [...new Set(item.actions.filter(usable))];
			if (!sameSet(shown, wanted)) return `item ${quote(item.id)} of list ${quote(l.of)} (${l.node}) ${difference(shown, wanted).replace(/"([^"]*)"/g, 'action "$1"')}`;
		}
	}

	// Pages: facts, toolbar, filters and controls.
	const page = parts.pages[0];
	if (page && tree.type === "page") {
		const problem = factsProblem(page.facts, s.facts, vocabularies);
		if (problem) return `the page ${problem}`;
		const shown = [...new Set((page.actions ?? []).map((a) => a.id).filter(usable))];
		const wanted = declaredOn(`toolbar:${screen}`).filter(([, a]) => passes(a.when, page.facts)).map(([id]) => id);
		if (!sameSet(shown, wanted)) return `the toolbar ${difference(shown, wanted).replace(/"([^"]*)"/g, 'action "$1"')} (page facts: ${factsText(page.facts)})`;
		const fromEntries = s.filtersFrom !== undefined ? (vocabularies[s.filtersFrom] ?? []) : [];
		const filters = page.filters ?? [];
		const wantedFilters = [...Object.keys(s.filters ?? {}), ...fromEntries.map((e) => e.id)];
		if (!sameSet(filters.map((f) => f.id), wantedFilters)) return `the page's filters: it ${difference(filters.map((f) => f.id), wantedFilters).replace(/"([^"]*)"/g, 'filter "$1"')}`;
		for (const f of filters) {
			const fixed = has(s.filters, f.id) ? s.filters![f.id] : undefined;
			const entry = fromEntries.find((e) => e.id === f.id);
			const label = fixed?.label ?? entry!.label;
			if (!fitsTemplate(label, f.label)) return `filter ${quote(f.id)} is labelled ${quote(f.label)}, declared ${quote(label)}`;
			const wantedOptions = fixed ? (Array.isArray(fixed.options) ? fixed.options : (vocabularies[fixed.options.vocabulary] ?? []).map((e) => ({ value: e.id, label: e.label }))) : entryChoices(entry!);
			const optionsProblem = choicesProblem(f.options, wantedOptions);
			if (optionsProblem) return `filter ${quote(f.id)} ${optionsProblem}`;
		}
		const view = has(d.views, surface) ? d.views[surface] : undefined;
		const controls = (page.controls ?? []).filter((c) => has(view?.controls, c.id));
		if (!sameSet(controls.map((c) => c.id), Object.keys(s.controls ?? {}))) return `the page's controls: it ${difference(controls.map((c) => c.id), Object.keys(s.controls ?? {})).replace(/"([^"]*)"/g, 'control "$1"')}`;
		for (const c of controls) {
			const decl = s.controls![c.id];
			if (!fitsTemplate(decl.label, c.label ?? c.id)) return `control ${quote(c.id)} is labelled ${quote(c.label ?? c.id)}, declared ${quote(decl.label)}`;
			const wantedOptions = Array.isArray(decl.options) ? decl.options : (vocabularies[decl.options.vocabulary] ?? []).map((e) => ({ value: e.id, label: e.label }));
			const optionsProblem = choicesProblem(c.options, wantedOptions);
			if (optionsProblem) return `control ${quote(c.id)} ${optionsProblem}`;
		}
		const pageForms = [...new Set(parts.forms.filter((f) => f.holder.kind === "page" && forAgents(d.forms[f.id])).map((f) => f.id))];
		const wantedForms = formsOf(d, s.forms, page.facts);
		if (!sameSet(pageForms, wantedForms)) return `the page ${difference(pageForms, wantedForms).replace(/"([^"]*)"/g, 'form "$1"')}`;
	}

	// Tables this surface declares: their action lists, and every row by its facts.
	// A page sidebar (`ui.page-sidebar`): the one the surface declares, its items offering the actions their facts call for.
	for (const sb of parts.sidebars) {
		const decl = s.sidebar;
		if (!decl || decl.id !== sb.id) return `sidebar ${quote(sb.id)} isn't declared for ${quote(surface)} (surfaces[${JSON.stringify(surface)}].sidebar)`;
		if (!!sb.reorder !== !!decl.reorder) return `sidebar ${quote(sb.id)} ${sb.reorder ? "can be reordered, which isn't declared (reorder: true)" : "is declared to be reordered (reorder) and can't be"}`;
		const itemActions = declaredOn(`sidebar:${sb.id}`);
		const listed = (sb.actions ?? []).map((a) => a.id).filter(usable);
		if (!sameSet(listed, itemActions.map(([a]) => a))) return `sidebar ${quote(sb.id)}'s actions: it ${difference(listed, itemActions.map(([a]) => a)).replace(/"([^"]*)"/g, 'action "$1"')}`;
		for (const it of sb.items) {
			const what = `item ${quote(it.id)} of sidebar ${quote(sb.id)}`;
			const problem = factsProblem(it.facts, decl.facts, vocabularies);
			if (problem) return `${what} ${problem}`;
			const offers = (it.actions ?? listed).filter((a) => listed.includes(a));
			for (const [aid, a] of itemActions) {
				const should = passes(a.when, it.facts);
				if (should !== offers.includes(aid))
					return should
						? `${what} doesn't offer ${quote(aid)}, which its facts (${factsText(it.facts)}) call for${a.when ? `: declared when ${whenText(a.when)}` : ": declared for every item"}`
						: `${what} offers ${quote(aid)}, which its facts (${factsText(it.facts)}) don't: declared when ${whenText(a.when!)}`;
			}
		}
	}

	for (const t of parts.tables) {
		const id = t.node.id;
		if (!hereTable(id)) continue;
		const decl = s.tables![id];
		const rowActions = declaredOn(`rows:${id}`);
		const listed = (t.node.actions ?? []).map((a) => a.id).filter(usable);
		if (!sameSet(listed, rowActions.map(([a]) => a))) return `table ${quote(id)}'s actions: it ${difference(listed, rowActions.map(([a]) => a)).replace(/"([^"]*)"/g, 'action "$1"')}`;
		const bulk = (t.node.bulkActions ?? []).map((a) => a.id).filter(usable);
		const wantedBulk = declaredOn(`bulk:${id}`).map(([a]) => a);
		if (!sameSet(bulk, wantedBulk)) return `table ${quote(id)}'s bulk actions: it ${difference(bulk, wantedBulk).replace(/"([^"]*)"/g, 'action "$1"')}`;
		const visit = (rows: typeof t.node.rows): string | null => {
			for (const r of rows) {
				const what = `row ${quote(r.id)} of table ${quote(id)}`;
				const problem = factsProblem(r.facts, decl.facts, vocabularies);
				if (problem) return `${what} ${problem}`;
				const offers = (r.actions ?? listed).filter((a) => listed.includes(a));
				for (const [aid, a] of rowActions) {
					const should = passes(a.when, r.facts);
					if (should !== offers.includes(aid))
						return should
							? `${what} doesn't offer ${quote(aid)}, which its facts (${factsText(r.facts)}) call for${a.when ? `: declared when ${whenText(a.when)}` : ": declared for every row"}`
							: `${what} offers ${quote(aid)}, which its facts (${factsText(r.facts)}) don't: declared when ${whenText(a.when!)}`;
				}
				const nested = r.children ? visit(r.children) : null;
				if (nested) return nested;
			}
			return null;
		};
		const problem = visit(t.node.rows);
		if (problem) return problem;
	}

	// Forms: where they are, and their fields.
	for (const f of parts.forms) {
		const form = has(d.forms, f.id) ? d.forms[f.id] : undefined;
		if (!forAgents(form) || personal(f.holder)) continue;
		const h = f.holder;
		const listed = h.kind === "page" ? s.forms : h.kind === "dialog" ? dialogDecl?.forms : h.kind === "row" && hereTable(h.table) ? s.tables![h.table].forms : undefined;
		const where = h.kind === "page" ? "the page" : h.kind === "dialog" ? `dialog ${quote(h.dialog)}` : h.kind === "row" ? `rows of table ${quote(h.table)}` : `sidebar ${quote(h.sidebar)}`;
		if (!listed?.includes(f.id)) return `${f.place} isn't declared for ${where}`;
		if (!passes(form!.when, h.facts)) return `${f.place} is shown though its holder's facts (${factsText(h.facts)}) don't pass its rule: ${whenText(form!.when!)}`;
		const spots = parts.fields.filter((x) => x.form === f.id && sameHolder(x.holder, h));
		const fields = form!.fields ?? {};
		const shown: string[] = [];
		for (const spot of spots) {
			const id = spot.field.id;
			const decl = has(fields, id) ? fields[id] : undefined;
			if (spot.control) {
				if (!decl) return `${spot.place} isn't a declared field of form ${quote(f.id)}`;
				continue;
			}
			const field = spot.field as Field;
			if (decl?.agent === false || !fillable(field)) continue;
			if (!decl) return `${f.place} shows field ${quote(id)}, which isn't declared`;
			if (!passes(decl.when, h.facts)) return `${f.place} shows field ${quote(id)} though its holder's facts (${factsText(h.facts)}) don't pass its rule: ${whenText(decl.when!)}`;
			const problem = fieldProblem(field, decl, vocabularies, form!.effect === "write", h.facts);
			if (problem) return `field ${quote(id)} of ${f.place} ${problem}`;
			shown.push(id);
		}
		for (const [id, decl] of Object.entries(fields)) {
			if (decl.agent === false || decl.type === undefined || shown.includes(id) || !passes(decl.when, h.facts)) continue;
			// A control (`segmented`, `choice`) stands for its form's one field.
			if (spots.some((x) => x.control && x.field.id === id)) continue;
			return `${f.place} lacks field ${quote(id)}, which its declaration has${decl.when ? ` when ${whenText(decl.when)}` : ""} (facts: ${factsText(h.facts)})`;
		}
	}

	// A row's drawer, when it is sent: exactly its table's forms, and exactly the drawer actions its facts call for.
	for (const pane of parts.panes) {
		if (!hereTable(pane.table)) continue;
		const what = `the drawer of row ${quote(pane.row)} of table ${quote(pane.table)}`;
		const shown = [...new Set(parts.forms.filter((f) => f.holder.kind === "row" && f.holder.table === pane.table && f.holder.row === pane.row && forAgents(d.forms[f.id])).map((f) => f.id))];
		const wanted = formsOf(d, s.tables![pane.table].forms, pane.facts);
		if (!sameSet(shown, wanted)) return `${what} ${difference(shown, wanted).replace(/"([^"]*)"/g, 'form "$1"')}`;
		const inside = new Set(parts.offers.filter((o) => o.kind !== "row" && o.kind !== "bulk" && o.holder.kind === "row" && o.holder.table === pane.table && o.holder.row === pane.row).map((o) => o.name));
		// One it shows against its rule was refused above, where it is offered.
		for (const [aid, a] of declaredOn(`details:${pane.table}`))
			if (passes(a.when, pane.facts) && !inside.has(aid)) return `${what} doesn't offer ${quote(aid)}, which its facts (${factsText(pane.facts)}) call for${a.when ? `: declared when ${whenText(a.when)}` : ": declared for every row's drawer"}`;
	}
	return null;
}

const sameHolder = (a: Holder, b: Holder) => a.kind === b.kind && (a.kind === "page" || (a.kind === "dialog" && b.kind === "dialog" && a.dialog === b.dialog) || (a.kind === "row" && b.kind === "row" && a.table === b.table && a.row === b.row) || (a.kind === "sidebar" && b.kind === "sidebar" && a.sidebar === b.sidebar && a.item === b.item));
