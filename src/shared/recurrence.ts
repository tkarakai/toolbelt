// Repeat rules (`Recurrence`): a structured subset of the iCalendar repeat rule (RFC 5545 RRULE)
// on local wall-clock dates, shared by the `recurrence` form field (capability
// `ui.recurrence-field`) and the plugins that schedule from it, so the field's preview and a
// plugin's dates always agree. Pure: no clock, no time zone, no locale; dates are local
// `YYYY-MM-DD` strings (with `THH:MM` when the anchor has a time).
//
// A rule repeats from an anchor, the date it counts from. Periods (days, weeks from Monday,
// months, years) are counted from the anchor's, every `interval` of them; each period's matching
// dates on or after the anchor are occurrences, so the anchor itself is one only when it matches.
// Left out, a period's dates default to the anchor's: its weekday (weekly), its day of the month
// (monthly) or its day and month (yearly). A day of the month that doesn't exist in a month (the
// 31st, Feb 29) falls on the month's last day. Occurrences keep the anchor's time of day.

export type Weekday = "mo" | "tu" | "we" | "th" | "fr" | "sa" | "su";
export const WEEKDAYS: readonly Weekday[] = ["mo", "tu", "we", "th", "fr", "sa", "su"];

export type RecurrenceFreq = "daily" | "weekly" | "monthly" | "yearly";
export const RECURRENCE_FREQS: readonly RecurrenceFreq[] = ["daily", "weekly", "monthly", "yearly"];

/**
 * A repeat rule. `byDay`'s `nth` (1 to 5, or -1 to -5 counting from the end) picks that weekday
 * of the month (monthly, yearly); without it every such weekday counts. `byMonthDay` days are 1
 * to 31, or -1 (the last day) to -31. `byMonth` months are 1 to 12. `bySetPos` picks among each
 * period's dates (-1: the last), with `byDay` or `byMonthDay`. When both `byDay` and
 * `byMonthDay` are given, a date must match both. `until` (a local date, inclusive) or `count`
 * (occurrences in all, from the anchor) ends it.
 */
export type Recurrence = {
	freq: RecurrenceFreq;
	interval: number;
	byDay?: { day: Weekday; nth?: number }[];
	byMonthDay?: number[];
	byMonth?: number[];
	bySetPos?: number[];
	until?: string;
	count?: number;
};

export const RECURRENCE_LIMITS = {
	/** The largest `interval`. */
	interval: 999,
	/** The largest `count`. */
	count: 9999,
	/** Periods looked through before giving up on finding more occurrences. */
	periods: 20000,
	/** The most `choices` a `recurrence` field offers besides rules (`ui.recurrence-choices`). */
	choices: 8,
} as const;

// ── local dates ─────────────────────────────────────────────────────────

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
type Ymd = { y: number; m: number; d: number };
const ymd = (s: string): Ymd => ({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)), d: Number(s.slice(8, 10)) });
const fmt = ({ y, m, d }: Ymd) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
/** Days since 1970-01-01 (UTC arithmetic, so no time zone or daylight saving shifts it). */
const dayNumber = ({ y, m, d }: Ymd) => Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
const fromDayNumber = (n: number): Ymd => {
	const t = new Date(n * 86_400_000);
	return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** 0 Monday … 6 Sunday. */
const weekdayOf = (date: Ymd) => (((dayNumber(date) + 3) % 7) + 7) % 7;

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d))?$/;
/** Whether `s` is a real local date (`YYYY-MM-DD`), with a time (`THH:MM`) when `time`. */
export function isLocalDate(s: unknown, time = false): s is string {
	if (typeof s !== "string") return false;
	const m = DATE.exec(s);
	if (!m || (!time && m[4] !== undefined)) return false;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	return mo >= 1 && mo <= 12 && d >= 1 && d <= daysIn(y, mo);
}

/** A date with or without a time, as a sortable key (a date alone is its day's start). */
const key = (s: string) => (s.length === 10 ? `${s}T00:00` : s);

