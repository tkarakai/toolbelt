// Language and region formats (src/shared/formats.ts): the one implementation the renderer, the
// host's agent text and the SDK's format functions share. Pinned tables, so these hold on macOS
// and Linux alike.
import { describe, expect, test } from "bun:test";
import {
	agentTyped,
	convertQuantity,
	CURRENCIES,
	CURRENCY_CODES,
	currencyOf,
	currencySymbol,
	daysBefore,
	DEFAULT_PREFERENCES,
	formatDate,
	formatDateTime,
	formatDay,
	formatMoney,
	formatMoneyNumber,
	formatNumber,
	formatQuantity,
	formatStamp,
	formatTime,
	formatTree,
	formatTyped,
	formatMonth,
	formatMonthDay,
	formatNewerDateStyles,
	formatTimeOfDay,
	formatWeekdayDate,
	hasTyped,
	isTyped,
	localDateOf,
	localPreferences,
	localToday,
	parseMoney,
	parseNumber,
	plainText,
	plainTyped,
	preferencesOf,
	REGION_CODES,
	REGIONS,
	regionOf,
	replaceTyped,
	samePreferences,
	setLocalPreferences,
	typed,
	UNITS,
	type Preferences,
} from "../src/shared/formats";

/** Preferences for a region (with its own clock and measurement system), at UTC. */
const P = (region: string, extra: Partial<Preferences> = {}): Preferences => {
	const r = regionOf(region);
	return { ...DEFAULT_PREFERENCES, region, hourCycle: r.hourCycle, firstDayOfWeek: r.firstDayOfWeek, measurement: r.measurement, currency: r.currency, ...extra };
};
/** NBSP shown as a plain space, to read expectations easily. */
const sp = (s: string) => s.replace(/\u00a0/g, " ");
const LOCALES = ["US", "GB", "HU", "DE", "FR", "CH", "IN", "JP", "ES", "PL", "BR", "CA", "NL", "SE", "001"];

describe("tables", () => {
	test("ISO 4217: codes, names and decimals, one table", () => {
		expect(currencyOf("USD")).toMatchObject({ code: "USD", name: "US Dollar", decimals: 2 });
		expect(currencyOf("JPY")?.decimals).toBe(0);
		expect(currencyOf("KWD")?.decimals).toBe(3);
		expect(currencyOf("HUF")?.decimals).toBe(2);
		expect(currencyOf("usd")).toBeUndefined();
		expect(currencyOf("XXX")).toBeUndefined();
		expect(CURRENCY_CODES.length).toBeGreaterThan(150);
		for (const code of CURRENCY_CODES) {
			const c = CURRENCIES[code]!;
			expect(c.code).toBe(code);
			expect(code).toMatch(/^[A-Z]{3}$/);
			expect([0, 2, 3, 4]).toContain(c.decimals);
		}
		expect(Object.isFrozen(CURRENCIES)).toBe(true);
	});
	test("regions: each has a known currency, a date pattern and a week start", () => {
		expect(REGION_CODES[0]).toBe("001");
		for (const code of REGION_CODES) {
			const r = REGIONS[code]!;
			expect(currencyOf(r.currency)).toBeDefined();
			expect(r.short).toMatch(/YYYY/);
			expect(r.firstDayOfWeek).toBeGreaterThanOrEqual(0);
			expect(r.firstDayOfWeek).toBeLessThanOrEqual(6);
			expect(r.decimal).not.toBe(r.group);
		}
		expect(regionOf("ZZ").code).toBe("001");
	});
	test("preferences: valid values kept, others fall back", () => {
		expect(preferencesOf({ region: "HU", timeZone: "Europe/Budapest", currency: "EUR", firstDayOfWeek: 1, measurement: "metric", hourCycle: "h23", language: "en" })).toEqual({
			region: "HU",
			language: "en",
			hourCycle: "h23",
			firstDayOfWeek: 1,
			measurement: "metric",
			timeZone: "Europe/Budapest",
			currency: "EUR",
		});
		expect(preferencesOf({ region: "XX", timeZone: "Mars/Olympus", currency: "ABC", firstDayOfWeek: 9, measurement: "imperial", hourCycle: "h11", language: "hu" })).toEqual(DEFAULT_PREFERENCES);
		expect(preferencesOf(null)).toEqual(DEFAULT_PREFERENCES);
		expect(samePreferences(P("US"), P("US"))).toBe(true);
		expect(samePreferences(P("US"), P("US", { timeZone: "Asia/Tokyo" }))).toBe(false);
	});
});

