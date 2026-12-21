// How Toolbelt shows a moment (`at`, epoch ms): relative to now ("in 2h 14m", "5m ago") or as a
// compact stamp ("Mon 14:03").
// Shared by the renderer and plugins that want the same wording in plain text. Dates follow the
// preferences given (Settings → Language & region, src/shared/formats.ts); without them, US
// English formats at this process's time zone.
import { formatDate, formatStamp, formatTime, localDateOf, localPreferences, monthName, regionOf, wallClock, weekdayName, type Preferences } from "./formats";

/** "2h 14m", "45s", "3d 4h": the two largest units. */
export function duration(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
	const d = Math.floor(h / 24);
	return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** "in 2h 14m", "5m ago", "just now"; past a week, the date ("Dec 20, 2026"). */
export function relative(at: number, now = Date.now(), prefs: Preferences = localPreferences()): string {
	const diff = at - now;
	if (Math.abs(diff) < 5_000) return diff > 0 ? "in a moment" : "just now";
	if (Math.abs(diff) > 7 * 86_400_000) return formatDate(localDateOf(at, prefs), prefs);
	return diff > 0 ? `in ${duration(diff)}` : `${duration(-diff)} ago`;
}

/** How often a relative time needs redrawing to stay right. */
export const refreshEvery = (at: number, now = Date.now()) => (Math.abs(at - now) < 3_600_000 ? 1_000 : 30_000);

/**
 * A message's time, as compact as still makes sense when a chat is reopened days later: "2:03 PM"
 * today, "Mon 2:03 PM" within the past week, "Nov 20, 2:03 PM" earlier this year, else with the
 * year (`formatStamp`).
 */
export const stamp = (at: number, now = Date.now(), prefs: Preferences = localPreferences()): string => formatStamp(at, prefs, now);

/** The full date and time: "Friday, November 20, 2026 at 2:03 PM", "Friday 20 November 2026 at 14:03". */
export function fullStamp(at: number, prefs: Preferences = localPreferences()): string {
	if (!Number.isFinite(at)) return String(at);
	const w = wallClock(at, prefs.timeZone);
	const day = regionOf(prefs.region).order === "mdy" ? `${weekdayName(w.weekday)}, ${monthName(w.month)} ${w.day}, ${w.year}` : `${weekdayName(w.weekday)} ${w.day} ${monthName(w.month)} ${w.year}`;
	return `${day} at ${formatTime(at, prefs)}`;
}

/** When a stamp's wording next changes (the next midnight), in ms from now. */
export const stampRefresh = (now = Date.now()) => {
	const d = new Date(now);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - now + 1_000;
};
