// How the History screen names journaled changes: the journal holds ids only, so an action's label,
// a form field's label and row titles come from what the plugin's screens call them
// (`HistoryService`), and ids read as words otherwise.
import type { HistoryEntry } from "../../shared/history";

/** An id as words, when the screens no longer name it: "add-update" → "Add update". */
export function humanize(id: string) {
	const words = id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_\s]+/g, " ").trim().toLowerCase();
	return words ? words[0]!.toUpperCase() + words.slice(1) : id;
}

/** What changed, in words: the action's label, or the form field edited, as the plugin's screens name them. */
export function what(e: Pick<HistoryEntry, "name" | "label" | "field">) {
	if (e.name === "toolbelt:restore") return "Restored a snapshot";
	if (e.name === "reorder") return "Moved";
	if (e.label) return e.label;
	if (e.field) return `Edited ${e.field}`;
	const dot = e.name.lastIndexOf(".");
	return dot > 0 ? `Edited ${humanize(e.name.slice(dot + 1)).toLowerCase()}` : humanize(e.name);
}

/** The rows a change touched, by their titles where the screens name them: "“Write report”, row 7 and 3 more". */
export function rowsText(e: Pick<HistoryEntry, "rows" | "titles">) {
	const rows = e.rows ?? [];
	if (!rows.length) return "";
	const shown = rows.slice(0, 5);
	const rest = rows.length > 5 ? ` and ${rows.length - 5} more` : "";
	if (!shown.some((id) => e.titles?.[id])) return `${rows.length === 1 ? "Row" : "Rows"} ${shown.join(", ")}${rest}`;
	return shown.map((id) => (e.titles?.[id] ? `“${e.titles[id]}”` : `row ${id}`)).join(", ") + rest;
}
