// Plugin trees as agents read them (docs/agent-interface.md): compact text, or the tree as JSON, both
// with sensitive values masked and long tables paged. Pure: no host state.
import { describeRecurrence } from "../../shared/recurrence";
import { currencyOf, isTyped, plainTyped, type TextValue } from "../../shared/formats";
import type { Action, ActionDeclaration, Cell, Declarations, Dot, Field, FilledHistory, FormDeclaration, GroupLabel, HistoryNodeActor, Node, PageSidebar, RecurrenceChoice, Row, Section, Tag } from "../../shared/protocol";
import { entryText, listItemText } from "../../shared/actions";
import { labelled } from "./names";

export const MASK = "••••••";

/**
 * Text that may be a typed value (`ui.typed-values`). Agents' trees come with typed values already
 * written out (`readable` in src/bun/host.ts: "€2,000.00 (2000.00 EUR)"); one that isn't reads in
 * the form that can't be misread.
 */
export const txt = (v: TextValue | undefined | null): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : isTyped(v) ? plainTyped(v) : String(v));

export type ReadOptions = {
	/** Rows per table, child rows included (the last parent may lose some children). Default 50. */
	maxRows?: number;
	/** Only this table is paged by `offset`; others start at their first row. */
	table?: string;
	offset?: number;
	/** Include rows' inspector details (details, stats, drawer) and their own action lists. Default false. */
	details?: boolean;
	now?: number;
	/** The result's size limit in characters; tables stop at a row boundary to stay under it. */
	budget?: number;
	/** With `table`: page the children of this row (any depth) instead of the table's top-level rows. */
	parent?: string;
	/** Hints name a resource URI to read next instead of read_screen options (a resource read). */
	resource?: string;
	/** Filter ids the reader chose: not pointed out as hiding rows. */
	chosen?: string[];
	/**
	 * What the plugin declares its actions and forms do. Actions declared `agent: false` are left
	 * out at every access level. With `acting` (the plugin is at `act`), reads also say what can be
	 * done: action ids where they differ from labels and their effect where it writes or asks, and
	 * fillable forms with their fields' types and options.
	 */
	declared?: Declared;
	acting?: boolean;
	/**
	 * Acting: the plugin's map (`read_map`) says what its screens offer, so reads leave that out: no
	 * toolbar or row action lists, and one row's read names its actions on one line and its fields
	 * with their values, without what each does or takes.
	 */
	mapped?: boolean;
};

/** A plugin's action and form declarations, as reads use them. */
export type Declared = { actions: Record<string, ActionDeclaration>; forms: Record<string, FormDeclaration>; surfaces?: Declarations["surfaces"] };

/** A declared list's label, by its id (the id where no table declares it). */
export function listLabel(declared: Declared | undefined, id: string): string {
	for (const s of Object.values(declared?.surfaces ?? {})) for (const t of Object.values(s.tables ?? {})) if (t.lists && Object.hasOwn(t.lists, id)) return t.lists[id].label;
	return id;
}

/** Whether a field only adds to a list (declared `adds`, or drawn as an Add button): it holds no value to read. */
const addsOnly = (declared: Declared | undefined, form: string, f: Field) => f.type === "tags" && (!!f.addOnly || (!!declared && Object.hasOwn(declared.forms, form) && declared.forms[form].fields?.[f.id]?.adds !== undefined));

type ListNode = Extract<Node, { type: "list" | "timeline" }> & { of: string };
/** The `list` and `timeline` nodes of a drawer that hold a declared list's items (`of`), in order. */
function listNodes(nodes: Node[], out: ListNode[] = []): ListNode[] {
	for (const n of nodes) {
		if ((n.type === "list" || n.type === "timeline") && n.of !== undefined) out.push(n as ListNode);
		else if (n.type === "card") listNodes([...(n.pinned ?? []), ...n.children], out);
		else if (n.type === "stack") listNodes(n.children, out);
	}
	return out;
}

/**
 * A row's lists as a read prints them: each declared list once, however many sections draw it,
 * with its count, what each item offers, and its first `max` items by their words and ids. An
 * item past those still goes by its words.
 */
function listLines(pane: Node[], opts: { declared?: Declared; acting?: boolean; now: number }, max: number): string[] {
	const nodes = listNodes(pane);
	const lines: string[] = [];
	for (const of of [...new Set(nodes.map((n) => n.of))]) {
		const items = nodes
			.filter((n) => n.of === of)
			.flatMap((n) =>
				n.type === "list"
					? n.items.map((i) => {
							const meta = i.metaAt !== undefined ? when(i.metaAt, opts.now) : txt(i.meta);
							return `- ${oneLine(listItemText(i, n.group))}${i.suffix ? ` [${i.suffix.text}]` : ""}${meta ? ` · ${oneLine(meta)}` : ""}${i.tags?.length ? ` ${tagsText(i.tags)}` : ""}  {item: ${i.id}}`;
						})
					: n.entries.map((e) => `- ${when(e.at, opts.now)}${e.author ? ` · ${oneLine(e.author)}` : ""}: ${oneLine(clip(entryText(e), 600))}  {item: ${e.id}}`),
			);
		const acts = opts.acting ? Object.entries(opts.declared?.actions ?? {}).filter(([, a]) => a.agent !== false && a.on?.includes(`items:${of}`)).map(([id, a]) => a.label ?? id) : [];
		lines.push(`List ${listLabel(opts.declared, of)}: ${items.length} item${items.length === 1 ? "" : "s"}${acts.length && items.length ? ` (each offers: ${acts.join(", ")}; pass row and item)` : ""}`, ...items.slice(0, max));
		if (items.length > max) lines.push(max ? `(showing ${max} of ${items.length}: an item not shown still goes by its words)` : `(${items.length} items not listed: max_rows is 0)`);
	}
	return lines;
}

/** Whether agents may see an action: not declared `agent: false`. */
const offeredTo = (declared: Declared | undefined, id: string) => !declared || !Object.hasOwn(declared.actions, id) || declared.actions[id].agent !== false;

/** What running an action does, in a read: nothing for `view`; `write`; or `… , asks` when it asks every time. */
export function effectNote(effect: ActionDeclaration["effect"] | undefined, confirm: boolean): string {
	if (!effect || effect === "view") return confirm ? "asks" : "";
	if (effect === "write") return confirm ? "write, asks" : "write";
	return `${effect}, asks`;
}

/** A form field the plugin keeps for the person (`fields.<id>.agent: false`): its declaration, else null. */
export function personOnly(declared: Declared | undefined, form: string, field: string): { describe?: string } | null {
	if (!declared || !Object.hasOwn(declared.forms, form)) return null;
	const fields = declared.forms[form].fields;
	const d = fields && Object.hasOwn(fields, field) ? fields[field] : undefined;
	return d?.agent === false ? { ...(d.describe ? { describe: d.describe } : {}) } : null;
}

/** What the plugin says to agents about a form field they may fill (`fields.<id>.describe` without `agent: false`), else "". */
export function fieldDescribe(declared: Declared | undefined, form: string, field: string): string {
	if (!declared || !Object.hasOwn(declared.forms, form)) return "";
	const fields = declared.forms[form].fields;
	const d = fields && Object.hasOwn(fields, field) ? fields[field] : undefined;
	return d && d.agent !== false && d.describe ? oneLine(d.describe).trim() : "";
}

/** Whether agents may fill a field: never secret (Keychain) or sensitive ones. */
export const fillable = (f: Field) => !((f.type === "text" && (f.secret !== undefined || f.sensitive)) || (f.type === "environment" && f.secretPrefix !== undefined));

/** Choices a read lists before it says how many more there are: a picker over every row would otherwise fill the read. */
export const CHOICES_SHOWN = 12;
/** A list of choices, cut after `CHOICES_SHOWN` (to half of them, so a cut list is clearly shorter). */
export function choices(items: string[], more = "more"): string {
	if (items.length <= CHOICES_SHOWN) return items.join(", ");
	return `${items.slice(0, CHOICES_SHOWN / 2).join(", ")}, … ${items.length - CHOICES_SHOWN / 2} ${more}`;
}

/** A recurrence field's choices that aren't rules, each with what it means: "As soon as I settle it [settled] — …; …". */
export const recurrenceChoices = (list: RecurrenceChoice[]) => list.map((c) => `${labelled(c.label, c.value)}${c.description ? ` — ${oneLine(c.description).replace(/\.$/, "")}` : ""}`).join("; ");

