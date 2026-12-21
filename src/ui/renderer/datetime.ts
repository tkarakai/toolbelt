// The date/time picker's logic, apart from React so it can be tested: reading what people type
// ("fri 5pm", "+3d", "nov 20", "2026-11-20 14:30"), reading times ("930", "2pm", "noon"), the
// month grid, presets and how a value is shown. Values are local wall-clock strings:
// `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`, never time-zone shifted.
import { formatTimeOfDay, formatWeekdayDate, type Preferences } from "../../shared/formats";
import { preferences } from "@/lib/preferences";

export type Parts = { date: string; time?: string };

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toDate = (date: string) => {
	const [y, m, d] = date.split("-").map(Number);
	return new Date(y!, m! - 1, d!);
};
export const addDays = (date: string, n: number) => {
	const d = toDate(date);
	d.setDate(d.getDate() + n);
	return isoDate(d);
};
/** Same day of month `n` months later, clamped to the month's last day (Jan 31 + 1 → Feb 28). */
export const addMonths = (date: string, n: number) => {
	const d = toDate(date);
	const day = d.getDate();
	const first = new Date(d.getFullYear(), d.getMonth() + n, 1);
	const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
	return isoDate(new Date(first.getFullYear(), first.getMonth(), Math.min(day, last)));
};

export function split(value: string): Parts | null {
	if (!value) return null;
	const [date, time] = value.split("T") as [string, string?];
	return time ? { date, time } : { date };
}
export const join = (p: Parts | null, withTime = true) => (!p ? "" : p.time && withTime ? `${p.date}T${p.time}` : p.date);

// ── reading typed times ─────────────────────────────────────────────────

/** "9" → 09:00, "930" → 09:30, "9:30", "9.30", "2pm", "2:15 p.m.", "14", "1430", "noon". Null when unreadable. */
export function parseTime(input: string): string | null {
	const t = input.trim().toLowerCase().replace(/\s+/g, " ").replace(/\./g, (_m, i: number, s: string) => (/\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "") ? ":" : ""));
	if (!t) return null;
	if (t === "noon" || t === "midday") return "12:00";
	if (t === "midnight") return "00:00";
	const m = /^(?:at )?(\d{1,2})(?::?(\d{2}))?\s*(am?|pm?)?$/.exec(t);
	if (!m) return null;
	let h = Number(m[1]);
	const min = m[2] === undefined ? 0 : Number(m[2]);
	const half = m[3]?.[0];
	if (min > 59) return null;
	if (half) {
		if (h < 1 || h > 12) return null;
		h = (h % 12) + (half === "p" ? 12 : 0);
	} else if (h > 23) return null;
	return `${pad(h)}:${pad(min)}`;
}

// ── reading typed dates ─────────────────────────────────────────────────

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "fr", "fri", "fri.", "friday" → 5. Two letters already tell every weekday apart. */
const weekday = (word: string) => {
	const w = word.replace(/\.$/, "");
	return w.length >= 2 ? WEEKDAYS.findIndex((d) => d.startsWith(w)) : -1;
};
const month = (word: string) => {
	const w = word.replace(/\.$/, "");
	return w.length >= 3 ? MONTHS.findIndex((m) => m.startsWith(w)) : -1;
};
const realDate = (y: number, m: number, d: number) => {
	const date = new Date(y, m, d);
	return date.getFullYear() === y && date.getMonth() === m && date.getDate() === d ? isoDate(date) : null;
};
/** The next date (today included) on day `d` of month `m`; this year if not past, else next.
 *  With `past`, the latest one up to today: this year's, or last year's if it's still ahead. */
const nextOn = (today: string, m: number, d: number, past = false) => {
	const y = toDate(today).getFullYear();
	const here = realDate(y, m, d);
	if (past) return here && here <= today ? here : realDate(y - 1, m, d);
	return here && here >= today ? here : realDate(y + 1, m, d);
};

/** The date part alone: "today", "fri", "next fri", "last fri", "+3d", "in 2 weeks", "3d ago",
 *  "-2w", "nov 20", "11/20", "2026-11-20", "20". With `past`, a date that could be either way
 *  ("fri", "nov 20", "20") is the latest one up to today rather than the next one. */
