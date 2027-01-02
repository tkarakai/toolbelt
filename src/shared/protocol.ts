// The Toolbelt plugin protocol (version `PROTOCOL_VERSION`; docs/plugins.md is the full contract).
//
// A plugin is a program Toolbelt starts with Bun. They talk JSON, one object per line:
// the host writes to the plugin's stdin, the plugin writes to its stdout (stderr is its log).
//
//   host → plugin   {"type":"hello", …}            once, right after start
//                   {"type":"open","surface":"…"}  a surface became visible: render it
//                   {"type":"close","surface":"…"} it's hidden: stop rendering it
//                   {"type":"event", …}            someone did something on a surface
//   plugin → host   {"type":"hello", …}            its protocol, capabilities and declarations
//                   {"type":"render","surface":"…","tree":{…}}  the surface's whole UI tree
//                   {"type":"result","id":"…", …}  once per event, after the plugin handled it
//                   {"type":"badge","value":…}     the count next to the plugin's name
//                   {"type":"lines","lines":[…]}   what it has for the person right now
//                   {"type":"toast", …}            a short notification in the window
//
// Surfaces are `screen:<id>` (a tab in the window) and `floating` (a floating plugin's window
// over the main screen, rendered as a `floating` node).
// The plugin describes *what* to show with the nodes below; Toolbelt decides *how* — every
// node maps to shadcn/ui components, so all plugins look like one app. UI state that has to
// feel instant (typing, selection, scroll, column widths) stays in Toolbelt; the plugin only
// hears about meaningful events.
//
// Times are epoch milliseconds (`at`); Toolbelt shows them relative to now ("in 2h 14m",
// "5m ago") and keeps them current, so a countdown doesn't need a render every second.
//
// Each plugin gets a folder of its own for data: the `TOOLBELT_DATA_DIR` environment variable
// (`~/Library/Application Support/Toolbelt/data/<id>/`).
import type { Recurrence } from "./recurrence";
import type { FieldExpect } from "./expect";
import type { Money, Preferences, TextValue, TypedValue } from "./formats";
export type { Money, Preferences, TextValue, TypedValue, DateStyle } from "./formats";
import { servicesProblem, type ManifestServices, type ServiceCaller, type ServiceChange, type ServiceError, type ServiceState } from "./services";

export const PROTOCOL_VERSION = 3;

/**
 * The instance every person's view shares: the window, the popover and paired devices show the
 * same search, filters and sort, like a remote control. Agents read through instances of their
 * own (`agent:…`), which never change what the person sees.
 */
export const PERSON = "person";

/**
 * What a surface's view shows: its search, filters, sort and page controls. The SDK keeps one per
 * instance, applies the view events itself and renders with it; plugins filter their data by it.
 */
export type ViewState = {
	/** The page's search text. */
	search?: string;
	/** Filter id → checked option values (none: no filtering). */
	filters?: Record<string, string[]>;
	/** Table id → the column it's sorted by, or null: unsorted (even when the table declares a starting sort). */
	sort?: Record<string, { key: string; desc: boolean } | null>;
	/** Page control id (`segmented`, `choice`) → its value. */
	controls?: Record<string, string>;
	/** Filter arrangement (`Filter.group`): every filter id in order, and the grouping ones in level order. */
	arrange?: { order: string[]; grouped: string[] };
	/**
	 * Capability `ui.section-focus`. Table id → the ids of the sections the person focuses on
	 * (none: no focus). The host shows only those sections and hides the rest of the screen's
	 * chrome; the plugin keeps rendering every section. Only the person's instance has one.
	 */
	focus?: Record<string, string[]>;
	/** Table id → the focus the person last had, which the host's picker starts from. Set by the SDK. */
	lastFocus?: Record<string, string[]>;
	/**
	 * Capability `ui.page-sidebar`. Page sidebar id → the id of its selected item. Every instance
	 * keeps its own: the person's screens share one, each agent's instance has its own.
	 */
	sidebar?: Record<string, string>;
};

/**
 * A surface's view controls and where they start: the SDK's `views` declaration, sent in the
 * handshake. Agents see it as the screen's view schema; options come from the rendered tree.
 */
export type ViewDeclaration = {
	/** The page has a search box. */
	search?: boolean;
	/** Filter id → its starting selection. */
	filters?: Record<string, string[]>;
	/** Table id → its starting sort, or null when it starts unsorted. */
	sort?: Record<string, { key: string; desc: boolean } | null>;
	/** Page control id → its starting value. */
	controls?: Record<string, string>;
	/** The filters can be arranged and group rows, starting like this. */
	arrange?: { order: string[]; grouped: string[] };
	/**
	 * Capability `ui.section-focus`. Table id → its starting focus (usually `[]`). Declaring a
	 * table here lets the person focus on its declared sections.
	 */
	focus?: Record<string, string[]>;
	/**
	 * Capability `ui.page-sidebar`. Page sidebar id → the item it starts on, or null: its first
	 * item. Declaring a sidebar here makes its selection view state: the SDK applies its
	 * `sidebar-select` events, fills the sidebar's `selected` and gives it to `render` as
	 * `view.sidebar`, and an id that is no longer an item falls back to the first.
	 */
	sidebar?: Record<string, string | null>;
	/**
	 * The values a filter or control may take. The SDK refuses a view change outside them (the
	 * instance keeps its view) and drops them from a saved view. Without an entry, any value.
	 */
	options?: { filters?: Record<string, string[]>; controls?: Record<string, string[]> };
};

/**
 * What running an action does: `view` changes only the instance that sent it (opens or closes a
 * dialog, expands something, copies to the clipboard); `write` changes the plugin's data;
 * `external` reaches outside the plugin (opens an app or URL, starts a process, sends a message);
 * `destructive` deletes, or can't be undone.
 */
export type Effect = "view" | "write" | "external" | "destructive";

/** An action id's declaration (`definePlugin({ actions })`): one per id, shared by every surface. */
export type ActionDeclaration = {
	effect: Effect;
	/** False: agents never see or run this action, whatever their access. */
	agent?: boolean;
	/** One line for agents when the label isn't enough ("Hides the task until the date"). */
	describe?: string;
	/**
	 * True: before the person is asked to allow an agent's run of this action, the host asks the
	 * plugin to describe the change (`onPreview`, a `preview` message), and the approval shows it.
	 * Hosts without previews ignore it.
	 */
	preview?: boolean;
	/**
	 * True: the person can revert this action's changes from their history, one record at a time.
	 * The host sends a `revert` message with the record (its `revert` payload) and the plugin puts
	 * it back (`onRevert`). Only records that carry `revert` can be reverted. Hosts without
	 * per-record history ignore it. The SDK sends it as both `revertible` and `revert`, so hosts
	 * that know only `revert` still offer reverting.
	 */
	revertible?: boolean;
	/** @deprecated Spell it `revertible`. `revert: true` still works and means the same. */
	revert?: boolean;
	/**
	 * Declared mode (capability `agent.declared-map`, docs/plugins.md "Declaring the interaction
	 * map"). How the map and the button name it; `{placeholders}` are filled when it is drawn.
	 */
	label?: string;
	/** Where it appears: `toolbar:<screen>`, `rows:<table>`, `bulk:<table>`, `details:<table>`, `page:<screen>`, `dialog:<dialog>`, `items:<list>` (on each item of a row's list) or `sidebar:<sidebar>` (on each item of a page sidebar, by the item's facts; capability `ui.page-sidebar`). */
	on?: string[];
	/**
	 * Which holders offer it, by their facts: every listed fact must be one of its values; of a
	 * list of rules, any one. Without it: every one. A row's facts decide its own actions (`rows:`) and those in its drawer
	 * (`details:`), a page's its toolbar, a dialog's its buttons.
	 */
	when?: When;
	/** The dialog it opens (an id of `dialogs`). */
	opens?: string;
	/** The action ids on its split button's menu. */
	alternates?: string[];
	/** It takes text (`input`, a composer, a timeline's edit). */
	text?: boolean;
	/** It asks the person first, every time. */
	confirm?: boolean;
	/** It adds an item to this list of its row (an id of a table's `lists`): a composer that takes the item's text, say. */
	adds?: string;
};

/** A fact's value on a holder: one of the fact's declared values, or true/false for a fact that declares none. */
export type FactValue = string | boolean;

/** A holder's facts as it is rendered (`Row.facts`, `Dialog.facts`, a page's `facts`). */
export type Facts = Record<string, FactValue>;

/** A rule: fact id → the values that pass. Every listed fact must pass. */
export type Rule = Record<string, FactValue[]>;

/** One rule, or a list of them of which any one must pass. A list has at least one rule, and none of them is empty. */
export type When = Rule | Rule[];

/** A choice with the word people use for it. */
export type Choice = { value: string; label: string };

/**
 * A `recurrence` field's answer that isn't a rule (capability `ui.recurrence-choices`), such as
 * "As soon as I settle it": its `value` is what the field holds and sends, `label` what the
 * button and the list read, `description` a line under it saying what it means.
 */
export type RecurrenceChoice = { value: string; label: string; description?: string };

/**
 * A fact a holder declares: its `values` (each with a label where the id isn't the word people
 * use), or none for a true/false fact. `label` names it in the map where its id doesn't read well;
 * `describe` says what a computed one means.
 *
 * `vocabulary` (capability `agent.entry-options`), in place of `values`: its value is the id of
 * one of that vocabulary's entries as they are now, such as the kind of the thing a dialog is
 * about; a holder that leaves it out names no entry. Rules (`when`) can't name such a fact: its
 * values are the person's own. A field's choices can follow it (`ChoiceSource`'s `entryFrom`).
 */
export type FactDeclaration = { values?: Choice[]; vocabulary?: string; label?: string; describe?: string };