/** A field's type, and its choices where it has them, for an agent filling it. */
export function fieldKind(f: Field): string {
	if (!fillable(f)) return "not offered to agents";
	switch (f.type) {
		case "select":
		case "combobox":
			// Choices that say what picking them does (choice cards) are read whole, each with its words.
			if (f.type === "select" && f.options.some((o) => o.description)) return `one of: ${f.options.map((o) => `${labelled(o.label, o.value)}${o.description ? ` — ${oneLine(o.description).replace(/\.$/, "")}` : ""}`).join("; ")}`;
			return `${f.type === "combobox" && f.freeform ? "text or one of" : "one of"}: ${choices(f.options.map((o) => labelled(o.label, o.value)))}`;
		case "switch":
			return "on or off";
		case "datetime":
			return `${f.time === false ? "date YYYY-MM-DD" : "date YYYY-MM-DD or YYYY-MM-DDTHH:MM"}, or null to clear`;
		case "duration":
			return `minutes${f.none ? ` or null (${f.none})` : ""}`;
		case "money": {
			// A declared field (a map) has no currency of its own: the example then shows the form, in USD.
			const decimals = f.currency ? (currencyOf(f.currency)?.decimals ?? 2) : 2;
			const example = `${(1234.5).toFixed(decimals)} ${f.currency || "USD"}`;
			return `an amount: plain digits with "." before ${decimals ? `at most ${decimals} decimals` : "no decimals"} and the currency code, such as "${example}"${f.currency && f.currencies?.length ? ` (currencies: ${[f.currency, ...f.currencies.filter((c) => c !== f.currency)].join(", ")})` : ""}, or null to clear`;
		}
		case "number":
			return `a number in plain digits with "." as the decimal mark${f.decimals !== undefined ? ` (at most ${f.decimals} decimals)` : ""}${f.unit ? `, in ${f.unit}` : ""}${f.min !== undefined ? `, at least ${f.min}` : ""}${f.max !== undefined ? `, at most ${f.max}` : ""}, or null to clear`;
		case "recurrence":
			return `a repeat rule in words, such as "every 2 weeks on mon", "monthly on the 2nd tue" or "dec 10 yearly"${f.choices?.length ? `, or one of: ${recurrenceChoices(f.choices)}` : ""}${f.none ? `, or null (${f.none})` : ""}`;
		case "tags":
			// Names alone (every tag a flag: who is in a role, which kinds a role takes): said as names, not as tags with values.
			if (f.keys.length && f.keys.every((k) => k.flag)) return `${NAMES_TAKEN}: ${f.keys.map((k) => labelled(k.label, k.key)).join(", ")}`;
			return `tags, set with {"<tag>": "<value>"}: ${f.keys.map((k) => `${labelled(k.label, k.key)}${k.flag ? " (true or false)" : !k.values?.length ? "" : k.values.length > CHOICES_SHOWN ? ` (one of ${k.values.length}, such as ${JSON.stringify(k.values[0])}${k.freeform ? ", or any" : ""})` : ` (${k.values.join(", ")}${k.freeform ? ", or any" : ""})`}`).join(", ")}`;
		case "options":
			return "list of items";
		case "environment":
			return "environment entries";
		case "color":
			return "color";
		default:
			return "text";
	}
}

/** How a tags field whose tags are all flags is set: by the names themselves. */
export const NAMES_TAKEN = 'names, one ("A") or a list (["A", "B"]); {"<name>": false} takes one out';

/** A filter's options a read leaves out (its unchecked options with rows), for `search_screens`. */
export type Hidden = { id: string; label: string; options: { value: string; label: string; count?: number }[] };

export const DEFAULT_ROWS = 50;
/** Size limits for agent results, in characters (MCP clients keep tool results small). */
export const TEXT_BUDGET = 50_000;
export const JSON_BUDGET = 100_000;
/** Room kept under the text budget for the notes that say where to read on, so the final cut never drops them. */
const HINT_ROOM = 600;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… (${s.length - n} more characters)` : s);

/**
 * Secrets that commonly appear in plugin text a plugin didn't mark sensitive, such as command
 * lines and URLs: each pattern's last group is masked, the rest (the flag or variable name) kept.
 */
const SECRET_NAME = String.raw`[\w-]*(?:token|secret|passw(?:or)?d|pwd|api[-_]?key|access[-_]?key|private[-_]?key|credentials?)[\w-]*`;
const VALUE = String.raw`("[^"]*"|'[^']*'|[^\s"']+)`;
const SECRET_PATTERNS: RegExp[] = [
	// --token=…, --api-key …, -password …
	new RegExp(String.raw`(\s-{1,2}${SECRET_NAME}(?:=|\s+))(?!-)${VALUE}`, "gi"),
	new RegExp(String.raw`(^-{1,2}${SECRET_NAME}(?:=|\s+))(?!-)${VALUE}`, "gi"),
	// GITHUB_TOKEN=…, export AWS_SECRET_ACCESS_KEY=…
	new RegExp(String.raw`(\b${SECRET_NAME}=)("[^"]*"|'[^']*'|[^\s"'&;,]+)`, "gi"),
	// "api_key": "…" (JSON), password: … (only a password-like name, so "Tokens: 1200" stays)
	new RegExp(String.raw`("${SECRET_NAME}"\s*:\s*")([^"]+)(?=")`, "gi"),
	/(\b(?:passw(?:or)?d|passphrase)\s*:\s*)("[^"]*"|'[^']*'|[^\s"',;]+)/gi,
	// ?token=…&, &signature=…
	/([?&](?:[\w-]*(?:token|key|secret|password|sig|signature|auth)[\w-]*)=)([^&\s#"']+)/gi,
	// Authorization: Bearer …, Bearer …
	/(\bauthorization:\s*(?:bearer|basic|token)?\s*)([^\s"']+)/gi,
	/(\bbearer\s+)([a-z0-9._~+/=-]{8,})/gi,
	// user:password@host in URLs
	/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s@/]+)(?=@)/gi,
	// Well-known token formats, wherever they appear.
	/()(\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}))/g,
];

/** Plugin text with likely secrets (tokens, passwords, keys in command lines and URLs) masked. */
export function maskSecrets(text: string): string {
	let out = text;
	for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, (_m, keep: string) => `${keep}${MASK}`);
	return out;
}

/**
 * A deep copy with sensitive field values and secret environment values masked, and likely
 * secrets in any other text masked too.
 */
export function redact<T>(value: T): T {
	if (Array.isArray(value)) return value.map(redact) as T;
	if (typeof value === "string") return maskSecrets(value) as T;
	if (!value || typeof value !== "object") return value;
	const o = value as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(o)) out[k] = redact(v);
	if (o.type === "text" && o.sensitive === true && typeof o.value === "string" && o.value) out.value = MASK;
	// A Keychain secret's field: whether it's saved, never a value.
	if (o.type === "text" && typeof o.secret === "string") out.value = o.stored === true ? MASK : "";
	if (o.type === "environment" && Array.isArray(o.value)) {
		const keychain = typeof o.secretPrefix === "string";
		out.value = (o.value as { secret?: boolean; value?: string; stored?: boolean }[]).map((e) =>
			e && e.secret ? { ...e, value: keychain && e.stored !== true ? "" : MASK } : e,
		);
	}
	return out as T;
}

/** Who made a record, for an agent: the person (on a paired device, by name) or an agent. */
export function recordWho(by: HistoryNodeActor | { kind: "person"; via: string; device?: string } | { kind: "agent"; client: string }): string {
	if (by.kind === "agent") return `${by.client} (agent)`;
	if (by.via === "remote") return `the person on ${by.device ?? "a paired device"}`;
	return by.via === "popover" ? "the person (menu bar)" : "the person";
}

