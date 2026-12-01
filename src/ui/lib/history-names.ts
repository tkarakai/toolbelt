// How the History screen names journaled changes: the journal holds ids only, so an action's label,
// a form field's label and row titles come from what the plugin's screens call them
// (`HistoryService`), and ids read as words otherwise.
import type { HistoryEntry, RevertResult } from "../../shared/history";
import type { HistoryNodeActor, HistoryNodeRecord } from "../../shared/protocol";

/** An id as words, when the screens no longer name it: "add-update" → "Add update". */
export function humanize(id: string) {
	const words = id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_\s]+/g, " ").trim().toLowerCase();
	return words ? words[0]!.toUpperCase() + words.slice(1) : id;
}

/** What changed, in words: the action's label, or the form field edited, as the plugin's screens name them. */
export function what(e: Pick<HistoryEntry, "name" | "label" | "field" | "reverted">): string {
	if (e.name === "toolbelt:restore") return "Restored a snapshot";
	if (e.name === "toolbelt:revert") {
		const original = e.reverted ? what(e.reverted) : "";
		return original ? `Reverted “${original}”` : "Reverted a change";
	}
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

/** Who made a record or entry, in words: "You", a paired device's name, or the agent's client. */
export function byWho(by: HistoryNodeActor | HistoryEntry["actor"]) {
	if (by.kind === "agent") return by.client;
	if (by.via === "remote") return by.device ?? "A paired device";
	return "You";
}

/** A record's display text: empty reads as "(empty)". */
export const shown = (text: string | undefined) => (text === undefined || text === "" ? "(empty)" : text);

/** What a record changed, in words: "Title: Pay invoice #4411 → Pay invoice", "Added", "Removed Label". */
export function recordText(r: Pick<HistoryNodeRecord, "kind" | "field" | "from" | "to">) {
	if (r.kind === "add") return r.field ? `Added ${r.field}${r.to ? `: ${r.to}` : ""}` : `Added${r.to ? `: ${r.to}` : ""}`;
	if (r.kind === "remove") return r.field ? `Removed ${r.field}${r.from ? `: ${r.from}` : ""}` : `Removed${r.from ? `: ${r.from}` : ""}`;
	return `${r.field ? `${r.field}: ` : ""}${shown(r.from)} → ${shown(r.to)}`;
}

/** What reverting a record does, as its confirmation says it. */
export function revertText(r: Pick<HistoryNodeRecord, "kind" | "field" | "from" | "to" | "sensitive">) {
	if (r.sensitive) return `Puts ${r.field ?? "the value"} back as it was before this change.`;
	if (r.kind === "add") return `Takes back what this change added${r.field ? ` to ${r.field}` : ""}.`;
	if (r.kind === "remove") return `Puts back what this change removed${r.field ? ` from ${r.field}` : ""}.`;
	return `Sets ${r.field ?? "it"} back to “${shown(r.from)}” (it’s “${shown(r.to)}” after this change).`;
}

/** What a revert did, as a sentence for the person. */
export function revertOutcome(result: RevertResult): { ok: boolean; text: string } {
	if ("error" in result) return { ok: false, text: result.error };
	if (result.ok) return { ok: true, text: result.reverted.length > 1 ? `Reverted ${result.reverted.length} changes.` : "Reverted." };
	const reasons = result.failed.map((f) => f.error.replace(/[.\s]+$/, "")).join("; ");
	if (!result.reverted.length) return { ok: false, text: `${result.failed.length === 1 ? "Not reverted" : "Nothing was reverted"}: ${reasons}.` };
	return { ok: false, text: `Reverted ${result.reverted.length} of ${result.reverted.length + result.failed.length}. Not reverted: ${reasons}.` };
}

/** The records a history timeline shows: the node's newest ones and older pages the person loaded, by id, newest first. */
export function mergeRecords(newest: HistoryNodeRecord[], older: HistoryNodeRecord[]): HistoryNodeRecord[] {
	const byId = new Map<number, HistoryNodeRecord>();
	for (const r of older) byId.set(r.id, r);
	for (const r of newest) byId.set(r.id, r);
	return [...byId.values()].sort((a, b) => b.id - a.id);
}
