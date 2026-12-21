import { useEffect, useState } from "react";
import { daysBefore, formatDate, formatDateTime, formatDay, formatTime, localDateOf, type Preferences } from "../../shared/formats";
import { preferences, usePreferences } from "./preferences";

export function elapsedTime(ms: number) {
  if (ms < 60000) return "just now";
  const minutes = Math.floor(ms / 60000);
  const count = minutes >= 1440 ? Math.floor(minutes / 1440) : minutes >= 60 ? Math.floor(minutes / 60) : minutes;
  const unit = minutes >= 1440 ? "day" : minutes >= 60 ? "hour" : "minute";
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** "2m ago", "3h ago", "Yesterday 2:05 PM", "Nov 12 9:30 AM" ("12 Nov 09:30"), by the person's preferences. */
export function relative(at: number, now: number, prefs: Preferences = preferences()) {
	const s = Math.max(0, Math.round((now - at) / 1000));
	if (s < 45) return "Just now";
	if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
	if (s < 6 * 3600) return `${Math.floor(s / 3600)}h ago`;
	const time = formatTime(at, prefs);
	const days = daysBefore(at, now, prefs);
	if (days === 0) return `Today ${time}`;
	if (days === 1) return `Yesterday ${time}`;
	return `${formatDay(at, prefs, now)} ${time}`;
}

/** Now, redrawn every `ms`, and when the person's preferences change (what shows times redraws with them). */
export function useNow(ms: number) {
	usePreferences();
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), ms);
		return () => clearInterval(t);
	}, [ms]);
	return now;
}


// The renderer's own dates, by the person's preferences (Settings → Language & region). Components
// that show them call `usePreferences()` so a change redraws them.

/** A moment with its date and time, for titles and details: "Dec 20, 2026, 3:05 PM" ("20 Dec 2026, 15:05"). */
export const moment = (at: number, prefs: Preferences = preferences()) => formatDateTime(at, prefs);
/** A moment's time of day: "3:05 PM", "15:05"; with `seconds`, "3:05:09 PM". */
export const timeOfDay = (at: number, seconds = false, prefs: Preferences = preferences()) => formatTime(at, prefs, seconds);
/** A moment's day, with the year only when it isn't this year's: "Dec 20", "20 Dec 2025". */
export const dayOf = (at: number, now = Date.now(), prefs: Preferences = preferences()) => formatDay(at, prefs, now);
/** A moment's date with its year: "Dec 20, 2026" ("20 Dec 2026"). */
export const dateOf = (at: number, prefs: Preferences = preferences()) => formatDate(localDateOf(at, prefs), prefs);
