// Agent scenario fixture in declared mode (`declarePlugin`): a chore list whose map for agents
// comes from its declaration alone, and whose screens are drawn from it. It has what the format
// must hold: row actions by facts (a state and a computed true/false fact), one of them by a list
// of rules (Start: open, or done and recurring), a label with a live
// value ("Clear {count} done") on a toolbar action the page's facts gate, alternates on one button
// (Postpone… or a day, a week), a row-action dialog and a toolbar dialog whose field comes and
// goes with a dialog fact, a field kept for the person, an action kept from agents, a fixed filter
// next to filters made from data, vocabularies (rooms, tags, links to other rows), a list on a row
// (its links to other chores: a field that only adds to it, an action on each item, a link that is
// there already answered as unchanged, a second After refused), a drawer
// composer, a drawer action only rows with notes offer, a dialog whose Add asks first once the
// name is one a chore already has (a second submit action), a bulk action, and a settings form
// that hides a field by a page fact. Setting
// `TOOLBELT_TEST_CHORES_BREAK` makes it render against its own declaration, for the host's refusals:
// `offer` (a done row offers Start), `field` (the drawer shows an undeclared field), `label` (a
// toolbar label that isn't the declared one), `facts` (a row without its facts), `drawer` (a
// drawer without notes offers Clear notes), `drawer-missing` (one with notes doesn't), `long` (a
// room whose name is 300 characters: nothing breaks), `item` (a link that offers no Unlink).
import type { Node, TagValue } from "../../../../src/shared/protocol";
import { declarePlugin, definePlugin, InvalidInput, type View } from "../../../../src/sdk";

type Chore = { id: string; name: string; state: "open" | "doing" | "done"; room: string; effort: string; tags: TagValue[]; every: string | null; notes: string[]; links: TagValue[]; assignee: string };
let rooms = [
	{ id: "kitchen", label: "Kitchen" },
	{ id: "bath", label: "Bathroom" },
	{ id: "yard", label: "Yard" },
	// A word the person wrote at length: screens keep rendering, and the map clips it.
	...(process.env.TOOLBELT_TEST_CHORES_BREAK === "long" ? [{ id: "attic", label: `Attic ${"under the eaves ".repeat(20)}`.trim() }] : []),
];
const TAGS = [
	{ id: "who", label: "Who", values: ["Ann", "Bob"], freeform: true },
	{ id: "tool", label: "Tool", values: ["Mop", "Rake"] },
	{ id: "weekly", label: "Weekly", flag: true },
];
const chore = (id: string, name: string, room: string, state: Chore["state"] = "open", every: string | null = null): Chore => ({ id, name, state, room, effort: "small", tags: [], every, notes: [], links: [], assignee: "" });
let chores: Chore[] = [chore("c1", "Mop the kitchen floor", "kitchen"), chore("c2", "Rake the leaves", "yard", "doing"), chore("c3", "Clean the bathroom mirror", "bath", "done"), chore("c4", "Water the tomatoes", "yard", "open", "daily")];
let next = 5;
let prefs = { remind: false, before: 60 };
const drafts = new Map<string, { kind: "new"; name: string; room: string; repeats: boolean; every: string } | { kind: "postpone"; id: string; until: string } | { kind: "retire"; id: string; notes: string }>();
const BREAK = process.env.TOOLBELT_TEST_CHORES_BREAK ?? "";

const LINKS = [
	{ id: "after", label: "After" },
	{ id: "with", label: "Together with" },
];
const STATES = [
	{ value: "open", label: "Open" },
	{ value: "doing", label: "Doing" },
	{ value: "done", label: "Done" },
];