function parseDay(t: string, today: string, past = false): string | null {
	if (!t || t === "today" || t === "tod" || t === "now") return today;
	if (t === "tomorrow" || t === "tmr" || t === "tom" || t === "tmrw") return addDays(today, 1);
	if (t === "yesterday") return addDays(today, -1);
	if (t === "next week") return addDays(today, ((8 - toDate(today).getDay()) % 7) || 7);
	if (t === "next month") return addMonths(today, 1);
	if (t === "weekend" || t === "this weekend") {
		const dow = toDate(today).getDay();
		return dow === 6 || dow === 0 ? today : addDays(today, 6 - dow);
	}
	if (t === "end of month" || t === "eom") {
		const d = toDate(today);
		return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
	}
	// Offsets: "+3d", "3d", "in 3 days", "2w", "+1m", "in a week"; back: "-3d", "3 days ago".
	const off = /^(\+|-|in )?(\d+|an?) ?(d|day|days|w|wk|wks|week|weeks|m|mo|month|months|y|yr|year|years)( ago)?$/.exec(t);
	if (off && !(off[1] && off[4])) {
		const n = (off[2] === "a" || off[2] === "an" ? 1 : Number(off[2])) * (off[1] === "-" || off[4] ? -1 : 1);
		const u = off[3]![0];
		if (u === "d") return addDays(today, n);
		if (u === "w") return addDays(today, 7 * n);
		if (u === "m") return addMonths(today, n);
		return addMonths(today, 12 * n);
	}
	// Weekdays: "fri" is the next Friday (today counts), "next fri" the one after this week's;
	// "last fri" the latest one before today. With `past`, "fri" is the latest one (today counts).
	const wd = /^(next |this |last )?([a-z.]+)$/.exec(t);
	if (wd) {
		const dow = weekday(wd[2]!);
		if (dow >= 0) {
			const ahead = (dow - toDate(today).getDay() + 7) % 7;
			const back = (toDate(today).getDay() - dow + 7) % 7;
			if (wd[1] === "last ") return addDays(today, -(back || 7));
			if (past && !wd[1]) return addDays(today, -back);
			return addDays(today, wd[1] === "next " ? ahead + 7 : ahead);
		}
	}
	// ISO: 2026-11-20.
	const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
	if (iso) return realDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
	// "nov 20", "november 20 2026", "20 nov", "20 november, 2026".
	const md = /^([a-z.]+) (\d{1,2})(?:st|nd|rd|th)?,? ?(\d{4})?$/.exec(t) ?? null;
	const dm = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z.]+),? ?(\d{4})?$/.exec(t) ?? null;
	const named = md ? { m: month(md[1]!), d: Number(md[2]), y: md[3] } : dm ? { m: month(dm[2]!), d: Number(dm[1]), y: dm[3] } : null;
	if (named && named.m >= 0) return named.y ? realDate(Number(named.y), named.m, named.d) : nextOn(today, named.m, named.d, past);
	// Numeric month/day ("11/20", "11/20/2026"), as written in the US.
	const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t);
	if (slash) {
		const [m, d] = [Number(slash[1]) - 1, Number(slash[2])];
		if (!slash[3]) return nextOn(today, m, d, past);
		const y = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]);
		return realDate(y, m, d);
	}
	// A day of the month alone: "20" is the next 20th (with `past`, the latest one).
	const dom = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(t);
	if (dom) {
		const d = Number(dom[1]);
		const now = toDate(today);
		for (let i = 0; i < 12; i++) {
			const c = realDate(now.getFullYear(), now.getMonth() + (past ? -i : i), d);
			if (c && (past ? c <= today : c >= today)) return c;
		}
	}
	return null;
}

/**
 * What a person typed, as a date with an optional time. A time alone means today at that time.
 * `today` is the local `YYYY-MM-DD`; `past` reads dates that could go either way as past ones.
 * Null when it can't be read.
 */
export function parseInput(input: string, today: string, past = false): Parts | null {
	const t = input.trim().toLowerCase().replace(/\s+/g, " ").replace(/,$/, "");
	if (!t) return null;
	// ISO with a time: 2026-11-20T14:30 or 2026-11-20 14:30.
	const isoTime = /^(\d{4}-\d{1,2}-\d{1,2})[t ](.+)$/.exec(t);
	if (isoTime) {
		const date = parseDay(isoTime[1]!, today, past);
		const time = parseTime(isoTime[2]!);
		return date && time ? { date, time } : null;
	}
	const whole = parseDay(t, today, past);
	if (whole) return { date: whole };
	const time = parseTime(t);
	if (time) return { date: today, time };
	// A date followed by a time ("fri 5pm", "tomorrow at 9:30", "nov 20 14:00"): try each split.
	const words = t.split(" ");
	for (let i = words.length - 1; i > 0; i--) {
		const tail = words.slice(i).join(" ").replace(/^at /, "");
		const head = words.slice(0, i).join(" ").replace(/,$/, "").replace(/ at$/, "");
		const tm = parseTime(tail);
		if (!tm) continue;
		const date = parseDay(head, today, past);
		if (date) return { date, time: tm };
	}
	return null;
}