// ── checking ────────────────────────────────────────────────────────────

const int = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const nonZero = (v: unknown, hi: number) => int(v, -hi, hi) && v !== 0;
const distinct = (xs: unknown[]) => new Set(xs.map((x) => JSON.stringify(x))).size === xs.length;

/**
 * What's wrong with a rule, as a property path and a reason ("byDay[1].nth: 1 to 5 or -1 to -5"),
 * or undefined when it's a valid `Recurrence`.
 */
export function recurrenceProblem(rule: unknown): string | undefined {
	if (!rule || typeof rule !== "object" || Array.isArray(rule)) return "a rule is an object";
	const r = rule as Record<string, unknown>;
	const known = ["freq", "interval", "byDay", "byMonthDay", "byMonth", "bySetPos", "until", "count"];
	const extra = Object.keys(r).find((k) => !known.includes(k));
	if (extra) return `${extra}: not part of a rule`;
	if (!RECURRENCE_FREQS.includes(r.freq as RecurrenceFreq)) return `freq: one of ${RECURRENCE_FREQS.join(", ")}`;
	if (!int(r.interval, 1, RECURRENCE_LIMITS.interval)) return `interval: a whole number, 1 to ${RECURRENCE_LIMITS.interval}`;
	const list = (name: string, max: number, item: (v: unknown, i: number) => string | undefined) => {
		const v = r[name];
		if (v === undefined) return undefined;
		if (!Array.isArray(v) || !v.length || v.length > max) return `${name}: a list of 1 to ${max}`;
		if (!distinct(v)) return `${name}: each entry once`;
		for (let i = 0; i < v.length; i++) {
			const problem = item(v[i], i);
			if (problem) return `${name}[${i}]${problem}`;
		}
		return undefined;
	};
	const nthAllowed = r.freq === "monthly" || r.freq === "yearly";
	const problem =
		list("byDay", 35, (v) => {
			if (!v || typeof v !== "object" || Array.isArray(v)) return ": { day, nth? }";
			const e = v as Record<string, unknown>;
			if (Object.keys(e).some((k) => k !== "day" && k !== "nth")) return ": { day, nth? }";
			if (!WEEKDAYS.includes(e.day as Weekday)) return `.day: one of ${WEEKDAYS.join(", ")}`;
			if (e.nth !== undefined && !nthAllowed) return ".nth: only for monthly and yearly rules";
			if (e.nth !== undefined && !nonZero(e.nth, 5)) return ".nth: 1 to 5 or -1 to -5";
			return undefined;
		}) ??
		list("byMonthDay", 31, (v) => (nonZero(v, 31) ? undefined : ": 1 to 31 or -1 to -31")) ??
		list("byMonth", 12, (v) => (int(v, 1, 12) ? undefined : ": 1 to 12")) ??
		list("bySetPos", 31, (v) => (nonZero(v, 366) ? undefined : ": 1 to 366 or -1 to -366"));
	if (problem) return problem;
	if (r.byMonthDay !== undefined && r.freq === "weekly") return "byMonthDay: not for weekly rules";
	if (r.bySetPos !== undefined && r.byDay === undefined && r.byMonthDay === undefined) return "bySetPos: needs byDay or byMonthDay";
	if (r.until !== undefined && !isLocalDate(r.until)) return "until: a local date, YYYY-MM-DD";
	if (r.count !== undefined && !int(r.count, 1, RECURRENCE_LIMITS.count)) return `count: a whole number, 1 to ${RECURRENCE_LIMITS.count}`;
	if (r.until !== undefined && r.count !== undefined) return "until, count: one or the other";
	return undefined;
}

export const isRecurrence = (rule: unknown): rule is Recurrence => recurrenceProblem(rule) === undefined;

// ── expanding ───────────────────────────────────────────────────────────