/** What a record changed: "Title: \"a\" → \"b\"", "added Label: \"x\"", "removed". */
export function changeText(r: { kind: string; field?: string; from?: string; to?: string }): string {
	const q = (t: string | undefined) => (t === undefined || t === "" ? "(empty)" : JSON.stringify(clip(t, 300)));
	if (r.kind === "add") return `added${r.field ? ` ${r.field}` : ""}${r.to ? `: ${q(r.to)}` : ""}`;
	if (r.kind === "remove") return `removed${r.field ? ` ${r.field}` : ""}${r.from ? `: ${q(r.from)}` : ""}`;
	return `${r.field ? `${r.field}: ` : ""}${q(r.from)} → ${q(r.to)}`;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-11-24 21:30 (in 2h 14m)": absolute local time plus relative, as the UI shows it. */
export function when(at: number, now = Date.now()) {
	const d = new Date(at);
	const abs = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
	const diff = Math.round((at - now) / 60_000);
	const m = Math.abs(diff);
	const span = m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60) ? ` ${Math.floor((m % 1440) / 60)}h` : ""}`;
	return `${abs} (${span === "now" ? "now" : diff > 0 ? `in ${span}` : `${span} ago`})`;
}

/**
 * One line: line breaks in a value become " ⏎ ", so every value stays on its own line and
 * indentation. (Not "/": commands and paths are full of slashes.)
 */
export const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, " ⏎ ");

const dotText = (dot?: Dot) => (dot && typeof dot === "object" && dot.label ? dot.label : "");
const tagsText = (tags?: Tag[]) => (tags?.length ? `[${tags.map((t) => oneLine(t.lead ? `${t.lead} ${t.text}` : t.text)).join(", ")}]` : "");

/** A cell's text. `withDot`: lead with its status dot's label. */
export function cellText(cell: Cell | undefined, now: number, withDot = true): string {
	if (cell === null || cell === undefined) return "";
	if (typeof cell !== "object") return oneLine(String(cell));
	if (isTyped(cell)) return oneLine(plainTyped(cell));
	const parts: string[] = [];
	const status = withDot ? dotText(cell.dot) : "";
	if (status) parts.push(`(${status})`);
	if (cell.prefix) parts.push(`[${cell.prefix.text}]`);
	parts.push(cell.at !== undefined ? when(cell.at, now) : oneLine(txt(cell.text)));
	if (cell.suffix) parts.push(`[${cell.suffix.text}]`);
	if (cell.marks?.length) parts.push(`{${cell.marks.map((m) => m.tooltip).join("; ")}}`);
	if (cell.chips?.length) parts.push(`<${cell.chips.join(", ")}>`);
	const second = [tagsText(cell.tags), oneLine(txt(cell.sub))].filter(Boolean).join(" ");
	if (second) parts.push(`— ${second}`);
	return parts.filter(Boolean).join(" ");
}

const labelOf = (g: GroupLabel) => (typeof g === "string" ? g : g.label + (g.sub ? ` (${g.sub})` : ""));
const idOf = (g: GroupLabel) => (typeof g === "string" ? g : (g.id ?? g.label));

/** A tags field's values as they read: "Project: Houses", or a flag's label alone. */
function tagLabels(f: Extract<Field, { type: "tags" }>) {
	return f.value.map((t) => {
		const label = f.keys.find((k) => k.key === t.key)?.label ?? t.key;
		return t.value === undefined ? label : `${label}: ${t.value}`;
	});
}

export function fieldText(f: Field, now: number): string {
	switch (f.type) {
		case "text":
			if (f.secret !== undefined) return f.stored ? `${MASK} (saved in Keychain)` : "not set";
			return f.sensitive && f.value ? MASK : f.value;
		case "textarea":
			return clip(f.value, 2000);
		case "select":
			// A value no option has (`ui.select-unpicked`): nothing is picked yet.
			return f.options.find((o) => o.value === f.value)?.label ?? (f.value ? f.value : "nothing picked yet");
		case "combobox":
			return f.options.find((o) => o.value === f.value)?.label ?? f.value;
		case "switch":
			return f.value ? "on" : "off";
		case "datetime":
			return f.value || (f.placeholder ?? "none");
		case "color":
			return f.value;
		case "tags":
			return tagLabels(f).join(", ") || "none";
		case "options":
			return f.value.map((o) => o.text).join(", ") || "none";
		case "duration":
			return f.value === null ? (f.none ?? "none") : `${f.value} min`;
		case "money":
			return f.value === null ? (f.placeholder ?? "none") : plainTyped({ typed: "money", ...f.value });
		case "number":
			return f.value === null ? (f.placeholder ?? "none") : `${f.value}${f.unit ? ` ${f.unit}` : ""}`;
		case "recurrence":
			return f.value === null ? (f.none ?? f.placeholder ?? "none") : typeof f.value === "string" ? (f.choices?.find((c) => c.value === f.value)?.label ?? f.value) : describeRecurrence(f.value);
		case "environment":
			return (
				f.value
					.map((e) => `${e.key}=${!e.secret ? e.value : f.secretPrefix !== undefined && !e.stored ? "(not set)" : MASK}${e.selected ? "" : " (off)"}`)
					.join(", ") || "none"
			);
	}
	void now;
	return "";
}

/** A field with nothing in it: in a row's drawer it says nothing, so it is left out. */
function emptyField(f: Field): boolean {
	switch (f.type) {
		case "tags":
		case "options":
		case "environment":
			return !f.value.length;
		case "duration":
		case "recurrence":
		case "money":
		case "number":
			return f.value === null;
		case "switch":
			return false;
		case "text":
			return f.secret !== undefined ? !f.stored : !f.value.trim();
		default:
			return !String(f.value ?? "").trim();
	}
}

/**
 * Enabled actions' labels, each once (plugins often offer variants under one label), without those
 * declared `agent: false`. Acting, each label gets its id where it differs and its effect.
 */
function actionLabels(actions: Action[] | undefined, opts?: { declared?: Declared; acting?: boolean; single?: boolean }) {
	const shown = (list: Action[]) => list.filter((a) => !a.disabled && offeredTo(opts?.declared, a.id));
	// Labels two of the listed actions share: those need their ids to be told apart.
	const ids = new Map<string, Set<string>>();
	for (const a of shown(actions ?? []).flatMap((x) => [x, ...shown(x.menu ?? [])])) ids.set(a.label.toLowerCase(), (ids.get(a.label.toLowerCase()) ?? new Set()).add(a.id));
	const name = (a: Action) => {
		if (!opts?.acting) return a.label;
		const note = effectNote(opts.declared?.actions[a.id]?.effect, a.confirm !== undefined);
		// One row's own read says each action's id and effect; lists say what an agent needs to pick
		// one: its label (which run_action takes), its id only where labels collide, and what asks every time.
		if (opts.single) return `${labelled(a.label, a.id)}${note ? ` (${note})` : ""}`;
		return `${(ids.get(a.label.toLowerCase())?.size ?? 0) > 1 ? `${a.label} [${a.id}]` : a.label}${/asks/.test(note) ? " (asks)" : ""}`;
	};
	return [
		...new Set(
			shown(actions ?? []).map((a) => {
				const menu = shown(a.menu ?? []);
				return name(a) + (menu.length ? ` (or: ${menu.map(name).join(", ")})` : "");
			}),
		),
	];
}

/**
 * One row's actions for an acting read, a line each: the label `run_action` takes (its id where
 * they differ), what it does as the plugin declares it (its first sentence), and what asks the
 * person every time. A label alone doesn't say which of "Accept", "Settle" and "Archive" finishes
 * a task; the plugin's own description does.
 */
function actionLines(actions: Action[] | undefined, opts: { declared?: Declared }, indent: string): string[] {
	const shown = (list: Action[]) => list.filter((a) => !a.disabled && offeredTo(opts.declared, a.id));
	const seen = new Set<string>();
	const lines: string[] = [];
	const line = (a: Action, menu: Action[]) => {
		if (seen.has(a.id)) return;
		seen.add(a.id);
		const d = opts.declared?.actions[a.id];
		const does = d?.describe ? clip(oneLine(d.describe).split(/(?<=[.!?])\s/)[0].replace(/\.$/, ""), 140) : "";
		const asks = /asks/.test(effectNote(d?.effect, a.confirm !== undefined)) ? " (asks every time)" : "";
		const or = menu.length ? ` Or: ${menu.map((m) => labelled(m.label, m.id)).join(", ")}.` : "";
		lines.push(`${indent}- ${labelled(a.label, a.id)}${does ? `: ${does}` : ""}${asks}${or}`);
	};
	for (const a of shown(actions ?? [])) line(a, shown(a.menu ?? []));
	return lines;
}

type Out = {
	lines: string[];
	notes: string[];
	/** Filters hiding rows, on the page. */
	hidden?: Hidden[];
	/** Characters in `lines` up to `counted`. */
	size?: number;
	counted?: number;
	/** Table rows listed so far: the first always comes, whatever its size. */
	rowsShown?: number;
};
/** Characters so far (lines plus line breaks), counted incrementally. */
function sizeOf(out: Out) {
	out.size ??= 0;
	out.counted ??= 0;
	for (; out.counted < out.lines.length; out.counted++) out.size += out.lines[out.counted].length + 1;
	return out.size;
}

/**
 * A page's sidebar (`ui.page-sidebar`): its items with ids and counts, the one the screen shows
 * (chosen with view.sidebar), the actions each item's menu offers (run with row = the item), the
 * add action, and Move when it can be reordered.
 */
function sidebarLines(sb: PageSidebar, opts: WalkOptions, out: Out) {
	const selected = sb.items.find((it) => it.id === sb.selected) ?? sb.items[0];
	const title = sb.title ? txt(sb.title) : "";
	out.lines.push(`Sidebar ${labelled(title || sb.id, sb.id)}: ${sb.items.length} item${sb.items.length === 1 ? "" : "s"}${selected ? `, showing ${JSON.stringify(oneLine(selected.title))}` : ""}. Pick the item the screen shows with view {"sidebar": {${JSON.stringify(sb.id)}: "<item>"}}.`);
	for (const it of sb.items) {
		const count = it.count === undefined ? "" : ` (${typeof it.count === "number" ? it.count : txt(it.count)})`;
		const mine = (sb.actions ?? []).filter((a) => !it.actions || it.actions.includes(a.id));
		const acts = opts.acting ? actionLabels(mine, opts.mapped ? { declared: opts.declared } : opts) : [];
		out.lines.push(`- ${labelled(oneLine(it.title), it.id)}${count}${it === selected ? " (shown)" : ""}${acts.length ? ` — actions: ${acts.join(", ")}` : ""}`);
	}
	if (opts.acting) {
		const add = sb.add && !opts.mapped ? actionLabels([sb.add], opts) : [];
		if (add.length) out.lines.push(`Sidebar add: ${add.join(", ")}`);
		if (sb.reorder) out.lines.push(`Sidebar items move with action "Move" (row: the item, target: the item it goes before, or "end").`);
	}
}

type WalkOptions = Required<Omit<ReadOptions, "table" | "parent" | "resource" | "chosen" | "declared" | "acting" | "mapped">> & {
	mapped?: boolean;
	chosen?: string[];
	declared?: Declared;
	acting?: boolean;
	/** One row is being read (`rowText`): its actions are listed in full, its child rows without details. */
	single?: boolean;
	table?: string;
	parent?: string;
	resource?: string;
	/**
	 * Set inside a row's drawer: values the row line or its section headings already show (its
	 * first cell's text, cell subtitles, section labels). A drawer value equal to one of them, an
	 * empty field and an empty timeline or list are left out.
	 */
	drawer?: Set<string>;
};
/** How to read on from `next`: read_screen options, or for a resource read, the URI to read. */
function resume(opts: WalkOptions, table: string, next: number, parent?: string) {
	if (opts.resource) {
		const q = new URLSearchParams({ table, ...(parent ? { parent } : {}), offset: String(next) });
		return `read ${opts.resource}${opts.resource.includes("?") ? "&" : "?"}${q}`;
	}
	return `read again with table "${table}"${parent ? `, parent "${parent}"` : ""} and offset ${next}`;
}
const detailsOff = (opts: WalkOptions) => (opts.resource ? "add details=false" : "pass details: false");
const detailsOn = (opts: WalkOptions) => (opts.resource ? "add details=true" : "pass details: true");
/** Whether any row (at any depth) has inspector content that `details: false` leaves out. */
const hasDetails = (rows: Row[]): boolean => rows.some((r) => !!(r.details?.length || r.stats?.length || r.pane?.length || r.lazyPane) || hasDetails(r.children ?? []));
/** A value as the drawer comparison sees it: on one line, trimmed. */
const norm = (s: string) => oneLine(s).trim();
/** Whether the previous line is a heading with nothing under it yet: a timeline or list there doesn't add its own. */
const underHeading = (out: Out) => /^## /.test(out.lines.at(-1) ?? "");
/** A row anywhere under `rows`, by id. */
export function findRow(rows: Row[], id: string): Row | undefined {
	for (const r of rows) {
		if (r.id === id) return r;
		const found = r.children?.length ? findRow(r.children, id) : undefined;
		if (found) return found;
	}
	return undefined;
}

/** Labels of the row's own actions when they differ from the table's (`Row.actions` names a subset). */
function ownActions(row: Row, actions: Action[] | undefined, opts?: WalkOptions) {
	if (!row.actions || !actions?.length) return null;
	const all = actionLabels(actions, opts);
	const mine = actionLabels(actions.filter((a) => row.actions!.includes(a.id)), opts);
	return mine.length === all.length ? null : mine;
}

/** A row as paged for an agent: children may be cut, `omittedChildren` counts the rows left out under it. */
export type PagedRow = Row & { omittedChildren?: number };
const countRows = (rows: Row[] = []): number => rows.reduce((n, r) => n + 1 + countRows(r.children), 0);

/**
 * One page of a table's rows from `offset`: at most `maxRows` rows counting children, whole
 * top-level rows only, except that the first row always comes (with as many children as fit).
 * `next` is the offset of the first top-level row left out.
 */
export function pageRows(all: Row[], offset: number, maxRows: number): { rows: PagedRow[]; next: number | null } {
	let left = maxRows;
	const prune = (row: Row): PagedRow => {
		left--;
		if (!row.children?.length) return row;
		const kids: PagedRow[] = [];
		for (const child of row.children) {
			if (left <= 0) break;
			kids.push(prune(child));
		}
		const omitted = countRows(row.children) - countRows(kids) + kids.reduce((n, k) => n + (k.omittedChildren ?? 0), 0);
		return omitted ? { ...row, children: kids, omittedChildren: omitted } : { ...row, children: kids };
	};
	const rows: PagedRow[] = [];
	let i = Math.max(0, offset);
	// A top-level row comes whole when it fits; only the first may be cut to fit at all.
	for (; i < all.length && left > 0; i++) {
		const size = 1 + countRows(all[i].children);
		if (rows.length && size > left) break;
		rows.push(prune(all[i]));
	}
	return { rows, next: i < all.length ? i : null };
}

type Columns = { key: string; title?: string }[];

/** What rowLines needs about the table and the row's parent. */
type RowContext = {
	table: string;
	actions?: Action[];
	/** The parent row's cell texts: a child's detail repeating one is left out. */
	parentCells: string[];
	/** The labels of the section headings the row is under. */
	sections: string[];
};

function rowLines(row: Row, cols: Columns, depth: number, opts: WalkOptions, out: Out, ctx: RowContext) {
	const actions = ctx.actions;
	const columns = cols.map((c) => c.key);
	const indent = "  ".repeat(depth);
	// A status dot's label is left out when another cell already says it.
	const plain = columns.map((k) => cellText(row.cells[k], opts.now, false));
	const cells = columns
		.map((k, i) => {
			const cell = row.cells[k];
			const label = cell && typeof cell === "object" && !isTyped(cell) ? dotText(cell.dot) : "";
			return label && !plain.some((p) => p.includes(label)) ? `(${label}) ${plain[i]}` : plain[i];
		})
		.filter(Boolean);
	const rowDot = dotText(row.dot);
	const flags = [row.unread ? "unread" : "", row.context ? `context for ${row.context}` : "", rowDot && !plain.some((p) => p.includes(rowDot)) ? rowDot : ""].filter(Boolean);
	// A row's own action list is part of its details: without them, the table's list stands.
	const own = opts.single ? null : opts.details ? ownActions(row, actions, opts) : null;
	out.lines.push(`${indent}- ${cells.join(" · ")}  {id: ${row.id}}${flags.length ? ` [${flags.join(", ")}]` : ""}${own ? ` (actions: ${own.length ? own.join(", ") : "none"})` : ""}`);
	if (opts.single) {
		const mine = row.actions && actions ? actions.filter((a) => row.actions!.includes(a.id)) : actions;
		const lines = opts.acting && !opts.mapped ? actionLines(mine, opts, `${indent}    `) : [];
		if (lines.length) out.lines.push(`${indent}    Actions (pass action with this row):`, ...lines);
		else if (opts.mapped || !opts.acting) {
			// With a map, labels are enough: it says what each does and what asks.
			const labels = actionLabels(mine, opts.mapped ? { declared: opts.declared } : opts);
			if (labels.length) out.lines.push(`${indent}    Actions: ${labels.join(", ")}`);
		}
	}
	if (opts.details) {
		// A stat or detail that repeats the row line's cell of the same name is left out, as is a
		// long value (a command line, a path) that the row line or its parent row already shows.
		const shown = (label: string, value: string) => {
			const v = oneLine(value).trim();
			if (cols.some((c, i) => (c.title ?? c.key).toLowerCase() === label.toLowerCase() && plain[i] === v)) return true;
			return v.length >= 40 && (plain.includes(v) || ctx.parentCells.includes(v));
		};
		for (const s of row.stats ?? []) if (!shown(s.label, txt(s.value))) out.lines.push(`${indent}    ${s.label}: ${oneLine(txt(s.value))}`);
		for (const d of row.details ?? []) if (!shown(d.label, txt(d.value))) out.lines.push(`${indent}    ${d.section && d.section !== d.label ? `${d.section} › ` : ""}${d.label}: ${oneLine(clip(txt(d.value), 500))}`);
		// The details drawer (`pane`): forms, timelines and cards about this row.
		if (row.pane?.length) {
			const pane: Out = { lines: [], notes: [] };
			const first = row.cells[columns[0]];
			const drawer = new Set<string>(ctx.sections.map(norm));
			const title = first === null || first === undefined ? "" : typeof first === "object" ? (isTyped(first) ? plainTyped(first) : txt(first.text)) : String(first);
			if (norm(title)) drawer.add(norm(title));
			for (const k of columns) {
				const cell = row.cells[k];
				if (cell && typeof cell === "object" && !isTyped(cell) && cell.sub && norm(txt(cell.sub))) drawer.add(norm(txt(cell.sub)));
			}
			for (const node of row.pane) walk(node, { ...opts, maxRows: Math.min(opts.maxRows, 20), drawer }, pane);
			for (const line of pane.lines) for (const part of line.split("\n")) if (part.trim()) out.lines.push(`${indent}    ${part.replace(/^#+ /, "")}`);
			// Its lists (declared mode), each as one list after the rest of the drawer.
			for (const line of listLines(row.pane, opts, Math.min(opts.maxRows, 20))) out.lines.push(`${indent}    ${line}`);
		} else if (row.lazyPane) out.lines.push(`${indent}    (details not listed here: read this row with row "${row.id}" for them)`);
	}
	for (const child of row.children ?? []) rowLines(child, cols, depth + 1, opts.single ? { ...opts, single: false, details: false } : opts, out, { ...ctx, parentCells: plain });
	const omitted = (row as PagedRow).omittedChildren;
	if (omitted) out.lines.push(`${indent}  (${omitted} more row${omitted === 1 ? "" : "s"} under this one not listed; ${resume(opts, ctx.table, row.children?.length ?? 0, row.id)} to page them)`);
}

