// The person's language and region preferences in this view (Settings → Language & region,
// src/shared/formats.ts). The renderer formats plugins' typed values and its own dates by them;
// changing one redraws every screen at once, without asking the plugins. They come with the
// settings (`settings.preferences`) and are kept here, and in localStorage so the next start
// draws with them before the settings arrive.
import { useSyncExternalStore } from "react";
import { DEFAULT_PREFERENCES, preferencesOf, samePreferences, validTimeZone, type Preferences } from "../../shared/formats";

const STORE = "toolbelt.preferences";

function initial(): Preferences {
	const zone = (() => {
		try {
			return Intl.DateTimeFormat().resolvedOptions().timeZone;
		} catch {
			return undefined;
		}
	})();
	const fallback = { ...DEFAULT_PREFERENCES, ...(validTimeZone(zone) ? { timeZone: zone } : {}) };
	try {
		const saved = globalThis.localStorage?.getItem(STORE);
		return saved ? preferencesOf(JSON.parse(saved), fallback) : fallback;
	} catch {
		return fallback;
	}
}

let current: Preferences = initial();
const listeners = new Set<() => void>();

/** The preferences this view formats by now. */
export const preferences = (): Preferences => current;

/** Takes the preferences the main process sent; every subscriber redraws when they changed. */
export function setPreferences(next: unknown) {
	const p = preferencesOf(next, current);
	if (samePreferences(p, current)) return;
	current = p;
	try {
		globalThis.localStorage?.setItem(STORE, JSON.stringify(p));
	} catch {}
	for (const l of listeners) l();
}

export function subscribePreferences(listener: () => void): () => void {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

/** The preferences, re-rendering when they change. */
export const usePreferences = (): Preferences => useSyncExternalStore(subscribePreferences, preferences, preferences);