/** A day of the month in a month: negative counts from the end; past the end it's the last day. */
const monthDay = (y: number, m: number, day: number) => {
	const last = daysIn(y, m);
	return day > 0 ? Math.min(day, last) : Math.max(1, last + day + 1);
};

/** The dates of month `y`/`m` that the rule's day parts pick (the anchor's day when it has none). */
function inMonth(rule: Recurrence, y: number, m: number, anchor: Ymd): number[] {
	const byMonthDay = rule.byMonthDay?.map((d) => monthDay(y, m, d));
	let byDay: number[] | undefined;
	if (rule.byDay) {
		const last = daysIn(y, m);
		const days = new Set<number>();
		for (const { day, nth } of rule.byDay) {
			const wd = WEEKDAYS.indexOf(day);
			const all: number[] = [];
			for (let d = 1; d <= last; d++) if (weekdayOf({ y, m, d }) === wd) all.push(d);
			if (nth === undefined) all.forEach((d) => days.add(d));
			else {
				const pick = nth > 0 ? all[nth - 1] : all[all.length + nth];
				if (pick !== undefined) days.add(pick);
			}
		}
		byDay = [...days];
	}
	if (byMonthDay && byDay) return [...new Set(byMonthDay)].filter((d) => byDay!.includes(d));
	return [...new Set(byMonthDay ?? byDay ?? [monthDay(y, m, anchor.d)])];
}

/** One period's candidate dates (day numbers), sorted, before `bySetPos`. */
function period(rule: Recurrence, k: number, anchor: Ymd): number[] {
	const months = () => (rule.byMonth ?? [anchor.m]).filter((m) => m >= 1 && m <= 12);
	const inMonths = (m: number) => !rule.byMonth || rule.byMonth.includes(m);
	switch (rule.freq) {
		case "daily": {
			const n = dayNumber(anchor) + k * rule.interval;
			const date = fromDayNumber(n);
			const wd = WEEKDAYS[weekdayOf(date)]!;
			const ok =
				inMonths(date.m) &&
				(!rule.byDay || rule.byDay.some((b) => b.day === wd)) &&
				(!rule.byMonthDay || rule.byMonthDay.some((d) => monthDay(date.y, date.m, d) === date.d));
			return ok ? [n] : [];
		}
		case "weekly": {
			const monday = dayNumber(anchor) - weekdayOf(anchor) + k * rule.interval * 7;
			const days = rule.byDay ? rule.byDay.map((b) => WEEKDAYS.indexOf(b.day)) : [weekdayOf(anchor)];
			return [...new Set(days)]
				.sort((a, b) => a - b)
				.map((wd) => monday + wd)
				.filter((n) => inMonths(fromDayNumber(n).m));
		}
		case "monthly": {
			const total = anchor.y * 12 + (anchor.m - 1) + k * rule.interval;
			const y = Math.floor(total / 12);
			const m = (total % 12) + 1;
			if (!inMonths(m)) return [];
			return inMonth(rule, y, m, anchor)
				.sort((a, b) => a - b)
				.map((d) => dayNumber({ y, m, d }));
		}
		case "yearly": {
			const y = anchor.y + k * rule.interval;
			return [...new Set(months())]
				.sort((a, b) => a - b)
				.flatMap((m) => inMonth(rule, y, m, anchor).sort((a, b) => a - b).map((d) => dayNumber({ y, m, d })));
		}
	}
}

/**
 * The rule's occurrences from `anchor` (a local date, maybe with a time, which every occurrence
 * keeps), in order: those after `after` when given (a local date or date and time; a date alone
 * is that day's start), at most `limit` (default 10), stopping at the rule's `until` or `count`.
 * An invalid rule or anchor has none.
 */
