// How ToolBelt shows amounts, numbers, quantities, dates and times by the person's language and
// region preferences (docs/plugins.md, "Language & region"). One implementation for the renderer,
// the host (agents' text) and plugins (the SDK's formatting functions), so a value reads the same
// wherever it appears. Pure: the preferences are an argument, never read from the system.
//
// The rule: the region decides how numbers and dates look (grouping, decimal mark, date order,
// 12 or 24 hours); a currency only supplies its symbol and its decimals. So with a US region EUR
// reads "€2,000.00", and with a Hungarian one USD reads "2 000,00 USD".
//
// Formats come from src/shared/regions.ts and src/shared/currencies.ts, not from Intl, so they are
// the same on macOS, Linux CI and every browser. Intl is used only for time zones' offsets.

import { currencyOf, type Currency } from "./currencies";
import { NBSP, REGIONS, regionOf, type HourCycle, type Measurement, type RegionFormat, type Weekday } from "./regions";

export { CURRENCIES, CURRENCY_CODES, currencyOf, type Currency } from "./currencies";
export { NBSP, REGIONS, REGION_CODES, regionOf, type DateOrder, type HourCycle, type Measurement, type RegionFormat, type Weekday } from "./regions";

/** Languages ToolBelt speaks: English only for now. Plugins' own text isn't translated. */
export const LANGUAGES = [{ code: "en", name: "English" }] as const;
export type Language = (typeof LANGUAGES)[number]["code"];

/**
 * The person's language and region preferences, as ToolBelt applies them: each follows the Mac
 * until the person picks another in Settings → Language & region.
 */
export type Preferences = {
	/** The region whose formats numbers, amounts and dates use ("HU"; "001" for the world). */
	region: string;
	/** "en": English is the only language for now. */
	language: Language;
	/** "h12" ("3:05 PM") or "h23" ("15:05"). */
	hourCycle: HourCycle;
	/** The first day of the week: 0 Sunday, 1 Monday … 6 Saturday, as `Date.getDay()` counts. */
	firstDayOfWeek: Weekday;
	/** "metric", "us" or "uk": which units quantities are shown in. */
	measurement: Measurement;
	/** An IANA time zone ("Europe/Budapest"): moments are shown at this zone's time. */
	timeZone: string;
	/** The currency amounts are in unless they say otherwise (ISO 4217, "HUF"). */
	currency: string;
};

/** What a plugin gets on a host without preferences, and what malformed values fall back to. */
export const DEFAULT_PREFERENCES: Preferences = Object.freeze({
	region: "US",
	language: "en",
	hourCycle: "h12",
	firstDayOfWeek: 0,
	measurement: "us",
	timeZone: "UTC",
	currency: "USD",
});

const zoneChecks = new Map<string, boolean>();
/** Whether `zone` is a time zone this runtime knows ("Europe/Budapest", "UTC"). */
export function validTimeZone(zone: unknown): zone is string {
	if (typeof zone !== "string" || !zone || zone.length > 64) return false;
	let ok = zoneChecks.get(zone);
	if (ok === undefined) {
		try {
			new Intl.DateTimeFormat("en-US", { timeZone: zone });
			ok = true;
		} catch {
			ok = false;
		}
		if (zoneChecks.size < 1000) zoneChecks.set(zone, ok);
	}
	return ok;
}

const HOUR_CYCLES: readonly HourCycle[] = ["h12", "h23"];
const MEASUREMENTS: readonly Measurement[] = ["metric", "us", "uk"];
const isWeekday = (v: unknown): v is Weekday => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6;

/** Preferences from untrusted JSON: each field that isn't valid takes `fallback`'s. */
export function preferencesOf(value: unknown, fallback: Preferences = DEFAULT_PREFERENCES): Preferences {
	const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
	return {
		region: typeof v.region === "string" && Object.hasOwn(REGIONS, v.region) ? v.region : fallback.region,
		language: LANGUAGES.some((l) => l.code === v.language) ? (v.language as Language) : fallback.language,
		hourCycle: HOUR_CYCLES.includes(v.hourCycle as HourCycle) ? (v.hourCycle as HourCycle) : fallback.hourCycle,
		firstDayOfWeek: isWeekday(v.firstDayOfWeek) ? v.firstDayOfWeek : fallback.firstDayOfWeek,
		measurement: MEASUREMENTS.includes(v.measurement as Measurement) ? (v.measurement as Measurement) : fallback.measurement,
		timeZone: validTimeZone(v.timeZone) ? v.timeZone : fallback.timeZone,
		currency: currencyOf(v.currency) ? (v.currency as string) : fallback.currency,
	};
}

/** Whether two preferences are the same. */
export const samePreferences = (a: Preferences, b: Preferences) =>
	a.region === b.region && a.language === b.language && a.hourCycle === b.hourCycle && a.firstDayOfWeek === b.firstDayOfWeek && a.measurement === b.measurement && a.timeZone === b.timeZone && a.currency === b.currency;

// ---------------------------------------------------------------------------------------------
// Numbers

function groupDigits(int: string, r: RegionFormat): string {
	if (int.length <= 3 || (r.minGroup === 2 && int.length <= 4)) return int;
	const parts = [int.slice(-3)];
	const size = r.indian ? 2 : 3;
	for (let rest = int.slice(0, -3); rest; rest = rest.slice(0, -size)) parts.unshift(rest.slice(-size));
	return parts.join(r.group);
}

