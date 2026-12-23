// The agent interface's MCP tools as clients see them (docs/agent-interface.md, "MCP surface"): names,
// descriptions, input schemas, annotations, the server instructions and the screen template. The
// app's core attaches what each tool does (src/bun/agent/core.ts); the stdio shim (`toolbelt mcp`)
// answers a client's handshake and tools/list with the same definitions while ToolBelt can't be
// reached, so a client started before ToolBelt still has its tools once ToolBelt comes up.

import { BATCH_STEPS } from "./agents";

/** JSON Schema, as MCP tools declare their input. */
export type Schema = Record<string, unknown>;

export type AgentTool = {
	name: string;
	title: string;
	description: string;
	/** `read` changes nothing; `view` changes only what the person's screens show; `act` runs plugin events. */
	risk: "read" | "view" | "act";
	/** MCP tool annotations, when they aren't a read's. */
	annotations?: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
	params: Schema;
	/** The operation writes its own audit entry (acting: one entry with what was asked and how it was allowed). */
	audits?: boolean;
	/** `false` keeps the tool out of `tools/list`: it still runs for the `toolbelt` commands that call it. */
	listed?: boolean;
};

/** Legacy MCP revisions, negotiated by `initialize`. */
export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/** Modern MCP revisions, named in every request's `_meta`. */
export const MODERN_VERSIONS = ["2026-07-28"];

/** Whose changes `read_history` reads. */
export const HISTORY_BY = ["anyone", "me", "person", "agents"] as const;

/** Rows a bulk action may name, at most. */
export const BULK_ROWS = 200;

/** The server's capabilities, in both eras: the tool list never changes; screens are resources. */
export const MCP_CAPABILITIES = { tools: { listChanged: false }, resources: { subscribe: true, listChanged: true } };

/** The tool changes go through, as a map's rules name it. */
export const CHANGE_TOOLS = "change";

/**
 * What every agent is told at the handshake. The server adds the plugins the agent may use
 * (`read_map`'s list) after it; the shim answering for an unreachable ToolBelt sends this alone.
 */
export const MCP_INSTRUCTIONS =
	"ToolBelt is a Mac app whose plugins show the person's tasks, software updates, processes and more as screens. You read those screens and, in plugins where the person allows it, change things on them. " +
	"Knowing a plugin: the plugins you can use are listed below. What the person asks for goes in the plugin that fits it closest, as that plugin keeps such things (its map says how; a shopping list in a task plugin is a task): make it there in your first call, and say where it is once it's made. read_map with a plugin gives its map: its screens and filters, each action and which rows offer it, the dialogs actions open with their fields, a row's fields, and how the plugin says to work in it, when it does: follow that. Read a plugin's map once, before your first change in it, and keep it. A map you already have needs no read_map, and no screen is read to learn what it offers. " +
	"Reading: read_screen reads a screen's rows, one line per row; narrow it with view (a search, filters) instead of reading everything, and pass row to read one row with its details and notes. search_screens finds rows across every screen, by their words and by each screen's own search. A read's filter counts answer \"how many\" questions. toolbelt_status says what needs the person now; read_history what changed, when and who changed it. show_screen puts a screen or a row in front of the person when they ask to see it. " +
	"Changing (where you can act): change makes one change as the map names it: an action by its label, with row for a row's action, values for the dialog it opens (filled and submitted in the same call) or text if it takes text; or row and values, without action, to set a row's fields. Rows go by id or by words from their title, also as the value of a relation: no id needs looking up. Set every field a dialog takes in the call that creates the row, rather than editing it afterwards. Several changes in one plugin go as steps in one call: the person allows or declines them all at once, and they run in order. " +
	"Changes ask the person on their ToolBelt screens and wait for the answer: make only the changes the person asked for, each once. If the person declines, say so and don't try again. When a call is refused, its message says what to pass instead: correct the call rather than repeating it. " +
	"Where your access is read-only, say what the person can do in ToolBelt rather than claiming to have done it. " +
	"Thinking ahead for the person: decide before your first call whether you can do it. Ask first only when it can't be done at all without something they didn't say, or when it would also delete, move or change rows they didn't name (the rows under it, a series' later ones) and their words don't say whether: when they haven't said what to make (only \"add a task\"), ask what it is; when a move has no amount or a wait has no who (how far to move a date, who something waits on), ask for that; for rows it would also reach, ask one short question naming the choices. When their words say (\"only this one\", \"and everything under it\"), do it at once. A refusal that says a question has no default means the same: ask, don't pick. Then the question is the last thing you write: stop there, even after a read, and don't guess. Everything else is made now, in the plugin that keeps it: a list, a reminder, a note or an idea needs only its name, and a missing date, time or label is no reason to ask. After a change, hold the map's labels and relations against their words. If their words name another thing that may be a row of its own (an event, a project, a launch), end with one short question offering to put the new row under it or to make it need it, naming that thing in their words (\"put it under the kitchen renovation task?\"). If they said why something ended, end with one short question offering the label value that records it, naming the label and the value. When their words point to nothing more, end with what changed: no offer, and never fields in general (\"a due date or a label?\"). The one exception is a plugin whose map says what to ask after a change (\"How to work in\" it): then end with that question, short, naming what it says to ask for. Offer once; if they say no, drop it.";