export const ui = declarePlugin({
	purpose: "Household chores by room, with who does them. Any recurring household job is a chore.",
	surfaces: {
		"screen:list": {
			purpose: "Every chore, one row each; its drawer edits it.",
			facts: { anyDone: { label: "some chores are done" } },
			filters: { status: { label: "Status", options: STATES } },
			filtersFrom: "tag-filters",
			tables: {
				chores: {
					row: "A chore, titled by its name.",
					facts: { state: { values: STATES }, recurring: { describe: "It repeats: it has a rule in Every." }, noted: { label: "has notes" } },
					forms: ["chore", "links"],
					lists: { links: { label: "Links", item: "<link> → <chore>", describe: "After makes this chore wait for the other; a chore waits for one chore at most, so remove its After item before adding another." } },
				},
			},
		},
		"screen:settings": { purpose: "Reminders, and the rooms chores are in.", facts: { remind: { label: "reminders are on" } }, forms: ["prefs"] },
	},
	actions: {
		"new-chore": { effect: "view", label: "New chore", on: "toolbar:list", opens: "new-chore", primary: true, describe: "Adds a chore. It opens the New chore dialog, whose Add saves it." },
		"clear-done": { effect: "destructive", label: "Clear {count} done", on: "toolbar:list", when: { anyDone: true }, confirm: "Remove every done chore?" },
		// A list of rules: an open chore, or a done one that repeats (its next round).
		start: { effect: "write", label: "Start", on: "rows:chores", when: [{ state: "open" }, { state: "done", recurring: true }], inline: true },
		finish: { effect: "write", label: "Finish", on: "rows:chores", when: { state: ["open", "doing"] }, describe: "Marks the chore done." },
		reopen: { effect: "write", label: "Reopen", on: "rows:chores", when: { state: "done" } },
		skip: { effect: "write", label: "Skip this time", on: "rows:chores", when: { state: ["open", "doing"], recurring: true } },
		postpone: { effect: "view", label: "Postpone…", on: "rows:chores", when: { state: ["open", "doing"] }, opens: "postpone", alternates: ["postpone:day", "postpone:week"] },
		"postpone:day": { effect: "write", label: "A day" },
		"postpone:week": { effect: "write", label: "A week" },
		remove: { effect: "destructive", label: "Remove", on: "rows:chores", confirm: "Remove this chore?", tone: "destructive" },
		// A dialog whose one question shows only when the chore has notes, and then has no default.
		retire: { effect: "view", label: "Retire…", on: "rows:chores", when: { state: "done" }, opens: "retire", describe: "Opens the Retire dialog, whose Retire removes the chore for good." },
		"retire-chore": { effect: "destructive", label: "Retire" },
		"reset-streak": { effect: "write", agent: false, label: "Reset streak", on: "rows:chores" },
		"finish-all": { effect: "write", label: "Finish", on: "bulk:chores" },
		"add-note": { effect: "write", label: "Add note", on: "details:chores", text: true },
		"clear-notes": { effect: "write", label: "Clear notes", on: "details:chores", when: { noted: true } },
		unlink: { effect: "write", label: "Unlink", on: "items:links", describe: "Removes that link." },
		"add-room": { effect: "write", label: "Add room", on: "page:settings", input: { placeholder: "Room name" } },
		save: { effect: "write", label: "{label}" },
		// New chore's two ways to finish: Add, and the Add that asks first.
		add: { effect: "write", when: { duplicate: false } },
		"add-again": { effect: "write", when: { duplicate: true }, confirm: "A chore has this name already. Add another?" },
	},
	dialogs: {
		"new-chore": { title: "New chore", forms: ["draft", "repeat"], submit: ["add", "add-again"], facts: { repeats: { label: "Repeats is on" }, duplicate: { label: "a chore has that name already" } } },
		postpone: { title: "Postpone {chore}", forms: ["postpone"], submit: "save" },
		retire: { title: "Retire {chore}?", forms: ["retire"], submit: "retire-chore", facts: { noted: { label: "the chore has notes" } } },
	},
	forms: {
		draft: {
			effect: "view",
			fields: {
				name: { label: "Name", type: "text" },
				room: { label: "Room", type: "select", options: { vocabulary: "rooms" } },
			},
		},
		// A second form of the same dialog: an agent's values go to the form that has each field.
		repeat: {
			effect: "view",
			fields: {
				repeats: { label: "Repeats", type: "switch" },
				every: { label: "Every", type: "select", options: [{ value: "daily", label: "Day" }, { value: "weekly", label: "Week" }], when: { repeats: true } },
			},
		},
		postpone: { effect: "view", fields: { until: { label: "Until", type: "datetime", time: false } } },
		retire: { effect: "view", fields: { notes: { label: "Its notes", type: "select", options: [{ value: "keep", label: "Keep them" }, { value: "drop", label: "Drop them" }], when: { noted: true }, required: true } } },
		chore: {
			effect: "write",
			fields: {
				name: { label: "Name", type: "text" },
				room: { label: "Room", type: "select", options: { vocabulary: "rooms" } },
				effort: { label: "Effort", type: "select", options: [{ value: "small", label: "Small" }, { value: "big", label: "Big" }] },
				tags: { label: "Tags", type: "tags", keys: { vocabulary: "tags" }, describe: "who does it, tool what it needs." },
				every: { label: "Every", type: "select", options: [{ value: "daily", label: "Day" }, { value: "weekly", label: "Week" }], when: { recurring: true } },
				assignee: { agent: false, describe: "The person picks who is responsible." },
			},
		},
		// The field that adds to the list Links: drawn as its Add button, each link sent on its own.
		links: { effect: "write", fields: { links: { label: "Links", type: "tags", keys: { vocabulary: "links" }, values: { rows: "chores" }, adds: "links" } } },
		prefs: { effect: "write", fields: { remind: { label: "Remind me", type: "switch" }, before: { label: "How long before", type: "duration", when: { remind: true } } } },
	},
	vocabularies: {
		rooms: { describe: "The rooms the person has", entries: () => rooms },
		tags: { describe: "Tags a chore takes, one value each", entries: () => TAGS },
		"tag-filters": { describe: "Filters by tag", entries: () => TAGS.filter((t) => !t.flag).map((t) => ({ id: `tag:${t.id}`, label: t.label, values: t.values })) },
		links: { describe: "How a chore relates to another", entries: () => LINKS },
	},
});