export function occurrences(rule: Recurrence, anchor: string, opts: { after?: string; limit?: number } = {}): string[] {
	if (!isRecurrence(rule) || !isLocalDate(anchor, true)) return [];
	const limit = Math.max(0, Math.min(opts.limit ?? 10, 1000));
	const time = anchor.length > 10 ? anchor.slice(10) : "";
	const start = ymd(anchor);
	const first = dayNumber(start);
	const until = rule.until ? dayNumber(ymd(rule.until)) : Infinity;
	const after = opts.after ? key(opts.after) : undefined;
	const out: string[] = [];
	let counted = 0;
	for (let k = 0; k < RECURRENCE_LIMITS.periods && out.length < limit; k++) {
		let dates = period(rule, k, start);
		if (rule.bySetPos) {
			const picked = new Set<number>();
			for (const pos of rule.bySetPos) {
				const d = pos > 0 ? dates[pos - 1] : dates[dates.length + pos];
				if (d !== undefined) picked.add(d);
			}
			dates = [...picked].sort((a, b) => a - b);
		}
		for (const n of dates) {
			if (n < first) continue;
			if (n > until) return out;
			counted++;
			if (rule.count !== undefined && counted > rule.count) return out;
			const s = `${fmt(fromDayNumber(n))}${time}`;
			if (after === undefined || key(s) > after) out.push(s);
			if (out.length >= limit) return out;
		}
		// Past the end date with nothing left: stop early.
		if (until !== Infinity && dates.length && dates[dates.length - 1]! > until) return out;
	}
	return out;
}

/** The rule's first occurrence after `after` (see `occurrences`), if any. */
export const nextOccurrence = (rule: Recurrence, anchor: string, after: string): string | undefined => occurrences(rule, anchor, { after, limit: 1 })[0];

// ── describing ──────────────────────────────────────────────────────────

const DAY_NAMES: Record<Weekday, string> = { mo: "Monday", tu: "Tuesday", we: "Wednesday", th: "Thursday", fr: "Friday", sa: "Saturday", su: "Sunday" };
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WORKDAYS: Weekday[] = ["mo", "tu", "we", "th", "fr"];

