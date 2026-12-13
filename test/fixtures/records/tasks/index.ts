// Per-record history fixture (test/history-records.test.ts): tasks with a drawer form (`task`,
// write: a text title, a select status, a sensitive token) and a page form (`prefs`, write: a
// select theme and a Keychain secret). Actions:
// - `snooze` (write, revertible), on a row, and `snooze-all` (write, revertible), bulk: report
//   records with a `revert` payload; `onRevert` puts them back, refusing a task that isn't snoozed;
// - `unsnooze` (write, not revertible): wakes a task, reporting a record without a `revert` payload;
// - `label` (write, not revertible): reports a record with a `revert` payload anyway;
// - `ping` (external, revertible): reports a revertible-looking record;
// - `leak` (write): reports one record for the secret field's label and one for the title;
// - `peek` (view): reports a record that the host never keeps;
// - `retitle` (write): changes #12's title behind the drawer's back;
// - `save` (write): a dialog's Save, with no row in its payload, reporting a record for #13;
// - `noop` (write): never handled (the plugin changes nothing);
// - `tidy` (write, not revertible): changes a setting that is no row of any screen (`settings`,
//   named by its `rowTitle`), and #12, whose `rowTitle` the screen's own title overrides;
// - `archive` (write): hides a task's drawer form, reporting nothing; `delete` (destructive): removes the task;
// - `pin` (write, declared with the older `revert: true`): reports a revertible record whose revert
//   `onRevert` always refuses.
// Each task's drawer ends with a `history` node (in a "History" card) where the host offers
// `ui.history`. Tasks are kept in `tasks.json` in the data folder, so they survive restarts and
// restores. It doubles as the browser preview's demo of per-record history: `demo.ts` beside it
// builds it as a local archive and makes sample changes (docs/maintenance.md, "Per-record history
// in the preview").
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, definePlugin, InvalidInput, type Node } from "../../../../src/sdk";

type Task = { id: string; title: string; status: string; token: string; snoozed: boolean; archived: boolean; pinned?: boolean };
const tasks = new Map<string, Task>([
	["12", { id: "12", title: "Pay invoice #4411", status: "open", token: "", snoozed: false, archived: false }],
	["13", { id: "13", title: "Call the bank", status: "open", token: "", snoozed: false, archived: false }],
]);
const file = join(dataDir(), "tasks.json");
try {
	if (existsSync(file)) {
		tasks.clear();
		for (const t of JSON.parse(readFileSync(file, "utf8")) as Task[]) tasks.set(t.id, t);
	}
} catch {}
/** Writes the tasks before the event's result goes back (the result-after-write contract). */
function save() {
	try {
		writeFileSync(`${file}.tmp`, JSON.stringify([...tasks.values()], null, 2));
		renameSync(`${file}.tmp`, file);
	} catch {}
}
let theme = "light";
const heard: string[] = [];

const yes = (b: boolean) => (b ? "Yes" : "No");
const ROW_ACTIONS = [
	["snooze", "Snooze", "alarm-clock"],
	["unsnooze", "Wake", "sun"],
	["label", "Label urgent", "tag"],
	["ping", "Ping", "send"],
	["pin", "Pin", "pin"],
	["archive", "Archive", "archive"],
	["delete", "Delete", "trash-2"],
] as const;