// ── the month grid ──────────────────────────────────────────────────────

/** The person's first day of the week (0 Sunday … 6 Saturday; Settings → Language & region). */
export const weekStart = (prefs: Pick<Preferences, "firstDayOfWeek"> = preferences()): number => prefs.firstDayOfWeek;

/** Six weeks of dates covering the month of `date` (`YYYY-MM-DD`), starting on `start`. */
export function monthGrid(date: string, start: number): string[] {
	const d = toDate(date);
	const first = new Date(d.getFullYear(), d.getMonth(), 1);
	const lead = (first.getDay() - start + 7) % 7;
	const origin = isoDate(new Date(first.getFullYear(), first.getMonth(), 1 - lead));
	return Array.from({ length: 42 }, (_, i) => addDays(origin, i));
}

export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7);

/** Moves keyboard focus in the grid: arrows by day/week, Page keys by month (with ⇧, year), Home/End to the week's ends. */
export function moveFocus(date: string, key: string, shift: boolean, start: number): string | null {
	switch (key) {
		case "ArrowLeft":
			return addDays(date, -1);
		case "ArrowRight":
			return addDays(date, 1);
		case "ArrowUp":
			return addDays(date, -7);
		case "ArrowDown":
			return addDays(date, 7);
		case "PageUp":
			return addMonths(date, shift ? -12 : -1);
		case "PageDown":
			return addMonths(date, shift ? 12 : 1);
		case "Home":
			return addDays(date, -((toDate(date).getDay() - start + 7) % 7));
		case "End":
			return addDays(date, 6 - ((toDate(date).getDay() - start + 7) % 7));
	}
	return null;
}

// ── presets and display ─────────────────────────────────────────────────

export type Preset = { label: string; value: string };

/** Today, Tomorrow, the coming Monday and a week from today (dates only). */
export function defaultPresets(today: string): Preset[] {
	return [
		{ label: "Today", value: today },
		{ label: "Tomorrow", value: addDays(today, 1) },
		{ label: "Next Monday", value: parseDay("next week", today)! },
		{ label: "In a week", value: addDays(today, 7) },
	];
}

/** "2:30 PM" or "14:30", as the person's clock shows times. */
export const formatTime = (time: string, prefs: Pick<Preferences, "hourCycle"> = preferences()) => {
	const [h, m] = time.split(":").map(Number);
	return formatTimeOfDay(h!, m!, prefs);
};

/** How near today a date may be and still be written without its year (about three months). */
export const YEARLESS_DAYS = 90;

/**
 * "Fri, Nov 20" or "Fri, Nov 20, 2027" ("Fri 20 Nov"), plus the time when there is one. A date
 * written without its year reads as the nearest one with that day and month, so the year is
 * left out only within `YEARLESS_DAYS` of today, before or after, where that reading is always
 * right (across New Year too); further away it shows, this year or not.
 */
export function formatValue(p: Parts, today: string, prefs: Pick<Preferences, "region" | "hourCycle"> = preferences()): string {
	const [year, month, day] = p.date.split("-").map(Number);
	const days = Math.abs(Math.round((toDate(p.date).getTime() - toDate(today).getTime()) / 86_400_000));
	const text = formatWeekdayDate({ year: year!, month: month!, day: day! }, prefs, days > YEARLESS_DAYS);
	return p.time ? `${text} · ${formatTime(p.time, prefs)}` : text;
}

/** "Today", "Tomorrow", "Yesterday", "in 5 days", "3 days ago", "in 2 weeks"; null past ~2 months. */
export function relativeDay(date: string, today: string): string | null {
	const days = Math.round((toDate(date).getTime() - toDate(today).getTime()) / 86_400_000);
	if (days === 0) return "Today";
	if (days === 1) return "Tomorrow";
	if (days === -1) return "Yesterday";
	const n = Math.abs(days);
	const span = n < 14 ? `${n} days` : n < 63 ? `${Math.round(n / 7)} weeks` : null;
	if (!span) return null;
	return days > 0 ? `in ${span}` : `${span} ago`;
}
