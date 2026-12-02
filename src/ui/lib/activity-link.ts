// Opening Settings → Agent Access → Activity on one agent change (the History screen's link from an
// agent's journal entry to its audit entries): the change's event id, plugin and time, kept here
// until Activity takes it, so the tab opens filtered to the entries that sent that event.
import { useSyncExternalStore } from "react";

export type ActivityLink = { event: string; plugin: string; at: number; label: string };

let pending: ActivityLink | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** How far around the change's time its audit entries are looked for (ms): an approval waits up to 5 minutes. */
export const AROUND_MS = 6 * 60_000;

/** Opens Agents → Activity showing the audit entries of one agent change. */
export function openActivity(link: ActivityLink) {
	pending = link;
	changed();
	location.hash = "#/toolbelt/agents";
}

/** The link waiting to be shown, until `takeActivityLink` takes it. */
export const useActivityLink = () =>
	useSyncExternalStore(
		(l) => (listeners.add(l), () => listeners.delete(l)),
		() => pending,
	);

/** Takes the waiting link (once). */
export function takeActivityLink(): ActivityLink | null {
	const link = pending;
	pending = null;
	if (link) queueMicrotask(changed);
	return link;
}
