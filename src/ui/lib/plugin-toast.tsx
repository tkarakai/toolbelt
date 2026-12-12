// Plugin toasts in the main window, and the ⌘ shortcut a toast's button can carry (`ui.toast-key`).
import { toast } from "sonner";
import { Kbd } from "@/components/ui/kbd";
import type { ToastAction } from "../../shared/protocol";
import { formatKey, isToastKey } from "../renderer/pure";
import { TOAST_BUTTON_MS } from "./lines";
import { isTyping } from "./uistate";

type Bound = { key: string; press: () => void };
/** Shortcuts of the toasts showing now, newest last: the newest toast with a key wins. */
const bound: Bound[] = [];
let installed = false;

/**
 * Binds toast shortcuts in this view. Only the main window calls it: it's the one that shows
 * toasts, so the popover never takes ⌘Z for a toast it can't see.
 */
export function installToastKeys() {
	if (installed) return;
	installed = true;
	// Capture, so a toast's shortcut wins over screen shortcuts while the toast shows. Text
	// fields and dialogs keep their own ⌘Z (undo typing) and the like.
	window.addEventListener(
		"keydown",
		(e) => {
			if (e.defaultPrevented || e.isComposing || isTyping(e)) return;
			const hit = [...bound].reverse().find((b) => isToastKey(b.key, e));
			if (!hit) return;
			e.preventDefault();
			e.stopPropagation();
			hit.press();
		},
		true,
	);
}

/** How long a toast without a button shows (sonner's default). */
const PLAIN_MS = 4000;

/**
 * Toasts showing now, each with when it ends by the clock. Sonner holds a toast's time while the
 * page is hidden, so one that came while the window was covered, minimized or the screen asleep
 * would show its full time (and its Undo) when the person came back hours later; shown again,
 * the page ends those whose time has passed.
 */
const live = new Map<string | number, { until: number; end: () => void }>();
let watching = false;
function watchVisibility() {
	if (watching) return;
	watching = true;
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState !== "visible") return;
		for (const { until, end } of [...live.values()]) setTimeout(end, Math.max(0, until - Date.now()));
	});
}

/**
 * Shows a plugin's toast; `send` delivers its button's event. `at` is when it was sent: a toast
 * whose time has passed by then isn't shown.
 */
export function showPluginToast(
	name: string,
	text: string,
	tone: "default" | "success" | "error" | undefined,
	action: ToastAction | undefined,
	send: (action: ToastAction) => void,
	at = Date.now(),
) {
	const until = at + (action ? TOAST_BUTTON_MS : PLAIN_MS);
	const left = until - Date.now();
	if (left <= 0) return;
	watchVisibility();
	const show = tone === "error" ? toast.error : tone === "success" ? toast.success : toast;
	const key = action && installed ? action.key : undefined;
	let entry: Bound | undefined;
	let id: string | number | undefined;
	const forget = () => {
		const i = entry ? bound.indexOf(entry) : -1;
		if (i >= 0) bound.splice(i, 1);
		if (id !== undefined) live.delete(id);
	};
	const end = () => {
		forget();
		if (id !== undefined) toast.dismiss(id);
	};
	id = show(text, {
		description: name,
		duration: left,
		...(action
			? {
					action: {
						label: key ? (
							<span className="inline-flex items-center gap-1.5">
								{action.label}
								<Kbd className="h-4 bg-background/20 text-current">{formatKey(key)}</Kbd>
							</span>
						) : (
							action.label
						),
						onClick: () => {
							forget();
							send(action);
						},
					},
				}
			: {}),
		onDismiss: forget,
		onAutoClose: forget,
	});
	live.set(id, { until, end });
	if (action && key) {
		entry = {
			key,
			press: () => {
				end();
				send(action);
			},
		};
		bound.push(entry);
	}
	return id;
}