const taken = (name: string) => chores.some((c) => c.name.toLowerCase() === name.trim().toLowerCase());
const roomLabel = (id: string) => rooms.find((r) => r.id === id)?.label ?? id;

function list(view: View): Node {
	const status = view.filters.status ?? [];
	const shown = chores.filter((c) => (!status.length || status.includes(c.state)) && (!view.search || c.name.toLowerCase().includes(view.search.toLowerCase())));
	const done = chores.filter((c) => c.state === "done").length;
	const facts = { anyDone: done > 0 };
	const draft = drafts.get(view.instance);
	const toolbar = ui.toolbar("list", facts).map((a) => (a.id === "clear-done" ? ui.action("clear-done", { count: done }) : a));
	return {
		type: "page",
		facts,
		search: { placeholder: "Search chores" },
		filters: [
			ui.filter("list", "status", { selected: status }),
			...TAGS.filter((t) => !t.flag).map((t) => ({ id: `tag:${t.id}`, label: t.label, options: (t.values ?? []).map((v) => ({ value: v, label: v })), selected: view.filters[`tag:${t.id}`] ?? [] })),
		],
		actions: BREAK === "label" ? toolbar.map((a) => (a.id === "new-chore" ? { ...a, label: "Add a chore" } : a)) : toolbar,
		children: [
			{
				type: "table",
				id: "chores",
				columns: [{ key: "name", title: "Chore" }, { key: "room", title: "Room" }],
				actions: ui.rowActions("chores"),
				bulkActions: ui.bulkActions("chores"),
				rows: shown.map((c) => {
					const rowFacts = { state: c.state, recurring: c.every !== null, noted: c.notes.length > 0 };
					const clears = BREAK === "drawer" ? c.notes.length === 0 : BREAK === "drawer-missing" ? false : c.notes.length > 0;
					const row = ui.row("chores", {
						id: c.id,
						cells: { name: c.name, room: roomLabel(c.room) },
						facts: rowFacts,
						pane: [
							ui.form("chore", {
								appearance: "inline",
								facts: rowFacts,
								values: { name: c.name, room: c.room, effort: c.effort, tags: c.tags, every: c.every ?? "daily", assignee: c.assignee },
								fields: { assignee: { type: "text", label: "Assignee" } },
							}),
							...(BREAK === "field"
								? [{ type: "form" as const, id: "links", fields: [{ type: "text" as const, id: "extra", label: "Extra", value: "" }] }]
								: [ui.form("links", { appearance: "inline", facts: rowFacts, values: { links: [] }, fields: { links: { keys: LINKS.map((l) => ({ key: l.id, label: l.label, values: chores.filter((x) => x !== c).map((x) => x.name) })) } } })]),
							// The list itself: a section per kind of link, each item with the list's actions.
							...LINKS.filter((l) => c.links.some((t) => t.key === l.id)).map((l) => ({
								type: "card" as const,
								id: `links-${l.id}`,
								title: l.label,
								children: [{ type: "list" as const, id: `links-${l.id}`, of: "links", group: l.label, items: c.links.filter((t) => t.key === l.id).map((t) => ({ id: `${l.id}:${t.value}`, title: t.value ?? "", actions: BREAK === "item" ? [] : ui.itemActions("links") })) }],
							})),
							{ type: "composer", id: "note", placeholder: "Add a note", action: ui.action("add-note") },
							{ type: "card", id: "notes", title: "Notes", ...(clears ? { actions: [ui.action("clear-notes")] } : {}), children: [{ type: "text", text: c.notes.join("\n") || "No notes" }] },
						],
					});
					if (BREAK === "offer" && c.state === "done") return { ...row, actions: [...(row.actions ?? []), "start"] };
					if (BREAK === "facts" && c.id === "c1") return { ...row, facts: undefined };
					return row;
				}),
			},
		],
		dialog:
			draft?.kind === "new"
				? ui.dialog("new-chore", {
						facts: { repeats: draft.repeats, duplicate: taken(draft.name) },
						submit: { label: "Add", disabled: !draft.name.trim() },
						children: [
							ui.form("draft", { values: { name: draft.name, room: draft.room } }),
							ui.form("repeat", { facts: { repeats: draft.repeats, duplicate: taken(draft.name) }, values: { repeats: draft.repeats, every: draft.every } }),
						],
					})
				: draft?.kind === "postpone"
					? ui.dialog("postpone", { values: { chore: chores.find((c) => c.id === draft.id)?.name ?? "" }, submit: { label: "Postpone" }, children: [ui.form("postpone", { values: { until: draft.until } })] })
					: draft?.kind === "retire"
						? retireDialog(draft)
						: undefined,
	};
}