const and = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const ordinal = (n: number) => {
	const t = n % 100;
	return `${n}${t >= 11 && t <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
};
const NTH_WORDS: Record<number, string> = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", [-1]: "last", [-2]: "second to last", [-3]: "third to last", [-4]: "fourth to last", [-5]: "fifth to last" };
const nthWord = (n: number) => NTH_WORDS[n] ?? `${n}`;
const monthDayWord = (d: number) => (d === -1 ? "last day" : d < 0 ? `${nthWord(d)} day` : ordinal(d));
const isWorkdays = (days: { day: Weekday; nth?: number }[]) => days.length === 5 && days.every((b) => b.nth === undefined) && WORKDAYS.every((w) => days.some((b) => b.day === w));
const sortedDays = (days: { day: Weekday; nth?: number }[]) => [...days].sort((a, b) => WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day));
const every = (n: number, one: string, many: string) => (n === 1 ? one : n === 2 ? `Every other ${one.replace(/^Every /, "").toLowerCase()}` : `Every ${n} ${many}`);
const shortDate = (s: string) => {
	const { y, m, d } = ymd(s);
	return `${MONTH_NAMES[m - 1]!.slice(0, 3)} ${d}, ${y}`;
};

/** The day parts of a monthly or yearly rule: "the 1st and 15th", "the 2nd Tuesday", "the last weekday". */
function daysWords(rule: Recurrence): string | undefined {
	const pos = rule.bySetPos;
	if (pos && rule.byDay && isWorkdays(rule.byDay) && !rule.byMonthDay) return `the ${and(pos.map((p) => (p === 1 ? "first" : nthWord(p))))} weekday`;
	const parts: string[] = [];
	if (rule.byDay) {
		const named = sortedDays(rule.byDay);
		const nth = named.filter((b) => b.nth !== undefined);
		const all = named.filter((b) => b.nth === undefined);
		if (nth.length) parts.push(`the ${and(nth.map((b) => `${nthWord(b.nth!)} ${DAY_NAMES[b.day]}`))}`);
		if (all.length) parts.push(isWorkdays(all) ? "every weekday" : `every ${and(all.map((b) => DAY_NAMES[b.day]))}`);
	}
	if (rule.byMonthDay) parts.push(`the ${and(rule.byMonthDay.map(monthDayWord))}`);
	if (!parts.length) return undefined;
	const words = and(parts);
	return pos ? `${words}, the ${and(pos.map((p) => nthWord(p)))} of them` : words;
}

/** A rule in words: "Every 2 weeks on Monday and Thursday", "Monthly on the 2nd Tuesday", "Yearly on December 10, until Dec 31, 2030". */
export function describeRecurrence(rule: Recurrence): string {
	if (!isRecurrence(rule)) return "Repeats";
	let text: string;
	const days = rule.byDay ? sortedDays(rule.byDay) : undefined;
	switch (rule.freq) {
		case "daily":
			if (days && isWorkdays(days) && rule.interval === 1) text = "Every weekday";
			else {
				text = rule.interval === 1 ? "Every day" : `Every ${rule.interval} days`;
				if (days) text += ` on ${and(days.map((b) => DAY_NAMES[b.day]))}`;
			}
			break;
		case "weekly":
			if (days && isWorkdays(days)) text = rule.interval === 1 ? "Every weekday" : `Every ${rule.interval === 2 ? "other" : `${rule.interval}`} week on weekdays`;
			else if (days?.length === 1) text = rule.interval === 1 ? `Every ${DAY_NAMES[days[0]!.day]}` : rule.interval === 2 ? `Every other ${DAY_NAMES[days[0]!.day]}` : `Every ${rule.interval} weeks on ${DAY_NAMES[days[0]!.day]}`;
			else {
				text = every(rule.interval, "Every week", "weeks");
				if (days) text += ` on ${and(days.map((b) => DAY_NAMES[b.day]))}`;
			}
			break;
		case "monthly": {
			text = rule.interval === 1 ? "Monthly" : every(rule.interval, "Every month", "months");
			const words = daysWords(rule);
			if (words) text += ` on ${words}`;
			break;
		}
		case "yearly": {
			text = rule.interval === 1 ? "Yearly" : every(rule.interval, "Every year", "years");
			const months = rule.byMonth ? [...rule.byMonth].sort((a, b) => a - b).map((m) => MONTH_NAMES[m - 1]!) : undefined;
			const plainDays = !rule.byDay && !rule.bySetPos && rule.byMonthDay?.every((d) => d > 0);
			if (months && plainDays) text += ` on ${and(months.flatMap((mo) => rule.byMonthDay!.map((d) => `${mo} ${d}`)))}`;
			else {
				const words = daysWords(rule);
				if (words) text += ` on ${words}`;
				if (months) text += `${words ? " of" : " in"} ${and(months)}`;
			}
			break;
		}
	}
	if (rule.until) text += `, until ${shortDate(rule.until)}`;
	if (rule.count) text += rule.count === 1 ? ", once" : `, ${rule.count} times`;
	return text;
}

// ── reading typed rules ─────────────────────────────────────────────────

const DAY_WORDS: Record<string, Weekday> = {
	mo: "mo", mon: "mo", monday: "mo", mondays: "mo",
	tu: "tu", tue: "tu", tues: "tu", tuesday: "tu", tuesdays: "tu",
	we: "we", wed: "we", weds: "we", wednesday: "we", wednesdays: "we",
	th: "th", thu: "th", thur: "th", thurs: "th", thursday: "th", thursdays: "th",
	fr: "fr", fri: "fr", friday: "fr", fridays: "fr",
	sa: "sa", sat: "sa", saturday: "sa", saturdays: "sa",
	su: "su", sun: "su", sunday: "su", sundays: "su",
};
const MONTH_WORDS: Record<string, number> = Object.fromEntries(
	MONTH_NAMES.flatMap((name, i) => [[name.toLowerCase(), i + 1], [name.slice(0, 3).toLowerCase(), i + 1], ...(name === "September" ? [["sept", 9]] : [])]),
);
const NTH_INPUT: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, last: -1 };
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

const day = (w: string) => DAY_WORDS[w];
const month = (w: string) => MONTH_WORDS[w];
const num = (w: string | undefined) => (w === undefined ? undefined : /^\d+$/.test(w) ? Number(w) : w === "other" ? 2 : NUMBER_WORDS[w]);

/** "mon, wed and fri" → [mo, we, fr]; undefined unless every word is a day. */
function dayList(text: string): Weekday[] | undefined {
	const t = text.trim();
	if (t === "weekdays" || t === "weekday" || t === "workdays" || t === "business days" || t === "business day") return [...WORKDAYS];
	if (t === "weekends" || t === "weekend") return ["sa", "su"];
	const words = t.split(/\s*(?:,|\band\b|&|\+|\/)\s*|\s+/).filter(Boolean);
	if (!words.length) return undefined;
	const days = words.map(day);
	if (days.some((d) => d === undefined)) return undefined;
	return [...new Set(days as Weekday[])].sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
}

/** "1st and 15th", "15", "last day" → days of the month. */
function monthDayList(text: string): number[] | undefined {
	const words = text.trim().replace(/^the\s+/, "").split(/\s*(?:,|\band\b|&)\s*(?:the\s+)?/).filter(Boolean);
	if (!words.length) return undefined;
	const out: number[] = [];
	for (const w of words) {
		const m = /^(\d{1,2})(?:st|nd|rd|th)?(?:\s+day)?$/.exec(w);
		if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31) out.push(Number(m[1]));
		else if (/^last(?:\s+day)?$/.test(w)) out.push(-1);
		else return undefined;
	}
	return [...new Set(out)];
}

type DayPart = Pick<Recurrence, "byDay" | "byMonthDay" | "bySetPos">;

/** A monthly day part: "the 2nd tue", "the last friday", "the 1st and 15th", "the last day", "the last weekday". */
function monthPart(text: string): DayPart | undefined {
	const t = text.trim().replace(/^(?:on\s+)?(?:the\s+)?/, "").replace(/\s+of\s+(?:the|each|every)\s+month$/, "");
	let m = /^(first|1st|last)\s+(?:weekday|business day|workday|working day)$/.exec(t);
	if (m) return { byDay: WORKDAYS.map((d) => ({ day: d })), bySetPos: [NTH_INPUT[m[1]!]!] };
	m = /^(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\s+([a-z]+)$/.exec(t);
	if (m && day(m[2]!)) return { byDay: [{ day: day(m[2]!)!, nth: NTH_INPUT[m[1]!]! }] };
	const days = monthDayList(t);
	return days ? { byMonthDay: days } : undefined;
}

/** "dec 10", "december 10th", "10 dec" → month and day. */
function monthAndDay(text: string): { m: number; d: number } | undefined {
	const t = text.trim();
	let m = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?$/.exec(t);
	if (m && month(m[1]!)) return { m: month(m[1]!)!, d: Number(m[2]) };
	m = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+)$/.exec(t);
	if (m && month(m[2]!)) return { m: month(m[2]!)!, d: Number(m[1]) };
	return undefined;
}

/** An end date: "2027-12-31", "dec 31 2027", "dec 31, 2027", "31 dec 2027". */
function endDate(text: string): string | undefined {
	const t = text.trim().replace(/,/g, " ").replace(/\s+/g, " ");
	if (isLocalDate(t)) return t;
	let m = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)? (\d{4})$/.exec(t);
	if (m && month(m[1]!)) {
		const s = `${m[3]}-${pad(month(m[1]!)!)}-${pad(Number(m[2]))}`;
		return isLocalDate(s) ? s : undefined;
	}
	m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+) (\d{4})$/.exec(t);
	if (m && month(m[2]!)) {
		const s = `${m[3]}-${pad(month(m[2]!)!)}-${pad(Number(m[1]))}`;
		return isLocalDate(s) ? s : undefined;
	}
	return undefined;
}

/** The repeat part of a typed rule, without its end. */
function body(t: string): Recurrence | undefined {
	const rule = (freq: RecurrenceFreq, interval = 1, parts: DayPart & { byMonth?: number[] } = {}): Recurrence | undefined =>
		interval >= 1 && interval <= RECURRENCE_LIMITS.interval ? { freq, interval, ...parts } : undefined;
	const n = "(\\d+|other|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
	let m: RegExpExecArray | null;

	if (/^(?:daily|every day|each day|everyday)$/.test(t)) return rule("daily");
	if ((m = new RegExp(`^every ${n} days?$`).exec(t))) return rule("daily", num(m[1]));
	if (/^(?:every |each |on )?(?:weekday|weekdays|workday|workdays|business day|business days|working day|working days)$/.test(t)) return rule("weekly", 1, { byDay: WORKDAYS.map((d) => ({ day: d })) });
	if (/^(?:every |each )?weekends?$/.test(t)) return rule("weekly", 1, { byDay: [{ day: "sa" }, { day: "su" }] });

	// Weekly, maybe on days: "weekly", "every 2 weeks on mon and thu", "biweekly on fri".
	const onDays = (rest: string | undefined) => (rest === undefined ? {} : dayList(rest) ? { byDay: dayList(rest)!.map((d) => ({ day: d })) } : undefined);
	if ((m = /^(weekly|biweekly|fortnightly|every week|each week)(?:\s+on\s+(.+))?$/.exec(t))) {
		const parts = onDays(m[2]);
		return parts && rule("weekly", m[1] === "biweekly" || m[1] === "fortnightly" ? 2 : 1, parts);
	}
	if ((m = new RegExp(`^every ${n} weeks?(?:\\s+on\\s+(.+))?$`).exec(t))) {
		const parts = onDays(m[2]);
		return parts && rule("weekly", num(m[1]), parts);
	}
	// "every mon and thu", "every other friday", "mondays and thursdays", "on fridays".
	if ((m = new RegExp(`^(?:every|each|on)\\s+(?:${n}\\s+)?(.+)$`).exec(t)) && dayList(m[2]!)) return rule("weekly", num(m[1]) ?? 1, { byDay: dayList(m[2]!)!.map((d) => ({ day: d })) });
	if (dayList(t) && /s$/.test(t.split(/\s+/).at(-1)!)) return rule("weekly", 1, { byDay: dayList(t)!.map((d) => ({ day: d })) });

	// Monthly: "monthly", "every 3 months on the 1st", "quarterly", "monthly on the 2nd tue".
	const onMonth = (rest: string | undefined) => (rest === undefined ? {} : monthPart(rest));
	if ((m = /^(monthly|every month|each month|quarterly|bimonthly)(?:\s+on\s+(.+))?$/.exec(t))) {
		const parts = onMonth(m[2]);
		return parts && rule("monthly", m[1] === "quarterly" ? 3 : m[1] === "bimonthly" ? 2 : 1, parts);
	}
	if ((m = new RegExp(`^every ${n} months?(?:\\s+on\\s+(.+))?$`).exec(t))) {
		const parts = onMonth(m[2]);
		return parts && rule("monthly", num(m[1]), parts);
	}
	// "the 2nd tuesday of every month", "last day of the month", "every last friday", "the 15th of each month".
	if ((m = /^(?:every\s+|each\s+|on\s+)?(?:the\s+)?(.+?)\s+of\s+(?:every|each|the)\s+month$/.exec(t)) && monthPart(m[1]!)) return rule("monthly", 1, monthPart(m[1]!)!);
	if ((m = /^(?:every|each)\s+(?:the\s+)?((?:first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\s+.+)$/.exec(t)) && monthPart(m[1]!) && !monthPart(m[1]!)!.byMonthDay) return rule("monthly", 1, monthPart(m[1]!)!);

	// Yearly: "yearly", "every 2 years", "dec 10 yearly", "every dec 10", "yearly on december 10",
	// "4th thu of nov", "every year on the 4th thursday of november", "annually in march".
	const yearlyWord = "(?:yearly|annually|every year|each year)";
	const yearlyOn = (rest: string, interval: number) => {
		const md = monthAndDay(rest);
		if (md) return md.d <= 31 ? rule("yearly", interval, { byMonth: [md.m], byMonthDay: [md.d] }) : undefined;
		const of = /^(?:the\s+)?(.+?)\s+(?:of|in)\s+([a-z]+)$/.exec(rest);
		if (of && month(of[2]!)) {
			const part = monthPart(of[1]!);
			return part && rule("yearly", interval, { ...part, byMonth: [month(of[2]!)!] });
		}
		const mo = month(rest.replace(/^in\s+/, ""));
		return mo ? rule("yearly", interval, { byMonth: [mo] }) : undefined;
	};
	if (new RegExp(`^${yearlyWord}$`).test(t)) return rule("yearly");
	if ((m = new RegExp(`^every ${n} years?$`).exec(t))) return rule("yearly", num(m[1]));
	if ((m = new RegExp(`^${yearlyWord}\\s+(?:on\\s+)?(.+)$`).exec(t))) return yearlyOn(m[1]!, 1);
	if ((m = new RegExp(`^every ${n} years?\\s+(?:on\\s+)?(.+)$`).exec(t))) return yearlyOn(m[2]!, num(m[1])!);
	if ((m = new RegExp(`^(?:every\\s+|each\\s+)?(.+?)\\s+${yearlyWord}$`).exec(t))) return yearlyOn(m[1]!, 1);
	if ((m = /^(?:every|each)\s+(.+)$/.exec(t)) && (monthAndDay(m[1]!) || /\s(?:of|in)\s+[a-z]+$/.test(m[1]!))) return yearlyOn(m[1]!, 1);
	if (/^(?:the\s+)?(?:first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\s+[a-z]+\s+(?:of|in)\s+[a-z]+$/.test(t)) return yearlyOn(t, 1);
	return undefined;
}

/**
 * A typed rule read as a `Recurrence`, or null: "daily", "every 3 days", "every weekday", "every
 * mon and thu", "every other friday", "every 2 weeks on tue", "monthly on the 1st and 15th",
 * "the last day of the month", "every 2nd tuesday", "last business day of the month",
 * "quarterly", "dec 10 yearly", "every year on the 4th thursday of november", each optionally
 * ending "until dec 31 2027" or "10 times".
 */
export function parseRecurrence(input: string): Recurrence | null {
	let t = input.toLowerCase().trim().replace(/[.!]$/, "").replace(/\s+/g, " ").replace(/^repeat(?:s|ing)?\s+/, "");
	if (!t) return null;
	let end: Pick<Recurrence, "until" | "count"> = {};
	let m = /^(.*?),?\s+(?:until|through|till|thru|ending)\s+(.+)$/.exec(t);
	if (m) {
		const until = endDate(m[2]!);
		if (!until) return null;
		end = { until };
		t = m[1]!;
	} else if ((m = /^(.*?),?\s+(?:for\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:times|occurrences)$/.exec(t)) || (m = /^(.*?),?\s+[x×]\s*(\d+)$/.exec(t))) {
		const count = num(m[2]!);
		if (!count) return null;
		end = { count };
		t = m[1]!;
	} else if ((m = /^(.*?),?\s+once$/.exec(t))) {
		end = { count: 1 };
		t = m[1]!;
	}
	const rule = body(t.trim());
	if (!rule) return null;
	const out = { ...rule, ...end };
	return isRecurrence(out) ? out : null;
}