/** Declared sections and sub-sections by id: their labels and ids from the top level down. */
function sectionPaths(sections: Section[] | undefined, parent: { labels: string[]; ids: string[] } = { labels: [], ids: [] }, map = new Map<string, { labels: string[]; ids: string[] }>()) {
	for (const s of sections ?? []) {
		const path = { labels: [...parent.labels, s.label], ids: [...parent.ids, s.id] };
		map.set(s.id, path);
		sectionPaths(s.sections, path, map);
	}
	return map;
}

function walk(node: Node, opts: WalkOptions, out: Out) {
	const { now } = opts;
	switch (node.type) {
		case "page": {
			if (node.summary) out.lines.push(`Summary: ${txt(node.summary)}`);
			for (const f of node.filters ?? []) {
				const picked = f.options.filter((o) => f.selected.includes(o.value)).map((o) => o.label);
				// A filter at its declared default ("Ongoing") isn't something the person set.
				const atDefault = !!f.default && f.default.values.length === f.selected.length && f.default.values.every((v) => f.selected.includes(v));
				// Ids and values appear where they differ from the label; agents can pass either.
				// Options with no rows now are left out (unless picked): they'd filter to nothing.
				const options = f.options.filter((o) => o.count !== 0 || f.selected.includes(o.value)).map((o) => `${labelled(o.label, o.value)}${o.count !== undefined ? ` ${o.count}` : ""}`);
				out.lines.push(`Filter ${labelled(f.label, f.id)}: ${atDefault ? `${f.default!.label} (default: ${picked.join(", ")})` : picked.length ? picked.join(", ") : "all"}${options.length ? ` (options: ${options.join(", ")})` : ""}`);
				if (picked.length && !atDefault) out.notes.push(`filter "${f.label}" = ${picked.join(", ")}`);
				// Rows a filter the reader didn't choose leaves out, and how to include them.
				const left = f.selected.length && !opts.chosen?.includes(f.id) ? f.options.filter((o) => !f.selected.includes(o.value) && o.count !== 0) : [];
				if (left.length) {
					(out.hidden ??= []).push({ id: f.id, label: f.label, options: left.map((o) => ({ value: o.value, label: o.label, ...(o.count !== undefined && { count: o.count }) })) });
					const names = left.slice(0, 8).map((o) => `${o.label}${o.count !== undefined ? ` ${o.count}` : ""}`);
					out.lines.push(`Hidden by this filter: ${names.join(", ")}${left.length > 8 ? ` and ${left.length - 8} more` : ""}. To include them, read with view {"filters": {${JSON.stringify(f.id)}: []}} (all) or add their values.`);
				}
			}
			for (const c of node.controls ?? []) walk(c, opts, out);
			if (node.highlight?.length) {
				out.lines.push(`Search: ${node.highlight.join(" ")}`);
				out.notes.push(`search "${node.highlight.join(" ")}"`);
			}
			const toolbar = actionLabels(node.actions, opts);
			if (toolbar.length && !(opts.acting && opts.mapped)) out.lines.push(`Toolbar actions: ${toolbar.join(", ")}`);
			if (node.sidebar) sidebarLines(node.sidebar, opts, out);
			for (const child of node.children) walk(child, opts, out);
			if (node.dialog) {
				out.lines.push("", `## Dialog open: ${node.dialog.title}${node.dialog.description ? ` — ${node.dialog.description}` : ""}`);
				out.notes.push(`dialog "${node.dialog.title}" open`);
				for (const child of node.dialog.children) walk(child, opts, out);
				// Acting, the dialog's buttons: an agent fills the dialog, then presses one.
				const buttons = opts.acting ? actionLabels(node.dialog.actions, opts) : [];
				if (buttons.length) out.lines.push(`Dialog actions: ${buttons.join(", ")}`);
			}
			return;
		}
		case "stack":
			for (const child of node.children) walk(child, opts, out);
			return;
		case "table": {
			const paged = opts.table === node.id;
			// `parent` pages one row's children as if they were the table's rows.
			const parent = paged && opts.parent ? findRow(node.rows, opts.parent) : undefined;
			const source = parent ? (parent.children ?? []) : node.rows;
			const total = source.length;
			const nested = countRows(source);
			const offset = paged ? Math.max(0, opts.offset) : 0;
			const page = pageRows(source, offset, opts.maxRows);
			const sortCol = node.sort && node.columns.find((c) => c.key === node.sort!.key);
			const rowsWord = (n: number) => `${n} row${n === 1 ? "" : "s"}`;
			out.lines.push("", `## Table ${node.id}${parent ? `, rows under ${parent.id}` : ""}: ${rowsWord(total)}${nested > total ? ` (${nested} with nested rows)` : ""}${sortCol ? `, sorted by ${sortCol.title}${node.sort!.desc ? " (descending)" : ""}` : ""}`);
			if (!total) {
				if (node.empty) out.lines.push(`(empty: ${node.empty.title}${node.empty.description ? ` — ${node.empty.description}` : ""})`);
			} else {
				out.lines.push(`Columns: ${node.columns.map((c) => c.title || c.key).join(" · ")}`);
			}
			const rowActions = actionLabels(node.actions, opts);
			const fewer = node.rows.some((r) => ownActions(r, node.actions, opts));
			if (rowActions.length && !(opts.acting && opts.mapped && !opts.details))
				out.lines.push(`Row actions: ${rowActions.join(", ")}${fewer ? (opts.details ? " (a row that allows fewer lists its own)" : ` (a row may allow fewer: ${detailsOn(opts)} to list each row's own)`) : ""}`);
			if (!opts.details && hasDetails(page.rows)) out.lines.push(`(rows' details left out: ${detailsOn(opts)} to include them)`);
			const bulk = actionLabels(node.bulkActions, opts);
			if (bulk.length) out.lines.push(`Bulk actions: ${bulk.join(", ")}`);
			const sections = sectionPaths(node.sections);
			const used = new Set<string>();
			let header = "";
			// Rows render one at a time and stop before the result outgrows its budget.
			let shown = 0;
			let stopped: number | null = null;
			for (const row of page.rows) {
				const rowOut: Out = { lines: [], notes: [] };
				const path = row.group === undefined ? [] : typeof row.group === "string" ? [row.group] : row.group;
				// A row in a sub-section sits under its parent sections too.
				const declared = path.length ? sections.get(idOf(path[0])) : undefined;
				for (const id of declared?.ids ?? []) used.add(id);
				for (const g of path) used.add(idOf(g));
				// A sub-section named like its parent ("Progressing › Progressing") is said once.
				const h = [...(declared?.labels ?? []), ...path.slice(declared ? 1 : 0).map((g) => sections.get(idOf(g))?.labels.at(-1) ?? labelOf(g))]
					.filter((label, i, all) => label !== all[i - 1])
					.join(" › ");
				if (h !== header) {
					header = h;
					if (h) rowOut.lines.push(`### ${h}`);
				}
				rowLines(row, node.columns, 0, opts, rowOut, { table: node.id, actions: node.actions, parentCells: [], sections: h ? h.split(" › ") : [] });
				if (sizeOf(out) + sizeOf(rowOut) > opts.budget - HINT_ROOM && out.rowsShown) {
					stopped = offset + shown;
					break;
				}
				out.lines.push(...rowOut.lines);
				out.rowsShown = (out.rowsShown ?? 0) + 1;
				shown++;
			}
			const rows = page.rows.slice(0, shown);
			// Empty sections are only known when every row was looked at.
			const empty = [...sections].filter(([id]) => !used.has(id)).map(([, p]) => p.labels.filter((l, i, all) => l !== all[i - 1]).join(" › "));
			if (empty.length && offset === 0 && rows.length === total && stopped === null && !parent) out.lines.push(`Empty sections: ${empty.join(", ")}`);
			// `Section.more`: rows a section leaves out, and the action that shows them.
			const more = (list: Section[]): Section[] => list.flatMap((s) => [s, ...more(s.sections ?? [])]).filter((s) => s.more);
			for (const s of more(node.sections ?? [])) out.lines.push(`Section ${s.label}${s.empty ? ` (${oneLine(s.empty)})` : ""}: "${s.more!.label}" shows more of its rows (action "${s.more!.id}" with table "${node.id}")`);
			// Offsets and "of N" count top-level rows; max_rows counts nested rows too.
			const unit = nested > total ? " (offsets count top-level rows; max_rows counts nested rows too)" : "";
			const under = parent?.id;
			if (total && offset >= total) out.lines.push(`(offset ${offset} is past the end: there ${total === 1 ? "is 1 row" : `are ${total} rows`}; offsets start at 0)`);
			else if (stopped !== null)
				out.lines.push(
					rows.length
						? `(showing rows ${offset + 1}–${stopped} of ${total}: the result reached its size limit; ${resume(opts, node.id, stopped, under)}${opts.details ? `, or ${detailsOff(opts)} for shorter rows` : ""})`
						: `(${rowsWord(total - offset)} not listed: the result reached its size limit; ${resume(opts, node.id, stopped, under)})`,
				);
			else if (total && !rows.length) out.lines.push(`(${rowsWord(total)} not listed: max_rows is 0)`);
			else if (page.next !== null) out.lines.push(`(showing rows ${offset + 1}–${page.next} of ${total}${unit}; ${resume(opts, node.id, page.next, under)} for more)`);
			return;
		}
		case "list": {
			// A declared list's items are printed once for the row (`listLines`).
			if (opts.drawer && node.of !== undefined) return;
			// In a drawer, an empty list says nothing.
			if (opts.drawer && !node.items.length) return;
			// Under a heading of its own (a card's title), the heading names it; otherwise
			// empty, the plugin's empty message says so, with no "0 items" beside it.
			if (!underHeading(out)) out.lines.push("", node.items.length || !node.empty ? `## List: ${node.items.length} item${node.items.length === 1 ? "" : "s"}` : "## List");
			if (!node.items.length && node.empty) out.lines.push(`(empty: ${node.empty.title})`);
			for (const item of node.items.slice(0, opts.maxRows)) {
				const meta = item.metaAt !== undefined ? when(item.metaAt, now) : txt(item.meta);
				out.lines.push(`- ${item.prefix ? `[${item.prefix.text}] ` : ""}${oneLine(item.title)}${item.suffix ? ` [${item.suffix.text}]` : ""}${item.subtitle ? ` — ${oneLine(txt(item.subtitle))}` : ""}${meta ? ` · ${oneLine(meta)}` : ""}${item.tags?.length ? ` ${tagsText(item.tags)}` : ""}  {id: ${item.id}}${item.unread ? " [unread]" : ""}`);
			}
			if (node.items.length > opts.maxRows) out.lines.push(opts.maxRows ? `(showing ${opts.maxRows} of ${node.items.length})` : `(${node.items.length} items not listed: max_rows is 0)`);
			return;
		}
		case "stats":
			out.lines.push(node.items.map((i) => `${i.label}: ${i.at !== undefined ? when(i.at, now) : oneLine(txt(i.value))}${i.hint ? ` (${oneLine(i.hint)})` : ""}`).join(" · "));
			return;
		case "form": {
			// Ids are the plugin's internals: a form or field without a label is shown without one.
			// An untitled form needs no heading; a field with neither label nor value says nothing.
			// Acting, a form agents may fill names its id, what filling it does, and each field's
			// id, type and choices, also when the field is empty.
			const form = opts.acting && opts.declared && Object.hasOwn(opts.declared.forms, node.id) && opts.declared.forms[node.id].agent !== false ? opts.declared.forms[node.id] : null;
			out.lines.push("");
			if (form && opts.mapped && opts.single) {
				// The map says what each field takes: a row's read says what it holds.
				// A field that only adds to a list holds nothing to read: the list is printed with the row.
				const held = node.fields.filter((f) => !addsOnly(opts.declared, node.id, f));
				if (!held.length) return void out.lines.pop();
				out.lines.push(`Fields${node.title ? ` (${node.title})` : ""} [${node.id}]:`);
				for (const f of held) out.lines.push(`- ${f.label ? labelled(oneLine(f.label), f.id) : f.id}${personOnly(opts.declared, node.id, f.id) ? " (person only)" : ""}: ${oneLine(fieldText(f, now)).trim() || "(empty)"}`);
				return;
			}
			if (form)
				out.lines.push(`## Form${node.title ? `: ${node.title}` : ""} [${node.id}] (set with values; ${form.effect === "write" ? "saves as it changes, write" : "a draft: changes nothing until its action runs"})${node.description ? ` — ${node.description}` : ""}`);
			else if (node.title || node.description) out.lines.push(`## Form${node.title ? `: ${node.title}` : ""}${node.description ? ` — ${node.description}` : ""}`);
			if (form) {
				for (const f of node.fields) {
					if (addsOnly(opts.declared, node.id, f)) {
						out.lines.push(`- ${f.label ? `${oneLine(f.label)} ` : ""}[${f.id}] (adds only: {"<tag>": "<value>"} adds an item; it holds none)`);
						continue;
					}
					const kept = personOnly(opts.declared, node.id, f.id);
					const kind = kept ? `person only${kept.describe ? `: ${clip(oneLine(kept.describe), 160)}` : ""}` : fieldKind(f);
					out.lines.push(`- ${f.label ? `${oneLine(f.label)} ` : ""}[${f.id}] (${kind}): ${oneLine(fieldText(f, now)).trim() || "(empty)"}`);
				}
				return;
			}
			for (const f of node.fields) {
				const value = oneLine(fieldText(f, now)).trim();
				// In a drawer: an empty field, or a value the row line or its section already shows, is left out.
				if (opts.drawer && (emptyField(f) || opts.drawer.has(value))) continue;
				if (f.label || value) out.lines.push(`- ${f.label ? `${oneLine(f.label)}: ` : ""}${value}`);
			}
			return;
		}
		case "empty":
			out.lines.push(`(empty: ${node.title}${node.description ? ` — ${node.description}` : ""})`);
			return;
		case "text":
			if (opts.drawer && (!txt(node.text).trim() || opts.drawer.has(norm(txt(node.text))))) return;
			out.lines.push(txt(node.text));
			return;
		case "card": {
			const acts = actionLabels(node.actions, opts);
			// `descriptionAt`: the time the description ends with, as an agent reads times.
			const description = node.descriptionAt !== undefined ? [node.description, when(node.descriptionAt, opts.now)].filter(Boolean).join(" ") : node.description;
			const body: Out = { lines: ["", `## ${node.title ?? "Card"}${description ? ` — ${description}` : ""}`], notes: out.notes };
			for (const child of node.pinned ?? []) walk(child, opts, body);
			for (const child of node.children) walk(child, opts, body);
			if (acts.length) body.lines.push(`Actions: ${acts.join(", ")}`);
			// A drawer section that only draws a declared list (one relation's tasks, the updates): the list says it.
			if (opts.drawer && body.lines.length === 2 && node.children.length > 0 && node.children.every((c) => (c.type === "list" || c.type === "timeline") && c.of !== undefined)) return;
			// A card with nothing in it (its timeline empty, say) and nothing to say about itself is left out.
			if (body.lines.length === 2 && !description) return;
			out.lines.push(...body.lines);
			return;
		}
		case "details":
			for (const i of node.items) {
				if (opts.drawer && (!txt(i.value).trim() || opts.drawer.has(norm(txt(i.value))))) continue;
				out.lines.push(`- ${i.label ? `${i.label}: ` : ""}${oneLine(clip(txt(i.value), 1000))}`);
			}
			return;
		case "log":
		case "terminal": {
			const lines = node.lines.map((l) => (typeof l === "string" ? l : `${l.at !== undefined ? `${when(l.at, now)} ` : ""}${l.text}`));
			const tail = lines.slice(-40);
			out.lines.push("", `## ${node.type === "log" ? "Log" : "Terminal"}${lines.length > tail.length ? ` (last ${tail.length} of ${lines.length} lines)` : ""}`);
			if (!lines.length && node.empty) out.lines.push(`(empty: ${node.empty})`);
			for (const l of tail) out.lines.push(`  ${oneLine(clip(l, 400))}`);
			return;
		}
		case "conversation": {
			const tail = node.messages.slice(-20);
			out.lines.push("", `## Conversation${node.messages.length > tail.length ? ` (last ${tail.length} of ${node.messages.length} messages)` : ""}`);
			for (const m of tail) out.lines.push(`- ${m.author ?? m.role}${m.at ? ` (${when(m.at, now)})` : ""}: ${oneLine(clip(m.tool ? `[${m.tool.name}] ${m.text}` : m.text, 600))}`);
			return;
		}
		case "timeline":
			if (opts.drawer && node.of !== undefined) return;
			// In a drawer, an empty timeline says nothing. Under a heading of its own (a card's
			// title, "Updates · 3"), the heading names it and the entries count themselves.
			if (opts.drawer && !node.entries.length) return;
			if (!underHeading(out)) out.lines.push("", node.entries.length || !node.empty ? `## Timeline: ${node.entries.length} entr${node.entries.length === 1 ? "y" : "ies"}` : "## Timeline");
			if (!node.entries.length && node.empty) out.lines.push(`(empty: ${node.empty.title})`);
			for (const e of node.entries.slice(0, opts.maxRows))
				out.lines.push(`- ${when(e.at, now)}${e.author ? ` · ${oneLine(e.author)}` : ""}${e.title ? ` · ${oneLine(e.title)}` : ""}: ${oneLine(clip(e.text, 600))}`);
			if (node.entries.length > opts.maxRows) out.lines.push(`(showing ${opts.maxRows} of ${node.entries.length})`);
			return;
		case "history": {
			// A row's records, as the host filled them (sensitive values masked).
			const h = node as FilledHistory;
			const records = Array.isArray(h.records) ? h.records : [];
			if (opts.drawer && !records.length) return;
			if (!underHeading(out)) out.lines.push("", records.length ? `## ${h.title ?? "History"}: ${records.length}${h.more ? "+" : ""} change${records.length === 1 && !h.more ? "" : "s"}, newest first` : `## ${h.title ?? "History"}`);
			if (!records.length) out.lines.push(`(empty: ${h.empty ?? "no changes recorded"})`);
			for (const r of records.slice(0, opts.maxRows)) out.lines.push(`- ${when(r.at, now)} · ${recordWho(r.by)}: ${oneLine(changeText(r))}`);
			if (records.length > opts.maxRows || h.more) out.lines.push(`(older changes: read_history with row "${h.row}")`);
			return;
		}
		case "composer":
			return;
		case "segmented":
		case "choice": {
			const picked = node.options.find((o) => o.value === node.value)?.label ?? node.value;
			out.lines.push(`Control ${node.label ?? node.id}: ${picked} (options: ${node.options.map((o) => o.label).join(", ")})`);
			return;
		}
		case "progress":
			out.lines.push(`Progress${node.label ? ` ${node.label}` : ""}: ${node.value === undefined ? "working…" : `${Math.round(node.value * 100)}%`}`);
			return;
		case "markdown":
			out.lines.push(clip(node.text, 4000));
			return;
	}
}

/** A surface as text, plus notes on shared view state (search, filters, dialog) it reflects. */
export function treeText(tree: Node, options: ReadOptions = {}) {
	const out: Out = { lines: [], notes: [] };
	walk(redact(tree), {
		maxRows: options.maxRows ?? DEFAULT_ROWS,
		budget: options.budget ?? TEXT_BUDGET,
		parent: options.parent,
		resource: options.resource,
		offset: options.offset ?? 0,
		details: options.details ?? false,
		now: options.now ?? Date.now(),
		table: options.table,
		chosen: options.chosen,
		declared: options.declared,
		acting: options.acting,
		mapped: options.mapped,
	}, out);
	const lines = out.lines.flatMap((l) => l.split("\n"));
	while (lines[0] === "") lines.shift();
	let text = lines.join("\n");
	// Content outside tables (logs, Markdown) can still overflow: cut at a line, and say where.
	const budget = options.budget ?? TEXT_BUDGET;
	if (text.length > budget) {
		const kept = lines.slice(0, text.slice(0, budget).split("\n").length - 1);
		const shorter = options.details ? (options.resource ? ", or add details=false" : ", or pass details: false") : "";
		text = `${kept.join("\n")}\n(truncated after line ${kept.length} of ${lines.length} at the result's size limit; read one table at a time with ${options.resource ? "?table=…&offset=…" : "table and offset"}${shorter})`;
	}
	return { text, viewState: out.notes, hidden: out.hidden ?? [] };
}

/**
 * One table row as an agent reads it alone: its line, details and drawer, the actions it allows
 * (with ids and effects, acting) and its forms. Null when no table has the row.
 */
export function rowText(tree: Node, id: string, options: ReadOptions = {}): string | null {
	let found: { table: Extract<Node, { type: "table" }>; row: Row; top: Row } | null = null;
	const look = (node: Node | undefined): void => {
		if (!node || found) return;
		if (node.type === "table") {
			for (const top of node.rows) {
				const row = top.id === id ? top : findRow(top.children ?? [], id);
				if (row) return void (found = { table: node, row, top });
			}
			return;
		}
		if (node.type === "page" || node.type === "stack") for (const c of node.children) look(c);
		else if (node.type === "card") for (const c of [...(node.pinned ?? []), ...node.children]) look(c);
	};
	look(redact(tree));
	if (!found) return null;
	const { table, row, top } = found as { table: Extract<Node, { type: "table" }>; row: Row; top: Row };
	const sections = sectionPaths(table.sections);
	const path = top.group === undefined ? [] : typeof top.group === "string" ? [top.group] : top.group;
	const declared = path.length ? sections.get(idOf(path[0])) : undefined;
	const section = [...(declared?.labels ?? []), ...path.slice(declared ? 1 : 0).map((g) => sections.get(idOf(g))?.labels.at(-1) ?? labelOf(g))].filter((label, i, all) => label !== all[i - 1]);
	const out: Out = { lines: [`Columns: ${table.columns.map((c) => c.title || c.key).join(" · ")}${section.length ? `. Section: ${section.join(" › ")}` : ""}${top !== row ? `. Under row {id: ${top.id}}` : ""}${row.facts && Object.keys(row.facts).length ? `. Facts: ${Object.entries(row.facts).map(([k, v]) => `${k} ${typeof v === "boolean" ? (v ? "yes" : "no") : v}`).join(", ")}` : ""}`], notes: [] };
	const opts: WalkOptions = { maxRows: options.maxRows ?? DEFAULT_ROWS, budget: options.budget ?? TEXT_BUDGET, offset: 0, details: true, now: options.now ?? Date.now(), declared: options.declared, acting: options.acting, mapped: options.mapped, single: true };
	rowLines(row, table.columns, 0, opts, out, { table: table.id, actions: table.actions, parentCells: [], sections: section });
	const text = out.lines.flatMap((l) => l.split("\n")).join("\n");
	return text.length > opts.budget ? `${text.slice(0, opts.budget)}\n(cut at the result's size limit)` : text;
}

/** Protocol fields that hold epoch-millisecond times: JSON gets an ISO 8601 copy beside each (`atIso`). */
const TIME_KEYS = ["at", "metaAt", "edited"];
/** Row fields that are the row's inspector details (and its own action list), left out with `details: false`. */
const DETAIL_KEYS = ["details", "stats", "pane", "actions"];
/**
 * Protocol fields that only affect how the UI looks or is operated (icons, sizes, emphasis,
 * placeholders, drag and drop): left out of agent JSON. Plugin-chosen keys (a row's
 * `cells`, a field's `value`) are never touched.
 */
const VISUAL_KEYS = new Set([
	"icon", "dropIcon", "dropLabel", "width", "minWidth", "maxWidth", "grow", "shrink", "wide", "align", "resizable",
	"inset", "mono", "muted", "strong", "style", "titleStyle", "appearance", "autofocus", "placeholder",
	"pill", "overflow", "layoutVersion", "selectEvents", "reorderOnto", "reorderable", "sortable", "focus",
	"priority", "optional", "sortDesc", "collapsed", "contextSelect", "paneButtons", "enter", "inline", "primary",
	"shade", "shades", "colors", "heading", "collapsible",
]);
/**
 * Keys whose name other protocol objects use for data, left out only where they are visual:
 * `color` except on a status dot (where it is the state), an action's keyboard `key` and menu
 * `group` (an object with an `id` and a `label`; a row's `group` is data), a section's drag `order`
 * a textarea's height in `rows`, a section's or group's `add: false` and a card's `open` (whether a collapsible card starts open; an
 * agent reads its children either way).
 */
function visualHere(key: string, value: unknown, o: Record<string, unknown>, parentKey: string): boolean {
	if (key === "open") return o.type === "card";
	if (key === "color") return parentKey !== "dot";
	if (key === "key" || key === "group") return typeof value === "string" && typeof o.id === "string" && typeof o.label === "string";
	if (key === "order") return !Array.isArray(value);
	if (key === "rows") return typeof value === "number";
	// A section's or group's `add: false` (`ui.group-add`): only whether its header has an add button.
	if (key === "add") return value === false;
	return false;
}
/** Keys holding actions (or a row's action ids) and single actions, where `agent: false` ones are left out. */
const ACTION_LISTS = new Set(["actions", "bulkActions", "menu", "suggestions"]);
const ACTION_KEYS = new Set(["action", "open", "edit", "groupAdd", "tagOpen"]);
const isAction = (v: unknown): v is { id: string; label: string } =>
	!!v && typeof v === "object" && !Array.isArray(v) && typeof (v as { id?: unknown }).id === "string" && typeof (v as { label?: unknown }).label === "string" && !("type" in v);

/** Field types whose choices (`options`, a tags field's `keys`) are repeated in every row's drawer. */
const CHOICE_FIELDS = new Set(["select", "combobox", "tags"]);
/** `cells` is keyed by the plugin's column keys (its values are protocol cells); a field's `value` is plugin data. */
type DataScope = false | "keys" | "all";
const dataScope = (key: string, scope: DataScope): DataScope => (scope === "all" || key === "value" ? "all" : key === "cells" ? "keys" : false);

/**
 * A surface as redacted JSON for agents: the tree without visual-only fields, tables paged like
 * text (`maxRows` rows counting children, from `offset` for `table`), and outer tables cut at a
 * row boundary when the whole result would outgrow `budget` characters. A paged table gets
 * `paging: { offset, total, next }`, with `reason: "size"` when the budget cut it.
 */
export function treeJson(tree: Node, options: ReadOptions = {}): Node {
	const maxRows = options.maxRows ?? DEFAULT_ROWS;
	const details = options.details ?? false;
	const budget = options.budget ?? JSON_BUDGET;
	const outer: Record<string, unknown>[] = [];
	const cut = (value: unknown, ctx: { row: boolean; inRow: boolean; data: DataScope; key?: string }): unknown => {
		if (Array.isArray(value)) return value.map((v) => cut(v, { ...ctx }));
		if (!value || typeof value !== "object") return value;
		const source = value as Record<string, unknown>;
		const o: Record<string, unknown> = {};
		// A choice field in a row's drawer: its value's labels instead of the choices, which every row repeats.
		const choices = !ctx.data && ctx.inRow && typeof source.type === "string" && CHOICE_FIELDS.has(source.type) && "value" in source;
		for (const [k, v0] of Object.entries(source)) {
			if (!ctx.data && (VISUAL_KEYS.has(k) || visualHere(k, v0, source, ctx.key ?? ""))) continue;
			// Actions declared `agent: false` aren't there for agents.
			let v = v0;
			if (!ctx.data && options.declared) {
				if (ACTION_LISTS.has(k) && Array.isArray(v)) v = v.filter((a) => (typeof a === "string" ? offeredTo(options.declared, a) : !isAction(a) || offeredTo(options.declared, a.id)));
				else if (ACTION_KEYS.has(k) && isAction(v) && !offeredTo(options.declared, v.id)) continue;
			}
			if (ctx.row && !details && DETAIL_KEYS.includes(k)) continue;
			if (choices && (k === "options" || k === "keys")) continue;
			// Rows (and their children) are the objects under a table's `rows`.
			const row = !ctx.data && (k === "rows" || (ctx.row && k === "children"));
			o[k] = cut(v, { row, inRow: ctx.inRow || ctx.row, data: ctx.data === "keys" ? false : dataScope(k, ctx.data), key: k });
			if (!ctx.data && TIME_KEYS.includes(k) && typeof v === "number") o[`${k}Iso`] = new Date(v).toISOString();
		}
		// Acting: what running an action does, as declared.
		if (!ctx.data && options.acting && options.declared && isAction(source) && Object.hasOwn(options.declared.actions, source.id)) o.effect = options.declared.actions[source.id].effect;
		// Acting: fields the plugin keeps for the person say so.
		const form = value as { type?: unknown; id?: unknown };
		if (!ctx.data && options.acting && form.type === "form" && typeof form.id === "string" && Array.isArray(o.fields))
			for (const f of o.fields as Record<string, unknown>[]) {
				const kept = typeof f.id === "string" ? personOnly(options.declared, form.id as string, f.id) : null;
				if (kept) Object.assign(f, { personOnly: true }, kept.describe ? { personOnlyDescribe: kept.describe } : {});
			}
		if (choices) {
			const f = source as Field;
			if (f.type === "tags") o.valueLabels = tagLabels(f);
			else o.valueLabel = fieldText(f, 0);
		}
		if (!ctx.data && o.type === "table" && Array.isArray(o.rows)) {
			const paged = options.table === o.id;
			const offset = paged ? Math.max(0, options.offset ?? 0) : 0;
			const parent = paged && options.parent ? findRow(o.rows as Row[], options.parent) : undefined;
			const source = parent ? ((parent.children ?? []) as Row[]) : (o.rows as Row[]);
			const total = source.length;
			const page = pageRows(source, offset, maxRows);
			o.rows = page.rows;
			if (parent) o.parent = parent.id;
			if (offset || page.next !== null || parent) o.paging = { offset, total, next: page.next, ...(parent ? { parent: parent.id } : {}) };
			if (!ctx.inRow) outer.push(o);
		}
		return o;
	};
	const result = cut(redact(tree), { row: false, inRow: false, data: false }) as Node;
	if (JSON.stringify(result).length <= budget) return result;
	// Over budget: keep rows table by table, in order, while they fit.
	const all = outer.map((t) => t.rows as unknown[]);
	for (const t of outer) t.rows = [];
	let size = JSON.stringify(result).length + outer.length * 80; // room for paging notes
	outer.forEach((t, i) => {
		const rows = all[i];
		let kept = 0;
		for (const r of rows) {
			const n = JSON.stringify(r).length + 1;
			if (size + n > budget && (kept || size > budget)) break;
			size += n;
			kept++;
		}
		t.rows = rows.slice(0, kept);
		if (kept < rows.length) {
			const paging = (t.paging as { offset: number; total: number; parent?: string } | undefined) ?? { offset: 0, total: rows.length };
			t.paging = { ...paging, next: paging.offset + kept, reason: "size" };
		}
	});
	return result;
}

/** Lines that describe a screen's controls, not its content: search skips them. */
const CONTROL_LINE = /^(#|Columns:|Row actions:|Bulk actions:|Toolbar actions:|Dialog actions:|Actions:|Filter |Hidden by this filter:|Control |Empty sections:|\(showing|\(offset |\(\d+ (rows?|items) not listed|\(truncated)/;
const ROW_LINE = /^- .*\{id: [^}]*\}/;
export const SEARCH_CLIP = 300;

/** A long line shortened to `n` characters, keeping a row's trailing `{id: …}` and flags. */
export function clipLine(line: string, n = SEARCH_CLIP) {
	if (line.length <= n) return line;
	// A row's id (and its flags) stay whatever is cut: it's what the next call names the row by.
	const tail = line.match(/\s+\{id: [^}]*\}(?: \[[^\]]*\])?/)?.[0] ?? "";
	return `${line.slice(0, Math.max(20, n - tail.length - 1)).trimEnd()}…${tail}`;
}
/**
 * Every row a screen's text lists, in order, with its id and the table section it is under: what
 * a screen's own search found. Rows standing in for another row (`[context for …]`, a parent shown
 * so its matching children keep their place) are left out: the search didn't find them.
 */
