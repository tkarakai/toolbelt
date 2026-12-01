// Per-record history fixture (test/history-records.test.ts): tasks with a drawer form (`task`,
// write: a text title, a select status, a sensitive token) and a page form (`prefs`, write: a
// select theme and a Keychain secret). Actions:
// - `snooze` (write, revert: true), on a row, and `snooze-all` (write, revert: true), bulk: report
//   records with a `revert` payload; `onRevert` puts them back, refusing a task that isn't snoozed;
// - `unsnooze` (write): wakes a task, reporting nothing;
// - `label` (write, not revertible): reports a record with a `revert` payload anyway;
// - `ping` (external, revert: true): reports a revertible-looking record;
// - `leak` (write): reports one record for the secret field's label and one for the title;
// - `peek` (view): reports a record that the host never keeps;
// - `retitle` (write): changes #12's title behind the drawer's back;
// - `archive` (write): hides a task's drawer form; `delete` (destructive): removes the task.
import { definePlugin, InvalidInput, type Node } from "../../../../src/sdk";

type Task = { id: string; title: string; status: string; token: string; snoozed: boolean; archived: boolean };
const tasks = new Map<string, Task>([
	["12", { id: "12", title: "Pay invoice #4411", status: "open", token: "", snoozed: false, archived: false }],
	["13", { id: "13", title: "Call the bank", status: "open", token: "", snoozed: false, archived: false }],
]);
let theme = "light";
const heard: string[] = [];

const yes = (b: boolean) => (b ? "Yes" : "No");

definePlugin({
	actions: {
		snooze: { effect: "write", revert: true },
		"snooze-all": { effect: "write", revert: true },
		unsnooze: { effect: "write" },
		label: { effect: "write" },
		ping: { effect: "external", revert: true },
		leak: { effect: "write" },
		peek: { effect: "view" },
		retitle: { effect: "write" },
		archive: { effect: "write" },
		delete: { effect: "destructive" },
	},
	forms: { task: { effect: "write" }, prefs: { effect: "write" } },
	render: {
		"screen:main": (): Node => ({
			type: "page",
			actions: [{ id: "retitle", label: "Retitle" }, { id: "leak", label: "Leak" }, { id: "peek", label: "Peek" }],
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
					actions: ["snooze", "unsnooze", "label", "ping", "archive", "delete"].map((id) => ({ id, label: id })),
					bulkActions: [{ id: "snooze-all", label: "Snooze" }],
					rows: [...tasks.values()].map((t) => ({
						id: t.id,
						cells: { title: t.title },
						pane: t.archived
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
								],
					})),
				},
				{ type: "text", text: heard.join("\n") },
			],
		}),
	},
	onEvent(_surface, name, payload, ctx) {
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
		} else if (name === "unsnooze" && task) task.snoozed = false;
		else if (name === "label" && task) ctx.recorded({ row: task.id, field: "Label", from: "", to: "Urgent", revert: { label: "" } });
		else if (name === "ping" && task) ctx.recorded({ row: task.id, field: "Pinged", from: "No", to: "Yes", revert: { pinged: false } });
		else if (name === "leak") {
			ctx.recorded({ row: "12", field: "API key", from: "", to: "sk-live-123" });
			ctx.recorded({ row: "12", field: "Title", from: "a", to: "b" });
		} else if (name === "peek") ctx.recorded({ row: "12", field: "Peeked", from: "No", to: "Yes" });
		else if (name === "retitle") tasks.get("12")!.title = "Retitled elsewhere";
		else if (name === "archive" && task) task.archived = true;
		else if (name === "delete" && task) tasks.delete(task.id);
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
			ctx.invalidate();
			return;
		}
		throw new Error(`can't revert ${record.name}`);
	},
});