describe("numbers", () => {
	test("the region's grouping and decimal mark", () => {
		expect(formatNumber(1234567.891, P("US"))).toBe("1,234,567.891");
		expect(sp(formatNumber(1234567.891, P("HU")))).toBe("1 234 567,891");
		expect(formatNumber(1234567.891, P("DE"))).toBe("1.234.567,891");
		expect(formatNumber(1234567.891, P("CH"))).toBe("1’234’567.891");
		expect(formatNumber(1234567.891, P("IN"))).toBe("12,34,567.891");
		// Spain and Poland leave four-digit numbers ungrouped.
		expect(formatNumber(1234, P("ES"))).toBe("1234");
		expect(formatNumber(12345, P("ES"))).toBe("12.345");
		expect(sp(formatNumber(1234, P("PL")))).toBe("1234");
	});
	test("decimals: fixed, or up to three without trailing zeros; no negative zero", () => {
		expect(formatNumber(2, P("US"), 2)).toBe("2.00");
		expect(formatNumber(2.5, P("US"))).toBe("2.5");
		expect(formatNumber(1 / 3, P("US"))).toBe("0.333");
		expect(formatNumber(-1234.5, P("DE"), 2)).toBe("-1.234,50");
		expect(formatNumber(-0.001, P("US"), 2)).toBe("0.00");
		expect(formatNumber(Number.NaN, P("US"))).toBe("NaN");
	});
	test("parse: the region's way, the other mark when it can't be grouping, Unicode minus", () => {
		expect(parseNumber("1,234.5", P("US"))).toBe(1234.5);
		expect(parseNumber("1.234,5", P("DE"))).toBe(1234.5);
		expect(parseNumber("1 234,5", P("FR"))).toBe(1234.5);
		expect(parseNumber("1\u202f234,5", P("FR"))).toBe(1234.5);
		expect(parseNumber("12.50", P("HU"))).toBe(12.5);
		expect(parseNumber("1’234.5", P("CH"))).toBe(1234.5);
		expect(parseNumber("1'234.5", P("CH"))).toBe(1234.5);
		expect(parseNumber("12,34,567", P("IN"))).toBe(1234567);
		expect(parseNumber("\u22125", P("US"))).toBe(-5);
		expect(parseNumber("(12.50)", P("US"))).toBe(-12.5);
		expect(parseNumber("+3", P("US"))).toBe(3);
		expect(parseNumber(".5", P("US"))).toBe(0.5);
		expect(parseNumber("-0", P("US"))).toBe(0);
	});
	test("parse refuses what isn't a number or is grouped wrongly", () => {
		for (const t of ["", "abc", "1,2,3", "12,5", "--1", "-(1)", "1.2.3", "1,234.5.6", "1 2", "12a"]) expect(parseNumber(t, P("US"))).toBeNull();
		expect(parseNumber("12.50", P("DE"))).toBeNull();
		expect(parseNumber("1.5", P("US"), 0)).toBeNull();
		expect(parseNumber("1.50", P("US"), 1)).toBe(1.5);
	});
	test("round trips for every region", () => {
		for (const r of LOCALES)
			for (const n of [0, 7, -7, 1234.5, -98765.432, 1234567.891, 0.125]) {
				expect(parseNumber(formatNumber(n, P(r)), P(r))).toBe(n);
				expect(parseNumber(formatNumber(n, P(r), 3), P(r), 3)).toBe(n);
			}
	});
});