definePlugin({
	actions: {
		snooze: { effect: "write", revertible: true },
		"snooze-all": { effect: "write", revertible: true },
		unsnooze: { effect: "write" },
		label: { effect: "write" },
		ping: { effect: "external", revertible: true },
		leak: { effect: "write" },
		peek: { effect: "view" },
		retitle: { effect: "write" },
		save: { effect: "write" },
		noop: { effect: "write" },
		tidy: { effect: "write" },
		archive: { effect: "write" },
		delete: { effect: "destructive" },
		pin: { effect: "write", revert: true },
	},
	forms: { task: { effect: "write" }, prefs: { effect: "write" } },
	render: {
		"screen:main": (ctx): Node => ({
			type: "page",
			actions: [{ id: "retitle", label: "Retitle" }, { id: "leak", label: "Leak" }, { id: "peek", label: "Peek" }, { id: "save", label: "Save" }, { id: "noop", label: "Nothing" }, { id: "tidy", label: "Tidy" }],
			children: [
				{
					type: "form",
					id: "prefs",
					fields: [
						{ type: "select", id: "theme", label: "Theme", value: theme, options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }] },
						{ type: "text", id: "key", label: "API key", value: "", secret: "api/key" },
					],
				},
				{
					type: "table",
					id: "tasks",
					columns: [{ key: "title", title: "Title" }],
					actions: ROW_ACTIONS.map(([id, label, icon]) => ({ id, label, icon, ...(id === "delete" ? { tone: "destructive" as const } : {}) })),
					bulkActions: [{ id: "snooze-all", label: "Snooze" }],
					rows: [...tasks.values()].map((t) => ({
						id: t.id,
						cells: { title: t.title },
						pane: [
							...((t.archived
							? [{ type: "text", text: "Archived" }]
							: [
									{
										type: "form",
										id: "task",
										fields: [
											{ type: "text", id: "title", label: "Title", value: t.title },
											{ type: "select", id: "status", label: "Status", value: t.status, options: [{ value: "open", label: "Open" }, { value: "done", label: "Done" }] },
											{ type: "text", id: "token", label: "Token", value: t.token, sensitive: true },
										],
									},
								]) as Node[]),
							// The row's history, filled by the host; older hosts don't offer `ui.history`.
							...(ctx.capabilities.has("ui.history") ? [{ type: "card", title: "History", children: [{ type: "history", row: t.id }] } as Node] : []),
						],
					})),
				},
				// What the plugin heard, for tests; the sandboxed preview demo leaves it out.
				...(ctx.sandbox ? [] : [{ type: "text", text: heard.join("\n") } as Node]),
			],
		}),
	},
	onEvent(_surface, name, payload, ctx) {
		if (name === "noop") return false;
		heard.push(JSON.stringify({ name, payload }));
		const task = typeof payload?.rowId === "string" ? tasks.get(payload.rowId) : undefined;
		if (name === "field" && payload.form === "task" && task) {
			(task as Record<string, unknown>)[payload.field] = payload.value;
		} else if (name === "field" && payload.form === "prefs" && payload.field === "theme") theme = payload.value;
		else if (name === "snooze" && task) {
			ctx.recorded({ row: task.id, field: "Snoozed", from: yes(task.snoozed), to: "Yes", revert: { snoozed: task.snoozed } });
			task.snoozed = true;
		} else if (name === "snooze-all") {
			for (const id of payload.rowIds as string[]) {
				const t = tasks.get(id)!;
				ctx.recorded({ row: id, field: "Snoozed", from: yes(t.snoozed), to: "Yes", revert: { snoozed: t.snoozed } });
				t.snoozed = true;
			}
		} else if (name === "unsnooze" && task) {
			ctx.recorded({ row: task.id, field: "Snoozed", from: yes(task.snoozed), to: "No" });
			task.snoozed = false;
		}
		else if (name === "label" && task) ctx.recorded({ row: task.id, field: "Label", from: "", to: "Urgent", revert: { label: "" } });
		else if (name === "ping" && task) ctx.recorded({ row: task.id, field: "Pinged", from: "No", to: "Yes", revert: { pinged: false } });
		else if (name === "leak") {
			ctx.recorded({ row: "12", field: "API key", from: "", to: "sk-live-123" });
			ctx.recorded({ row: "12", field: "Title", from: "a", to: "b" });
		} else if (name === "peek") ctx.recorded({ row: "12", field: "Peeked", from: "No", to: "Yes" });
		else if (name === "retitle") tasks.get("12")!.title = "Retitled elsewhere";
		else if (name === "save") ctx.recorded({ row: "13", field: "Due", from: "", to: "Friday" });
		else if (name === "tidy") {
			ctx.recorded({ row: "settings", rowTitle: "Task  settings\n", field: "Tidy up", from: "Off", to: "On" });
			ctx.recorded({ row: "12", rowTitle: "Not what the screen calls it", field: "Tidied", from: "No", to: "Yes" });
		}
		else if (name === "archive" && task) task.archived = true;
		else if (name === "delete" && task) tasks.delete(task.id);
		else if (name === "pin" && task) {
			ctx.recorded({ row: task.id, field: "Pinned", from: yes(!!task.pinned), to: "Yes", revert: { pinned: !!task.pinned } });
			task.pinned = true;
		}
		save();
		ctx.invalidate();
	},
	onRevert(record, ctx) {
		heard.push(JSON.stringify({ revert: record }));
		const task = tasks.get(record.row);
		if (!task) throw new InvalidInput(`#${record.row} is gone.`);
		if (record.name === "snooze" || record.name === "snooze-all") {
			if (!task.snoozed) throw new InvalidInput(`#${task.id} moved again since.`);
			const back = (record.revert as { snoozed: boolean }).snoozed;
			ctx.recorded({ row: task.id, field: "Snoozed", from: "Yes", to: yes(back), revert: { snoozed: true } });
			task.snoozed = back;
			save();
			ctx.invalidate();
			return;
		}
		if (record.name === "pin") throw new InvalidInput(`#${task.id} stays pinned: unpin it from its menu instead.`);
		throw new Error(`can't revert ${record.name}`);
	},
});