/**
 * A screen read with paging and a view (RFC 6570 form-style query): read_screen's parameters.
 * View controls named by the screen go as `filter.<id>=a,b`, `sort.<table>=-key`,
 * `control.<id>=value` and `sidebar.<id>=item`; `view=person` reads the person's view.
 */
export const SCREEN_TEMPLATE = "toolbelt://screens/{plugin}/{screen}{?table,parent,offset,max_rows,details,view,search}";

/** resources/templates/list's answer. */
export const MCP_RESOURCE_TEMPLATES = [
	{
		uriTemplate: SCREEN_TEMPLATE,
		name: "screen",
		title: "A ToolBelt screen, paged",
		description: "One screen as text, with read_screen's paging and view: table and offset for the next page of a long table, parent to page one row's child rows, max_rows, details=true for rows' inspector details; search, filter.<id>=a,b, sort.<table>=-key, control.<id>=value and sidebar.<id>=item for your own view of it, or view=person for the person's.",
		mimeType: "text/markdown",
	},
];

/** A form field's value as agents pass it. */
const FIELD_VALUE = { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" }, { type: "array" }, { type: "object" }] };
/** fill_form's `old_values`: what the fields it changes held when the agent read them. */
const OLD_VALUES = {
	type: "object",
	minProperties: 1,
	additionalProperties: FIELD_VALUE,
	description: 'Each field or tag you change, named as in values → its value as you read it (null for none): {"Assignee": null}. Needed for a row\'s tags. If one no longer holds it, nothing is changed: someone changed it since you read it.',
};

/** The `view` parameter of read_screen and show_screen. */
const VIEW_PARAM = {
	description:
		'Your own search, filters and sort for this read: {"search": "words", "filters": {"<filter>": ["<option>", …]}, "sort": {"<table>": "<column>" or "-<column>"}, "controls": {"<control>": "<value>"}, "sidebar": {"<sidebar>": "<item>"}}. Filters, options, columns and a sidebar\'s items go by the labels or ids a read shows, in any case; sidebar picks the item the screen shows. Parts left out keep the screen\'s defaults; an empty filter list means all its options, hidden ones included. "person" reads what the person\'s screens show now.',
	anyOf: [
		{ type: "string", enum: ["person"] },
		{
			type: "object",
			properties: {
				search: { type: "string" },
				filters: { type: "object", additionalProperties: { type: "array", items: { type: "string" } } },
				sort: { type: "object", additionalProperties: { type: ["string", "null"] } },
				controls: { type: "object", additionalProperties: { type: "string" } },
				sidebar: { type: "object", additionalProperties: { type: "string" } },
			},
			additionalProperties: false,
		},
	],
};

const str = (description: string) => ({ type: "string", description });
const int = (description: string) => ({ type: "integer", minimum: 0, description });
const format = { type: "string", enum: ["text", "json"], description: "text (default), or json for the same as structured data." };

/** The tools, in the order tools/list gives them. */
export const AGENT_TOOLS: AgentTool[] = [
	{
		name: "toolbelt_status",
		title: "ToolBelt status",
		description:
			"What needs the person now: the lines each plugin gives (late, soon, waiting), with the row to read or act on, and each plugin's state, badge and any update. A badge is a plugin's attention signal, not a count of its rows: read the screen for counts.",
		risk: "read",
		params: { type: "object", properties: { format }, additionalProperties: false },
	},
	{
		name: "read_map",
		title: "Read a plugin's map",
		description:
			"What a plugin's screens let you do, read once: its screens and filters, each action and which rows offer it, the dialogs actions open and their fields, and a row's fields with the values they take. Without a plugin it lists the plugins you can use and what each is for. The person's own words (their labels and the like) end the map as its Vocabulary, which changes as they edit them: part \"vocabulary\" reads that alone.",
		risk: "read",
		params: { type: "object", properties: { plugin: str("Plugin id. Omit to list the plugins."), part: { type: "string", enum: ["vocabulary"], description: "With plugin: \"vocabulary\" returns only the map's Vocabulary section (the person's own words), for a map you already have." }, format }, additionalProperties: false },
	},
	{
		name: "list_screens",
		listed: false,
		title: "List screens",
		description:
			"Every screen you can read, as plugin and screen ids, with its search, filters and controls, and for plugins you can act in, what their actions do. read_screen shows the same filters with counts, so this is rarely needed.",
		risk: "read",
		params: { type: "object", properties: { plugin: str("Only this plugin's screens (plugin id)."), format }, additionalProperties: false },
	},
	{
		name: "read_screen",
		title: "Read a screen",
		description:
			"Read one screen: its filters with counts, and its tables as one line per row with each row's id. Narrow it with view (search, filters) instead of reading everything. Pass row to read just one row: its details, notes and history, and where you can act, the actions it offers now and what its fields hold. details: true gives every listed row's details, which is long: use it with a view that leaves few rows. It reads your own copy of the screen and never changes what the person sees. Long tables are paged.",
		risk: "read",
		params: {
			type: "object",
			properties: {
				plugin: str("Plugin id."),
				screen: str("Screen id; omit for the plugin's default screen."),
				format: { type: "string", enum: ["text", "json"], description: "text (default) is compact; json is the plugin's UI tree." },
				max_rows: int("Rows per table (default 50); 0 gives only the filters, counts and columns."),
				table: str("The table that offset pages."),
				offset: int("First row of table to return."),
				parent: str("A row id: page that row's child rows with offset."),
				row: str("Read only this row: its id, or words from its title."),
				details: { type: "boolean", description: "Include every listed row's details (default false). Long: narrow with a view first, or use row for one." },
				view: VIEW_PARAM,
				acting: { type: "boolean", description: "Read your acting copy instead: the one your changes act in, with any dialog you opened." },
			},
			required: ["plugin"],
			additionalProperties: false,
	},
	},
	{
		name: "search_screens",
		title: "Search all screens",
		description:
			"Find the lines that mention every word of a query, across all screens (tasks, updates, notes, settings) or one plugin's. Returns each hit with its plugin, screen and row id; read_screen with row gives the rest. With no exact hit it returns the closest lines. Each screen with a search also runs its own, which may find rows by meaning or by words the screen doesn't show: rows only it finds are listed apart. Rows a screen hides by default (such as archived ones) aren't searched: the result says which, and how to read them.",
		risk: "read",
		params: {
			type: "object",
			properties: { query: str("Words to look for (case-insensitive, all must appear on the line)."), plugin: str("Only this plugin."), format },
			required: ["query"],
			additionalProperties: false,
	},
	},
	{
		name: "show_screen",
		title: "Show the person a screen",
		description:
			"Show the person a screen on their ToolBelt screens (the Mac's window and paired devices) when they ask to see something, optionally with a view (search, filters, sort) and one row selected with its details open. The first time, their screens ask them to allow it, and the call waits for the answer. The result says which devices show it. If the row isn't on the screen with that view, nothing changes and the result says what view to pass.",
		risk: "view",
		params: {
			type: "object",
			properties: {
				plugin: str("Plugin id."),
				screen: str("Screen id; omit for the plugin's default screen."),
				view: { ...VIEW_PARAM, description: "The view to show (as read_screen's view). Omit to show the screen as the person left it." },
				row: str("A row to select, with its details open: its id as reads show it in {id: …}. It must be on the screen with the view shown."),
				open_window: { type: "boolean", description: "Open ToolBelt's window on the Mac if it's closed (only when the person agreed)." },
				format,
			},
			required: ["plugin"],
			additionalProperties: false,
	},
	},
	{
		name: "list_plugins",
		listed: false,
		title: "Installed plugins",
		description:
			"What's installed, enabled or not: each plugin's version, state, repository, release channel and any update. toolbelt_status is the one to start with.",
		risk: "read",
		params: { type: "object", properties: { format }, additionalProperties: false },
	},
	{
		name: "read_history",
		title: "Read a plugin's history",
		description:
			"What changed in a plugin's data, newest first: when, who (the person, you or another agent), which action or field, on which rows, and the values before and after. Filter by row, since (\"24h\", \"7d\", a date) and by (\"me\" for your own changes). \"What did you change today?\" is one call: by \"me\", since \"1d\". Only the person can revert a change, in ToolBelt.",
		risk: "read",
		params: {
			type: "object",
			properties: {
				plugin: str("Plugin id."),
				row: str("Only changes to this row (its id)."),
				since: str('Only changes since then: a span back ("90m", "24h", "7d") or a date ("2026-11-30", "2026-11-30T09:00").'),
				by: { type: "string", enum: [...HISTORY_BY], description: 'Whose changes: "me" (yours), "person", "agents" or "anyone" (default).' },
				limit: { type: "integer", minimum: 1, maximum: 100, description: "How many, newest first (default 20)." },
				format,
			},
			required: ["plugin"],
			additionalProperties: false,
	},
	},
	{
		name: "change",
		title: "Change something",
		description:
			"Make a change in a plugin you can act in, as its map (read_map) names it. Run an action: action, with row for a row's action (rows for several), values for the dialog it opens (filled and submitted in this call) or text if it takes text. Set a row's fields: row and values, without action. Make several changes at once: steps, each a change like these; the person allows or declines them together, they run in order, and one that fails stops the rest (a step can't use what an earlier one makes, such as a new row's id). Changes ask the person on their ToolBelt screens and the call waits for the answer. Change only what the person asked for. A refusal or no answer means nothing changed: say so, and don't retry a refusal. The result says what was done and how the row reads now.",
		risk: "act",
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
		audits: true,
		params: {
			type: "object",
			properties: {
				plugin: str("Plugin id."),
				screen: str("Screen id; omit for the plugin's default screen."),
				action: str("The action's label or id, as the map names it. Omit to set a row's fields with values."),
				row: str("The row: its id, or words from its title. Words that fit no title are refused with the rows the screen's own search finds for them."),
				rows: { type: "array", items: { type: "string" }, minItems: 1, maxItems: BULK_ROWS, description: "Several rows, each by its id or by words from its title: the action runs on each." },
				item: str("With action and row: the item of the row's list the action is for, by the person's words for it (or its id)."),
				values: { type: "object", minProperties: 1, additionalProperties: FIELD_VALUE, description: 'With action: the fields of the dialog it opens, {"<field>": value}. Without: the row\'s fields to set. A date as YYYY-MM-DD, an option by its label, true or false for a switch, a tag as {"<tag>": "<value>"} (null removes it).' },
				text: str("The text for an action that takes text."),
				old_values: { ...OLD_VALUES, description: 'Only when values change a row\'s tags (labels, relations): each tag you change → its value as the row\'s read shows it, null for none: {"Assignee": null}. Leave it out for other fields. If a tag no longer holds it, nothing is changed.' },
				table: str("The table, when row ids repeat across tables."),
				dialog: str("The open dialog the action is in, when it's offered in several places."),
				target: str("One of the action's targets, when it has them."),
				form: str("Without action: the form's id, when a row has several with the same fields."),
				view: { ...VIEW_PARAM, description: "Rarely needed: replace your acting copy's view first (as read_screen's view)." },
				steps: {
					type: "array",
					minItems: 1,
					maxItems: BATCH_STEPS,
					description: "Several changes in the order they run, in place of one: each with action, row, values and the rest, as above.",
					items: { type: "object", additionalProperties: true },
				},
				open_window: { type: "boolean", description: "Open ToolBelt's window on the Mac to ask for approval if no ToolBelt screen is open (only when the person agreed)." },
				format,
			},
			required: ["plugin"],
			additionalProperties: false,
		},
	},
	{
		name: "run_action",
		listed: false,
		title: "Run an action",
		description:
			"Run an action of a screen, as the person would press it: a row's action (pass row, or rows for several), or a toolbar or dialog button. Name the action by its label or id as read_screen lists it. An action whose label ends in …, or that read_screen lists with its dialog's fields, opens a dialog: pass values ({\"<field>\": value}, named as those fields) to fill the dialog and submit it in this call; without values the dialog opens in your acting copy, to fill with fill_form. Pass text to an action that takes text, such as adding a note. Changes ask the person on their ToolBelt screens first and the call waits for the answer; ones marked (asks) ask every time. Run only what the person asked for. A refusal or no answer means nothing changed: say so, and don't retry a refusal. The result says what was done and how the row reads now. Only in plugins you can act in.",
		risk: "act",
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
		audits: true,
		params: {
			type: "object",
			properties: {
				plugin: str("Plugin id."),
				screen: str("Screen id; omit for the plugin's default screen."),
				action: str("The action's label or id, as read_screen lists it."),
				row: str("The row it acts on: its id, or words from its title."),
				rows: { type: "array", items: { type: "string" }, minItems: 1, maxItems: BULK_ROWS, description: "Several rows (ids or title words): the action runs on each." },
				item: str("With row: the item of the row's list the action is for, by the person's words for it (or its id)."),
				values: { type: "object", minProperties: 1, additionalProperties: FIELD_VALUE, description: 'For an action that opens a dialog (its label ends in …): {"<field label or id>": value}, as fill_form takes them. The dialog is filled and submitted in this call.' },
				text: str("The text for an action that takes text."),
				table: str("The table, when row ids repeat across tables."),
				dialog: str("The open dialog the action is in, when it's offered in several places."),
				target: str("One of the action's targets, when it has them."),
				view: { ...VIEW_PARAM, description: "Rarely needed: replace your acting copy's view first (as read_screen's view)." },
				open_window: { type: "boolean", description: "Open ToolBelt's window on the Mac to ask for approval if no ToolBelt screen is open (only when the person agreed)." },
				format,
			},
			required: ["plugin", "action"],
			additionalProperties: false,
	},
	},
	{
		name: "fill_form",
		listed: false,
		title: "Fill in a form",
		description:
			"Change fields of a row (pass row), or fill an open dialog's form, as the person would type or pick them. values is {\"<field label or id>\": value}: a date as YYYY-MM-DD, an option by its label, true or false for a switch. A tag goes by its own name ({\"Priority\": \"High\"}; null removes it) and leaves the row's other tags as they are. Changing a row's tags needs old_values: each tag's value as you read it ({\"Priority\": \"Low\"}, null for none); give it for other fields too when someone else may change them. If a field no longer holds its old value, nothing is changed and the result says what it holds now. read_screen with row lists a row's fields and what each takes. Changing a row asks the person first, as run_action does; filling a dialog doesn't, until its button is run. Values are checked before anything is sent, and a refusal says what the field takes. Only in plugins you can act in.",
		risk: "act",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		audits: true,
		params: {
			type: "object",
			properties: {
				plugin: str("Plugin id."),
				screen: str("Screen id; omit for the plugin's default screen."),
				row: str("The row to change: its id, or words from its title. Omit to fill the open dialog."),
				values: { type: "object", minProperties: 1, additionalProperties: FIELD_VALUE, description: 'Field label or id → value: text; a date as YYYY-MM-DD (or YYYY-MM-DDTHH:MM); an option by label; true or false for a switch; minutes for a duration; a tag by its name ({"Priority": "High"}, null removes it).' },
				old_values: OLD_VALUES,
				form: str("The form's id, when a row or dialog has several with the same fields. Usually omitted."),
				view: { ...VIEW_PARAM, description: "Rarely needed: replace your acting copy's view first (as read_screen's view)." },
				open_window: { type: "boolean", description: "Open ToolBelt's window on the Mac to ask for approval if no ToolBelt screen is open (only when the person agreed)." },
				format,
			},
			required: ["plugin", "values"],
			additionalProperties: false,
	},
	},
	{
		name: "run_batch",
		listed: false,
		title: "Make several changes",
		description:
			"Make several changes in one plugin with one approval: the person sees every change together and allows or denies them all. Use it whenever one request needs more than one change (\"add yogurt and oatmeal to the list\", \"note it, label it and settle it\"), instead of calling run_action or fill_form several times. Each step is run_action's arguments (action, with row, rows, values, text, …) or, without action, fill_form's (values, with row or form); plugin and open_window are given once. Nothing changes until the person answers; then the steps run in order, and a step that fails stops the rest (what ran stays done, and the result says which). A step can't use what an earlier one makes, such as a new row's id: give a dialog all its values instead. Steps may change the same row, also after one of them moves it out of your view, and a step may be one the row offers only once an earlier step has moved it (back to To do, then start working on it): it is checked when its turn comes; only a delete of a row another step changes goes in a call of its own (steps sure to stop each other are refused before the person is asked). Only in plugins you can act in.",
		risk: "act",
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
		audits: true,
		params: {
			type: "object",
			properties: {
				plugin: str("Plugin id."),
				steps: {
					type: "array",
					minItems: 1,
					maxItems: BATCH_STEPS,
					description: "The changes, in the order they run.",
					items: {
						type: "object",
						properties: {
							screen: str("Screen id; omit for the plugin's default screen."),
							action: str("Run an action: its label or id, as read_screen lists it. Omit to fill a form."),
							row: str("The row: its id, or words from its title."),
							rows: { type: "array", items: { type: "string" }, minItems: 1, maxItems: BULK_ROWS, description: "Several rows (with action): the action runs on each." },
							item: str("With action and row: the item of the row's list the action is for."),
							values: { type: "object", minProperties: 1, additionalProperties: FIELD_VALUE, description: "With action: the values for the dialog it opens. Without: the fields to set, as fill_form takes them." },
							text: str("With action: the text for an action that takes text."),
							table: str("With action: the table, when row ids repeat across tables."),
							dialog: str("With action: the open dialog the action is in."),
							target: str("With action: one of the action's targets."),
							old_values: { ...OLD_VALUES, description: `Without action: ${OLD_VALUES.description}` },
							form: str("Without action: the form's id, when a row has several with the same fields."),
							view: { ...VIEW_PARAM, description: "Rarely needed: replace your acting copy's view first." },
						},
						additionalProperties: false,
					},
				},
				open_window: { type: "boolean", description: "Open ToolBelt's window on the Mac to ask for approval if no ToolBelt screen is open (only when the person agreed)." },
				format,
			},
			required: ["plugin", "steps"],
			additionalProperties: false,
		},
	},
];

/** tools/list's answer. */
export function mcpTools() {
	return AGENT_TOOLS.filter((op) => op.listed !== false).map((op) => ({
		name: op.name,
		title: op.title,
		description: op.description,
		inputSchema: op.params,
		// show_screen changes only what the person's screens show: not read-only, never destructive.
		// run_action and fill_form declare their own.
		annotations: { title: op.title, ...(op.annotations ?? { readOnlyHint: op.risk === "read", destructiveHint: false, idempotentHint: true, openWorldHint: false }) },
	}));
}
