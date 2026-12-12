// Plugin toasts end by the clock: one that reaches or outlasts a hidden page doesn't show past its time.
import { afterAll, beforeAll, expect, mock, test } from "bun:test";

type Shown = { id: number; text: string; duration?: number; action?: unknown };
const shown: Shown[] = [];
const dismissed: (string | number)[] = [];
let nextId = 1;
const show = (text: string, opts: { duration?: number; action?: unknown }) => {
	const id = nextId++;
	shown.push({ id, text, duration: opts.duration, action: opts.action });
	return id;
};
const listeners: (() => void)[] = [];
const doc = { visibilityState: "visible", addEventListener: (_: string, fn: () => void) => listeners.push(fn) };
const realDocument = (globalThis as { document?: unknown }).document;

let showPluginToast: typeof import("../src/ui/lib/plugin-toast").showPluginToast;
let TOAST_BUTTON_MS: number;
beforeAll(async () => {
	(globalThis as { document?: unknown }).document = doc;
	mock.module("../src/ui/lib/uistate", () => ({ isTyping: () => false }));
	mock.module("sonner", () => ({
		toast: Object.assign(show, { error: show, success: show, dismiss: (id: number) => dismissed.push(id) }),
	}));
	({ showPluginToast } = await import("../src/ui/lib/plugin-toast"));
	({ TOAST_BUTTON_MS } = await import("../src/ui/lib/lines"));
});
afterAll(() => {
	(globalThis as { document?: unknown }).document = realDocument;
	mock.restore();
});

const undo = { id: "undo", label: "Undo" };
const showAgain = async () => {
	doc.visibilityState = "visible";
	listeners.forEach((l) => l());
	await new Promise((r) => setTimeout(r, 5));
};

test("a toast that arrives after its time doesn't show", () => {
	const before = shown.length;
	expect(showPluginToast("P", "late", undefined, undo, () => {}, Date.now() - TOAST_BUTTON_MS - 1)).toBeUndefined();
	expect(showPluginToast("P", "late plain", undefined, undefined, () => {}, Date.now() - 4001)).toBeUndefined();
	expect(shown.length).toBe(before);
});

test("a toast shows for what's left of its time", () => {
	const id = showPluginToast("P", "recent", undefined, undo, () => {}, Date.now() - 3000)!;
	const t = shown.find((s) => s.id === id)!;
	expect(t.action).toBeDefined();
	expect(t.duration!).toBeLessThanOrEqual(TOAST_BUTTON_MS - 3000);
	expect(t.duration!).toBeGreaterThan(TOAST_BUTTON_MS - 3500);
});

test("shown again after its time, the page ends a toast that came while hidden", async () => {
	doc.visibilityState = "hidden";
	const realNow = Date.now;
	const id = showPluginToast("P", "while away", undefined, undo, () => {})!;
	const fresh = showPluginToast("P", "just now", undefined, undo, () => {}, realNow() + 3 * 3_600_000)!;
	// Hours later, the person comes back.
	Date.now = () => realNow() + 3 * 3_600_000;
	try {
		await showAgain();
	} finally {
		Date.now = realNow;
	}
	expect(dismissed).toContain(id);
	expect(dismissed).not.toContain(fresh);
});