describe("money", () => {
	test("the region decides the number, the currency its symbol and decimals", () => {
		// The brief's examples.
		expect(formatMoney({ minor: 200000, currency: "EUR" }, P("US"))).toBe("€2,000.00");
		expect(sp(formatMoney({ minor: 200000, currency: "USD" }, P("HU")))).toBe("2 000,00 USD");
		expect(sp(formatMoney({ minor: 123456, currency: "HUF" }, P("HU")))).toBe("1 234,56 Ft");
		expect(sp(formatMoney({ minor: 200000, currency: "EUR" }, P("DE")))).toBe("2.000,00 €");
		expect(sp(formatMoney({ minor: 123456, currency: "CHF" }, P("CH")))).toBe("CHF 1’234.56");
		expect(formatMoney({ minor: 123456, currency: "INR" }, P("IN"))).toBe("₹1,234.56");
		expect(formatMoney({ minor: 123456, currency: "USD" }, P("US"))).toBe("$1,234.56");
		expect(formatMoney({ minor: 123456, currency: "USD" }, P("GB"))).toBe("US$1,234.56");
		expect(formatMoney({ minor: 123456, currency: "USD" }, P("001"))).toBe("US$1,234.56");
		expect(formatMoney({ minor: 123456, currency: "CAD" }, P("CA"))).toBe("$1,234.56");
		expect(formatMoney({ minor: 123456, currency: "CAD" }, P("US"))).toBe("CA$1,234.56");
	});
	test("yen is ¥ everywhere, never the fullwidth ￥, with no decimals", () => {
		expect(formatMoney({ minor: 1234, currency: "JPY" }, P("JP"))).toBe("¥1,234");
		expect(formatMoney({ minor: 1234, currency: "JPY" }, P("US"))).toBe("¥1,234");
		expect(currencySymbol("JPY", P("JP"))).toBe("¥");
	});
	test("negative amounts start with the sign; three-decimal currencies; unknown codes", () => {
		expect(formatMoney({ minor: -123456, currency: "USD" }, P("US"))).toBe("-$1,234.56");
		expect(sp(formatMoney({ minor: -5, currency: "EUR" }, P("FR")))).toBe("-0,05 €");
		expect(sp(formatMoney({ minor: 1234, currency: "KWD" }, P("US")))).toBe("KWD 1.234");
		expect(sp(formatMoney({ minor: 150, currency: "ABC" }, P("US")))).toBe("ABC 1.50");
		expect(formatMoney({ minor: 1.5, currency: "USD" }, P("US"))).toBe("1.5 USD");
	});
	test("the number alone, for a money field", () => {
		expect(formatMoneyNumber({ minor: 200000, currency: "EUR" }, P("US"))).toBe("2,000.00");
		expect(sp(formatMoneyNumber({ minor: -200000, currency: "USD" }, P("HU")))).toBe("-2 000,00");
		expect(formatMoneyNumber({ minor: 5, currency: "JPY" }, P("US"))).toBe("5");
	});
	test("parse: exact minor units, symbols and codes beside it, parentheses", () => {
		expect(parseMoney("2,000.50", "USD", P("US"))).toBe(200050);
		expect(parseMoney("$12", "USD", P("US"))).toBe(1200);
		expect(parseMoney("US$12", "USD", P("US"))).toBe(1200);
		expect(parseMoney("12 usd", "USD", P("US"))).toBe(1200);
		expect(parseMoney("(1,234.50)", "USD", P("US"))).toBe(-123450);
		expect(parseMoney("-$5", "USD", P("US"))).toBe(-500);
		expect(parseMoney("$-5", "USD", P("US"))).toBe(-500);
		expect(parseMoney("2 000,5 Ft", "HUF", P("HU"))).toBe(200050);
		expect(parseMoney("1.234,56 €", "EUR", P("DE"))).toBe(123456);
		expect(parseMoney("1’234.50 CHF", "CHF", P("CH"))).toBe(123450);
		expect(parseMoney("12,34,567.00", "INR", P("IN"))).toBe(123456700);
		expect(parseMoney("¥1,234", "JPY", P("JP"))).toBe(1234);
		expect(parseMoney("1.234", "KWD", P("US"))).toBe(1234);
		expect(parseMoney("0.1", "USD", P("US"))).toBe(10);
		// Past what floats hold exactly: still exact.
		expect(parseMoney("90,071,992,547,409.91", "USD", P("US"))).toBe(9007199254740991);
	});
	test("parse refuses extra decimals, two signs and other currencies' symbols", () => {
		expect(parseMoney("12.345", "USD", P("US"))).toBeNull();
		expect(parseMoney("1234.5", "JPY", P("JP"))).toBeNull();
		expect(parseMoney("12.300", "USD", P("US"))).toBe(1230);
		expect(parseMoney("--5", "USD", P("US"))).toBeNull();
		expect(parseMoney("(-5)", "USD", P("US"))).toBeNull();
		expect(parseMoney("€5", "USD", P("US"))).toBeNull();
		expect(parseMoney("", "USD", P("US"))).toBeNull();
		expect(parseMoney("900,719,925,474,099.20", "USD", P("US"))).toBeNull();
	});
	test("round trips: every region, several currencies", () => {
		for (const r of LOCALES)
			for (const currency of ["USD", "EUR", "JPY", "HUF", "KWD", "CHF", "INR"])
				for (const minor of [0, 1, -1, 99, 123456, -987654321, 100000000]) {
					expect(parseMoney(formatMoney({ minor, currency }, P(r)), currency, P(r))).toBe(minor);
					expect(parseMoney(formatMoneyNumber({ minor, currency }, P(r)), currency, P(r))).toBe(minor);
				}
	});
});