export function listedRowHits(text: string): (SearchHit & { id: string })[] {
	const hits: (SearchHit & { id: string })[] = [];
	let section = "";
	let rowIndent: number | null = null;
	for (const raw of text.split("\n")) {
		// A table's section (`### By meaning`); a table's or card's own heading starts again without one.
		if (/^#{2,3} /.test(raw)) {
			section = raw.startsWith("### ") ? raw.slice(4) : "";
			rowIndent = null;
			continue;
		}
		const line = raw.trim();
		if (!ROW_LINE.test(line)) continue;
		const indent = raw.length - raw.trimStart().length;
		// An id four or more spaces inside a row is an item of its details, not a row (as in `searchText`).
		if (rowIndent !== null && indent >= rowIndent + 4) continue;
		rowIndent = indent;
		const id = /\{id: ([^}]*)\}/.exec(line)?.[1];
		if (id === undefined || /\{id: [^}]*\} \[[^\]]*context for /.test(line)) continue;
		hits.push({ id, section, line: clipLine(line.replace(/^- /, "").replace(/ \(actions: .*\)$/, "")), matched: [] });
	}
	return hits;
}

/** The part of a long line around `word`. */
function around(line: string, word: string, n = 160) {
	const at = line.toLowerCase().indexOf(word);
	if (line.length <= n || at < 0) return clipLine(line, n);
	const start = Math.max(0, at - Math.floor(n / 3));
	return `${start ? "…" : ""}${line.slice(start, start + n).trim()}${start + n < line.length ? "…" : ""}`;
}