/** Retire's dialog: its notes question only when the chore has notes, nothing picked at first, and Retire waits for a pick. */
function retireDialog(draft: { id: string; notes: string }) {
	const c = chores.find((x) => x.id === draft.id);
	const noted = !!c?.notes.length;
	return ui.dialog("retire", {
		values: { chore: c?.name ?? "" },
		facts: { noted },
		submit: { label: "Retire", disabled: noted && !draft.notes },
		children: [ui.form("retire", { facts: { noted }, values: { notes: draft.notes } })],
	});
}

const settings = (): Node => ({
	type: "page",
	facts: { remind: prefs.remind },
	children: [
		ui.form("prefs", { title: "Reminders", facts: { remind: prefs.remind }, values: { remind: prefs.remind, before: prefs.before } }),
		{ type: "card", id: "rooms", title: "Rooms", actions: [ui.action("add-room")], children: [{ type: "text", text: rooms.map((r) => r.label).join(", ") }] },
	],
});

definePlugin({
	declared: ui,
	views: { "screen:list": { search: true, filters: { status: ["open", "doing"], "tag:who": [], "tag:tool": [] } } },
	render: { "screen:list": (_ctx, view) => list(view), "screen:settings": () => settings() },
	onEvent(_surface, name, payload, ctx, { instance }) {
		const find = (id: unknown) => chores.find((c) => c.id === id);
		const c = find(payload?.rowId);
		const draft = drafts.get(instance);
		if (name === "new-chore") drafts.set(instance, { kind: "new", name: "", room: rooms[0].id, repeats: false, every: "daily" });
		else if (name === "postpone" && c) drafts.set(instance, { kind: "postpone", id: c.id, until: "" });
		else if (name === "retire" && c) drafts.set(instance, { kind: "retire", id: c.id, notes: "" });
		else if (name === "retire-chore" && draft?.kind === "retire") {
			if (find(draft.id)?.notes.length && !draft.notes) throw new InvalidInput("Pick what happens to its notes.");
			chores = chores.filter((x) => x.id !== draft.id);
			drafts.delete(instance);
		}
		else if (name === "dialog-close") drafts.delete(instance);
		else if (name === "field" && (payload.form === "draft" || payload.form === "repeat" || payload.form === "postpone" || payload.form === "retire")) {
			if (draft) (draft as Record<string, unknown>)[payload.field] = payload.value;
		} else if (name === "field" && payload.form === "chore" && c) (c as Record<string, unknown>)[payload.field] = payload.value;
		else if (name === "field" && payload.form === "links" && c) {
			// One link to add. One that is there already changes nothing; a second After is refused.
			const added = (payload.value as TagValue[])[0];
			if (!added) return false;
			if (c.links.some((t) => t.key === added.key && t.value === added.value)) return { unchanged: true };
			if (added.key === "after" && c.links.some((t) => t.key === "after")) throw new InvalidInput(`It waits for "${c.links.find((t) => t.key === "after")!.value}" already: remove that After item first.`);
			c.links = [...c.links, added];
		} else if (name === "unlink" && c) {
			const at = c.links.findIndex((t) => `${t.key}:${t.value}` === payload.item);
			if (at < 0) throw new InvalidInput("That link is gone.");
			c.links = c.links.filter((_, i) => i !== at);
		}
		else if (name === "field" && payload.form === "prefs") (prefs as Record<string, unknown>)[payload.field] = payload.value;
		else if ((name === "add" || name === "add-again") && draft?.kind === "new") {
			const made = chore(`c${next++}`, draft.name, draft.room, "open", draft.repeats ? draft.every : null);
			chores.push(made);
			drafts.delete(instance);
			ctx.invalidate();
			return { data: { id: made.id } };
		} else if (name === "save" && draft?.kind === "postpone") {
			const target = find(draft.id);
			if (target) target.notes.push(`Postponed until ${draft.until}`);
			drafts.delete(instance);
		} else if (name === "start" && c) c.state = "doing";
		else if (name === "finish" && c) c.state = "done";
		else if (name === "reopen" && c) c.state = "open";
		else if (name === "skip" && c) c.notes.push("Skipped");
		else if ((name === "postpone:day" || name === "postpone:week") && c) c.notes.push(name === "postpone:day" ? "Postponed a day" : "Postponed a week");
		else if (name === "remove" && c) chores = chores.filter((x) => x !== c);
		else if (name === "reset-streak" && c) c.notes = [];
		else if (name === "finish-all") for (const id of payload.rowIds) find(id) && (find(id)!.state = "done");
		else if (name === "clear-done") chores = chores.filter((x) => x.state !== "done");
		else if (name === "add-note" && c && typeof payload.text === "string") c.notes.push(payload.text);
		else if (name === "clear-notes" && c) c.notes = [];
		else if (name === "add-room" && typeof payload.text === "string") rooms = [...rooms, { id: payload.text.toLowerCase().replace(/\W+/g, "-"), label: payload.text }];
		else return false;
		ctx.invalidate();
	},
});
