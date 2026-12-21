// What the `recurrence` field's editor builds with: pure, so it's tested without a renderer.
import { RECURRENCE_LIMITS, WEEKDAYS, type Recurrence, type RecurrenceFreq, type Weekday } from "../../shared/recurrence";
import { formatTimeOfDay, formatWeekdayDate, type Preferences } from "../../shared/formats";
import { preferences } from "@/lib/preferences";

const pad = (n: number) => String(n).padStart(2, "0");
const parts = (date: string) => ({ y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)), d: Number(date.slice(8, 10)) });
/** 0 Monday … 6 Sunday, of a local date. */
export const weekdayIndex = (date: string) => {
	const { y, m, d } = parts(date);
	return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
};
export const WORKDAYS: Weekday[] = ["mo", "tu", "we", "th", "fr"];

/** A fresh rule of `freq`, on the anchor's weekday, day or date, as calendars start one. */
export function ruleFor(freq: RecurrenceFreq, anchor: string, from?: Recurrence | null): Recurrence {
	const { m, d } = parts(anchor);
	const keep = { interval: from?.freq === freq ? from.interval : 1, ...(from?.until && { until: from.until }), ...(from?.count && { count: from.count }) };
	switch (freq) {
		case "daily":
			return { freq, ...keep };
		case "weekly":
			return { freq, ...keep, byDay: [{ day: WEEKDAYS[weekdayIndex(anchor)]! }] };
		case "monthly":
			return { freq, ...keep, byMonthDay: [d] };
		case "yearly":
			return { freq, ...keep, byMonth: [m], byMonthDay: [d] };
	}
}

/** How a monthly or yearly rule picks its days, as the editor offers it. */
export type DayMode = { kind: "days"; days: number[] } | { kind: "nth"; nth: number; day: Weekday } | { kind: "weekday"; pos: number } | { kind: "other" };

export function dayMode(rule: Recurrence, anchor: string): DayMode {
	const { byDay, byMonthDay, bySetPos } = rule;
	if (bySetPos?.length === 1 && byDay && !byMonthDay && byDay.length === 5 && WORKDAYS.every((w) => byDay.some((b) => b.day === w && b.nth === undefined))) return { kind: "weekday", pos: bySetPos[0]! };
	if (bySetPos) return { kind: "other" };
	if (byDay?.length === 1 && byDay[0]!.nth !== undefined && !byMonthDay) return { kind: "nth", nth: byDay[0]!.nth, day: byDay[0]!.day };
	if (byMonthDay && !byDay) return { kind: "days", days: byMonthDay };
	if (!byDay && !byMonthDay) return { kind: "days", days: [parts(anchor).d] };
	return { kind: "other" };
}

/** A rule with its day parts set to `mode`. */
export function withDayMode(rule: Recurrence, mode: DayMode): Recurrence {
	const { byDay: _d, byMonthDay: _m, bySetPos: _p, ...rest } = rule;
	switch (mode.kind) {
		case "days":
			return { ...rest, byMonthDay: mode.days };
		case "nth":
			return { ...rest, byDay: [{ day: mode.day, nth: mode.nth }] };
		case "weekday":
			return { ...rest, byDay: WORKDAYS.map((day) => ({ day })), bySetPos: [mode.pos] };
		case "other":
			return rule;
	}
}

/** Days of the month typed as "1, 15, last" (or "-1"); undefined when one doesn't read. */
export function readMonthDays(text: string): number[] | undefined {
	const words = text.split(/[\s,;]+|\band\b/).map((w) => w.trim().toLowerCase()).filter(Boolean);
	if (!words.length) return undefined;
	const out: number[] = [];
	for (const w of words) {
		const n = w === "last" ? -1 : /^-?\d{1,2}(?:st|nd|rd|th)?$/.test(w) ? Number.parseInt(w, 10) : Number.NaN;
		if (!Number.isInteger(n) || n === 0 || n < -31 || n > 31) return undefined;
		if (!out.includes(n)) out.push(n);
	}
	return out;
}

/** Days of the month as the editor writes them: "1, 15, last". */
export const writeMonthDays = (days: number[]) => days.map((d) => (d === -1 ? "last" : String(d))).join(", ");

/** A whole number for `interval` or `count` from what was typed, within bounds; undefined when it doesn't read. */
export function readWhole(text: string, max: number = RECURRENCE_LIMITS.interval): number | undefined {
	if (!/^\s*\d+\s*$/.test(text)) return undefined;
	const n = Number(text);
	return n >= 1 && n <= max ? n : undefined;
}

/** The unit after "Every": "day" or "3 weeks". */
export const unitWord = (freq: RecurrenceFreq, n: number) => `${{ daily: "day", weekly: "week", monthly: "month", yearly: "year" }[freq]}${n === 1 ? "" : "s"}`;

/** The day before a local date: occurrences "after" it start that day. */
export function dayBefore(date: string) {
	const { y, m, d } = parts(date);
	const t = new Date(Date.UTC(y, m - 1, d - 1));
	return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** An occurrence for the preview: "Tue, Dec 8", with the year when it isn't `today`'s, and the time. */
export function occurrenceLabel(at: string, today: string, prefs: Pick<Preferences, "region" | "hourCycle"> = preferences()) {
	const { y, m, d } = parts(at);
	const text = formatWeekdayDate({ year: y, month: m, day: d }, prefs, String(y) !== today.slice(0, 4));
	if (at.length <= 10) return text;
	const [h, mi] = at.slice(11).split(":").map(Number);
	return `${text} · ${formatTimeOfDay(h!, mi!, prefs)}`;
}