/** The types a declared form field may have: a `Field`'s `type`. */
export const FIELD_TYPES = ["text", "textarea", "select", "combobox", "switch", "datetime", "duration", "recurrence", "tags", "options", "color", "environment", "money", "number"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/**
 * Where a field's choices come from: fixed ones, a vocabulary's entries, or a table's rows (named
 * by the person's words; never listed).
 *
 * With `entryFrom` (capability `agent.entry-options`; a form field's `options` only) the choices
 * are the values of one entry of the vocabulary, the one its holder's fact `entryFrom` names (a
 * fact declared with that `vocabulary`): the roles of this arrangement's kind, the sizes of this
 * product. One field then serves every entry, and follows the person's changes as any vocabulary
 * does. While its holder carries no such fact the field has none of the vocabulary's choices.
 * `also` are fixed choices offered beside the vocabulary's ("Either party").
 */
export type ChoiceSource = Choice[] | { vocabulary: string; entryFrom?: string; also?: Choice[] } | { rows: string };

/**
 * A list on a row (capability `agent.lists`): a collection of items, each with an identity and
 * actions of its own (a task's relations, its updates). It is read as a list and never set: items
 * are added through the field or action that declares `adds`, and changed or removed with the
 * actions declared `on: "items:<list>"`. `label` names it, `item` says what one item is, as an
 * agent reads it ("<relation> → <task>"), `describe` what the list and its items' rules are.
 * The drawer draws its items in `list` and `timeline` nodes that name it (`of`).
 */
export type ListDeclaration = { label: string; item: string; describe?: string };

/** A declared table: what a row is, the facts its rows carry, the forms in a row's drawer, and the lists a row holds (ids unique in a plugin). */
export type TableDeclaration = { row?: string; facts?: Record<string, FactDeclaration>; forms?: string[]; lists?: Record<string, ListDeclaration> };

/**
 * A page's sidebar in declared mode (capability `ui.page-sidebar`): its id (unique in a plugin,
 * the place `sidebar:<id>` its items' actions are on), what it is (`label`, "Charts of accounts"),
 * what one item is (`item`, as an agent reads it), the facts its items carry (a rule of an item
 * action reads them), and whether people and agents can reorder its items (`reorder`, as the
 * page's sidebar has it). The page's other content shows the selected item.
 */
export type SidebarDeclaration = { id: string; label: string; item: string; describe?: string; facts?: Record<string, FactDeclaration>; reorder?: boolean };

/** A declared filter or page control: its label and fixed options, or the entries of a vocabulary as options. */
export type FilterDeclaration = { label: string; options: Choice[] | { vocabulary: string } };

/**
 * A declared surface (`screen:<id>`): what it holds, in one line for agents (`purpose`, at most
 * `DECLARED_LIMITS.purpose` characters), its page's facts, its fixed filters and controls, the
 * vocabulary whose entries are each one more filter (`filtersFrom`), its tables and its page forms.
 */
export type SurfaceDeclaration = {
	purpose: string;
	facts?: Record<string, FactDeclaration>;
	filters?: Record<string, FilterDeclaration>;
	filtersFrom?: string;
	controls?: Record<string, FilterDeclaration>;
	tables?: Record<string, TableDeclaration>;
	forms?: string[];
	/** Capability `ui.page-sidebar`: the page's sidebar. */
	sidebar?: SidebarDeclaration;
};

/**
 * A declared dialog: its title (a template), the forms it holds, the action that finishes it
 * (`submit`) and its facts. Several submit actions each carry a rule over the dialog's facts, so
 * one finishes it at a time (a Save that asks first once the draft would lose something).
 * `agent: false`: the person's alone, outside the map and the checks.
 */
export type DialogDeclaration = { title?: string; forms?: string[]; submit?: string[]; facts?: Record<string, FactDeclaration>; agent?: boolean; describe?: string };

/** One of the person's own words in a vocabulary: a label with its values, a relation type, a saved recipe. */
export type VocabularyEntry = {
	id: string;
	label: string;
	/** The values it takes (a tag key's values, a filter's options). */
	values?: (string | Choice)[];
	/** It takes any text beside its values. */
	freeform?: boolean;
	/** It is on or off and takes no value. */
	flag?: boolean;
	describe?: string;
};

/** The vocabularies as they are now, by name (the `vocabularies` message). */
export type Vocabularies = Record<string, VocabularyEntry[]>;

/**
 * Limits of the declared map's parts: a purpose's characters, vocabularies, entries of one, values
 * of an entry, and the characters of a word the plugin's author writes (`text`: a label, an id, a
 * value of the declaration). The person's own words in a vocabulary have no limit of their own:
 * whatever a screen may show, its vocabulary may hold, and the map clips a long one (`word`).
 */
export const DECLARED_LIMITS = { purpose: 200, guide: 4000, vocabularies: 32, entries: 500, values: 1000, text: 200, word: 80 } as const;

/** Whether an action's records can be reverted: it's declared `revertible: true` (or the older `revert: true`). */
export const isRevertible = (declaration: ActionDeclaration | undefined): boolean => declaration?.revertible === true || declaration?.revert === true;

/**
 * One field of a form, for agents. `agent: false` keeps it for the person (agents read it as
 * "person only" with `describe`, and can't fill it); `describe` then says what to do instead.
 * On a field agents may fill, `describe` says what its label and values don't: what each tag of a
 * tags field means ("parent makes this task a subtask of the task named"). The plugin's map gives
 * it after what the field takes (at most 400 characters; ToolBelt newer than 0.34.0). Write it by
 * ids, which stay when the person renames what they name. Hosts without per-field access ignore
 * the declaration.
 */
export type FormFieldDeclaration = {
	agent?: boolean;
	describe?: string;
	/** Declared mode: the field's label (a template) and type, required for a field agents may fill. */
	label?: string;
	type?: FieldType;
	/** `select` and `combobox`: its choices. */
	options?: ChoiceSource;
	/** `combobox`, and a tags field's values: any text is taken too. */
	freeform?: boolean;
	/** `tags`: the vocabulary whose entries are its keys. */
	keys?: { vocabulary: string };
	/** `tags`: every key's value is a row of this table, named by the person's words. */
	values?: { rows: string };
	/** `datetime`: false for a date without a time. */
	time?: boolean;
	/** `duration`, `recurrence`: the label of "none", when the value may be null. */
	none?: string;
	/** `recurrence`: its choices that aren't rules (capability `ui.recurrence-choices`), as the field sends them. */
	choices?: RecurrenceChoice[];
	/** Shown only while its holder's facts pass. */
	when?: When;
	/**
	 * It must have a value before the dialog's button runs (capability `agent.required-fields`): a
	 * select with nothing picked, empty text or no date is refused before the person is asked,
	 * and the map says "required". It has no default worth guessing, so an agent passes it from
	 * the person's words, or asks them. Only while the field is shown (see `when`).
	 */
	required?: boolean;
	/**
	 * `tags`: the field adds items to this list (an id of a table's `lists`) and does nothing
	 * else: it never holds the list, reads back or removes. In a row's drawer (a `write` form) it
	 * is drawn as its Add button (`addOnly`) and each item is sent on its own; in a dialog that
	 * makes a row, the items queued go with its submit.
	 */
	adds?: string;
};

/**
 * A form id's declaration (`definePlugin({ forms })`). `view`: edits a draft or this instance only
 * (a dialog before Save). `write`: saves as it changes (a row pane, settings).
 */
export type FormDeclaration = { effect: "view" | "write"; agent?: boolean; /** Field id → what agents may do with it. */ fields?: Record<string, FormFieldDeclaration>; /** Declared mode: shown only while its holder's facts pass. */ when?: When };

/** The most an approval preview's prose may hold (characters), its marks, and each mark's text. */
export const PREVIEW_LIMITS = { text: 2000, marks: 50, value: 200 } as const;

/**
 * What a plugin's approval preview points at in the target's details (View details): a row or list
 * item (`row`, with `column` a cell), a form field, a timeline entry or a list item, as the screen
 * names them; at least one. `kind`: the value changes (`from` → `to`), goes, or is added. `from`,
 * `to` and `note` are short display text (`PREVIEW_LIMITS.value` characters each).
 */
export type PreviewMark = {
	kind: "change" | "remove" | "add";
	row?: string;
	column?: string;
	form?: string;
	field?: string;
	timeline?: string;
	entry?: string;
	list?: string;
	item?: string;
	from?: string;
	to?: string;
	note?: string;
};

/**
 * An approval preview's summary's limits: items it names (`subjects`), chips per item, changes,
 * detail groups per item and rows per group, characters of a short text (a verb, a title, a
 * chip, a field, a value), and of a long value (`long: true`, light Markdown).
 */
export const SUMMARY_LIMITS = { subjects: 50, chips: 16, changes: 40, groups: 8, rows: 24, text: 200, long: 4000, choices: 4, items: 50 } as const;

/**
 * A short fact on a chip (capability-free, part of an approval preview's summary): `text`, an
 * optional muted `label` before it ("Child of", "Due"), a lucide `icon` and a `color`. `will`
 * marks a fact the change alters: it `change`s, is `add`ed or is `remove`d.
 */
export type SummaryChip = { text: string; label?: string; icon?: string; color?: Tone | Hue; will?: "change" | "add" | "remove"; /** The fact says there is none ("No due date"): its text is quiet (ToolBelt 0.28.0 or newer). */ muted?: boolean };

/**
 * One change, as the person reads it: `field` ("Workflow", "Label", "Child of"), whether a value
 * is set, added or removed (`kind`), the value after (`to`) or the one removed, and the value
 * before (`from`, shown in the details only). `long`: `to` and `from` are light Markdown (a
 * description), shown in a block.
 */
export type SummaryChange = { field: string; kind: "set" | "add" | "remove"; to?: string; from?: string; icon?: string; color?: Tone | Hue; long?: boolean };

/**
 * A fact of an item in the details: a `label` (optional) and its `value` in words (`long`: light
 * Markdown, a description). `chips` draws the value as chips instead (a task's labels); `value` stays
 * its words, for agents and for ToolBelt before 0.28.0, which shows only it. `muted`: the
 * value says there is none ("None", "No due date"), shown quietly.
 */
export type SummaryRow = { label?: string; value: string; long?: boolean; chips?: SummaryChip[]; muted?: boolean };

/** A titled group of an item's facts in the details: its `rows`. */
export type SummaryGroup = { title?: string; rows: SummaryRow[] };

/**
 * An item the change acts on (a task) or makes (`new`): its `title`, its own number as the
 * person knows it (`ref`, "#12"), its facts on chips (`context`: status, due date, labels,
 * relations, whether they change or not) and, for the details, its other facts in `details`
 * (for a `new` item, everything it will have).
 */
export type SummarySubject = { title: string; ref?: string; new?: boolean; context?: SummaryChip[]; details?: SummaryGroup[] };

/**
 * An approval preview's structured summary (`PreviewAnswer.summary`): what the change does, as
 * the approval's headline: a `verb` ("Settle", "Add a label"), its `icon` and `tone`, the items
 * it acts on or makes, and its `changes`, which apply to every subject. `item` is what
 * one subject is called ("task"): the details read "The new task" (ToolBelt 0.28.0 or newer). `scope`: a sentence on how
 * far the change reaches ("Changes the rule of every occurrence"). ToolBelt draws it on its own
 * screens; hosts without it show the preview's `text`.
 */
export type PreviewSummary = { verb: string; icon?: string; tone?: "add" | "change" | "remove" | "danger"; /** What several subjects are called ("tasks"): the headline reads "2 tasks". */ noun?: string; /** What one subject is called ("task"). */ item?: string; subjects: SummarySubject[]; changes: SummaryChange[]; scope?: string; /** What was picked in the dialog that decides how far the change reaches (capability `agent.summary-choices`). */ choices?: SummaryChoice[] };

/**
 * An item a choice reaches (`SummaryChoice.items`): its `title`, its number (`ref`, "#148"), which
 * of a series it is (`suffix`, the pill after its title) and how deep it sits under the subject
 * (`depth`, 0 for directly under it), as its row shows them.
 */
export type SummaryChoiceItem = { title: string; ref?: string; suffix?: { text: string; icon?: string }; depth?: number };

/**
 * What was picked in a dialog that decides how far a change reaches (capability
 * `agent.summary-choices`, part of an approval preview's summary): the `question` as the dialog
 * asks it, the `answer` (the picked option's label), what picking it does (`description`), its
 * `tone` (`danger` for the one that deletes more) and the `items` it reaches (the tasks under the
 * one deleted), nested by `depth`; `more` counts the items left out past `SUMMARY_LIMITS.items`.
 * ToolBelt draws it in the approval's summary and details, so the person sees the choice without
 * looking at the dialog; agents read it as "question → answer".
 */
export type SummaryChoice = { question: string; answer: string; description?: string; tone?: "danger" | "change"; items?: SummaryChoiceItem[]; more?: number };

/**
 * Per-record history's limits: records per result, characters in `row` and `field`, characters
 * of `from`, `to` and `rowTitle` (longer text is cut with …), and bytes of a `revert` payload's JSON.
 */
export const RECORD_LIMITS = { records: 200, id: 256, text: 500, revertBytes: 16 * 1024 } as const;

/**
 * What one change did to one row, as a plugin reports it with an event's result (`ctx.recorded`,
 * docs/plugins.md, "History"): the row, the field's label as the person reads it, and the display
 * text before and after. `revert` is JSON the plugin gets back to put the change back (actions
 * declared `revertible: true`). `sensitive`: `from` and `to` are kept and shown as •••••• only.
 */
export type RecordChange = {
	/** The row's id, as the screen names it. */
	row: string;
	/**
	 * What to call the row where no screen names it, such as settings that aren't a row of any
	 * screen ("Upkeep settings"). History uses the screens' own title when they have one. At most
	 * `RECORD_LIMITS.text` characters (cut with …), on one line. Hosts before it ignore it.
	 */
	rowTitle?: string;
	/** Default `change`; `add` and `remove` are a whole row added or removed (usually without `field`). */
	kind?: "change" | "add" | "remove";
	/** The field's label, as the person reads it. */
	field?: string;
	/** Display text, at most `RECORD_LIMITS.text` characters each. */
	from?: string;
	to?: string;
	sensitive?: true;
	/** JSON of at most `RECORD_LIMITS.revertBytes`, only for changes the plugin can revert. */
	revert?: unknown;
};

/**
 * A record the person asked to revert, as the host sends it in `revert`: what the plugin reported,
 * with the journal entry it belongs to (`seq`), when it was made (`at`), the action (`name`) and
 * surface it came from. `from` and `to` are absent for sensitive records.
 */
export type RevertRecord = {
	row: string;
	kind: "change" | "add" | "remove";
	field?: string;
	from?: string;
	to?: string;
	revert: unknown;
	at: number;
	seq: number;
	name: string;
	surface: string;
};

/** Who made a record, as a filled `history` node names them: the person (on the Mac, or a paired device by name) or an agent (by client). */
export type HistoryNodeActor = { kind: "person"; via: "window" | "popover" | "remote"; device?: string } | { kind: "agent"; client: string };

/**
 * A record in a filled `history` node (host-filled; a plugin never sends these): its id and journal
 * entry (`seq`), when and by whom, the field and display text (`••••••` when `sensitive`).
 * `revertible`: the person may revert it, from any of their screens.
 */
export type HistoryNodeRecord = {
	id: number;
	seq: number;
	at: number;
	by: HistoryNodeActor;
	kind: "change" | "add" | "remove";
	field?: string;
	from?: string;
	to?: string;
	sensitive?: true;
	revertible?: true;
	/** A later revert put this change back (it can't be reverted again). */
	reverted?: true;
	/** This record is a revert's: it put back an earlier change. */
	reverts?: true;
};

/** A `history` node as the host fills it: the row's newest records, and whether older ones follow. */
export type FilledHistory = Extract<Node, { type: "history" }> & { records: HistoryNodeRecord[]; more: boolean };

/** The most folders a `history` declaration may exclude, and the longest path. */
export const HISTORY_LIMITS = { exclude: 64, path: 256 } as const;

/**
 * How the host snapshots the plugin's data folder (docs/plugins.md, "History"). `exclude`: folders
 * in the data folder, relative and `/`-separated (`"cache"`, `"media/thumbs"`), never snapshotted,
 * nor touched by a restore. `snapshots: false`: no snapshots and no restore. Hosts without
 * snapshots ignore it.
 */
export type HistoryDeclaration = { exclude?: string[]; snapshots?: false };

/**
 * Everything a plugin declares, sent in its hello and again in a `declarations` message: each
 * surface's view controls, the plugin-wide action and form ids its trees may use, and how its data
 * is snapshotted.
 */
export type Declarations = {
	views: Record<string, ViewDeclaration>;
	actions: Record<string, ActionDeclaration>;
	forms: Record<string, FormDeclaration>;
	history?: HistoryDeclaration;
	/**
	 * Declared mode (capability `agent.declared-map`): with `surfaces`, the plugin's interaction map
	 * comes from these declarations alone and every render is checked against them. `purpose`: what
	 * the plugin holds and what else it is good for, one line for agents. `vocabularies` names the
	 * live lists the `vocabularies` message fills.
	 */
	purpose?: string;
	/**
	 * How an agent best works in the plugin, in a few sentences (capability `agent.guide`, at most
	 * `DECLARED_LIMITS.guide` characters): the order things are made in, what belongs where, and what
	 * to ask the person about something new that they didn't say. The map gives it before its
	 * screens. Hosts without the capability ignore it.
	 */
	guide?: string;
	surfaces?: Record<string, SurfaceDeclaration>;
	dialogs?: Record<string, DialogDeclaration>;
	vocabularies?: Record<string, { describe?: string }>;
};

/** Built-in event names, which can't be action ids. */
export const RESERVED_EVENTS = ["field", "search", "filter", "filter-arrange", "sort", "select", "reorder", "dialog-close", "section-focus", "sidebar-select", "sidebar-reorder"] as const;

/** Who sent an event: the person (any of their screens) or an agent acting for them. */
export type Origin = "person" | "agent";

/** `toolbelt.json`, next to the plugin's entry file. */
export type Manifest = {
	id: string;
	name: string;
	/** A lucide icon name, kebab-case ("activity", "list-checks"). */
	icon: string;
	version: string;
	description?: string;
	/** Which protocol the plugin speaks. */
	protocol: number;
	/** The program, relative to the manifest; run with Bun. */
	entry: string;
	/**
	 * The plugin's screens. `role` says what each is: `content` screens are the plugin's tabs in the
	 * window, and the first content screen with `default: true` (or the first) opens first;
	 * `settings` screens show in ToolBelt's Settings, under Plugin settings, and can't be the
	 * default or have a shortcut. A plugin without content screens has no place in the sidebar. A
	 * floating plugin may have no screens at all: it then lives only in its floating window.
	 */
	screens: ScreenDeclaration[];
	/**
	 * Where the screens' tabs go when there are several: `header` (the default) along the top bar,
	 * `sidebar` as a column beside the content, like Settings, for many screens or longer titles.
	 * On a phone, `sidebar` tabs are a list that opens each screen as a page with a back button;
	 * `header` tabs are a bar along the bottom. ToolBelt 0.16.0 or newer; older ones ignore it.
	 */
	tabs?: "header" | "sidebar";
	/**
	 * Ignored since ToolBelt 0.20.0: the menu bar popover shows plugins' lines (`ctx.lines`,
	 * capability `ui.lines`) and no longer opens a `quick` surface. Older ToolBelts show the
	 * plugin's `quick` render beside the tools list.
	 */
	quickView?: boolean;
	/**
	 * A floating plugin (capability `ui.floating`): its `floating` surface is a window over the
	 * main screen that the person moves, resizes and minimizes into its sidebar item, at the bottom
	 * of the sidebar. `shortcut` (one lowercase letter) opens and focuses it with ⌘ and that letter
	 * from anywhere in the window; it wins over a screen tab's ⌘ shortcut with the same letter.
	 */
	floating?: { shortcut?: string };
	repo?: string;
	updateFeed?: string;
	/** Action ids that need the host registered frontmost before handing focus to another app. */
	handoffActions?: string[];
	/** The plugin's command line, reachable as `tb <command>`. */
	cli?: { command: string };
	/**
	 * How far AI agents may go with this plugin (docs/agent-interface.md): `none` hides it from agents,
	 * `read` lets them read its screens, `act` is reserved for actions. Required. The person can
	 * lower it in Settings → Agent Access.
	 */
	agent: { access: "none" | "read" | "act" };
	/**
	 * Services it provides to other plugins and uses from them (capability `services`; see
	 * src/shared/services.ts and docs/plugins.md, "Services"). ToolBelt passes calls only between
	 * the plugins the person allowed.
	 */
	services?: ManifestServices;
};

export type Tone = "default" | "muted" | "success" | "warning" | "danger" | "info";

/**
 * A color for things that are told apart by color (which agent, which kind of service), not
 * by meaning like a `Tone`. Toolbelt picks shades that read in light and dark themes.
 */
export const HUES = ["red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose", "slate", "stone"] as const;
export type Hue = (typeof HUES)[number];

/**
 * A status dot: a tone or hue, or one with a label (an instant tooltip), `pulse` (slowly
 * breathing: busy) and `dim` (a darker shade of the color: idle). `"rainbow"` draws a
 * multicolored dot, for something whose parts each have their own color (a label whose values
 * are colored one by one). Older hosts refuse it; require `ui.options-field` before sending it.
 */
export type DotColor = Tone | Hue | "rainbow";
export type Dot = DotColor | { color: DotColor; label?: string; pulse?: boolean; dim?: boolean };

/**
 * A small colored pill (an agent's name, a state). `tooltip` shows instantly on hover.
 * `shade`, from 0 (lightest) to 1 (the full color), draws it as a step of its color's
 * intensity (High · Medium · Low as darker to lighter): opaque, in five steps, with text that
 * stays readable in every theme. Without it, the usual tinted pill. Older hosts ignore it.
 */
export type Tag = { text: string; color?: Tone | Hue; icon?: string; tooltip?: string; shade?: number;
	/** Capability `ui.cell-tag-open`: what the pill stands for (a row's id), sent when it's pressed. In a cell's `tags`, on a table with `tagOpen`. */
	value?: string;
	/** Capability `ui.cell-tag-open`: a few quiet words before the pill ("also needs"), said once for the pills after it too. In a cell's `prefix` too with `ui.row-tray`. */
	lead?: string;
	/** Capability `ui.row-tray`: in a row's `tags`, shown only while the rows under the row are closed: what there is to open. */
	whenClosed?: boolean;
};

/**
 * How a title or a cell's text is drawn: `color` (a tone or hue, kept readable on a selected row
 * or item), `bold` and `italic`. Older hosts ignore it.
 */
export type TextStyle = { color?: Tone | Hue; bold?: boolean; italic?: boolean };

/**
 * One mark standing for one thing among several (a subtask in a bar of subtasks, an item's dot on
 * a section's rail): filled in its `color` (a muted gray without one), or with `hollow` an
 * outline with no fill, for what hasn't started. Using the same marks in a card's `segments` and
 * on its list's items (`railDot`) ties each item to its place in the bar.
 */
export type Segment = { color?: Tone | Hue; hollow?: boolean };

/** A small icon after a cell's text, with an instant tooltip (a bookmark: "kept as …"). */
export type Mark = { icon: string; tooltip: string; color?: Tone | Hue };

/**
 * A table cell: plain text, a typed value (capability `ui.typed-values`: an amount, a date, a
 * number or a quantity ToolBelt formats by the person's preferences), or text with decoration.
 */
export type Cell =
	| string
	| number
	| null
	| TypedValue
	| {
			/** The text, or a typed value (`ui.typed-values`). */
			text: TextValue;
			/** Second line, smaller and muted (text or a typed value). */
			sub?: TextValue;
			mono?: boolean;
			tone?: Tone;
			/** How the text is drawn; its `color` wins over `tone`. Older hosts ignore it. */
			style?: TextStyle;
			/** A small status dot before the text. */
			dot?: Dot;
			/** The part of `text` that matters most (a path's project folder): drawn stronger. */
			strong?: string;
			/** Capability `ui.cell-prefix`: a pill before the text, on its line (an id). */
			prefix?: Tag;
			/** Capability `ui.cell-suffix`: a pill right after the text, on its line, before any `marks`. */
			suffix?: Tag;
			/** Pills at the start of the second line, before `sub` (agent, state). */
			tags?: Tag[];
			/** Icons right after the text, each with an instant tooltip. */
			marks?: Mark[];
			/** Small outlined chips after the text (ports, tags). */
			chips?: string[];
			/** Render the text as a badge. */
			badge?: boolean;
			/** A small trend line after the text (recent values, oldest first). */
			spark?: number[];
			/** A moment (epoch ms), shown relative to now and kept current; replaces `text`. */
			at?: number;
			/** An icon before the text: a lucide name, or `app:<path>` / `file:<path>` for the
			 *  icon macOS shows for that app bundle or file (Finder's icon). */
			icon?: string;
	  };

/**
 * A button on a toast. Clicking it sends this event with surface "toast".
 * With `ui.toast-key`, `key` is a ⌘ shortcut for the button while the toast shows, such as
 * `"cmd+z"`: `cmd+`, optionally `shift+`, then a letter. The main window shows it on the button
 * (Undo ⌘Z) and leaves it to text fields and dialogs that have focus. Older hosts ignore `key`.
 */
export type ToastAction = { id: string; label: string; payload?: unknown; key?: string };

/** How pressing a line is, most pressing first. */
export const LINE_URGENCIES = ["waiting", "late", "soon", "later"] as const;
/**
 * `waiting`: something is stopped until the person acts. `late`: already a problem (overdue,
 * failing, nearly out of something). `soon`: coming up. `later`: when they have a minute.
 */
export type LineUrgency = (typeof LINE_URGENCIES)[number];

/**
 * Lines' limits: lines a plugin may have at once, characters of ids, titles, reasons, tags and
 * notes (longer text is cut with …), facts per line with their label and value lengths, and
 * buttons per line with their label length.
 */
export const LINE_LIMITS = { lines: 20, id: 256, title: 120, reason: 160, tag: 24, note: 600, facts: 6, factLabel: 40, factValue: 160, actions: 3, actionLabel: 32 } as const;

/**
 * A button on a line. Pressing it sends the plugin the event `id` (a declared action whose effect
 * isn't `destructive`) with surface "lines" and `{ rowId }`: the line's id. `leaves`: the action
 * finishes somewhere else (the plugin shows its screen with `ctx.navigate`, or brings another app
 * forward), so ToolBelt marks the button and keeps the line until the plugin drops it.
 */
export type LineAction = { id: string; label: string; leaves?: boolean };

/**
 * One thing a plugin has for the person right now (capability `ui.lines`, docs/plugins.md,
 * "Lines"), sent with `ctx.lines`. ToolBelt shows every plugin's lines together where the person
 * looks first: the menu bar popover, the number on the menu bar icon, "For you" on a paired
 * device. A closed line shows `title`, `reason` and `tag`; opened, also `detail` and `actions`.
 */
export type Line = {
	/** Stable, and the id the plugin's screens use for the same thing (a row or list item). */
	id: string;
	title: string;
	/** Why it's here now ("Due yesterday", "Needs your password"). */
	reason?: string;
	urgency: LineUrgency;
	/**
	 * When (epoch ms): since when it's waiting or late, or when a `soon` line is due. ToolBelt shows
	 * it relative to now, and treats a `soon` line whose time has passed as `late`.
	 */
	at?: number;
	/** A short label of the plugin's own ("Release"); ToolBelt gives it no meaning. */
	tag?: string;
	/** What the person reads before acting: a short note and a few facts. Nothing to fill in. */
	detail?: { note?: string; facts?: { label: string; value: string }[] };
	/** At most `LINE_LIMITS.actions`; the first is the main one. */
	actions?: LineAction[];
	/** The plugin's screen that shows it (a screen id); the default screen when absent. */
	screen?: string;
};

export type Column = {
	key: string;
	title: string;
	align?: "left" | "right";
	mono?: boolean;
	/**
	 * Its normal width, px — or `"content"` to fit the widest value seen (the default for
	 * columns without one). People can drag it wider or narrower (`resizable`); ToolBelt
	 * remembers their widths per table.
	 */
	width?: number | "content";
	/**
	 * Takes the space that's left: `true`, or a weight when several columns share it (2 gets
	 * twice the share of 1). Growing columns shrink down to `minWidth` before other columns
	 * hide, never hide themselves, and follow the window rather than a remembered width.
	 */
	grow?: boolean | number;
	/**
	 * Gives up space when the table is too narrow, by weight, down to `minWidth`, before columns
	 * start hiding. Default: the `grow` weight (fixed columns don't shrink; they hide).
	 */
	shrink?: number;
	/** The narrowest it gets, px (growing columns: default 240; others: 40). */
	minWidth?: number;
	/** The widest it gets, px, even while growing or dragged. */
	maxWidth?: number;
	/**
	 * Which columns give way when the table gets narrow: the highest `priority` hides first.
	 * Without one, columns further right in the displayed order are less important (priority =
	 * position), so the leftmost column is the last to go — and growing columns never hide.
	 */
	priority?: number;
	/** Hidden first in narrow layouts (same as a high `priority`). */
	optional?: boolean;
	/**
	 * While the table hides this column for width (a phone, a narrow drawer), its value shows on
	 * the row's second line instead, under the first column's text, after the column's title
	 * ("Due Jan 5"). For a value people still need when the column doesn't fit, such as a due date.
	 * Older hosts ignore it and drop the value with its column.
	 */
	fold?: boolean;
	/** People can drag its right edge to resize it. Default: true, except for growing columns. */
	resizable?: boolean;
	/**
	 * People can drag it to another place among the movable columns. Default: true, except for
	 * the first column, which holds the tree (expand chevrons, indentation, group labels).
	 */
	reorderable?: boolean;
	/** Clicking the header sorts by this column: the table's `sort`, and a `sort` event. */
	sortable?: boolean;
	/** The direction of the first click (default: ascending; numbers often want descending). */
	sortDesc?: boolean;
};

export type Action = {
	id: string;
	label: string;
	/** A lucide icon name. */
	icon?: string;
	tone?: "default" | "destructive";
	/** Ask before running: the question to ask. */
	confirm?: string;
	/** Show as a button in the row (otherwise only in the row's menu). */
	inline?: boolean;
	/** The main action of a toolbar, card or dialog: drawn as a filled button. */
	primary?: boolean;
	disabled?: boolean;
	/**
	 * Actions with the same group are shown together: a section of the row menu, a cluster of
	 * buttons in the inspector. Groups appear in the order of their first action; ungrouped
	 * actions form one group. Name groups for what they do ("open", "command", "stop").
	 */
	group?: string;
	/** A switch instead of a button (page toolbars): on when true. Clicking sends the action. */
	checked?: boolean;
	/**
	 * A shortcut for the selected row: one key ("j", "p"), or with the `ui.modifier-keys`
	 * capability, `alt+` and/or `shift+` before a key or `up`/`down`/`left`/`right`
	 * ("alt+up", "shift+s"). Toolbelt shows it in the tooltip, the row menu and the details
	 * drawer's buttons.
	 */
	key?: string;
	/**
	 * A split button: alternatives to this action for the same target, in a menu attached to
	 * the button ("Update" ▾ "Review first…"). The button runs this action; picking an
	 * alternative sends the alternative's id with the same payload and honors its own
	 * `confirm`, `disabled`, `tone`, `icon` and `key`. One level: alternatives have no `menu`.
	 * Needs the `ui.split-action` capability; older hosts show only the main button.
	 */
	menu?: Action[];
	/**
	 * With a row `pane` (capability `ui.row-pane`): instead of sending the action, move the
	 * keyboard into the details drawer at the pane element with this id (a composer's, or a field
	 * of a pane form), opening the drawer. Sent as usual when the drawer can't show.
	 */
	focus?: string;
	/**
	 * With `focus` naming a `tags` field (capability `ui.focus-tag-key`): open that field's Add
	 * picker at this key's values, as if the person had pressed Add and picked the key ("Add
	 * child…" beside a list of children). The picker opens at the button that ran the action, so
	 * the person's eyes stay where they clicked. A key the field doesn't offer opens the picker at
	 * its keys. Older hosts only focus the field.
	 */
	focusKey?: string;
	/**
	 * Ask for text before sending (capability `ui.composer`): a line under the list item, or a
	 * small editor elsewhere. The action's event carries `text`. ↵ (⌘↵ in an editor) sends, Esc
	 * cancels.
	 */
	input?: { placeholder?: string };
	/**
	 * A table row action that a sideways swipe on the row reveals on touch screens (capability
	 * `ui.row-swipe`): `"leading"` when the row is swiped right (its next step, say), `"trailing"`
	 * when swiped left (finishing or putting it off). Each row reveals the swipe actions it
	 * offers, in the table's order, nearest the edge first, up to three a side; the first one
	 * also runs when the row is swiped all the way, unless it's destructive. Revealed buttons do
	 * what the row menu's items do, and the action stays in the menu. Older hosts ignore it.
	 */
	swipe?: "leading" | "trailing";
	/**
	 * On a drawer section's header (a `card`'s actions in a row's pane), write the label beside
	 * the icon instead of only in a tooltip (capability `ui.section-button-label`): the section's
	 * main action, with `primary` ("Settle it"). Keep the label short; it stays on one line and the
	 * header moves its buttons under the title when they don't fit beside it. Older hosts draw the
	 * icon alone, so give the action an `icon` too.
	 */
	showLabel?: boolean;
};

/**
 * What a row action can apply to, when there's a choice (a job and the processes it started):
 * the person picks one from a menu, and the action's event carries `target` (the option's id).
 */
export type Target = { id: string; label: string; sub?: string; icon?: string };

/** One level of a row's group: a label, or a label with extras. Rows group by `id ?? label`. */
export type GroupLabel =
	| string
	| {
			id?: string;
			label: string;
			/** The part of `label` that matters most (a path's project folder): drawn stronger. */
			strong?: string;
			/** A git branch, drawn as one after the label. */
			sub?: string;
			/** a small badge ("app", "no terminal") */
			tag?: string;
			/** Informational aggregate, displayed independently of sorting and collapsed state. */
            summary?: { label: string; /** Text, or a typed value (`ui.typed-values`): a group's total. */ value: TextValue; description?: string; /** Table column key; hidden with that column. Omit for a trailing summary. */ column?: string };
			/** dimmed (app sections) */
			muted?: boolean;
			icon?: string;
			/** Capability `ui.group-add`: `false` leaves the table's `groupAdd` off this group and the groups inside it. */
			add?: false;
	  };

export type Row = {
	id: string;
	cells: Record<string, Cell>;
	/**
	 * Rows with the same group are shown together under a header. A list makes nested groups:
	 * `["Orca", "~/dev/app"]` is a section with a folder inside; rows indent under both.
	 */
	group?: string | GroupLabel[];
	/** Start expanded (until the person collapses it). */
	open?: boolean;
	/** Row actions; ids of entries in the table's `actions`. Defaults to all. */
	actions?: string[];
	/** Shown in the inspector when the row is selected. */
	details?: DetailItem[];
	/** Small figures at the top of the inspector (CPU, memory, uptime), with optional trends. */
	stats?: { label: string; value: TextValue; spark?: number[]; tone?: Tone }[];
	/** Rows nested under this one (a process's children); the person expands them. */
	children?: Row[];
	/**
	 * Capability `ui.row-tree`: this row stands in for row `context`, shown here so rows nested
	 * under it keep their place (a parent task listed in another group). It's drawn dimmed, isn't
	 * counted or dragged, and selecting it selects that row when it's shown.
	 */
	context?: string;
	/**
	 * Capability `ui.row-tray`: this row, nested under another, is the heading of a soft box that
	 * holds it and every row under it, level with its siblings' text ("Then", and the tasks that
	 * come next). Pressing it opens and closes the box. Its first cell's `text` names it; that
	 * cell's `sub` and `suffix` follow on the same line while it's closed. Rows deeper in the box
	 * always show, a small step in.
	 */
	tray?: boolean;
	/**
	 * Capability `ui.row-dot`: a status dot in the row's leading slot (the one the unread dot
	 * uses), so the first column's text lines up whether or not a row has one. With the unread
	 * dot too, the dots sit side by side, ending where the slot does: this one to the left.
	 */
	dot?: Dot;
	/** Per action id: what it can apply to. With two or more, the action asks which one. */
	targets?: Record<string, Target[]>;
	/** Something happened since the person last looked: a bold title and a dot. */
	unread?: boolean;
	/**
	 * What the details drawer shows for this row, in place of its `details` and `stats`
	 * (capability `ui.row-pane`): forms with `appearance: "inline"` to edit it in place, a
	 * `composer`, a `timeline`, `card`s as titled sections. A slim bar of the row's actions sits
	 * above it. Events from inside carry the row's id as `rowId`. Esc goes back to the table.
	 */
	pane?: Node[];
	/**
	 * Capability `ui.lazy-panes`: the row has a details drawer (`pane`) that the plugin sends only
	 * while ToolBelt asks for it (`panes`), so a long table doesn't carry every row's drawer.
	 * ToolBelt asks for the rows whose drawers someone may look at (the selected row and those
	 * beside it, on every person's screen, and the rows an agent reads or acts on) and shows the
	 * drawer as loading until the row comes back with its `pane`. The SDK sets it, and fills
	 * `pane` when asked, for a `pane` made with `lazyPane`.
	 */
	lazyPane?: boolean;
	/**
	 * Declared mode: the row's facts, one value for each fact its table declares. The host checks
	 * that the row offers exactly the actions whose `when` they pass. `ui.row` sets them.
	 */
	facts?: Facts;
};

/**
 * A top-level group declared by the table (`sections`): it keeps its place and shows even with
 * no rows. Rows join it with `group: id` (or a path starting with it).
 *
 * A section can declare `sections` of its own (capability `ui.sub-sections`): sub-sections, one
 * level deep, drawn like sections and indented under it, after its own rows. Rows join a
 * sub-section with `group: "<sub id>"` (or a path starting with it). Each sub-section shows even
 * when empty, collapses on its own and takes drops by its own `order`. Every section and
 * sub-section id is unique in the table.
 */
/** How many levels of declared sections a table may nest, counting the top level (`Section.sections`). */
export const MAX_SECTION_DEPTH = 10;

export type Section = {
	id: string;
	label: string;
	icon?: string;
	/** Shown in the section while it has no rows. */
	empty?: string;
	/** Start collapsed (until the person opens it). */
	collapsed?: boolean;
	/** Capability `ui.nested-sections`: draw the section and its rows dimmed (an archive shelf). */
	muted?: boolean;
	/**
	 * Dragging rows (`reorder`): `"manual"` (default) drops between rows at a position;
	 * `"fixed"` takes a drop anywhere in it and the plugin decides the position; `false`
	 * refuses drops. `dropLabel` names what a drop from another section does ("Settle").
	 */
	order?: "manual" | "fixed" | false;
	dropLabel?: string;
	dropIcon?: string;
	/**
	 * Capability `ui.section-pill`: draw the label as a colored pill, sized to the header, the
	 * way rows show the same value as a `Tag` (a label's value as a group). `shade` as on a tag.
	 */
	pill?: { color?: Tone | Hue; shade?: number };
	/**
	 * Capability `ui.section-more`: a button on the section's header (and in its summary in the
	 * details drawer) for rows the plugin leaves out of it, such as "Show 100 older". Pressing it
	 * sends its action with `{ table, section }`; the plugin then sends more rows. A section that
	 * holds no rows of its own can carry it to say what's left out (with `empty`).
	 */
	more?: Action;
	/** Capability `ui.group-add`: `false` leaves the table's `groupAdd` off this section and the groups inside it. */
	add?: false;
	/**
	 * Sections nested in this one: sub-sections (capability `ui.sub-sections`), which can have
	 * their own with capability `ui.nested-sections`, up to `MAX_SECTION_DEPTH` (10) levels
	 * counting the top. Ids are unique across the whole table.
	 */
	sections?: Section[];
};

/**
 * A label/value pair in the inspector. Items with the same `section` are shown together under
 * that heading, in order of first appearance. `copy` adds a copy button.
 */
export type DetailItem = {
	label: string;
	/** Text, or a typed value (`ui.typed-values`). */
	value: TextValue;
	mono?: boolean;
	tone?: Tone;
	section?: string;
	copy?: boolean;
	/** A dot before the label. */
	dot?: Dot;
	/** Small icon buttons on the item; they send the action with `{ rowId: actionRow }`. */
	actions?: Action[];
	/** The row the item's `actions` apply to (another process than the selected one). */
	actionRow?: string;
	/** Sent as the `target` of the item's `actions`: which of the row's things it acts on (a note's id). */
	target?: string;
	/** Draw `value` as Markdown (headings, lists, emphasis, code, links). Older hosts show the text. */
	markdown?: boolean;
};

/**
 * A dated note in a `timeline`: a status update, a comment, a log entry. `text` is Markdown.
 * `edited` (epoch ms) is shown as "edited …" when it's later than `at`.
 */
export type TimelineEntry = {
	id: string;
	at: number;
	text: string;
	edited?: number;
	/** Who wrote it ("you", "claude"). */
	author?: string;
	/** A short line above the text ("Moved to Working"). */
	title?: string;
	/** Ids from the timeline's `actions`; defaults to all of them. */
	actions?: string[];
};

/**
 * A multi-select filter in a page's toolbar (zero or more options checked; none checked means
 * no filtering). Changes arrive as `filter` events; the plugin applies them and sends `selected`.
 */
export type Filter = {
	id: string;
	label: string;
	icon?: string;
	/**
	 * Capability `ui.filter-sections`: options with a `section` are grouped the way the plugin
	 * structures them. Consecutive options with the same `section` form a group, groups are
	 * divided by a separator, and a named section shows its name above its options; options
	 * without one form unnamed groups. With sections the menu keeps the plugin's order and dims
	 * options counted 0, instead of moving them below a divider. Older hosts ignore `section`.
	 */
	options: { value: string; label: string; dot?: Dot; count?: number; section?: string }[];
	selected: string[];
	/**
	 * Capability `ui.filter-group`: the filter can also group the page's rows, and is grouping
	 * them while true. When any filter has `group`, the toolbar arranges the filters: the
	 * grouping ones first, in level order (numbered, with › between them), a divider, then the
	 * rest. People flip the Group by switch at the top of a filter's menu, drag filters to
	 * reorder them and across the divider to group or stop grouping, or press ⌥← / ⌥→ on one.
	 * Every change arrives as a `filter-arrange` event, `{ order, grouped }`: every filter id in
	 * its new order, and the grouping ones in level order. Grouping is the plugin's to draw.
	 */
	group?: boolean;
	/** Why the Group by switch can't turn on now ("Up to 10 levels"), shown beside it. */
	groupDisabled?: string;
	/**
	 * Capability `ui.filter-group`: the selection the filter starts with and its name
	 * ("Ongoing"). While `selected` matches it the button shows the name without the
	 * filtering highlight; otherwise the menu offers "Reset to <label>".
	 */
	default?: { values: string[]; label: string };
};

/**
 * One variable of an `environment` field. In a field with `secretPrefix` (capability `secrets`),
 * a `secret` entry's value lives in the Keychain as `<secretPrefix>/<key>`: the plugin sends it
 * with `value: ""`, ToolBelt sets `stored` (whether the Keychain has it), and the plugin reads the
 * value with `ctx.secrets.get` when it needs it.
 */
export type EnvironmentEntry = { key: string; value: string; selected: boolean; secret: boolean; stored?: boolean };

export type Field = (
	/**
	 * `secretPrefix` (capability `secrets`): secret entries' values are kept in the Keychain by
	 * ToolBelt under `<secretPrefix>/<key>`, never in the tree or the plugin's events. The prefix
	 * belongs to this field: removing an entry deletes its secret.
	 */
	| { type: "environment"; id: string; label: string; value: EnvironmentEntry[]; description?: string; secretPrefix?: string }
	/**
	 * `appearance: "cards"` (capability `ui.choice-cards`): every option on show at once, as a card
	 * the person picks (a radio group): its `label`, and under it its `description` saying what
	 * picking it does. Cards sit side by side where they fit, one under another where they don't
	 * (a phone). The picked card is outlined; one with a `tone` (`"danger"` for one that deletes)
	 * is outlined and tinted in it. In a dialog the field takes the dialog's width, its label (the
	 * question) above the cards. A dropdown (the default) shows a `description` as a quieter second
	 * line and ignores `tone`. Older hosts draw a dropdown.
	 *
	 * `appearance: "segmented"` (capability `ui.segmented-field`): two to four short options side by
	 * side in one control (In/Out, Fixed/Variable), the picked one highlighted; a radio group that
	 * arrow keys move through. The segments share the width and wrap onto a second row where their
	 * labels don't fit. A `description` is the segment's tooltip. Hosts without the capability refuse
	 * it: the SDK sends them the field without it, a dropdown.
	 */
	| { type: "select"; id: string; label: string; value: string; options: { value: string; label: string; description?: string; tone?: Tone }[]; description?: string; appearance?: "cards" | "segmented" }
	| { type: "switch"; id: string; label: string; value: boolean; description?: string }
	/**
	 * `heading`: the title of what's edited, drawn large (inline forms). `note` (capability
	 * `ui.heading-note`): a small neutral pill above the heading, such as an id (drawn like a
	 * cell's `prefix`).
	 */
	/**
	 * `secret` (capability `secrets`): the name of a secret this field edits. What the person types
	 * goes to the Keychain, not to the plugin: `value` must be "", the `field` event says only
	 * whether the secret is now stored (`value: true | false`, with `secret`), and ToolBelt sets
	 * `stored` itself. Implies masked input.
	 */
	| { type: "text"; id: string; label: string; value: string; placeholder?: string; description?: string; sensitive?: boolean; heading?: boolean; note?: string; secret?: string; stored?: boolean }
	// The fields below need the `ui.rich-fields` capability.
	/** Several lines; with `markdown`, an editor that styles Markdown as it's typed. Sent on blur and ⌘↵. */
	| { type: "textarea"; id: string; label: string; value: string; placeholder?: string; description?: string; markdown?: boolean; rows?: number }
	/**
	 * A local date (`YYYY-MM-DD`), with an optional time (`YYYY-MM-DDTHH:MM`) unless `time: false`;
	 * "" when cleared. `placeholder` is shown while there is no value ("No due date"). `presets`
	 * replace the picker's quick picks (Today, Tomorrow, Next Monday, In a week); a preset with a
	 * time sets both, a date-only preset keeps the time already chosen.
	 */
	| { type: "datetime"; id: string; label: string; value: string; time?: boolean; description?: string; placeholder?: string; presets?: { label: string; value: string }[] }
	/** One of the theme's named colors, as swatches. */
	| { type: "color"; id: string; label: string; value: Hue; description?: string }
	/** A searchable choice; with `freeform`, any typed text is accepted too. */
	| { type: "combobox"; id: string; label: string; value: string; options: { value: string; label: string; sub?: string }[]; freeform?: boolean; placeholder?: string; description?: string }
	/**
	 * Key/value pills, at most one per key. A key with `flag` has no value; with `values`, its
	 * value is picked from them (any text too with `freeform`); otherwise it's free text.
	 */
	/**
	 * With `open` (capability `ui.tag-open`), each pill's value is a link: clicking it sends that
	 * action with `{ form, field, key, value }`. The pill's key still opens the value picker. A
	 * flag pill, having no value, is a link as a whole.
	 */
	/**
	 * With `create` (capability `ui.tag-create`), the Add value picker of a key that takes a value
	 * offers that action first, as its label (with the typed search text when there is some):
	 * picking it closes the picker, adds no pill and sends the action with `{ form, field, key }`,
	 * plus `text` when the person had typed something. The plugin makes the thing (often through a
	 * dialog) and renders the field again with the new pill. Flag keys and a pill's own value
	 * picker don't offer it.
	 */
	/**
	 * With `addOnly` (capability `ui.tag-add-only`), the field is only its Add button: it draws no
	 * pills (what was added shows elsewhere, as a list of its own), every key stays on offer, and
	 * each pick sends the field's change with just that one tag, `[{ key, value }]`, which the
	 * plugin adds to what it holds. `value` is ignored. Older hosts draw `value` as pills and send
	 * the whole list, so require the capability.
	 */
	/**
	 * With `addOnly`, `add` (capability `ui.tag-add-button`) dresses the Add button: `label` is
	 * its text ("Add relationship"), and `primary` draws it filled, as a section's main action.
	 * In a drawer's property sheet, give the field an empty `label` to set the button on its own
	 * line, left-aligned, rather than beside a label. Older hosts draw a plain Add.
	 */
	| { type: "tags"; id: string; label: string; value: TagValue[]; keys: TagKey[]; description?: string; open?: Action; create?: Action; addOnly?: boolean; add?: { label?: string; primary?: boolean }; /** It always holds a value: its last pill has no ×. Older hosts ignore it. */ required?: boolean; /** Capability `ui.tag-placeholder`: what the field reads while it holds no pill ("Any kind"), muted, before its Add button: what an empty field means, where that isn't "nothing". Older hosts ignore it. */ placeholder?: string; /** Capability `ui.tag-select`: `"select"` draws a field with one key that holds one value (not a flag, not `multiple`, not `addOnly`) as a dropdown instead of a pill: a select's trigger with the value's icon (from the key's catalog) and its words, which opens the key's value picker. For picking one of many things that have an icon (a kind's icon, an account). Read only, and on any other field, it stays pills. Older hosts ignore it. */ appearance?: "select" }
	/**
	 * An editable list of choices (capability `ui.options-field`): add, rename, remove and, with
	 * `reorder`, move items; with `colors`, each item has a color of its own. See `OptionItem`.
	 * `placeholder` is the add row's hint ("Add value").
	 *
	 * With `columns` (capability `ui.options-columns`), the list is a grid: each item a row, and
	 * after its text a cell per column that holds another field of the same form, named by the
	 * item's `cells` (a role's Place, the kinds it takes, a switch). Those fields stay ordinary
	 * fields: they keep their ids, values and `field` events, and agents read and set them as
	 * before; the form only draws them in the item's row instead of as rows of their own, in a
	 * compact size. A cell with no field is empty, or with the item's `blank` reason a dash that
	 * says it as its tooltip. Every column has a head: its `label`, and with `tooltip`, what the column means,
	 * shown on hover, focus or a tap. `textColumn` heads the items' own text and `countColumn`
	 * their `count`. With `reorder`, each row's grip stays in sight. In a
	 * dialog the grid takes the dialog's width, its label above it. Where the columns don't fit
	 * (under 42 rem: a phone, a narrow dialog), each item is its row with its cells under it, one
	 * per line, each beside its column's label. Older hosts ignore `columns`, `cells` and `blank`:
	 * they draw the plain list, and the form draws those fields as rows as before.
	 */
	| { type: "options"; id: string; label: string; value: OptionItem[]; colors?: boolean; reorder?: boolean; placeholder?: string; description?: string; columns?: OptionColumn[]; textColumn?: OptionHead; countColumn?: OptionHead }
	/**
	 * A length of time in whole minutes (capability `ui.duration-field`), edited as days, hours
	 * and minutes. ↑/↓ step the focused part (carrying into the next), digits type it, and a
	 * menu offers `presets`. `min`/`max` (minutes) bound it; a typed value is clamped to them.
	 * With `none` ("Never"), the value can be `null`, offered first in the menu under that label.
	 * Sent as a number of minutes (or `null`) when it changes: on leaving it, ↵ or a pick.
	 * Older hosts refuse the field, so require the capability before sending it.
	 */
	| { type: "duration"; id: string; label: string; value: number | null; min?: number; max?: number; presets?: { label?: string; value: number | null }[]; none?: string; description?: string }
	/**
	 * A repeat rule (capability `ui.recurrence-field`): a `Recurrence` (see `src/shared/recurrence.ts`),
	 * or `null` for none, read in words ("Every 2 weeks on Monday and Thursday"). Its editor picks
	 * a preset or builds a rule with controls, and previews
	 * the next dates counted from `anchor` (a local date, maybe with a time; today when absent).
	 * `presets` are quick picks. With `none` ("Doesn't repeat"), the value can be `null`.
	 * `choices` (capability `ui.recurrence-choices`) are answers that aren't rules ("As soon as I
	 * settle it"), listed in the builder's Repeats menu; the value is then the picked choice's `value`.
	 * Sent as the rule, a choice's `value` (or `null`) once, when the editor closes with a change.
	 * Older hosts refuse the field, so require the capability before sending it.
	 */
	| { type: "recurrence"; id: string; label: string; value: Recurrence | string | null; anchor?: string; presets?: { label?: string; value: Recurrence }[]; choices?: RecurrenceChoice[]; none?: string; placeholder?: string; description?: string }
	/**
	 * An amount (capability `ui.typed-values`): what the person types is read by their region's
	 * grouping and decimal mark, with `currency`'s decimals, a sign or parentheses for negatives
	 * (`parseMoney`), and shown by their preferences when they leave it. The value is exact: whole
	 * minor units (cents) of its currency, or `null` when empty. `currency` is what a new amount is
	 * in; with `currencies`, the person can pick one of those instead (the value's currency is
	 * `currency` or one of them). Sent as `{ minor, currency }` (or `null`) when it changes: on
	 * leaving it, ↵ or picking a currency. Older hosts refuse the field.
	 */
	| { type: "money"; id: string; label: string; value: Money | null; currency: string; currencies?: string[]; placeholder?: string; description?: string }
	/**
	 * A number (capability `ui.typed-values`), read by the person's region as they type it
	 * (`parseNumber`: grouping, decimal mark, a sign, parentheses) and shown by it. `decimals`
	 * fixes the digits after the mark (more is refused, not rounded); `unit` is shown after it
	 * ("kg"), as given; `min`/`max` bound it. Sent as a number (or `null` when empty) when it
	 * changes: on leaving it or ↵. Older hosts refuse the field.
	 */
	| { type: "number"; id: string; label: string; value: number | null; decimals?: number; unit?: string; min?: number; max?: number; placeholder?: string; description?: string }
) & {
	/**
	 * Focus this field when it appears in an open dialog (also when the plugin swaps one form for
	 * another), instead of the dialog's first field. Older hosts ignore it.
	 */
	autofocus?: boolean;
	/**
	 * A sub-field of the field before it (a repeat's "Counts from" under its "Repeats"): its
	 * label is indented beside a dim guide line, in a drawer's property sheet and in dialogs.
	 * Older hosts ignore it.
	 */
	indent?: boolean;
};

/**
 * `shades` gives values a `Tag.shade` (value → 0…1), used for their pills and in the picker.
 * `colors` gives values a color of their own (value → hue), which wins over `color`; without a
 * `color`, the key itself shows a rainbow dot. With `multiple` (capability `ui.tag-multiple`), the
 * key can be added again for each of several values (Blocks: #3, Blocks: #7); each value once.
 */
export type TagKey = {
	key: string;
	label: string;
	color?: Tone | Hue;
	values?: string[];
	freeform?: boolean;
	flag?: boolean;
	shades?: Record<string, number>;
	colors?: Record<string, Hue>;
	multiple?: boolean;
	/**
	 * Capability `ui.rich-tag-picker`: the id of one of the page's `tagCatalogs`, whose details
	 * draw this key's values in its pickers as rich rows (see `TagCatalog`). `values` still lists
	 * what the key takes, unless left out: with capability `ui.catalog-values`, a key with a
	 * catalog and no `values` takes every value its catalog details, in the catalog's order, so
	 * many keys over the same values (a task's relations) don't each list them. The SDK fills
	 * `values` in for hosts without the capability.
	 */
	catalog?: string;
	/**
	 * With `catalog`: values to offer first, under "Suggested", best first, each with why (a
	 * short line: "Named in this description"). Leave it out, or empty, when nothing is worth
	 * suggesting: the picker shows no Suggested group then.
	 */
	suggested?: { value: string; reason?: string }[];
	/**
	 * With `catalog`: values the key lists but can't take right now, each with why ("Already
	 * its child", "Would make a loop"). They show dimmed, last, under "Can't add", and can't be
	 * picked.
	 */
	unavailable?: Record<string, string>;
};

/**
 * Capability `ui.rich-tag-picker`: how a set of values shows in a `tags` field's pickers, given
 * once on the page (`tagCatalogs`) and named by each key that uses it (`TagKey.catalog`), so a
 * page with many fields that take the same values (a task's relations, on every row) sends their
 * details once. `details` is by value; `groups` heads the values by their detail's `group`, in
 * this order (values without one come after them, unheaded).
 */
export type TagCatalog = {
	details: Record<string, TagValueDetail>;
	groups?: { id: string; label: string }[];
	/**
	 * Capability `ui.tag-search`: the plugin can also rank this catalog's values for what the
	 * person types (by meaning, say). When the person pauses on at least
	 * `TAG_SEARCH_LIMITS.queryMin` characters in a picker over it, ToolBelt asks the plugin
	 * (`tag-search`, the SDK's `onTagSearch`) and shows the values it answers that the words didn't
	 * already match, in a group of their own after them. Older hosts ignore it.
	 */
	search?: boolean;
};

/**
 * Capability `ui.tag-search`: what a plugin's `tag-search` answer may hold and when it's asked.
 * `queryMin` and `query`: the shortest and longest query (characters, trimmed); `values`: the most
 * values shown; `label` and `note`: the longest group heading and note; `ms`: how long the host
 * waits for the answer.
 */
export const TAG_SEARCH_LIMITS = { queryMin: 3, query: 200, values: 20, label: 40, note: 200, ms: 2000 } as const;

/**
 * A plugin's answer to a `tag-search`: values of the catalog, best first (values the catalog
 * doesn't detail are dropped), the heading of their group (default "More matches") and a quiet
 * note in it, such as why the search found nothing more ("Finding by words only: …").
 */
export type TagSearchAnswer = { values: string[]; label?: string; note?: string };

/**
 * A value as a rich picker row: `prefix` (a pill, such as an id) and `title` (shown instead of the
 * value) on the first line, with `icon` before them and `meta` (a date) on the right; `sub` and
 * `tags` on the second line. `search` is more text the picker's search matches (a description),
 * never shown. `iconTone` and `metaTone` color the icon and meta (`danger` for overdue).
 */
export type TagValueDetail = {
	title?: string;
	prefix?: Tag;
	icon?: string;
	iconTone?: Tone;
	meta?: string;
	metaTone?: Tone;
	sub?: string;
	tags?: Tag[];
	group?: string;
	search?: string;
};

/**
 * One item of an `options` field. `key` is the plugin's stable id for it: renaming keeps the key,
 * so a plugin tells a rename from a remove and an add. Items the person adds come back without
 * a key (and, with `colors`, with the color the host picked: one the list uses least); give
 * them keys when you render the field again. `count` (how many things use it) is shown beside
 * the item and isn't sent back.
 */
export type OptionItem = {
	key?: string;
	text: string;
	color?: Hue;
	count?: number;
	/**
	 * With the field's `columns` (capability `ui.options-columns`): column id → the id of the
	 * field of the same form drawn in this item's cell. Not sent back.
	 */
	cells?: Record<string, string>;
	/**
	 * With the field's `columns`: column id → why this item has nothing in that column ("Only a
	 * role that holds shares can own"), the tooltip of the cell's dash and, where the cells are
	 * stacked, the words beside the column's label. Not sent back.
	 */
	blank?: Record<string, string>;
};
/** A column head of an `options` grid (capability `ui.options-columns`): its label and, on hover, focus or a tap, what the column means. */
export type OptionHead = { label: string; tooltip?: string };
/** A column of an `options` grid: `id` is what items' `cells` and `blank` name; `align: "center"` centers its head and cells (a switch). */
export type OptionColumn = OptionHead & { id: string; align?: "center" };
export type TagValue = { key: string; value?: string };

/** A line of output in a `log`. */
export type LogLine = { text: string; at?: number; tone?: Tone };

/**
 * A modal the plugin opens by putting it on its page, and closes by taking it off. Its actions
 * arrive as events with `{ dialog: id }`; Esc, the close button and Cancel send `dialog-close`.
 */
export type Dialog = {
	id: string;
	title: string;
	description?: string;
	children: Node[];
	actions?: Action[];
	/** Room for release notes, logs, tables. */
	wide?: boolean;
	/** The person can resize it (drag its edges) and maximize it to the window; remembered. */
	resizable?: boolean;
	/** Declared mode: the dialog's facts, one value for each fact its declaration has. */
	facts?: Facts;
};

/** A message in a `conversation`. */
export type Message = {
	/** `thought`: the agent's reasoning, folded into its work (capability `ui.conversation-steps`). */
	role: "user" | "assistant" | "tool" | "system" | "thought";
	/** Who wrote it ("you", "claude"). */
	author?: string;
	/** Markdown for user/assistant messages and thoughts; a one-line summary for tools. */
	text: string;
	/** When it started (epoch ms). Steps with times let the chat say how long the work took. */
	at?: number;
	/**
	 * Tool calls: the tool's name and, optionally, its input/output (shown on request). `status`
	 * (capability `ui.conversation-steps`): `waiting` is for the person's approval.
	 */
	tool?: { name: string; detail?: string; status?: ToolStatus };
};

export type ToolStatus = "running" | "done" | "failed" | "waiting";

/**
 * A suggestion an ask bar offers while it's empty: clicking it sends the action `id`. Consecutive
 * suggestions with the same `group` show under it as a heading ("Continue", "Try asking"). `meta`
 * shows at the right, or `metaAt` a moment (epoch ms) relative to now. Older hosts ignore
 * `group`, `meta` and `metaAt` (ToolBelt 0.7.1 or newer shows them).
 */
export type Suggestion = { id: string; label: string; icon?: string; group?: string; meta?: string; metaAt?: number };

/** The most items a page sidebar holds. */
export const MAX_SIDEBAR_ITEMS = 200;

/**
 * One item of a page sidebar (capability `ui.page-sidebar`): its id (unique in the sidebar),
 * title, Lucide `icon`, a `count` at the row's right (a number, text, or a typed value), a status
 * `dot` before the title, and the `hue` that tints its two-letter tile on the collapsed rail.
 * `actions` are the ids of the sidebar's `actions` this item's menu offers (default: all), as a
 * row's `actions` pick from its table's. `facts`: declared mode, what the item's actions' rules read.
 */
export type SidebarItem = {
	id: string;
	title: string;
	icon?: string;
	count?: number | TextValue;
	dot?: Dot;
	hue?: Hue;
	actions?: string[];
	facts?: Facts;
};

/**
 * A page's sidebar (capability `ui.page-sidebar`; docs/plugins.md, "A page sidebar"): a narrow
 * column at the page's left listing `items`, one of them `selected`, and the page's other
 * children at its right showing that item. `title` heads the column, beside the item count.
 *
 * - Choosing an item sends `sidebar-select` with `{ sidebar, item }`. Declared in
 *   `views[surface].sidebar`, the selection is view state: the SDK applies the event, fills
 *   `selected` and gives the plugin `view.sidebar[id]`; an unset or stale one is the first item.
 * - `actions` are each item's menu (a right click or long press on it, or ⋯ on the phone's list),
 *   sent with `{ sidebar, item }`; `confirm` asks first and `tone: "destructive"` is red, as in a
 *   row's menu. An item's `actions` picks which it offers.
 * - `add` is a + row after the last item, its label the tooltip, sent with `{ sidebar }`.
 * - `reorder`: people drag items (⌘↑/⌘↓ on the focused one), sending `sidebar-reorder` with
 *   `{ sidebar, item, before }` (`before`: the item it now precedes, null at the end).
 */
export type PageSidebar = {
	id: string;
	title?: string;
	items: SidebarItem[];
	/** The selected item's id (the SDK fills it for a sidebar declared in the view). Absent or unknown: the first. */
	selected?: string;
	actions?: Action[];
	add?: Action;
	reorder?: boolean;
};

/**
 * A floating window's ring ("context 38% full"): `value` from 0 to 1 fills it clockwise, `tone`
 * colors it (amber for `warning`, red for `danger`), and `busy` moves a highlight around it
 * while something is in progress. `label` (and `detail`, a quieter second line) is its tooltip
 * and its accessible name. It does nothing when pressed.
 */
export type Meter = { value: number; label: string; detail?: string; tone?: "default" | "warning" | "danger"; busy?: boolean };

export type Node =
	| { type: "stack"; direction?: "row" | "column"; gap?: number; children: Node[] }
	/**
	 * The root of a floating plugin's `floating` surface (capability `ui.floating`). ToolBelt draws
	 * the window around it: the frame, the title bar with the plugin's icon and name, `subtitle`,
	 * `actions` as icon buttons, and the minimize button. `mode: "bar"` draws an ask bar: its
	 * `composer` child becomes the bar's input, `suggestions` show above it while it's focused and
	 * empty, and other children show above the input. `mode: "panel"` draws the title bar and the
	 * children below it. Switching mode animates; the size the person gives the panel is kept.
	 * `busy` spins the sidebar item while the window is minimized, and when it ends while minimized
	 * the item shows a dot until the window opens. `meter` (capability `ui.floating-meter`; older
	 * hosts refuse it) draws a small ring before the actions, in both modes.
	 */
	| {
			type: "floating";
			mode: "bar" | "panel";
			subtitle?: string;
			actions?: Action[];
			busy?: boolean;
			meter?: Meter;
			suggestions?: Suggestion[];
			children: Node[];
	  }
	| {
			type: "page";
			/**
			 * Optional search box. The SDK handles its `search` events and fills `query` from the
			 * instance's view, so every person's screen shows the same text.
			 */
			search?: { placeholder: string; query?: string };
			/** Buttons in the page toolbar. */
			actions?: Action[];
			/**
			 * Segmented choices beside the search box; changes arrive as `field` events. When the
			 * filters are arranged (`Filter.group`), they follow the filters, after a divider.
			 */
			controls?: Extract<Node, { type: "segmented" | "choice" }>[];
			/** Muted text in the toolbar ("12 processes"); a typed value with `ui.typed-values` (a total). */
			summary?: TextValue;
			/** Multi-select filters, after the search box. */
			filters?: Filter[];
			/** Words to mark on the page (search hits), case-insensitive. */
			highlight?: string[];
			children: Node[];
			/** A modal over the page, while present. */
			dialog?: Dialog;
			/**
			 * Capability `ui.rich-tag-picker`: value catalogs, by id, that `tags` fields anywhere on
			 * the page (row panes and the dialog included) use through `TagKey.catalog`.
			 */
			tagCatalogs?: Record<string, TagCatalog>;
			/** Declared mode: the page's facts, one value for each fact its surface declares. */
			facts?: Facts;
			/**
			 * Capability `ui.page-sidebar`: a column of items at the page's left, one of them
			 * selected; the page's other children show the selected item. See `PageSidebar`.
			 */
			sidebar?: PageSidebar;
	  }
	| {
			type: "table";
			id: string;
			columns: Column[];
			rows: Row[];
			actions?: Action[];
			/**
			 * Rows get checkboxes, and these actions apply to the checked ones: the event's payload
			 * is `{ rowIds }`. Which rows are checked is Toolbelt's business until then.
			 */
			bulkActions?: Action[];
			/** Shown when there are no rows. */
			empty?: { title: string; description?: string; icon?: string };
			/** The column it's sorted by (see `Column.sortable`). */
			sort?: { key: string; desc: boolean };
			/**
			 * Capability `ui.section-focus`: the sections the person focuses on. The SDK fills it
			 * from the view for tables declared in `views.focus` (`[]`: none, and the host offers
			 * to focus); `lastFocus` is what the host's picker starts from.
			 */
			focus?: string[];
			lastFocus?: string[];
			/**
			 * When the columns' minimum widths don't fit: `"hide"` (default) drops columns by
			 * priority; `"scroll"` keeps them all and scrolls sideways.
			 */
			overflow?: "hide" | "scroll";
			/**
			 * Bump it when the columns change meaning, to forget the widths and order people
			 * chose for this table (default 0).
			 */
			layoutVersion?: number;
			/** Top-level groups in order, shown even when empty, with optional sub-sections (see `Section`). */
			sections?: Section[];
			/**
			 * Capability `ui.group-add`: a button on every group header (a declared section at any
			 * depth, or a group of rows' `group`) that adds a row to that group. Pressing it sends
			 * this action with `{ table, groups }`: the group keys from the outermost header down to
			 * the one pressed (a section's id, a group's `id ?? label`). The plugin opens its new-row
			 * dialog with the values those groups stand for. `Section.add: false` or a group's
			 * `add: false` leaves the button off that group and the groups inside it.
			 */
			groupAdd?: Action;
			/**
			 * Capability `ui.cell-tag-open`: pills in the rows' cells (`Cell.tags`) that have a
			 * `value` are links. Pressing one sends this action with `{ table, rowId, tag }`: its
			 * row (selected first, so Back returns to it) and its `value`. For pills that name another row, which
			 * the plugin then shows (`ctx.navigate`). Pointer only: give the keyboard a row action.
			 */
			tagOpen?: Action;
			/**
			 * People can drag rows within and between sections (capability `ui.row-reorder`).
			 * A drop sends `reorder` with `{ table, rowId, section, before }`; Toolbelt keeps the
			 * order it shows until the plugin sends the next tree. `section` is the sub-section's
			 * id for a drop into a sub-section, and `before` the next row in it (null: its end).
			 */
			reorder?: boolean;
			/**
			 * Capability `ui.row-tree`: with `reorder`, rows at any depth can be dragged, and a drop
			 * onto a row (its middle) sends `reorder` with `onto`: that row's id (for a context row,
			 * the row it stands for) and its section. This names that drop ("Make it a subtask").
			 */
			reorderOnto?: string;
			/**
			 * Capability `ui.context-select`: context rows (`Row.context`) are selected like other
			 * rows instead of handing the selection to the row they stand for. A context row then
			 * shows its own `actions`, `targets` and `pane` (send that row's), and its events
			 * (actions, pane events, `select`) carry `rowId`: the row it stands for, so it acts as
			 * that row. While either is selected, the row and its other context rows are softly
			 * highlighted.
			 */
			contextSelect?: boolean;
			/**
			 * Capability `ui.pane-buttons`: accepted for compatibility. Since ToolBelt 0.18.0 every
			 * details drawer shows its row's actions in the dock (docs/plugins.md, "The drawer's
			 * dock"), so it no longer changes the layout.
			 */
			paneButtons?: boolean;
			/**
			 * Send `select` with `{ table, rowId }` (null when cleared) once the person's selection
			 * has rested on a row for a moment (capability `ui.row-select`).
			 */
			selectEvents?: boolean;
			/**
			 * The id of the row action ↵ runs (capability `ui.row-pane`), instead of the first
			 * inline one. With the action's `focus`, ↵ goes into the drawer.
			 */
			enter?: string;
			/**
			 * `"document"`: no lines between rows and no tinted section headers; the table sits on
			 * one background like a page of notes, and hovered and selected rows are rounded.
			 * Column headers, grouping, expanding and the details drawer work as usual. Default
			 * `"grid"`. Older hosts ignore it.
			 */
			appearance?: "grid" | "document";
	  }
	| {
			type: "list";
			id: string;
			/**
			 * `metaAt` shows a moment (epoch ms) relative to now instead of `meta`. `dot` and the
			 * `unread` dot sit before the title, after the icon, the unread one nearest the title
			 * (as `Row.dot` and the unread dot in tables). `titleStyle` draws the title in a
			 * color, bold or italic (older hosts ignore it). `current` marks the item standing for
			 * what's shown (the drawer's own row among its relations, say): it's `aria-current`, and
			 * in a drawer section, whose items sit on a timeline's rail, its dot is filled (older
			 * hosts ignore it). `number` is a muted label before everything else on the title line,
			 * such as an item's place in a sequence ("3."). `planned` draws an item that isn't there
			 * yet (the next of a series): dashed, its title muted and italic, its meta on a second
			 * line, a hollow dot and dashed line in a drawer section, and its actions as labeled
			 * buttons that always show, on the right (older
			 * hosts ignore both). `railDot` (capability `ui.list-rail-dot`) draws the item's dot on a
			 * drawer section's rail as that `Segment` instead of the plain gray one; `current` and
			 * `planned` items keep their own dots. Outside a drawer section there's no rail, so
			 * nothing shows. Older hosts ignore it. `subtitle` is in the body font; `subtitleMono`
			 * sets it in monospace, for a path, an id or a command (ToolBelt 0.49.0 and older draw
			 * every subtitle without tags in monospace).
			 */
			items: { id: string; title: string; titleStyle?: TextStyle; /** Text or a typed value (`ui.typed-values`). */ subtitle?: TextValue; subtitleMono?: boolean; icon?: string; dot?: Dot; /** Text or a typed value (`ui.typed-values`). */ meta?: TextValue; metaAt?: number; actions?: Action[]; unread?: boolean; prefix?: Tag; suffix?: Tag; tags?: Tag[]; current?: boolean; number?: string; planned?: boolean; railDot?: Segment }[];
			empty?: { title: string; description?: string; icon?: string };
			/**
			 * Capability `ui.list-open`: clicking an item (or ↵ on it) sends this action with
			 * `{ list, item }` (the item's id) instead of only selecting it: a link to what the item
			 * names. Its own `actions` keep their buttons and keys. With it, items also take
			 * `prefix` (a pill before the title) and `tags` (pills on the second line, before the
			 * subtitle), drawn as in tables. Capability `ui.cell-suffix` adds `suffix`, a pill right
			 * after the title, on its line, with or without `open`.
			 */
			open?: Action;
			/**
			 * Declared mode (capability `agent.lists`): its items are items of this declared list of
			 * the row whose drawer it is in (`TableDeclaration.lists`), each offering the actions
			 * declared `on: "items:<list>"`. `group` heads its items where one list is drawn in
			 * several sections (a relation's name): agents read an item as "<group> → <title>".
			 */
			of?: string;
			group?: string;
			/**
			 * `appearance: "subject"` (capability `ui.list-subject`): what a dialog is about (the task
			 * it deletes), drawn to stand out: each item on a soft panel, its title large and
			 * wrapping rather than cut short, its `prefix` pill larger, its `meta` at the top right.
			 * Older hosts draw an ordinary list.
			 */
			appearance?: "subject";
			/**
			 * Capability `ui.list-inset`: items without an `icon` keep its space empty, so their text
			 * starts where an icon's would end: the list reads as indented under its heading.
			 * Older hosts ignore it.
			 */
			inset?: boolean;
	  }
	/** `at` shows a moment (epoch ms) relative to now instead of `value`. */
	/** Figures in tiles. An empty `label` draws no label line, for a figure its card's title already names. */
	| { type: "stats"; items: { label: string; /** Text or a typed value (`ui.typed-values`). */ value: TextValue; at?: number; hint?: string; tone?: Tone }[] }
	/**
	 * `appearance: "inline"` (capability `ui.row-pane`): a dense property sheet for a details
	 * drawer. Labels sit in a narrow column, controls look like text until hovered or focused,
	 * and each field commits on its own. A field with an empty label spans the width; a Markdown
	 * `textarea` shows the formatted text and turns into an editor on click or ↵.
	 */
	/**
	 * `appearance: "row"` (capability `ui.form-row`): in a dialog, the fields sit side by side on
	 * one line, each after its label, instead of one per row: a few short fields that belong
	 * together (a name, a verb, an icon). Text-like fields share the room left; the others keep
	 * their own width, and the line wraps where it must. A field's `description` is its label's
	 * tooltip. On a phone, and outside a dialog, the form is drawn as usual. Hosts without the
	 * capability refuse it: the SDK sends them the form without it.
	 */
	| { type: "form"; id: string; title?: string; description?: string; fields: Field[]; appearance?: "inline" | "row" }
	| { type: "empty"; title: string; description?: string; icon?: string }
	| { type: "text"; /** Text or a typed value (`ui.typed-values`). */ text: TextValue; tone?: Tone; mono?: boolean }
	/** A titled box. Its actions arrive with `{ rowId: id }`. */
	| {
			type: "card";
			id?: string;
			title?: string;
			/**
			 * Capability `ui.card-icon`: a Lucide icon before the title, wherever the card draws one
			 * (a box, a dialog's section, a drawer's section), in the card's `tone` when it has one,
			 * else muted. It says what kind of thing the card holds (a type of term, a kind of
			 * account); the title still names it, and a card without a title draws no icon. Older
			 * hosts ignore it.
			 */
			icon?: string;
			/**
			 * Capability `ui.card-color`: the card's title starts with a color dot that is a `color`
			 * field of a form in the same dialog, named by its form and
			 * field ids: pressing the dot opens the swatches, and a pick is that field's `field`
			 * event. The form no longer draws that field itself; it stays a field of the form, so
			 * agents read and set it as before. For a card that shows the thing a form edits (its
			 * icon and name), so its color is changed where it shows. A card without a title, a
			 * `collapsible` one, one outside a dialog or one naming no such field draws no dot, and
			 * the form draws the field. Older hosts ignore it, and the form draws the
			 * swatches.
			 */
			color?: { form: string; field: string };
			description?: string;
			tone?: Tone;
			actions?: Action[];
			children: Node[];
			/**
			 * Capability `ui.collapsible-cards`: the header (title, description and a chevron)
			 * opens and closes the card's children; its actions stay buttons of their own. Needs
			 * `id` and `title`. Whether it's open is the person's, kept by ToolBelt per card `id`
			 * across renders. Older hosts ignore it and show the card open.
			 */
			collapsible?: boolean;
			/**
			 * Capability `ui.card-boxed`: in a dialog, stays a box (a frame around its children, its
			 * title inside it, tinted in its `tone`) instead of becoming one of the dialog's
			 * sections. For what belongs together and should read as one thing, such as the tasks a
			 * question asks about. Elsewhere a card is a box anyway. Older hosts draw a dialog's card
			 * as a box.
			 */
			boxed?: boolean;
			/**
			 * With `collapsible`: whether the card starts open (default closed). Afterwards, a render
			 * whose `open` is a boolean different from the previous render's (`undefined` counts as
			 * different) opens or closes the card, such as `true` after a failed check pointing to
			 * the card; otherwise the person's choice stands. Dropping `open` changes nothing.
			 */
			open?: boolean;
			/**
			 * Capability `ui.card-segments`: a small bar in the header, between the title and the
			 * description, one `Segment` per thing the card holds, in their order (a subtask each:
			 * settled ones green, the rest gray or hollow). Past ten segments, neighbors that look
			 * the same merge into one stretch as wide as their share, and the bar keeps its width.
			 * It's decoration: say what it shows in `description`. Older hosts ignore it.
			 */
			segments?: Segment[];
			/** With capability `ui.card-segments`: the description's color (a warning, all done). */
			descriptionTone?: Tone;
			/**
			 * Capability `ui.card-description-at`: a time (epoch ms) ToolBelt writes after
			 * `description`, as a `history` node writes its times: how long ago within six hours,
			 * otherwise the time of day, after "yesterday" or the date when it isn't today
			 * ("Last updated" → "Last updated 3h ago", "Last updated yesterday 14:05"). It stays
			 * current as time passes. Older hosts ignore it, so say the time in `description` there.
			 */
			descriptionAt?: number;
			/**
			 * Capability `ui.card-pinned`: nodes under the header that show whether a `collapsible`
			 * card is open or closed (a composer, so the person can write without opening the card);
			 * `children` follow them and open and close as usual. Without `collapsible`, they're
			 * simply the first children. Older hosts ignore them: put them in `children` there.
			 */
			pinned?: Node[];
	  }
	/** Label / value pairs. */
	| { type: "details"; items: { label: string; /** Text or a typed value (`ui.typed-values`). */ value: TextValue; mono?: boolean; tone?: Tone }[] }
	/** Output of a command: monospace, scrolls; `follow` keeps the newest line in view. */
	| { type: "log"; id: string; lines: LogLine[]; follow?: boolean; empty?: string }
	/**
	 * A terminal's screen and scrollback, drawn by a terminal emulator: colors and styles from
	 * ANSI escape codes, long lines wrapped to the width (and re-wrapped when it changes). Send
	 * logical lines, not ones already wrapped. Fills the space it gets; ⌘+ / ⌘- zoom its text.
	 */
	| { type: "terminal"; id: string; lines: string[]; follow?: boolean; empty?: string }
	/**
	 * A chat between a person and an agent. Each question's work (tool calls, thoughts, what the
	 * agent said between them) folds under "Worked for 12s" above its answer; it stays open while
	 * the agent works. `working` (capability `ui.conversation-steps`) says the last question is
	 * still being worked on; without it the host guesses from the last step.
	 * `more`: earlier messages the plugin left out; the host draws it as a button above the first
	 * message, and the list keeps its place when they arrive.
	 */
	| { type: "conversation"; id: string; messages: Message[]; empty?: string; more?: Action; working?: boolean }
	/**
	 * Dated Markdown notes in the order given, with a rail down the side (capability
	 * `ui.timeline`). ↑/↓ move between entries and an action's `key` runs it on the focused
	 * entry; ↵ runs the entry's first action. Actions arrive with `{ timeline: id, entryId }`.
	 * `selected` marks an entry (the one being edited) and scrolls it into view.
	 */
	| {
			type: "timeline";
			id: string;
			entries: TimelineEntry[];
			actions?: Action[];
			selected?: string;
			empty?: { title: string; description?: string; icon?: string };
			/** Declared mode (capability `agent.lists`): its entries are the items of this declared list of the row whose drawer it is in. */
			of?: string;
			/**
			 * Edit an entry's text in place (capability `ui.composer`): this action (its key, its
			 * button, or a double-click) turns the entry into an editor; ⌘↵ or leaving it saves
			 * and sends the action with `{ timeline, entryId, text }`, Esc cancels.
			 */
			edit?: Action;
	  }
	/**
	 * A box to write something new: an update, a comment, a quick task (capability
	 * `ui.composer`). Sending runs `action` with `{ composer: id, text }` and empties the box;
	 * an unsent draft is kept while the window is open. Markdown on several lines, sent with ⌘↵;
	 * with `single`, one line sent with ↵. `key` focuses it from the rest of the surface.
	 * `lines` (capability `ui.composer-lines`), with `single`: a paste of several lines (a list
	 * copied from somewhere) is sent at once as one event, its `text` keeping the line breaks and
	 * each line's indent, with any draft around the caret joined in; trailing spaces and blank
	 * lines at either end are dropped. Typing still sends one line. Older hosts paste the lines
	 * run together into the box.
	 */
	| { type: "composer"; id: string; action: Action; placeholder?: string; single?: boolean; lines?: boolean; key?: string; voice?: ComposerVoice }
	/**
	 * Capability `ui.history`: a row's per-record history (docs/plugins.md, "The history element"),
	 * meant for a row's details (`pane`). The host fills it before the tree goes anywhere: a
	 * read-only timeline of the row's records, newest first, 20 at a time, each with when, who, the
	 * field and `from → to` (sensitive values masked); revertible records get a Revert
	 * button (a host action, not a plugin event). `row`: the row's id, as records name it; `empty`:
	 * what it says when the row has no records. Older hosts don't offer `ui.history`: check
	 * `ctx.capabilities.has("ui.history")` and leave the node out there.
	 */
	/**
	 * `created` (capability `ui.history-created`): when the row was made (epoch ms). Once the
	 * timeline reaches its oldest record (and no Who filter is on), it ends with a "Created" entry
	 * at that time, under its day like any record; a record that added the row itself (an `add`
	 * without a field) reads "Created" instead of adding a second entry. Older hosts ignore it.
	 */
	| { type: "history"; id?: string; row: string; title?: string; empty?: string; created?: number }
	/** One choice of a few, as a segmented control; changes arrive as `field` events. */
	| { type: "segmented"; id: string; value: string; label?: string; options: { value: string; label: string; icon?: string; tooltip?: string }[] }
	/**
	 * Capability `ui.choice-control`: one choice from a menu, as a toolbar button showing
	 * "<label> · <chosen>". Options with the same `section` are listed under it as a heading, in
	 * order of first appearance; `description` is a quieter second line. Changes arrive as `field`
	 * events, like `segmented`.
	 */
	| { type: "choice"; id: string; value: string; label: string; icon?: string; options: { value: string; label: string; description?: string; section?: string }[] }
	/** `value` from 0 to 1; without one, "working…". `at`: when it started (shows elapsed time). */
	| { type: "progress"; label?: string; value?: number; at?: number; tone?: Tone }
	/**
	 * Markdown (release notes, descriptions): headings, paragraphs, lists, quotes, code, emphasis,
	 * links (opened in the browser). Raw HTML is shown as text, never interpreted.
	 */
	| { type: "markdown"; text: string };

/**
 * Capability `ui.voice`: what a voice conversation on a composer is doing. The host draws it as the
 * voice strip in place of the text box, on every screen showing the composer.
 */
export type VoiceState = "listening" | "holding" | "thinking" | "speaking" | "waiting";
/**
 * Capability `ui.voice`: a composer the person can talk to. The host draws a microphone button
 * beside the box (and ⌘⇧ plus a floating window's shortcut letter starts it); tapping it opens the
 * microphone on that device and starts a voice session (`voice-start`). Audio streams as
 * `voice-audio` messages; the plugin decides what was said and answers with its own `voice-audio`.
 * Only one device holds a plugin's microphone at a time.
 */
export type ComposerVoice = {
  /** The microphone button's tooltip. Default "Talk". */
  label?: string;
  /** The conversation's state, while one is on. */
  state?: VoiceState;
  /** The strip's second line (default: one per state, such as "Talk to interrupt"). */
  hint?: string;
  /** The words heard so far in the person's turn, shown above the strip. */
  words?: string;
  /** A short note above the strip, such as "Not answered: “mm-hmm”", with an optional action. */
  note?: { text: string; action?: Action };
  /** The strip only, without a text box (say, recording a voice sample in settings). */
  only?: boolean;
};
/** Why a voice session stopped on the host's side: the person ended it, or its device went away. */
export type VoiceStopReason = "person" | "lost";
/**
 * Capability `ui.voice-standby`: whether ToolBelt listens for a plugin's call word now
 * (`listening`), or why not: the person hasn't allowed it yet (`asking`), said no or took it back
 * (`off`), or paused it; a conversation is on (`talking`), the Mac is on `battery` or `locked`,
 * another app uses a microphone (`in-use`), the lid is closed, there's no microphone or no sound
 * from it, macOS doesn't allow it (`not-allowed`), or it's `starting`.
 */
export type VoiceStandbyState = "listening" | "asking" | "off" | "paused" | "talking" | "starting" | "battery" | "locked" | "in-use" | "lid-closed" | "no-microphone" | "no-sound" | "not-allowed";

/**
 * The screen the person has open in ToolBelt's main window (capability `in-view`): the plugin and
 * its screen, by manifest id, with the names people read. Floating windows are never it: they sit
 * over it.
 */
export type InView = { plugin: string; name: string; screen: string; title: string };

export type HostMessage =
	| { type: "prepare"; requestId: string; reason: string }
	| { type: "shutdown" }
	/**
	 * `preferences`: the person's language and region preferences, for plugins whose manifest
	 * declares the `preferences` capability (docs/plugins.md, "Language & region").
	 */
	| { type: "hello"; protocol: number; capabilities?: string[]; plugin: { id: string }; host: { name: string; version: string }; preferences?: Preferences }
	/**
	 * Capability `preferences`, for plugins whose manifest declares it: the person's language and
	 * region preferences changed (Settings → Language & region, or the Mac's). The whole set.
	 */
	| { type: "preferences"; preferences: Preferences }
	/** An instance of a surface opens, starting with `view` (else the declared defaults). */
	| { type: "open"; surface: string; instance: string; view?: ViewState }
	| { type: "close"; surface: string; instance: string }
	/** The host sets an instance's view (an agent showing the person something, Restore). */
	| { type: "view"; surface: string; instance: string; view: ViewState }
	/**
	 * Capability `ui.lazy-panes`: the rows (table id → row ids) whose `lazyPane` drawers an
	 * instance should send as `pane`; every other `lazyPane` row leaves it out. Each message
	 * replaces the instance's previous one; an instance starts with none.
	 */
	| { type: "panes"; surface: string; instance: string; rows: Record<string, string[]> }
	/**
	 * Someone did something on an instance. `id` is unique per event: the plugin answers it with a
	 * `result`, and tags the toasts, clipboard text and navigation it sends while handling it.
	 * `agent` is the agent's client name, only when `origin` is `"agent"`. `expect` (capability
	 * `agent.field-expect`, agents' `field` events only): what the change was made from
	 * (`FieldExpect`); the plugin refuses it with a `result` carrying `conflict` when the field no
	 * longer holds that (the SDK checks it before `onEvent`).
	 */
	| { type: "event"; id: string; surface: string; instance: string; name: string; payload?: unknown; origin: Origin; agent?: string; expect?: FieldExpect }
	/**
	 * Describe what this agent event would do, without doing it (an action declared `preview`):
	 * the person is about to be asked. Answered by a plugin `preview` message with the same `id`.
	 * The plugin must not change anything while it describes.
	 */
	| { type: "preview"; id: string; surface: string; instance: string; name: string; payload?: unknown; origin: "agent"; agent: string }
	/**
	 * Put back one record of an action declared `revertible: true` (the person reverting it from their
	 * history). Answered by a `result` with the same `id`, like an event: handled when it was put
	 * back (with records for what changed), not handled with `error` when the plugin refuses
	 * (it changed again since), handled with `error` when it failed. Toasts and records sent while
	 * handling it carry its `id`.
	 */
	| { type: "revert"; id: string; record: RevertRecord; origin: "person" }
	/**
	 * The answer to the plugin's `secret` request (capability `secrets`): `value` for `get` (null
	 * when there's no such secret), `exists` for `has`, or why it failed.
	 */
	| { type: "secret"; requestId: string; ok: boolean; value?: string | null; exists?: boolean; error?: string }
	/**
	 * Capability `ui.voice`: the person tapped a composer's microphone on one device (`via`,
	 * `device`). Its audio follows as `voice-audio`, mono PCM16 at `rate` Hz, until `voice-stop` or
	 * the plugin's `voice-end`. With `ui.voice-standby`: `standby` marks a session that only listens
	 * for the call word (nothing plays on it), and `called` a conversation the plugin's `voice-call`
	 * opened. The standby session's audio goes on until the conversation's own begins.
	 */
	| { type: "voice-start"; session: string; surface: string; instance: string; composer: string; rate: number; via: "window" | "popover" | "remote"; device?: string; standby?: true; called?: true }
	/** Capability `ui.voice-standby`: whether ToolBelt listens for the plugin now, or why not. */
	| { type: "voice-standby-state"; state: VoiceStandbyState; /** While paused: until when (ms since the epoch); absent: until resumed. */ until?: number }
	/** Microphone audio: base64 of little-endian PCM16 samples at the session's rate. */
	| { type: "voice-audio"; session: string; pcm: string }
	/**
	 * A clip the plugin sent finished playing (`played`) or was cut short (`stopped`, by
	 * `voice-flush` or the session ending). Times are the host's clock (ms since the epoch).
	 */
	| { type: "voice-played"; session: string; clip: string; outcome: "played" | "stopped"; startedAt?: number; endedAt: number }
	/**
	 * The person muted the microphone (`on`) or unmuted it. No audio arrives while muted, and the
	 * session stays on: a plugin that ends quiet conversations shouldn't count the muted time.
	 */
	| { type: "voice-mute"; session: string; on: boolean }
	/** The session ended on the host's side; the microphone is closed. */
	| { type: "voice-stop"; session: string; reason: VoiceStopReason }
	/**
	 * Capability `in-view`, for plugins whose manifest declares it: the screen the person has open
	 * in the main window (`InView`), or null when it shows none of a plugin's screens (Settings,
	 * History, no window open). Sent once the plugin is ready and whenever it changes.
	 */
	| { type: "in-view"; view: InView | null }
	/**
	 * Capability `services`, to a provider: a call to one of its services. `id` is ToolBelt's own;
	 * `caller` is set by ToolBelt (never by the caller), and the provider keeps each caller's data
	 * apart by `caller.plugin`. Answered by a `service-result` with the same `id`.
	 */
	| { type: "service-call"; id: string; service: string; method: string; params?: unknown; caller: ServiceCaller }
	/**
	 * Capability `services`, to a caller: the answer to its `service-call` with this `id`, the
	 * provider's `data` or why it failed (`ServiceError`).
	 */
	| { type: "service-result"; id: string; ok: true; data?: unknown }
	| { type: "service-result"; id: string; ok: false; error: ServiceError }
	/**
	 * Capability `services`, to a plugin whose manifest uses `service`: whether it can call it now
	 * (`ServiceState`). Sent once the plugin is ready and whenever it changes.
	 */
	| { type: "service-state"; service: string; status: ServiceState }
	/**
	 * Capability `services`, to a provider: delete everything it keeps for `caller` (the person
	 * removed that plugin with its data, or stopped allowing it and chose to delete what it left).
	 * Answered by a `service-result` with the same `id`; ToolBelt asks again after a restart until
	 * it's answered.
	 */
	| { type: "service-forget"; id: string; service: string; caller: ServiceCaller }
	/**
	 * Capability `services.changes`, to a consumer allowed to use `service` from the provider that
	 * sent it: what changed in its data (`ServiceChange`), merged over `LIMITS.serviceChangeMs`. It
	 * carries ids, not data, and isn't an event; ToolBelt keeps none for a consumer not running.
	 */
	| { type: "service-change"; service: string } & ServiceChange
	/**
	 * Capability `ui.tag-search`, for plugins that have it: the person paused typing `query` in a
	 * picker over catalog `catalog` (one with `search`) on the person's instance of `surface`.
	 * Answered by a plugin `tag-search` with the same `id`, within `TAG_SEARCH_LIMITS.ms`. It changes
	 * nothing: never journaled, never an event.
	 */
	| { type: "tag-search"; id: string; surface: string; instance: string; catalog: string; query: string };

export type PluginMessage =
	/** `declarations`: its views, actions, forms and history (`Declarations`). */
	| { type: "hello"; protocol: number; sdk: string; capabilities: string[]; declarations: Declarations }
	| { type: "ready" }
	| { type: "prepared"; requestId: string; ready: boolean; reason?: string }
	| { type: "render"; surface: string; instance: string; tree: Node }
	/**
	 * An instance's view changed (a person's search, filter or sort): the host saves the person's.
	 * With `refused`, a change was refused and the instance keeps `view` (the reason says why).
	 */
	| { type: "view"; surface: string; instance: string; view: ViewState; refused?: string }
	/** The declarations changed (`ctx.declare()`, or after `start`), replacing the hello's. */
	| { type: "declarations"; declarations: Declarations }
	/**
	 * Declared mode: the vocabularies as they are now (every declared one; a missing name is
	 * empty). The SDK sends it after `start` and whenever they changed, before the render that
	 * shows the change. Hosts without `agent.declared-map` ignore it.
	 */
	| { type: "vocabularies"; vocabularies: Vocabularies }
	/**
	 * The answer to an event, once its handler settled. `handled` false: the plugin didn't act on it
	 * (`error` may say why, such as a refused view change). `handled` with `error`: handling failed.
	 * `data` (JSON, at most `LIMITS.resultBytes`): such as created ids. `records` (at most
	 * `RECORD_LIMITS.records`): what the change did, row by row (per-record history); hosts
	 * without it ignore them. `conflict` (not handled, capability `agent.field-expect`): the event's
	 * `expect` no longer held; `value` is the field's value now (JSON, at most `LIMITS.resultBytes`),
	 * absent when the field isn't shown anymore. `unchanged` (handled, capability `event.unchanged`):
	 * the request was understood and nothing changed, because it was so already (a relation the
	 * row has, a state it is in). It is no change: nothing is journaled and an agent is told so.
	 */
	| { type: "result"; id: string; handled: boolean; error?: string; data?: unknown; records?: RecordChange[]; conflict?: { value?: unknown }; unchanged?: boolean }
	/**
	 * The answer to a host `preview`: light Markdown prose (`text`, at most `PREVIEW_LIMITS.text`
	 * characters), a structured `summary` (`SUMMARY_LIMITS`) and `marks` (at most
	 * `PREVIEW_LIMITS.marks`), or `unavailable` with a reason, or none of them: no preview for this
	 * payload. Hosts without summaries ignore `summary` and show `text`.
	 */
	| { type: "preview"; id: string; text?: string; summary?: PreviewSummary; marks?: PreviewMark[]; unavailable?: string }
	| { type: "badge"; value: number | string | null }
	/**
	 * Everything the plugin has for the person right now (`Line`, capability `ui.lines`); each
	 * message replaces the ones before it, and an empty list clears them. The host keeps the lines
	 * that fit (`checkLines`) and drops the others.
	 */
	| { type: "lines"; lines: Line[] }
	/** `event`: the event being handled when it was sent (as on clipboard and navigate). */
	| { type: "toast"; text: string; tone?: "default" | "success" | "error"; action?: ToastAction; event?: string }
	/** Put text on the clipboard. */
	| { type: "clipboard"; text: string; event?: string }
	/**
	 * Show one of the plugin's screens in the main window, optionally selecting an item (a
	 * stable row/list item id). Honored only when tagged with an event (`event`) the host sent
	 * shortly before, on the screen that sent it, so it never steals focus. Needs the `navigate`
	 * capability.
	 */
	/** `plugin`: another installed plugin's screen (capability `navigate.plugins`); this plugin's when left out. */
	| { type: "navigate"; screen: string; select?: string; plugin?: string; event?: string }
	/**
	 * The person is done with row `row` (it went somewhere out of their way: watched, scheduled,
	 * settled). On the view that sent the event, a table where it's selected moves on: where its
	 * details show beside the table, the selection goes to the row that took its place; where they
	 * show in a sheet over the list (a phone), the sheet closes and nothing stays selected.
	 * Honored only when tagged with an event the host sent shortly before, and never for an
	 * agent's event. Needs the `move-on` capability.
	 */
	| { type: "moveOn"; row: string; event?: string }
	/**
	 * Read, write or delete one of the plugin's secrets in the Keychain (capability `secrets`,
	 * declared in the manifest). `value` only for `set`. Answered by a host `secret` message.
	 */
	| { type: "secret"; requestId: string; op: "get" | "has" | "set" | "delete"; name: string; value?: string }
	/**
	 * Capability `ui.voice`: play audio on the session's device. A `clip` (such as one sentence) is
	 * one or more chunks, base64 of mono little-endian PCM16 at `rate` Hz, played back to back;
	 * `last` on its final chunk, so the host can report it with `voice-played`.
	 */
	| { type: "voice-audio"; session: string; clip: string; pcm: string; rate: number; last?: boolean }
	/** Play quieter (someone is talking over it) or at full volume again. */
	| { type: "voice-duck"; session: string; on: boolean }
	/** Stop playing now and drop the audio not played yet. */
	| { type: "voice-flush"; session: string }
	/** End the conversation: the host closes the microphone and plays its closing tone. */
	| { type: "voice-end"; session: string }
	/**
	 * Capability `ui.voice-standby`: listen for the plugin's call word while no conversation is on
	 * (`on`), or stop. The person allows each plugin once. `composer` is the one a call talks to,
	 * `label` what it listens for, in the person's words. Answered by `voice-standby-state`, and by
	 * a `voice-start` with `standby` each time the microphone opens.
	 */
	| { type: "voice-standby"; on: true; surface: string; composer: string; label: string }
	| { type: "voice-standby"; on: false }
	/** The call word was heard in this standby session: open the conversation on the Mac. */
	| { type: "voice-call"; session: string }
	/**
	 * Capability `services`: call `method` of a service the manifest `uses` (params JSON within
	 * `LIMITS.serviceBytes`). `id` is the plugin's own, unique among its calls waiting; answered by
	 * a host `service-result` with it.
	 */
	| { type: "service-call"; id: string; service: string; method: string; params?: unknown }
	/** A provider's answer to a host `service-call` or `service-forget` with this `id`. */
	| { type: "service-result"; id: string; ok: true; data?: unknown }
	| { type: "service-result"; id: string; ok: false; error: ServiceError }
	/**
	 * Capability `services.changes`, from a provider of `service` (in its manifest's
	 * `services.provides`): its data changed, these `ids` (at most `LIMITS.serviceChangeIds`) or,
	 * without them, anything. `caller`: only that consumer hears it (its plugin id, and repository
	 * when given); otherwise every consumer allowed to use it from this provider. `call`: the id of
	 * the host `service-call` it was sent while answering (the SDK sets it), which marks it `yours`
	 * for that call's consumer. Never answered.
	 */
	| { type: "service-notify"; service: string; ids?: string[]; caller?: { plugin: string; repo?: string }; call?: string }
	/**
	 * The answer to a host `tag-search` (`TagSearchAnswer`, within `TAG_SEARCH_LIMITS`); no
	 * `values` (or none left) and no `note`: nothing to add.
	 */
	| { type: "tag-search"; id: string; values?: string[]; label?: string; note?: string };

/**
 * Events Toolbelt sends, by `name`. The renderer builds every payload with `payloadFor`
 * (src/shared/actions.ts), and the host checks each person's event against the tree their
 * screens show before the plugin hears it: an event the tree doesn't offer is dropped.
 */
export type EventPayloads = {
	/**
	 * An action: `name` is the action id, a split-button alternative's id (with the main action's
	 * payload), or a floating window's suggestion id. The payload depends on where it was offered:
	 *
	 * - page toolbar, floating title bar, suggestion: `{}`
	 * - table row (inline button, row menu, key, details drawer): `{ rowId }`, with `target` when the
	 *   person picked one of the row's `targets` for the action. In a `contextSelect` table a context
	 *   row's events carry the row it stands for.
	 * - bulk action: `{ rowIds }`, the checked rows
	 * - detail item: `{ rowId: actionRow ?? the row, target? }` (the item's `target`)
	 * - boxed card: `{ rowId: card id }` (`{}` for a card without an id)
	 * - dialog: `{ dialog }`
	 * - list item: `{ rowId: item id }`; the list's `open`: `{ list, item }`
	 * - page sidebar item's menu: `{ sidebar, item }`; the sidebar's `add`: `{ sidebar }`
	 * - timeline entry: `{ timeline, entryId }`; its `edit`: `{ timeline, entryId, text }`
	 * - composer: `{ composer, text }`
	 * - a `tags` field's `open`: `{ form, field, key, value }` (no `value` for a flag)
	 * - a `tags` field's `create`: `{ form, field, key }`, with `text` when the person typed some
	 * - toast button: surface `"toast"`, the button's own `payload`
	 *
	 * An action with `input` adds `text` (toolbar, rows, bulk, cards, list items, timeline entries).
	 * Inside a row's `pane`, every event also carries that row's id as `rowId`, replacing one it
	 * had (a section's button sends `{ rowId }`, a composer `{ composer, text, rowId }`).
	 */
	action: {
		rowId?: string;
		rowIds?: string[];
		dialog?: string;
		/** the `Target` the person picked, or the detail item's `target` */
		target?: string;
		/** A `timeline` entry's action: the timeline's id and the entry's. */
		timeline?: string;
		entryId?: string;
		/** A `composer`'s id; the text comes in `text`. */
		composer?: string;
		/** A list's `open`: the list's id and the item's. */
		list?: string;
		/** A page sidebar's item action (`{ sidebar, item }`) or its `add` (`{ sidebar }`). */
		sidebar?: string;
		item?: string;
		/** A `tags` field's `open`: the form, the field, and the pill's key and value; its `create`: the key. */
		form?: string;
		field?: string;
		key?: string;
		value?: string;
		/** What was written: a composer, a timeline entry edited in place, an action's `input`, a tag `create`'s search. */
		text?: string;
	};
	/** The person closed a dialog (Esc, close button, Cancel). */
	"dialog-close": { dialog: string };
	search: { query: string };
	/** A sortable column header was clicked: sort `table` by `key`; `key: null` makes it unsorted. */
	sort: { table: string; key: string | null; desc: boolean };
	/**
	 * A form field changed, or a page control (`segmented`, `choice`: `form` and `field` are the
	 * control's id, `value` the option picked). `value` has the field type's shape: text for
	 * `text`, `textarea`, `datetime`, `select` and `combobox`; a boolean for `switch`; a hue for
	 * `color`; minutes or null for `duration`; a `Recurrence`, a choice's `value` or null for `recurrence`; `TagValue[]`
	 * for `tags`; `OptionItem[]` (without `count`) for `options`; `EnvironmentEntry[]` for
	 * `environment`; `{ minor, currency }` or null for `money`; a number or null for `number`. `rowId`: the row whose `pane`
	 * holds the form. `secret`: a secret `text` field's name; its `value` is then whether the secret
	 * is stored now (true: saved, false: removed). `currency`: a `money` field's currency when its
	 * `value` is null (the amount is empty), such as one the person picked beside it; render the
	 * field with it as `currency` to keep it. ToolBelt 0.49.0 sends nothing for a currency picked
	 * beside an empty amount.
	 */
	field: { form: string; field: string; value: string | boolean | number | null | EnvironmentEntry[] | TagValue[] | OptionItem[] | Recurrence | Money; rowId?: string; secret?: string; currency?: string };
	/** A filter's checked options changed. */
	filter: { filter: string; values: string[] };
	/**
	 * The filters were arranged (`Filter.group`): every filter id in its new order, and the
	 * grouping ones in level order.
	 */
	"filter-arrange": { order: string[]; grouped: string[] };
	/**
	 * The person focuses on these sections of a table (`ui.section-focus`), or on none (`[]`:
	 * they left the focus). The SDK applies it for tables declared in `views.focus`.
	 */
	"section-focus": { table: string; sections: string[] };
	/**
	 * The person chose an item of a page sidebar (`ui.page-sidebar`). The SDK applies it for
	 * sidebars declared in `views.sidebar`.
	 */
	"sidebar-select": { sidebar: string; item: string };
	/** An item of a `reorder` page sidebar was dragged (or moved with ⌘↑/⌘↓) before `before`; null: to the end. */
	"sidebar-reorder": { sidebar: string; item: string; before: string | null };
	/** The selection rested on a row (`selectEvents` tables); null when cleared. */
	select: { table: string; rowId: string | null };
	/**
	 * A row was dragged (`reorder` tables) into `section`, before the row `before` (null: at the
	 * end, or anywhere in a `"fixed"` section). `section` is a sub-section's id for a drop into
	 * that sub-section, and `before` then a row in it. With `reorderOnto`, a drop onto a row
	 * carries `onto`: that row's id (for a context row, the row it stands for), with `before` null
	 * and the row's section. In a `contextSelect` table, a drop before a context row has `before`:
	 * the row it stands for, as its other events name it.
	 */
	reorder: { table: string; rowId: string; section: string; before: string | null; onto?: string };
};

/** What a screen is (`Manifest.screens`): one of the plugin's tabs, or a page of its settings. */
export type ScreenRole = "content" | "settings";
export const SCREEN_ROLES: readonly ScreenRole[] = ["content", "settings"];
export type ScreenDeclaration = { id: string; title: string; icon?: string; default?: boolean; shortcut?: string; /** ToolBelt reads a missing role as `content`; the SDK's packaging requires it. */ role?: ScreenRole };

/** Parse a manifest and check the parts Toolbelt relies on. Throws with a readable message. */
export function parseManifest(json: unknown): Manifest {
	const m = json as Partial<Manifest>;
	const need = (ok: unknown, what: string) => {
		if (!ok) throw new Error(`toolbelt.json: ${what}`);
	};
	need(m && typeof m === "object", "not an object");
	need(typeof m.id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(m.id), "`id` must be lowercase letters, digits and dashes");
	need(!["toolbelt","constructor"].includes(m.id!),"`id` is reserved by the host");
	need(typeof m.name === "string" && m.name.trim(), "`name` is required");
	need(typeof m.entry === "string" && m.entry, "`entry` is required");
	// Any protocol parses, so a ToolBelt update doesn't lose the plugins installed for the previous
	// one: they stay listed as needing an update. Installing, packing or starting one checks it
	// (requireProtocol).
	need(Number.isSafeInteger(m.protocol) && m.protocol! >= 1, "`protocol` must be a whole number");
	if (m.floating !== undefined) {
		need(!!m.floating && typeof m.floating === "object" && !Array.isArray(m.floating), "`floating` must be an object");
		const shortcut = (m.floating as { shortcut?: unknown }).shortcut;
		if (shortcut !== undefined)
			need(typeof shortcut === "string" && /^[a-z]$/.test(shortcut) && !RESERVED_SHORTCUTS.includes(shortcut), `\`floating.shortcut\` must be one lowercase letter ToolBelt doesn't use itself (not ${RESERVED_SHORTCUTS.join(", ")})`);
	}
	need(Array.isArray(m.screens) && (m.screens.length > 0 || m.floating !== undefined), "at least one screen is required (floating plugins may have none)");
	const shortcuts = new Set<string>();
    for (const s of m.screens!) {
        need(typeof s.id === "string" && typeof s.title === "string", "each screen needs `id` and `title`");
        if (s.role !== undefined) need(SCREEN_ROLES.includes(s.role), `screen "${s.id}": \`role\` must be content or settings`);
        if (s.role === "settings") need(!s.default && s.shortcut === undefined, `screen "${s.id}": a settings screen can't be the default or have a shortcut`);
        if (s.shortcut !== undefined) {
            need(typeof s.shortcut === "string" && /^[a-z]$/.test(s.shortcut), "screen shortcut must be one lowercase letter");
            need(!shortcuts.has(s.shortcut), "screen shortcuts must be unique");
            shortcuts.add(s.shortcut);
        }
    }
	if (m.tabs !== undefined) need(m.tabs === "header" || m.tabs === "sidebar", "`tabs` must be header or sidebar");
	const services = servicesProblem(m.services);
	need(services === null, services!);
	if (m.protocol === PROTOCOL_VERSION || m.agent !== undefined)
		need(
			!!m.agent && typeof m.agent === "object" && ["none", "read", "act"].includes((m.agent as { access?: unknown }).access as string),
			"`agent.access` is required: none, read or act",
		);
	return {
		...m,
		icon: typeof m.icon === "string" ? m.icon : "box",
		version: typeof m.version === "string" ? m.version : "0.0.0",
	} as Manifest;
}

/**
 * ⌘ letters ToolBelt or macOS keeps for itself, so a floating plugin can't take them: editing (A, C,
 * V, X, Z), the sidebar (B), find (F), hide (H), minimize (M), the app menu's O, quit (Q) and close (W).
 */
export const RESERVED_SHORTCUTS = ["a", "b", "c", "f", "h", "m", "o", "q", "v", "w", "x", "z"];

/** A screen's role, with a missing one read as `content`. */
export const screenRole = (s: Pick<ScreenDeclaration, "role">): ScreenRole => s.role ?? "content";
/** The plugin's tabs in the window, in manifest order. */
export const contentScreens = <S extends Pick<ScreenDeclaration, "role">>(m: { screens: S[] }): S[] => m.screens.filter((s) => screenRole(s) === "content");
/** The pages of its settings, shown in ToolBelt's Settings, in manifest order. */
export const settingsScreens = <S extends Pick<ScreenDeclaration, "role">>(m: { screens: S[] }): S[] => m.screens.filter((s) => screenRole(s) === "settings");
/** A plugin with a place in the sidebar's tools (and the popover's row): it has a content screen. */
export const inToolsList = (m: Pick<Manifest, "screens">) => m.screens.some((s) => screenRole(s) === "content");
/** A floating plugin without content screens: it lives in its floating window (and its settings, if any). */
export const floatingOnly = (m: Pick<Manifest, "screens" | "floating">) => !!m.floating && !inToolsList(m);

/** Refuses a plugin built for another plugin protocol than this ToolBelt speaks. */
export function requireProtocol(m: Pick<Manifest, "protocol">) {
	if (m.protocol !== PROTOCOL_VERSION)
		throw new Error(`Plugin needs an update: it was built for plugin protocol ${m.protocol}, and this ToolBelt speaks protocol ${PROTOCOL_VERSION}`);
}

/** The content screen that opens first; undefined for a plugin without content screens. */
export const defaultScreen = (m: Pick<Manifest, "screens">): string => {
	const content = contentScreens(m);
	return (content.find((s) => s.default) ?? content[0])?.id as string;
};

/** Split a JSON-lines stream into messages; keeps the unfinished tail. */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
	const parts = buffer.split("\n");
	const rest = parts.pop() ?? "";
	return { lines: parts.map((l) => l.trim()).filter(Boolean), rest };
}