describe("dates and times", () => {
	test("calendar dates: short by the region's pattern, medium with the month, long with the weekday", () => {
		expect(formatDate("2026-12-20", P("US"), "short")).toBe("12/20/2026");
		expect(formatDate("2026-12-20", P("US"))).toBe("Dec 20, 2026");
		expect(formatDate("2026-12-20", P("US"), "long")).toBe("Sun, Dec 20, 2026");
		expect(formatDate("2026-12-20", P("HU"), "short")).toBe("2026. 12. 20.");
		expect(formatDate("2026-12-20", P("DE"), "short")).toBe("20.12.2026");
		expect(formatDate("2026-12-20", P("GB"), "short")).toBe("20/12/2026");
		expect(formatDate("2026-12-20", P("JP"), "short")).toBe("2026/12/20");
		expect(formatDate("2026-12-20", P("CA"), "short")).toBe("2026-12-20");
		expect(formatDate("2026-01-05", P("KR"), "short")).toBe("2026. 1. 5.");
		expect(formatDate("2026-12-20", P("GB"))).toBe("20 Dec 2026");
		expect(formatDate("2026-12-20", P("GB"), "long")).toBe("Sun 20 Dec 2026");
	});
	test("a date with a local time; not a date stays as it is", () => {
		expect(formatDate("2026-12-20T15:05", P("US"))).toBe("Dec 20, 2026, 3:05 PM");
		expect(formatDate("2026-12-20T15:05", P("DE"))).toBe("20 Dec 2026, 15:05");
		expect(formatDate("2026-12-20T00:05", P("US"))).toBe("Dec 20, 2026, 12:05 AM");
		expect(formatDate("2026-02-30", P("US"))).toBe("2026-02-30");
		expect(formatDate("soon", P("US"))).toBe("soon");
	});
	test("moments at the person's time zone and clock", () => {
		const at = Date.UTC(2026, 11, 20, 22, 5);
		expect(formatDateTime(at, P("US", { timeZone: "America/Denver" }))).toBe("Dec 20, 2026, 3:05 PM");
		expect(formatDateTime(at, P("HU", { timeZone: "Europe/Budapest" }))).toBe("20 Dec 2026, 23:05");
		expect(formatDateTime(at, P("JP", { timeZone: "Asia/Tokyo" }), "short")).toBe("2026/12/21, 07:05");
		expect(formatDateTime(at, P("US", { hourCycle: "h23" }))).toBe("Dec 20, 2026, 22:05");
		expect(formatTime(at, P("US", { timeZone: "UTC" }), true)).toBe("10:05:00 PM");
		expect(localDateOf(at, { timeZone: "Asia/Tokyo" })).toBe("2026-12-21");
		// Summer time: Denver is UTC-6 in July.
		expect(formatTime(Date.UTC(2026, 6, 1, 12), P("US", { timeZone: "America/Denver" }))).toBe("6:00 AM");
	});
	test("days, stamps and weekday dates", () => {
		const now = Date.UTC(2026, 11, 20, 12);
		const us = P("US", { timeZone: "UTC" });
		const gb = P("GB", { timeZone: "UTC" });
		expect(daysBefore(Date.UTC(2026, 11, 19, 23), now, us)).toBe(1);
		expect(daysBefore(Date.UTC(2026, 11, 19, 23), now, { timeZone: "Europe/Budapest" })).toBe(0);
		expect(formatDay(Date.UTC(2026, 10, 2), us, now)).toBe("Nov 2");
		expect(formatDay(Date.UTC(2025, 10, 2), gb, now)).toBe("2 Nov 2025");
		expect(formatStamp(Date.UTC(2026, 11, 20, 9, 30), us, now)).toBe("9:30 AM");
		expect(formatStamp(Date.UTC(2026, 11, 18, 15, 5), us, now)).toBe("Fri 3:05 PM");
		expect(formatStamp(Date.UTC(2026, 10, 18, 15, 5), gb, now)).toBe("18 Nov, 15:05");
		expect(formatWeekdayDate({ year: 2027, month: 1, day: 12 }, us, true)).toBe("Tue, Jan 12, 2027");
		expect(formatWeekdayDate({ year: 2027, month: 1, day: 12 }, gb)).toBe("Tue 12 Jan");
	});
	test("without the year, and the month alone (ui.date-styles)", () => {
		const us = P("US", { timeZone: "UTC" });
		const gb = P("GB", { timeZone: "UTC" });
		expect(formatDate("2026-12-20", us, "day")).toBe("Dec 20");
		expect(formatDate("2026-12-20", gb, "day")).toBe("20 Dec");
		expect(formatDate("2026-12-20", us, "weekday")).toBe("Sun, Dec 20");
		expect(formatDate("2026-12-20", gb, "weekday")).toBe("Sun 20 Dec");
		expect(formatDate("2027-01-31", us, "month")).toBe("Jan 2027");
		expect(formatDate("2027-01-31", P("HU"), "month")).toBe("Jan 2027");
		expect(formatDate("2026-12-20T15:05", us, "day")).toBe("Dec 20, 3:05 PM");
		expect(formatDate("2026-12-20T15:05", us, "month")).toBe("Dec 2026");
		const at = Date.UTC(2026, 11, 20, 22, 5);
		expect(formatDateTime(at, us, "weekday")).toBe("Sun, Dec 20, 10:05 PM");
		expect(formatDateTime(at, P("HU", { timeZone: "Europe/Budapest" }), "day")).toBe("20 Dec, 23:05");
		expect(formatDateTime(at, P("JP", { timeZone: "Asia/Tokyo" }), "month")).toBe("Dec 2026");
		expect(formatMonth({ year: 2027, month: 1 }, true)).toBe("January 2027");
		// The helpers take a "YYYY-MM-DD" date as well as parts.
		expect(formatMonthDay("2026-12-20", us)).toBe("Dec 20");
		expect(formatMonthDay("2026-12-20", gb, true)).toBe("20 December");
		expect(formatWeekdayDate("2027-01-12", us, true)).toBe("Tue, Jan 12, 2027");
		expect(formatMonthDay("soon", us)).toBe("soon");
		expect(formatTimeOfDay(14, 30, us)).toBe("2:30 PM");
		expect(formatTimeOfDay(14, 30, gb)).toBe("14:30");
	});
	test("today and the standing preferences: the person's time zone, not the process's", () => {
		const at = Date.UTC(2026, 11, 20, 23, 30);
		expect(localToday({ timeZone: "Asia/Tokyo" }, at)).toBe("2026-12-21");
		expect(localToday({ timeZone: "America/Denver" }, at)).toBe("2026-12-20");
		try {
			setLocalPreferences(P("HU", { timeZone: "Asia/Tokyo" }));
			expect(localPreferences().region).toBe("HU");
			expect(localToday(undefined, at)).toBe("2026-12-21");
		} finally {
			setLocalPreferences(null);
		}
		expect(localPreferences().region).toBe("US");
	});
});