export type SearchHit = {
	/** The heading the match is under: a table's section, or a card or form title. */
	section: string;
	/** The matching row's line (or the matching line, outside rows), shortened. */
	line: string;
	/** The row's matching detail lines, and where the row line was shortened past a match, the part around it. */
	matched: string[];
};

/** A word without its ending, for closest matches: "renewal" → "renew", "laptops" → "lapto". */
export const stem = (word: string) => (word.length > 5 ? word.slice(0, Math.max(5, word.length - 3)) : word);

/**
 * Content lines of a screen's text that contain every word (or at least `need` of them), grouped
 * by row: a row that matches on its line and its details is one hit. Lines are shortened to
 * SEARCH_CLIP characters.
 */
export function searchText(text: string, words: string[], need = words.length): SearchHit[] {
	const hits: SearchHit[] = [];
	let section = "";
	let row: { indent: number; line: string; hit?: SearchHit } | null = null;
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (/^#{2,3} /.test(raw)) {
			section = raw.replace(/^#+ /, "");
			row = null;
			continue;
		}
		const indent = raw.length - raw.trimStart().length;
		// A line with an id four or more spaces inside a row is an item in that row's details (a
		// related task, a list entry), not a row of the screen: it's one of the row's lines, and its
		// id is left out, since no call takes it as a row.
		const inside = ROW_LINE.test(line) && row !== null && indent >= row.indent + 4;
		const isRow = ROW_LINE.test(line) && !inside;
		if (isRow) row = { indent, line: line.replace(/ \(actions: .*\)$/, "") };
		else if (row && indent <= row.indent) row = null;
		if (!line || CONTROL_LINE.test(line)) continue;
		const lower = line.toLowerCase();
		const found = words.filter((w) => lower.includes(w));
		if (!found.length || found.length < need) continue;
		const shortened = clipLine(inside ? line.replace(/\s+\{id: [^}]*\}.*$/, "").replace(/^- /, "") : line);
		const lost = shortened !== line ? found.find((w) => !shortened.toLowerCase().includes(w)) : undefined;
		if (row) {
			if (!row.hit) {
				row.hit = { section, line: clipLine(row.line.replace(/^- /, "")), matched: [] };
				hits.push(row.hit);
			}
			if (!isRow) row.hit.matched.push(shortened);
			if (lost) row.hit.matched.push(around(line, lost));
		} else hits.push({ section, line: shortened, matched: lost ? [around(line, lost)] : [] });
	}
	return hits;
}
