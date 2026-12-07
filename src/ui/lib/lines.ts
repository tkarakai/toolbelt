// Lines the person acted on in this view (the popover, or "For you" on a paired device): a
// handled line stays where it was, saying what happened, until the view starts over (the popover
// opens again), so nothing jumps under the pointer. What it says is the toast the plugin answered
// the button's event with, drawn on the line with its button (Undo) while a toast would show.
import { useSyncExternalStore } from "react";
import { LINE_URGENCIES, type LineAction, type ToastAction } from "../../shared/protocol";
import type { SheetLine } from "../../shared/lines";

/** How long a toast with a button shows (src/ui/lib/plugin-toast.tsx): a handled line's Undo shows as long. */
export const TOAST_BUTTON_MS = 8000;

export type HandledLine = {
	/** The line as it was when its button was pressed. */
	line: SheetLine;
	/** What happened: the plugin's toast, or the button's label until (or without) one. */
	text: string;
	/** The toast's button, while it shows. */
	undo?: ToastAction;
};
export type LineNote = { text: string };

export const lineKey = (plugin: string, id: string) => `${plugin}\n${id}`;

type State = { handled: Record<string, HandledLine>; notes: Record<string, LineNote> };
let state: State = { handled: {}, notes: {} };
const listeners = new Set<() => void>();
const set = (next: State) => {
	state = next;
	listeners.forEach((l) => l());
};
/** The view's line of each event it sent, until the view starts over. */
const events = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const later = (key: string, ms: number, fn: () => void) => {
	clearTimeout(timers.get(key));
	timers.set(key, setTimeout(fn, ms));
};
const without = <T,>(record: Record<string, T>, key: string) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

/** Something to say under a line for a while: a button that no longer applies, a failure. */
function note(key: string, text: string) {
	set({ handled: without(state.handled, key), notes: { ...state.notes, [key]: { text } } });
	later(`note:${key}`, TOAST_BUTTON_MS, () => set({ ...state, notes: without(state.notes, key) }));
}

export type LineTransport = {
	press: (plugin: string, line: string, action: string) => Promise<{ event: string | null }>;
	toastButton: (plugin: string, action: ToastAction) => void;
};

/**
 * The person pressed a line's button. A `leaves` button finishes elsewhere, so the line stays as
 * it is; any other marks the line handled at once, with the button's label until the plugin's
 * toast says more.
 */
export async function pressLine(transport: LineTransport, line: SheetLine, action: LineAction) {
	const key = lineKey(line.plugin, line.line.id);
	if (!action.leaves) set({ handled: { ...state.handled, [key]: { line, text: action.label } }, notes: without(state.notes, key) });
	let event: string | null = null;
	try {
		({ event } = await transport.press(line.plugin, line.line.id, action.id));
	} catch {}
	if (event === null) return note(key, "That changed. Try again.");
	events.set(event, key);
}

/**
 * A plugin's toast arrived: when it answers a line's button pressed in this view, it's shown on
 * that line and true comes back, so the view doesn't also show it as a toast.
 */
export function claimLineToast(toast: { text: string; tone?: "default" | "success" | "error"; action?: ToastAction; event?: string }): boolean {
	const key = toast.event !== undefined ? events.get(toast.event) : undefined;
	if (key === undefined) return false;
	if (toast.tone === "error") {
		note(key, toast.text);
		return true;
	}
	const handled = state.handled[key];
	// A `leaves` button's toast has no handled line to sit on: it shows under the line for a while.
	if (!handled) {
		note(key, toast.text);
		return true;
	}
	set({ ...state, handled: { ...state.handled, [key]: { ...handled, text: toast.text, ...(toast.action ? { undo: toast.action } : {}) } } });
	if (toast.action)
		later(`undo:${key}`, TOAST_BUTTON_MS, () => {
			const h = state.handled[key];
			if (h?.undo) set({ ...state, handled: { ...state.handled, [key]: { line: h.line, text: h.text } } });
		});
	return true;
}

/** The person pressed a handled line's button (Undo): the line comes back when the plugin says so. */
export function undoLine(transport: LineTransport, key: string) {
	const handled = state.handled[key];
	if (!handled?.undo) return;
	transport.toastButton(handled.line.plugin, handled.undo);
	set({ ...state, handled: without(state.handled, key) });
}

/** The view starts over: handled lines and notes go, and lines show as the plugins have them. */
export function resetLines() {
	for (const timer of timers.values()) clearTimeout(timer);
	timers.clear();
	events.clear();
	set({ handled: {}, notes: {} });
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const useLineState = (): State => useSyncExternalStore(subscribe, () => state);
/** The state as it is now, outside React (tests). */
export const peekLineState = (): State => state;

/**
 * The lines to draw: the plugins' own, with each handled line where it was. A handled line the
 * plugin has dropped goes back after the line that came before it (among those still shown), or
 * first in its urgency.
 */
export function withHandled(lines: SheetLine[], handled: Record<string, HandledLine>, order: string[]): SheetLine[] {
	const out = lines.map((l) => (Object.hasOwn(handled, lineKey(l.plugin, l.line.id)) ? { ...l, urgency: handled[lineKey(l.plugin, l.line.id)].line.urgency } : l));
	const shown = new Set(out.map((l) => lineKey(l.plugin, l.line.id)));
	const gone = Object.entries(handled).filter(([key]) => !shown.has(key));
	gone.sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
	for (const [key, h] of gone) {
		const before = order.slice(0, Math.max(0, order.indexOf(key))).reverse().find((k) => shown.has(k));
		const rank = LINE_URGENCIES.indexOf(h.line.urgency);
		const at = before !== undefined ? out.findIndex((l) => lineKey(l.plugin, l.line.id) === before) + 1 : out.findIndex((l) => LINE_URGENCIES.indexOf(l.urgency) >= rank);
		out.splice(at < 0 ? out.length : at, 0, h.line);
		shown.add(key);
	}
	return out;
}