describe("quantities", () => {
	test("shown in the person's measurement system unless fixed", () => {
		expect(sp(formatQuantity({ value: 5, unit: "km" }, P("US")))).toBe("3.11 mi");
		expect(sp(formatQuantity({ value: 5, unit: "km" }, P("DE")))).toBe("5 km");
		expect(sp(formatQuantity({ value: 5, unit: "km", fixed: true }, P("US")))).toBe("5 km");
		expect(formatQuantity({ value: 20, unit: "°C" }, P("US"))).toBe("68°F");
		expect(formatQuantity({ value: 68, unit: "°F" }, P("DE"))).toBe("20°C");
		expect(sp(formatQuantity({ value: 1, unit: "lb" }, P("DE")))).toBe("0,45 kg");
		// UK: metric, with miles for distance and speed.
		expect(sp(formatQuantity({ value: 100, unit: "km/h" }, P("GB")))).toBe("62.14 mph");
		expect(sp(formatQuantity({ value: 2, unit: "l" }, P("GB")))).toBe("2 l");
		expect(sp(formatQuantity({ value: 1.5, unit: "kg", decimals: 2 }, P("US")))).toBe("3.31 lb");
		expect(formatQuantity({ value: 12.5, unit: "%" }, P("DE"))).toBe("12,5%");
		expect(sp(formatQuantity({ value: 3, unit: "pcs" }, P("US")))).toBe("3 pcs");
	});
	test("conversion keeps unknown units and round-trips known ones", () => {
		expect(convertQuantity({ value: 3, unit: "widgets" }, P("US"))).toEqual({ value: 3, unit: "widgets" });
		const back = convertQuantity(convertQuantity({ value: 10, unit: "km" }, P("US")), P("DE"));
		expect(back.unit).toBe("km");
		expect(back.value).toBeCloseTo(10, 9);
		expect(Object.keys(UNITS)).toContain("fl oz");
	});
});