/** "1234.5" (plain digits and a "." mark) as the region writes it, without a sign. */
function regionDigits(plain: string, r: RegionFormat): string {
	const [int, frac] = plain.split(".");
	return groupDigits(int!, r) + (frac ? r.decimal + frac : "");
}

/** A finite number as plain digits with `decimals` digits after the mark, or up to `max` without trailing zeros. */
function plainDigits(abs: number, decimals: number | undefined, max: number): string {
	if (abs >= 1e21) return String(abs);
	if (decimals !== undefined) return abs.toFixed(decimals);
	const fixed = abs.toFixed(max);
	return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

const decimalsOf = (d: unknown): number | undefined => (Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 10 ? (d as number) : undefined);

function signed(value: number, digits: (abs: string) => string, decimals: number | undefined, max: number): string {
	if (!Number.isFinite(value)) return String(value);
	const plain = plainDigits(Math.abs(value), decimals, max);
	// -0.001 shown with two decimals is "0.00", not "-0.00".
	const negative = value < 0 && /[1-9]/.test(plain);
	return (negative ? "-" : "") + digits(plain);
}

/**
 * A number as the region writes it: "1,234.5" (US), "1 234,5" (Hungary), "12,34,567" (India).
 * With `decimals`, exactly that many digits after the mark; without, up to 3, trailing zeros
 * dropped.
 */
export function formatNumber(value: number, prefs: Pick<Preferences, "region">, decimals?: number): string {
	const r = regionOf(prefs.region);
	return signed(value, (plain) => regionDigits(plain, r), decimalsOf(decimals), 3);
}

/** Money: a whole number of minor units (cents) of an ISO 4217 currency. */
export type Money = { minor: number; currency: string };

/**
 * The symbol an amount of `code` shows with in region `r`: the currency's own in its home region
 * ("Ft" in Hungary), else its symbol known abroad ("€", "CA$"), or its code where the region writes
 * foreign currencies so, or when it has no symbol.
 */
export function currencySymbol(code: string, prefs: Pick<Preferences, "region">): string {
	const c = currencyOf(code);
	if (!c) return code;
	const r = regionOf(prefs.region);
	// The world (001) is no currency's home: "US$", not "$".
	if (r.currency === c.code && r.code !== "001") return c.local ?? c.symbol ?? c.code;
	return r.codes ? c.code : (c.symbol ?? c.code);
}

/** The digits of a whole number of minor units with the decimal mark placed ("200000", 2 → "2000.00"). */
function minorDigits(abs: number, decimals: number): string {
	const s = String(abs).padStart(decimals + 1, "0");
	return decimals ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
}

/** A currency's decimals: ISO 4217's, or 2 for a code the table doesn't know. */
const currencyDecimals = (code: string) => currencyOf(code)?.decimals ?? 2;

/** An amount's number alone, as the region writes it with the currency's decimals ("2,000.00", "-2 000,00"): what a money field shows to edit. */
export function formatMoneyNumber(amount: Money, prefs: Pick<Preferences, "region">): string {
	if (!Number.isSafeInteger(amount.minor)) return String(amount.minor);
	const digits = regionDigits(minorDigits(Math.abs(amount.minor), currencyDecimals(amount.currency)), regionOf(prefs.region));
	return amount.minor < 0 ? `-${digits}` : digits;
}

/**
 * An amount as the person's region writes it, with the currency's symbol and decimals:
 * `{ minor: 200000, currency: "EUR" }` reads "€2,000.00" with a US region and "2 000,00 EUR" with
 * a Hungarian one. Negative amounts start with "-".
 */
export function formatMoney(amount: Money, prefs: Pick<Preferences, "region">): string {
	const r = regionOf(prefs.region);
	const { minor, currency } = amount;
	if (!Number.isSafeInteger(minor)) return `${minor} ${currency}`;
	const number = regionDigits(minorDigits(Math.abs(minor), currencyDecimals(currency)), r);
	const symbol = currencySymbol(currency, prefs);
	const sign = minor < 0 ? "-" : "";
	if (r.money === "suffix") return `${sign}${number}${NBSP}${symbol}`;
	const space = r.money === "prefix-space" || /\p{L}$/u.test(symbol) ? NBSP : "";
	return `${sign}${symbol}${space}${number}`;
}

// ---------------------------------------------------------------------------------------------
// Reading what people type

const MINUS = /[\u2212\u2012\u2013\uFE63\uFF0D]/g;
const SPACES = /[\s\u00a0\u202f\u2007\u2009\u200a]+/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Digits typed in region `r`, read exactly: the sign, the whole part and the fraction, or null
 * when it isn't a number. The region's decimal mark is the decimal mark; its grouping, spaces and
 * apostrophes group thousands, only where groups go. A "." or "," that can't be the region's
 * grouping is read as the decimal mark too ("12.50" in Hungary). Parentheses make it negative,
 * as accounting writes it. `affixes` (a currency's symbols and code) may stand before or after.
 */
function readDigits(text: string, r: RegionFormat, affixes: string[] = []): { negative: boolean; int: string; frac: string } | null {
	if (typeof text !== "string" || text.length > 200) return null;
	let t = text.replace(MINUS, "-").replace(SPACES, " ").trim();
	let negative = false;
	const paren = /^\((.*)\)$/.exec(t);
	if (paren) {
		negative = true;
		t = paren[1]!.trim();
	}
	const sorted = [...new Set(affixes.filter(Boolean))].sort((a, b) => b.length - a.length);
	const strip = () => {
		for (const a of sorted) {
			const re = new RegExp(`^${escape(a)}|${escape(a)}$`, /\p{L}/u.test(a) ? "iu" : "u");
			if (re.test(t)) {
				t = t.replace(re, "").trim();
				return true;
			}
		}
		return false;
	};
	let signs = 0;
	for (let i = 0; i < 4; i++) {
		if (/^[-+]/.test(t)) {
			if (t[0] === "-") negative = !negative;
			t = t.slice(1).trim();
			signs++;
		} else if (!strip()) break;
	}
	if (signs > 1 || (paren && signs)) return null;
	if (!/^[0-9.,' ’]*[0-9][0-9.,' ’]*$/.test(t) && !/^[.,][0-9]+$/.test(t)) return null;
	const d = r.decimal;
	const alt = d === "," ? "." : ",";
	const groups = new Set([r.group === NBSP ? " " : r.group, " ", "'", "’"]);
	let mark: string | null = t.includes(d) ? d : null;
	if (!mark && !groups.has(alt) && t.split(alt).length === 2) mark = alt;
	let int = t;
	let frac = "";
	if (mark) {
		const at = t.lastIndexOf(mark);
		if (t.indexOf(mark) !== at) return null;
		int = t.slice(0, at);
		frac = t.slice(at + 1);
		if (!/^[0-9]*$/.test(frac)) return null;
	}
	if (int === "") int = "0";
	const parts = int.split(/[.,' ’]/);
	if (parts.some((p) => !/^[0-9]+$/.test(p))) return null;
	if (parts.length > 1) {
		// Groups only where they go: 1–3 digits, then threes (or twos then three, as India groups).
		const [first, ...rest] = parts;
		const western = first!.length <= 3 && rest.every((p) => p.length === 3);
		const indian = first!.length <= 2 && rest.length >= 2 && rest.slice(0, -1).every((p) => p.length === 2) && rest[rest.length - 1]!.length === 3;
		if (!western && !indian) return null;
		// Every separator in the whole part must be one the region (or anyone) groups with.
		for (const ch of int.replace(/[0-9]/g, "")) if (!groups.has(ch)) return null;
	}
	return { negative, int: parts.join("").replace(/^0+(?=\d)/, ""), frac };
}

/**
 * A number typed as the region writes it ("1 234,5" in Hungary, "(12.50)" for -12.5), or null
 * when it can't be read. With `decimals`, more digits after the mark than that (other than
 * zeros) is null rather than rounded.
 */
export function parseNumber(text: string, prefs: Pick<Preferences, "region">, decimals?: number): number | null {
	const read = readDigits(text, regionOf(prefs.region));
	if (!read) return null;
	let frac = read.frac;
	const max = decimalsOf(decimals);
	if (max !== undefined && frac.length > max) {
		if (/[1-9]/.test(frac.slice(max))) return null;
		frac = frac.slice(0, max);
	}
	const n = Number(`${read.negative ? "-" : ""}${read.int}${frac ? `.${frac}` : ""}`);
	return Number.isFinite(n) ? (Object.is(n, -0) ? 0 : n) : null;
}

/** What may stand beside an amount of `code` when it's typed: its symbols and its code. */
function moneyAffixes(c: Currency | undefined, code: string): string[] {
	return [code, c?.symbol, c?.local, c?.symbol?.replace(/\u00a0/g, " "), c?.local?.replace(/\u00a0/g, " "), /\$$/.test(c?.symbol ?? c?.local ?? "") ? "$" : undefined].filter((a): a is string => !!a);
}

/**
 * An amount typed as the region writes it, in whole minor units of `currency` (cents), or null
 * when it can't be read: "2,000.50" → 200050 for USD with a US region; "-1 234,5 Ft" → -123450
 * with a Hungarian one. The currency's symbol or code may stand before or after it; parentheses
 * or a sign make it negative; more decimals than the currency has (other than zeros) is null.
 */
export function parseMoney(text: string, currency: string, prefs: Pick<Preferences, "region">): number | null {
	const c = currencyOf(currency);
	const read = readDigits(text, regionOf(prefs.region), moneyAffixes(c, currency));
	if (!read) return null;
	const decimals = currencyDecimals(currency);
	let frac = read.frac;
	if (frac.length > decimals) {
		if (/[1-9]/.test(frac.slice(decimals))) return null;
		frac = frac.slice(0, decimals);
	}
	const digits = `${read.int}${frac.padEnd(decimals, "0")}`.replace(/^0+(?=\d)/, "");
	const n = Number(digits);
	if (!Number.isSafeInteger(n)) return null;
	return read.negative && n ? -n : n;
}

// ---------------------------------------------------------------------------------------------
// Dates and times

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const short3 = (s: string) => s.slice(0, 3);
const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * How much a date says: "short" all numbers (12/20/2026), "medium" with the month (Dec 20, 2026),
 * "long" with the weekday too (Sun, Dec 20, 2026). Without the year (capability `ui.date-styles`):
 * "day" (Dec 20), "weekday" (Sun, Dec 20); and "month", the month and year only (Dec 2026).
 */
export type DateStyle = "short" | "medium" | "long" | "day" | "weekday" | "month";
export const DATE_STYLES: readonly DateStyle[] = ["short", "medium", "long", "day", "weekday", "month"];
/** The styles hosts with `ui.typed-values` but without `ui.date-styles` (ToolBelt 0.49.0) refuse. */
export const NEWER_DATE_STYLES: readonly DateStyle[] = ["day", "weekday", "month"];

/** A calendar date and maybe a wall-clock time, as numbers (month 1–12). */
export type DateParts = { year: number; month: number; day: number; hour?: number; minute?: number };

/** "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" as parts, or null when it isn't a real date. */
export function localDateParts(value: unknown): DateParts | null {
	if (typeof value !== "string") return null;
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d))?$/.exec(value);
	if (!m) return null;
	const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const date = new Date(Date.UTC(year, month - 1, day));
	if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
	return m[4] !== undefined ? { year, month, day, hour: Number(m[4]), minute: Number(m[5]) } : { year, month, day };
}

/** The weekday of a calendar date (0 Sunday … 6 Saturday). */
export const weekdayOf = (p: Pick<DateParts, "year" | "month" | "day">) => new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() as Weekday;

/** A month's name: "December", or with `short` "Dec". */
export const monthName = (month: number, short = false) => (short ? short3(MONTHS[month - 1] ?? "") : (MONTHS[month - 1] ?? ""));
/** A weekday's name: "Sunday", or with `short` "Sun". */
export const weekdayName = (day: number, short = false) => (short ? short3(WEEKDAYS[day] ?? "") : (WEEKDAYS[day] ?? ""));

/** A time of day: "3:05 PM" on a 12-hour clock, "15:05" on a 24-hour one. With `seconds`, "3:05:09 PM". */
export function formatTimeOfDay(hour: number, minute: number, prefs: Pick<Preferences, "hourCycle">, second?: number): string {
	const s = second !== undefined ? `:${pad2(second)}` : "";
	if (prefs.hourCycle === "h23") return `${pad2(hour)}:${pad2(minute)}${s}`;
	return `${hour % 12 || 12}:${pad2(minute)}${s} ${hour < 12 ? "AM" : "PM"}`;
}

/**
 * A day and month without the year, in the region's order: "Dec 20" (US), "20 Dec" elsewhere;
 * with `long`, "December 20". Takes parts or a "YYYY-MM-DD" date (anything else is returned as it is).
 */
export function formatMonthDay(date: Pick<DateParts, "month" | "day"> | string, prefs: Pick<Preferences, "region">, long = false): string {
	const p = typeof date === "string" ? localDateParts(date) : date;
	if (!p) return String(date);
	const month = monthName(p.month, !long);
	return regionOf(prefs.region).order === "mdy" ? `${month} ${p.day}` : `${p.day} ${month}`;
}

/**
 * A date with its weekday, the year only when `withYear`: "Fri, Nov 20" or "Fri, Nov 20, 2027"
 * (US), "Fri 20 Nov", "Fri 20 Nov 2027". Takes parts or a "YYYY-MM-DD" date (anything else is
 * returned as it is).
 */
export function formatWeekdayDate(date: Pick<DateParts, "year" | "month" | "day"> | string, prefs: Pick<Preferences, "region">, withYear = false): string {
	const p = typeof date === "string" ? localDateParts(date) : date;
	if (!p) return String(date);
	const weekday = weekdayName(weekdayOf(p), true);
	const month = monthName(p.month, true);
	if (regionOf(prefs.region).order === "mdy") return `${weekday}, ${month} ${p.day}${withYear ? `, ${p.year}` : ""}`;
	return `${weekday} ${p.day} ${month}${withYear ? ` ${p.year}` : ""}`;
}

/** A month and its year: "Jan 2027", or with `long` "January 2027", in every region. */
export function formatMonth(p: Pick<DateParts, "year" | "month">, long = false): string {
	return `${monthName(p.month, !long)} ${p.year}`;
}

function datePart(p: DateParts, prefs: Pick<Preferences, "region">, style: DateStyle): string {
	const r = regionOf(prefs.region);
	if (style === "day") return formatMonthDay(p, prefs);
	if (style === "weekday") return formatWeekdayDate(p, prefs);
	if (style === "month") return formatMonth(p);
	if (style === "short")
		return r.short.replace(/YYYY|MM|M|DD|D/g, (t) => (t === "YYYY" ? String(p.year) : t === "MM" ? pad2(p.month) : t === "M" ? String(p.month) : t === "DD" ? pad2(p.day) : String(p.day)));
	const month = short3(MONTHS[p.month - 1]!);
	const weekday = style === "long" ? weekdayName(weekdayOf(p), true) : "";
	if (r.order === "mdy") return `${weekday ? `${weekday}, ` : ""}${month} ${p.day}, ${p.year}`;
	return `${weekday ? `${weekday} ` : ""}${p.day} ${month} ${p.year}`;
}

/**
 * A calendar date ("YYYY-MM-DD") as the region writes it: medium (the default) "Dec 20, 2026" in
 * the US and "20 Dec 2026" elsewhere; short "12/20/2026", "20.12.2026", "2026. 12. 20."; day
 * "Dec 20" ("20 Dec"); weekday "Sun, Dec 20" ("Sun 20 Dec"); month "Dec 2026". A local time after
 * it ("YYYY-MM-DDTHH:MM") is added as the region's clock shows it, except in the month style. Not
 * a date: the text unchanged.
 */
export function formatDate(date: string, prefs: Pick<Preferences, "region" | "hourCycle">, style: DateStyle = "medium"): string {
	const p = localDateParts(date);
	if (!p) return String(date);
	const s = DATE_STYLES.includes(style) ? style : "medium";
	const day = datePart(p, prefs, s);
	return p.hour !== undefined && s !== "month" ? `${day}, ${formatTimeOfDay(p.hour, p.minute!, prefs)}` : day;
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();
/** The wall-clock date and time of moment `at` (epoch ms) in `timeZone` (UTC when it isn't one). */
export function wallClock(at: number, timeZone: string): Required<DateParts> & { second: number; weekday: Weekday } {
	const zone = validTimeZone(timeZone) ? timeZone : "UTC";
	let f = zoneFormats.get(zone);
	if (!f) {
		f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
		if (zoneFormats.size < 200) zoneFormats.set(zone, f);
	}
	const parts: Record<string, number> = {};
	for (const part of f.formatToParts(at)) if (part.type !== "literal") parts[part.type] = Number(part.value);
	const p = { year: parts.year!, month: parts.month!, day: parts.day!, hour: (parts.hour ?? 0) % 24, minute: parts.minute ?? 0, second: parts.second ?? 0 };
	return { ...p, weekday: weekdayOf(p) };
}

/** The calendar date ("YYYY-MM-DD") of moment `at` in the person's time zone. */
export function localDateOf(at: number, prefs: Pick<Preferences, "timeZone">): string {
	const w = wallClock(at, prefs.timeZone);
	return `${String(w.year).padStart(4, "0")}-${pad2(w.month)}-${pad2(w.day)}`;
}

/**
 * Today's date ("YYYY-MM-DD") in the person's time zone (`prefs.timeZone`), not the process's:
 * the day a plugin's "today", "overdue" and "due soon" count from. Without `prefs`,
 * `localPreferences()`.
 */
export function localToday(prefs: Pick<Preferences, "timeZone"> = localPreferences(), now = Date.now()): string {
	return localDateOf(now, prefs);
}

/** A moment's time of day in the person's time zone: "3:05 PM", "15:05". */
export function formatTime(at: number, prefs: Pick<Preferences, "hourCycle" | "timeZone">, seconds = false): string {
	const w = wallClock(at, prefs.timeZone);
	return formatTimeOfDay(w.hour, w.minute, prefs, seconds ? w.second : undefined);
}

/**
 * A moment (epoch ms) at the person's time zone, as the region writes it: "Dec 20, 2026, 3:05 PM"
 * (US) or "20 Dec 2026, 15:05"; short "12/20/2026, 3:05 PM"; long with the weekday; day and
 * weekday without the year ("Dec 20, 3:05 PM"); month only the month ("Dec 2026").
 */
export function formatDateTime(at: number, prefs: Pick<Preferences, "region" | "hourCycle" | "timeZone">, style: DateStyle = "medium"): string {
	if (!Number.isFinite(at)) return String(at);
	const w = wallClock(at, prefs.timeZone);
	const s = DATE_STYLES.includes(style) ? style : "medium";
	if (s === "month") return formatMonth(w);
	return `${datePart(w, prefs, s)}, ${formatTimeOfDay(w.hour, w.minute, prefs)}`;
}

/** Calendar days from moment `at` to `now` in the person's time zone: 0 the same day, 1 the day before, -1 the day after. */
export function daysBefore(at: number, now: number, prefs: Pick<Preferences, "timeZone">): number {
	const a = wallClock(at, prefs.timeZone);
	const b = wallClock(now, prefs.timeZone);
	return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

/** A moment's day at the person's time zone: "Dec 20" ("20 Dec"), with the year when it isn't `now`'s ("Dec 20, 2025", "20 Dec 2025"). */
export function formatDay(at: number, prefs: Pick<Preferences, "region" | "timeZone">, now = Date.now()): string {
	if (!Number.isFinite(at)) return String(at);
	const w = wallClock(at, prefs.timeZone);
	return w.year === wallClock(now, prefs.timeZone).year ? formatMonthDay(w, prefs) : datePart(w, prefs, "medium");
}

/**
 * A moment as compact as still makes sense days later: "3:05 PM" today, "Mon 3:05 PM" within the
 * past week, "Nov 20, 3:05 PM" ("20 Nov, 15:05") earlier this year, else with the year.
 */
export function formatStamp(at: number, prefs: Pick<Preferences, "region" | "hourCycle" | "timeZone">, now = Date.now()): string {
	if (!Number.isFinite(at)) return String(at);
	const time = formatTime(at, prefs);
	const days = daysBefore(at, now, prefs);
	if (days === 0) return time;
	if (days > 0 && days < 7) return `${weekdayName(wallClock(at, prefs.timeZone).weekday, true)} ${time}`;
	return `${formatDay(at, prefs, now)}, ${time}`;
}

/** What `localPreferences` returns once set: in a plugin, the person's (the SDK sets them). */
let standing: Preferences | null = null;
/**
 * Sets what `localPreferences` returns (null: back to this process's own). The SDK calls it with
 * `ctx.preferences` whenever ToolBelt sends them, so format helpers called without preferences
 * follow the person's, time zone included.
 */
export function setLocalPreferences(prefs: Preferences | null): void {
	standing = prefs;
}

/**
 * The preferences to use when none were given: in a plugin, the person's (`ctx.preferences`, which
 * the SDK keeps here); elsewhere, US English formats at this process's time zone.
 */
export function localPreferences(): Preferences {
	if (standing) return standing;
	let zone: string | undefined;
	try {
		zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	} catch {}
	return validTimeZone(zone) ? { ...DEFAULT_PREFERENCES, timeZone: zone } : DEFAULT_PREFERENCES;
}

// ---------------------------------------------------------------------------------------------
// Quantities

type Unit = { symbol: string; dimension: "length" | "mass" | "volume" | "temperature" | "speed"; factor: number };
/** Units ToolBelt converts between measurement systems, by the id a plugin gives (`factor`: in the dimension's base unit). */
export const UNITS: Readonly<Record<string, Unit>> = Object.freeze({
	mm: { symbol: "mm", dimension: "length", factor: 0.001 },
	cm: { symbol: "cm", dimension: "length", factor: 0.01 },
	m: { symbol: "m", dimension: "length", factor: 1 },
	km: { symbol: "km", dimension: "length", factor: 1000 },
	in: { symbol: "in", dimension: "length", factor: 0.0254 },
	ft: { symbol: "ft", dimension: "length", factor: 0.3048 },
	yd: { symbol: "yd", dimension: "length", factor: 0.9144 },
	mi: { symbol: "mi", dimension: "length", factor: 1609.344 },
	g: { symbol: "g", dimension: "mass", factor: 0.001 },
	kg: { symbol: "kg", dimension: "mass", factor: 1 },
	oz: { symbol: "oz", dimension: "mass", factor: 0.028349523125 },
	lb: { symbol: "lb", dimension: "mass", factor: 0.45359237 },
	ml: { symbol: "ml", dimension: "volume", factor: 0.001 },
	l: { symbol: "l", dimension: "volume", factor: 1 },
	"fl oz": { symbol: "fl oz", dimension: "volume", factor: 0.0295735295625 },
	pt: { symbol: "pt", dimension: "volume", factor: 0.473176473 },
	gal: { symbol: "gal", dimension: "volume", factor: 3.785411784 },
	"°C": { symbol: "°C", dimension: "temperature", factor: 1 },
	"°F": { symbol: "°F", dimension: "temperature", factor: 1 },
	"km/h": { symbol: "km/h", dimension: "speed", factor: 1 },
	mph: { symbol: "mph", dimension: "speed", factor: 1.609344 },
});

/** The unit each system shows a unit in (absent: as given). US volumes are US customary. */
const SHOWN_IN: Record<Measurement, Record<string, string>> = {
	metric: { in: "cm", ft: "m", yd: "m", mi: "km", oz: "g", lb: "kg", "fl oz": "ml", pt: "l", gal: "l", "°F": "°C", mph: "km/h" },
	us: { mm: "in", cm: "in", m: "ft", km: "mi", g: "oz", kg: "lb", ml: "fl oz", l: "gal", "°C": "°F", "km/h": "mph" },
	uk: { km: "mi", "km/h": "mph", in: "cm", ft: "m", yd: "m", oz: "g", lb: "kg", "fl oz": "ml", pt: "l", gal: "l", "°F": "°C" },
};

/** A quantity: a number and its unit ("km", "kg", "°C", or any unit of the plugin's, such as "GB"). */
export type Quantity = { value: number; unit: string; decimals?: number; fixed?: boolean };

/** `q` in the unit the person's measurement system shows it in ("5 km" → 3.11 mi for "us"). */
export function convertQuantity(q: Pick<Quantity, "value" | "unit" | "fixed">, prefs: Pick<Preferences, "measurement">): { value: number; unit: string } {
	const from = Object.hasOwn(UNITS, q.unit) ? UNITS[q.unit]! : undefined;
	const to = SHOWN_IN[prefs.measurement]?.[q.unit];
	if (!from || !to || q.fixed) return { value: q.value, unit: q.unit };
	const target = UNITS[to]!;
	if (from.dimension === "temperature") return { value: q.unit === "°C" ? (q.value * 9) / 5 + 32 : ((q.value - 32) * 5) / 9, unit: to };
	return { value: (q.value * from.factor) / target.factor, unit: to };
}

/**
 * A quantity as the person reads it: the region's number and the unit their measurement system
 * uses ("5 km" reads "3.11 mi" with "us"; `fixed` keeps the unit given). With `decimals`, exactly
 * that many digits after the mark; without, up to 2. Units ToolBelt doesn't convert show as given.
 */
export function formatQuantity(q: Quantity, prefs: Pick<Preferences, "region" | "measurement">): string {
	const shown = convertQuantity(q, prefs);
	const r = regionOf(prefs.region);
	const number = signed(shown.value, (plain) => regionDigits(plain, r), decimalsOf(q.decimals), 2);
	const unit = Object.hasOwn(UNITS, shown.unit) ? UNITS[shown.unit]!.symbol : shown.unit;
	return /^(?:°|%|‰)/.test(unit) ? `${number}${unit}` : `${number}${NBSP}${unit}`;
}

// ---------------------------------------------------------------------------------------------
// Typed values on screens

/**
 * A value ToolBelt formats by the person's preferences, wherever a screen takes one in place of
 * text (capability `ui.typed-values`, docs/plugins.md, "Typed values"). The renderer draws it,
 * so changing a preference redraws every screen without asking the plugin.
 */
export type TypedValue =
	/** An amount: whole minor units (cents) of an ISO 4217 currency. */
	| { typed: "money"; minor: number; currency: string }
	/** A calendar date ("YYYY-MM-DD"), or a date and local time ("YYYY-MM-DDTHH:MM"). */
	| { typed: "date"; date: string; style?: DateStyle }
	/** A moment (epoch ms), shown at the person's time zone. */
	| { typed: "datetime"; at: number; style?: DateStyle }
	/** A number; `decimals` fixes the digits after the mark. */
	| { typed: "number"; value: number; decimals?: number }
	/** A number and its unit, converted to the person's measurement system unless `fixed`. */
	| { typed: "quantity"; value: number; unit: string; decimals?: number; fixed?: boolean }
	/** Text with typed values inside it ("Paid ", money, " on ", date). */
	| { typed: "text"; parts: (string | TypedValue)[] };

/** Text, or a typed value in its place. */
export type TextValue = string | TypedValue;

export const TYPED_KINDS = ["money", "date", "datetime", "number", "quantity", "text"] as const;
/** A typed value's limits: parts of a `text`, characters of a unit and of a text part. */
export const TYPED_LIMITS = { parts: 32, unit: 32, part: 2000 } as const;

/** Whether `v` is a typed value (by its `typed` kind; its fields are checked by validation). */
export const isTyped = (v: unknown): v is TypedValue =>
	!!v && typeof v === "object" && !Array.isArray(v) && (TYPED_KINDS as readonly unknown[]).includes((v as { typed?: unknown }).typed);

/** A typed value as the person reads it, by their preferences. */
export function formatTyped(v: TypedValue, prefs: Preferences): string {
	switch (v.typed) {
		case "money":
			return formatMoney(v, prefs);
		case "date":
			return formatDate(v.date, prefs, v.style);
		case "datetime":
			return formatDateTime(v.at, prefs, v.style);
		case "number":
			return formatNumber(v.value, prefs, v.decimals);
		case "quantity":
			return formatQuantity(v, prefs);
		case "text":
			return v.parts.map((p) => (typeof p === "string" ? p : formatTyped(p, prefs))).join("");
	}
	return "";
}

/** A number in plain digits, "." as the mark and no grouping ("2000.5"). */
const plainNumber = (n: number, decimals?: number) => (decimalsOf(decimals) !== undefined ? n.toFixed(decimals) : String(n));

/**
 * A typed value in a form that can't be misread, whatever the reader's region: "2000.00 EUR",
 * "2026-12-20", "2026-12-20T22:05:00Z", "1234.5", "5 km".
 */
export function plainTyped(v: TypedValue): string {
	switch (v.typed) {
		case "money":
			return Number.isSafeInteger(v.minor) ? `${v.minor < 0 ? "-" : ""}${minorDigits(Math.abs(v.minor), currencyDecimals(v.currency))} ${v.currency}` : `${v.minor} ${v.currency}`;
		case "date":
			return v.date;
		case "datetime":
			return Number.isFinite(v.at) ? new Date(v.at).toISOString().replace(/\.000Z$/, "Z") : String(v.at);
		case "number":
			return plainNumber(v.value, v.decimals);
		case "quantity":
			return `${plainNumber(v.value, v.decimals)} ${v.unit}`;
		case "text":
			return v.parts.map((p) => (typeof p === "string" ? p : plainTyped(p))).join("");
	}
	return "";
}

/**
 * A typed value as agents read it: as the person reads it, then the form that can't be misread in
 * parentheses when they differ: "€2,000.00 (2000.00 EUR)", "Dec 20, 2026 (2026-12-20)".
 */
export function agentTyped(v: TypedValue, prefs: Preferences): string {
	if (v.typed === "text") return v.parts.map((p) => (typeof p === "string" ? p : agentTyped(p, prefs))).join("");
	const shown = formatTyped(v, prefs);
	const plain = plainTyped(v);
	return shown === plain ? shown : `${shown} (${plain})`;
}

/** Text in the form that can't be misread: a string as it is, a typed value by `plainTyped`. */
export const plainText = (v: TextValue | null | undefined): string => (typeof v === "string" ? v : isTyped(v) ? plainTyped(v) : v === null || v === undefined ? "" : String(v));

/** Text as shown: a string as it is, a typed value formatted by the preferences. */
export const textOf = (v: TextValue, prefs: Preferences): string => (typeof v === "string" ? v : isTyped(v) ? formatTyped(v, prefs) : String(v ?? ""));

/** `T` with every typed value replaced by text: a tree as the renderer and agents read it. */
export type Formatted<T> = T extends TypedValue ? Exclude<T, TypedValue> | string : T extends (infer U)[] ? Formatted<U>[] : T extends object ? { [K in keyof T]: Formatted<T[K]> } : T;

/**
 * `value` (a tree, a line, any JSON) with every typed value replaced by `to(value)`; parts that
 * hold none are returned as they are, so an unchanged tree stays the same object.
 */
export function replaceTyped<T>(value: T, to: (v: TypedValue) => string): Formatted<T> {
	return replace(value, to) as Formatted<T>;
}
function replace(value: unknown, to: (v: TypedValue) => unknown): unknown {
	if (!value || typeof value !== "object") return value;
	if (Array.isArray(value)) {
		let out: unknown[] | undefined;
		for (let i = 0; i < value.length; i++) {
			const x = value[i];
			const y = replace(x, to);
			if (y !== x) (out ??= value.slice())[i] = y;
		}
		return out ?? value;
	}
	if (isTyped(value)) return to(value);
	let out: Record<string, unknown> | undefined;
	for (const key of Object.keys(value)) {
		const x = (value as Record<string, unknown>)[key];
		const y = replace(x, to);
		if (y !== x) (out ??= { ...(value as Record<string, unknown>) })[key] = y;
	}
	return out ?? value;
}

/** A tree (or any JSON) as the person reads it: typed values formatted by `prefs`. */
export const formatTree = <T>(value: T, prefs: Preferences): Formatted<T> => replaceTyped(value, (v) => formatTyped(v, prefs));

/** Whether a typed value uses a date style hosts before `ui.date-styles` refuse ("day", "weekday", "month"). */
export function usesNewerDateStyle(v: TypedValue): boolean {
	if (v.typed === "text") return v.parts.some((p) => typeof p !== "string" && usesNewerDateStyle(p));
	return (v.typed === "date" || v.typed === "datetime") && v.style !== undefined && NEWER_DATE_STYLES.includes(v.style);
}

/**
 * `value` with the typed values that use a newer date style (`usesNewerDateStyle`) formatted into
 * text by `prefs`, others left typed: what the SDK sends hosts with `ui.typed-values` but without
 * `ui.date-styles`.
 */
export const formatNewerDateStyles = <T>(value: T, prefs: Preferences): T => replace(value, (v) => (usesNewerDateStyle(v) ? formatTyped(v, prefs) : v)) as T;

/** Whether `value` holds a typed value anywhere. */
export function hasTyped(value: unknown): boolean {
	if (!value || typeof value !== "object") return false;
	if (Array.isArray(value)) return value.some(hasTyped);
	return isTyped(value) || Object.values(value).some(hasTyped);
}


/**
 * Typed values to put where screens show text (capability `ui.typed-values`): ToolBelt formats
 * them by the person's preferences.
 *
 *     typed.money(200000, "EUR")            // €2,000.00, 2 000,00 € …
 *     typed.date("2026-12-20")              // Dec 20, 2026
 *     typed.dateTime(Date.now(), "short")   // 12/20/2026, 3:05 PM
 *     typed.number(1234.5, 2)               // 1,234.50
 *     typed.quantity(5, "km")               // 5 km, or 3.11 mi in the US
 *     typed.text`Paid ${typed.money(1250, "USD")} on ${typed.date("2026-12-20")}`
 */
export const typed = Object.freeze({
	/** An amount in whole minor units (cents) of an ISO 4217 currency. */
	money: (minor: number, currency: string): TypedValue => ({ typed: "money", minor, currency }),
	/** A calendar date ("YYYY-MM-DD"), or a date and local time ("YYYY-MM-DDTHH:MM"). */
	date: (date: string, style?: DateStyle): TypedValue => ({ typed: "date", date, ...(style ? { style } : {}) }),
	/** A moment, shown at the person's time zone. */
	dateTime: (at: number | Date, style?: DateStyle): TypedValue => ({ typed: "datetime", at: typeof at === "number" ? at : at.getTime(), ...(style ? { style } : {}) }),
	/** A number; `decimals` fixes the digits after the mark (up to 3, trailing zeros dropped, without). */
	number: (value: number, decimals?: number): TypedValue => ({ typed: "number", value, ...(decimals !== undefined ? { decimals } : {}) }),
	/** A number and its unit (`UNITS`), shown in the person's measurement system unless `fixed`. */
	quantity: (value: number, unit: string, options: { decimals?: number; fixed?: boolean } = {}): TypedValue => ({
		typed: "quantity",
		value,
		unit,
		...(options.decimals !== undefined ? { decimals: options.decimals } : {}),
		...(options.fixed ? { fixed: true } : {}),
	}),
	/**
	 * Text with typed values inside, as a template (typed.text`Paid ${amount}`) or a list of parts.
	 * Other values in it become text; a typed `text` inside is flattened into it.
	 */
	text(strings: TemplateStringsArray | readonly (string | TypedValue)[], ...values: unknown[]): TypedValue {
		const items: unknown[] = [];
		if ("raw" in strings) strings.forEach((s, i) => items.push(s, ...(i < values.length ? [values[i]] : [])));
		else items.push(...strings);
		const parts: (string | TypedValue)[] = [];
		const add = (p: unknown) => {
			if (isTyped(p) && p.typed === "text") return p.parts.forEach(add);
			const v = isTyped(p) ? p : String(p ?? "");
			if (v === "") return;
			const prev = parts[parts.length - 1];
			if (typeof v === "string" && typeof prev === "string") parts[parts.length - 1] = prev + v;
			else parts.push(v);
		};
		items.forEach(add);
		return { typed: "text", parts };
	},
});