describe("typed values", () => {
	const prefs = P("US", { timeZone: "UTC" });
	test("constructors make the protocol's shapes", () => {
		expect(typed.money(1250, "USD")).toEqual({ typed: "money", minor: 1250, currency: "USD" });
		expect(typed.date("2026-12-20", "long")).toEqual({ typed: "date", date: "2026-12-20", style: "long" });
		expect(typed.dateTime(new Date(Date.UTC(2026, 11, 20)))).toEqual({ typed: "datetime", at: Date.UTC(2026, 11, 20) });
		expect(typed.number(1.5, 2)).toEqual({ typed: "number", value: 1.5, decimals: 2 });
		expect(typed.quantity(5, "km", { fixed: true })).toEqual({ typed: "quantity", value: 5, unit: "km", fixed: true });
		const inner = typed.text`on ${typed.date("2026-12-20")}`;
		expect(typed.text`Paid ${typed.money(1250, "USD")} ${inner} (${3} items)`).toEqual({
			typed: "text",
			parts: ["Paid ", { typed: "money", minor: 1250, currency: "USD" }, " on ", { typed: "date", date: "2026-12-20" }, " (3 items)"],
		});
		expect(typed.text(["a", typed.number(2), "b"])).toEqual({ typed: "text", parts: ["a", { typed: "number", value: 2 }, "b"] });
	});
	test("formatted for the person, plain for anyone, both for agents", () => {
		const v = typed.text`Paid ${typed.money(200000, "EUR")} on ${typed.date("2026-12-20")}`;
		expect(formatTyped(v, prefs)).toBe("Paid €2,000.00 on Dec 20, 2026");
		expect(plainTyped(v)).toBe("Paid 2000.00 EUR on 2026-12-20");
		expect(agentTyped(v, prefs)).toBe("Paid €2,000.00 (2000.00 EUR) on Dec 20, 2026 (2026-12-20)");
		expect(agentTyped(typed.number(5), prefs)).toBe("5");
		expect(plainTyped(typed.dateTime(Date.UTC(2026, 11, 20, 22, 5)))).toBe("2026-12-20T22:05:00Z");
		expect(plainTyped(typed.quantity(5, "km"))).toBe("5 km");
		expect(plainTyped(typed.number(1234.5, 2))).toBe("1234.50");
		expect(plainTyped(typed.money(-5, "JPY"))).toBe("-5 JPY");
		expect(plainText("text")).toBe("text");
		expect(plainText(undefined)).toBe("");
		expect(isTyped({ typed: "money", minor: 1, currency: "USD" })).toBe(true);
		expect(isTyped({ typed: "other" })).toBe(false);
		expect(isTyped([typed.number(1)])).toBe(false);
	});
	test("newer date styles formatted for older hosts, other typed values kept", () => {
		const keep = { a: "x" };
		const tree = { keep, day: typed.date("2026-12-20", "day"), plain: typed.date("2026-12-20"), month: typed.dateTime(Date.UTC(2026, 11, 20), "month"), text: typed.text`On ${typed.date("2026-12-20", "weekday")}`, money: typed.money(100, "USD") };
		const out = formatNewerDateStyles(tree, P("US", { timeZone: "UTC" }));
		expect(out).toEqual({ keep, day: "Dec 20", plain: tree.plain, month: "Dec 2026", text: "On Sun, Dec 20", money: tree.money } as never);
		expect(out.keep).toBe(keep);
		const old = { plain: typed.date("2026-12-20", "long") };
		expect(formatNewerDateStyles(old, DEFAULT_PREFERENCES)).toBe(old);
	});
	test("trees: typed values replaced, untouched parts kept as the same objects", () => {
		const columns = [{ key: "amount", label: "Amount" }];
		const plain = { id: "b", cells: { amount: "none" } };
		const tree = { type: "table", columns, rows: [{ id: "a", cells: { amount: typed.money(200000, "EUR") } }, plain] };
		const shown = formatTree(tree, P("DE"));
		expect(sp(shown.rows[0]!.cells.amount as string)).toBe("2.000,00 €");
		expect(shown.rows[1]).toBe(plain);
		expect(shown.columns).toBe(columns);
		expect(tree.rows[0]!.cells.amount).toEqual(typed.money(200000, "EUR"));
		const none = { type: "text", text: "hello" };
		expect(formatTree(none, prefs)).toBe(none);
		expect(hasTyped(tree)).toBe(true);
		expect(hasTyped(none)).toBe(false);
		expect(replaceTyped([typed.number(1)], () => "x")).toEqual(["x"]);
	});
});
