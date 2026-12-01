import { describe, expect, test } from "bun:test";
import { describeRecurrence, isLocalDate, nextOccurrence, occurrences, parseRecurrence, recurrenceProblem, type Recurrence } from "../src/shared/recurrence";

const WORKDAYS = [{ day: "mo" }, { day: "tu" }, { day: "we" }, { day: "th" }, { day: "fr" }] as Recurrence["byDay"];

describe("occurrences", () => {
	// Tue Dec 1 2026.
	const anchor = "2026-12-01";
	const next = (rule: Recurrence, from = anchor, limit = 4) => occurrences(rule, from, { limit });

	test("daily, every n days and every weekday", () => {
		expect(next({ freq: "daily", interval: 1 })).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
		expect(next({ freq: "daily", interval: 3 })).toEqual(["2026-12-01", "2026-12-04", "2026-12-07", "2026-12-10"]);
		// Fri Dec 4, then Monday: weekends skipped.
		expect(next({ freq: "weekly", interval: 1, byDay: WORKDAYS }, "2026-12-04")).toEqual(["2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"]);
		expect(next({ freq: "daily", interval: 1, byDay: WORKDAYS }, "2026-12-04")).toEqual(["2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"]);
	});

	test("weekly: the anchor's weekday, chosen days, every other week from the anchor's week", () => {
		expect(next({ freq: "weekly", interval: 1 })).toEqual(["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"]);
		// Mon and Thu, from a Tuesday: this Thursday first.
		expect(next({ freq: "weekly", interval: 1, byDay: [{ day: "th" }, { day: "mo" }] })).toEqual(["2026-12-03", "2026-12-07", "2026-12-10", "2026-12-14"]);
		// Every other Friday: this week's, then two weeks on.
		expect(next({ freq: "weekly", interval: 2, byDay: [{ day: "fr" }] })).toEqual(["2026-12-04", "2026-12-18", "2027-01-01", "2027-01-15"]);
	});

	test("monthly: days of the month, the last day, the nth weekday, the last business day, every quarter", () => {
		expect(next({ freq: "monthly", interval: 1, byMonthDay: [15, 1] })).toEqual(["2026-12-01", "2026-12-15", "2027-01-01", "2027-01-15"]);
		expect(next({ freq: "monthly", interval: 1, byMonthDay: [-1] })).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
		expect(next({ freq: "monthly", interval: 1, byDay: [{ day: "tu", nth: 2 }] })).toEqual(["2026-12-08", "2027-01-12", "2027-02-09", "2027-03-09"]);
		expect(next({ freq: "monthly", interval: 1, byDay: [{ day: "fr", nth: -1 }] })).toEqual(["2026-12-25", "2027-01-29", "2027-02-26", "2027-03-26"]);
		// Jan 31 2027 is a Sunday: the last business day is Friday the 29th.
		expect(next({ freq: "monthly", interval: 1, byDay: WORKDAYS, bySetPos: [-1] })).toEqual(["2026-12-31", "2027-01-29", "2027-02-26", "2027-03-31"]);
		expect(next({ freq: "monthly", interval: 3, byMonthDay: [1] })).toEqual(["2026-12-01", "2027-03-01", "2027-06-01", "2027-09-01"]);
		// Friday the 13th: both parts must match.
		expect(next({ freq: "monthly", interval: 1, byMonthDay: [13], byDay: [{ day: "fr" }] }, anchor, 2)).toEqual(["2027-08-13", "2028-10-13"]);
	});

	test("the 31st falls on the last day of shorter months; the anchor's day by default", () => {
		expect(next({ freq: "monthly", interval: 1 }, "2027-01-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
		expect(next({ freq: "monthly", interval: 1, byMonthDay: [31] }, "2027-01-15")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
		expect(next({ freq: "yearly", interval: 1 }, "2028-02-29", 3)).toEqual(["2028-02-29", "2029-02-28", "2030-02-28"]);
	});

	test("yearly: a date, the nth weekday of a month, every 2 years", () => {
		expect(next({ freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] }, anchor, 3)).toEqual(["2026-12-10", "2027-12-10", "2028-12-10"]);
		expect(next({ freq: "yearly", interval: 1, byMonth: [11], byDay: [{ day: "th", nth: 4 }] }, anchor, 3)).toEqual(["2027-11-25", "2028-11-23", "2029-11-22"]);
		expect(next({ freq: "yearly", interval: 2, byMonth: [3, 9], byMonthDay: [1] }, anchor, 3)).toEqual(["2028-03-01", "2028-09-01", "2030-03-01"]);
	});

	test("the anchor's time, after, until and count", () => {
		const weekly: Recurrence = { freq: "weekly", interval: 1 };
		expect(next(weekly, "2026-12-01T09:30", 2)).toEqual(["2026-12-01T09:30", "2026-12-08T09:30"]);
		expect(occurrences(weekly, anchor, { after: "2026-12-08", limit: 2 })).toEqual(["2026-12-15", "2026-12-22"]);
		expect(occurrences(weekly, "2026-12-01T09:30", { after: "2026-12-08T09:30", limit: 1 })).toEqual(["2026-12-15T09:30"]);
		expect(occurrences(weekly, "2026-12-01T09:30", { after: "2026-12-08", limit: 1 })).toEqual(["2026-12-08T09:30"]);
		expect(next({ ...weekly, until: "2026-12-15" }, anchor, 10)).toEqual(["2026-12-01", "2026-12-08", "2026-12-15"]);
		expect(next({ ...weekly, count: 2 }, anchor, 10)).toEqual(["2026-12-01", "2026-12-08"]);
		// Count includes occurrences before `after`.
		expect(occurrences({ ...weekly, count: 3 }, anchor, { after: "2026-12-10", limit: 10 })).toEqual(["2026-12-15"]);
		expect(nextOccurrence({ freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] }, "2026-12-10", "2026-12-10")).toBe("2027-12-10");
		expect(nextOccurrence({ ...weekly, count: 1 }, anchor, anchor)).toBeUndefined();
	});

	test("invalid rules and anchors have none", () => {
		expect(occurrences({ freq: "weekly", interval: 0 }, anchor)).toEqual([]);
		expect(occurrences({ freq: "weekly", interval: 1 }, "2026-02-30")).toEqual([]);
	});
});

test("recurrenceProblem names the part that's wrong", () => {
	expect(recurrenceProblem({ freq: "weekly", interval: 2, byDay: [{ day: "mo" }] })).toBeUndefined();
	expect(recurrenceProblem(null)).toBe("a rule is an object");
	expect(recurrenceProblem({ freq: "hourly", interval: 1 })).toStartWith("freq:");
	expect(recurrenceProblem({ freq: "daily", interval: 1.5 })).toStartWith("interval:");
	expect(recurrenceProblem({ freq: "weekly", interval: 1, byDay: [{ day: "mo", nth: 2 }] })).toBe("byDay[0].nth: only for monthly and yearly rules");
	expect(recurrenceProblem({ freq: "monthly", interval: 1, byDay: [{ day: "mo", nth: 6 }] })).toBe("byDay[0].nth: 1 to 5 or -1 to -5");
	expect(recurrenceProblem({ freq: "monthly", interval: 1, byMonthDay: [0] })).toBe("byMonthDay[0]: 1 to 31 or -1 to -31");
	expect(recurrenceProblem({ freq: "monthly", interval: 1, byMonthDay: [1, 1] })).toBe("byMonthDay: each entry once");
	expect(recurrenceProblem({ freq: "monthly", interval: 1, byMonthDay: [] })).toStartWith("byMonthDay: a list");
	expect(recurrenceProblem({ freq: "weekly", interval: 1, byMonthDay: [1] })).toBe("byMonthDay: not for weekly rules");
	expect(recurrenceProblem({ freq: "monthly", interval: 1, bySetPos: [-1] })).toBe("bySetPos: needs byDay or byMonthDay");
	expect(recurrenceProblem({ freq: "daily", interval: 1, until: "2026-02-30" })).toStartWith("until:");
	expect(recurrenceProblem({ freq: "daily", interval: 1, until: "2026-12-31", count: 3 })).toBe("until, count: one or the other");
	expect(recurrenceProblem({ freq: "daily", interval: 1, every: 2 })).toBe("every: not part of a rule");
	expect(isLocalDate("2026-12-01T09:00")).toBe(false);
	expect(isLocalDate("2026-12-01T09:00", true)).toBe(true);
});

test("describeRecurrence says a rule in words", () => {
	const cases: [Recurrence, string][] = [
		[{ freq: "daily", interval: 1 }, "Every day"],
		[{ freq: "daily", interval: 3 }, "Every 3 days"],
		[{ freq: "weekly", interval: 1, byDay: WORKDAYS }, "Every weekday"],
		[{ freq: "weekly", interval: 1 }, "Every week"],
		[{ freq: "weekly", interval: 1, byDay: [{ day: "th" }, { day: "mo" }] }, "Every week on Monday and Thursday"],
		[{ freq: "weekly", interval: 2, byDay: [{ day: "fr" }] }, "Every other Friday"],
		[{ freq: "weekly", interval: 3, byDay: [{ day: "fr" }] }, "Every 3 weeks on Friday"],
		[{ freq: "weekly", interval: 1, byDay: [{ day: "mo" }] }, "Every Monday"],
		[{ freq: "monthly", interval: 1, byMonthDay: [1, 15] }, "Monthly on the 1st and 15th"],
		[{ freq: "monthly", interval: 1, byMonthDay: [-1] }, "Monthly on the last day"],
		[{ freq: "monthly", interval: 1, byDay: [{ day: "tu", nth: 2 }] }, "Monthly on the 2nd Tuesday"],
		[{ freq: "monthly", interval: 1, byDay: WORKDAYS, bySetPos: [-1] }, "Monthly on the last weekday"],
		[{ freq: "monthly", interval: 3, byMonthDay: [1] }, "Every 3 months on the 1st"],
		[{ freq: "monthly", interval: 2 }, "Every other month"],
		[{ freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] }, "Yearly on December 10"],
		[{ freq: "yearly", interval: 1, byMonth: [11], byDay: [{ day: "th", nth: 4 }] }, "Yearly on the 4th Thursday of November"],
		[{ freq: "yearly", interval: 2 }, "Every other year"],
		[{ freq: "weekly", interval: 1, until: "2027-12-31" }, "Every week, until Dec 31, 2027"],
		[{ freq: "daily", interval: 1, count: 10 }, "Every day, 10 times"],
	];
	for (const [rule, words] of cases) expect([rule, describeRecurrence(rule)]).toEqual([rule, words]);
});

test("parseRecurrence reads typed rules", () => {
	const cases: [string, Recurrence | null][] = [
		["daily", { freq: "daily", interval: 1 }],
		["every 3 days", { freq: "daily", interval: 3 }],
		["every weekday", { freq: "weekly", interval: 1, byDay: WORKDAYS }],
		["weekly", { freq: "weekly", interval: 1 }],
		["every mon and thu", { freq: "weekly", interval: 1, byDay: [{ day: "mo" }, { day: "th" }] }],
		["Mondays and Thursdays", { freq: "weekly", interval: 1, byDay: [{ day: "mo" }, { day: "th" }] }],
		["every other friday", { freq: "weekly", interval: 2, byDay: [{ day: "fr" }] }],
		["every 2 weeks on tue, fri", { freq: "weekly", interval: 2, byDay: [{ day: "tu" }, { day: "fr" }] }],
		["biweekly", { freq: "weekly", interval: 2 }],
		["monthly", { freq: "monthly", interval: 1 }],
		["monthly on the 1st and 15th", { freq: "monthly", interval: 1, byMonthDay: [1, 15] }],
		["the last day of the month", { freq: "monthly", interval: 1, byMonthDay: [-1] }],
		["every 2nd tuesday", { freq: "monthly", interval: 1, byDay: [{ day: "tu", nth: 2 }] }],
		["2nd tue of every month", { freq: "monthly", interval: 1, byDay: [{ day: "tu", nth: 2 }] }],
		["last business day of the month", { freq: "monthly", interval: 1, byDay: WORKDAYS, bySetPos: [-1] }],
		["every month on the last friday", { freq: "monthly", interval: 1, byDay: [{ day: "fr", nth: -1 }] }],
		["quarterly", { freq: "monthly", interval: 3 }],
		["every 3 months on the 1st", { freq: "monthly", interval: 3, byMonthDay: [1] }],
		["yearly", { freq: "yearly", interval: 1 }],
		["dec 10 yearly", { freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] }],
		["every dec 10", { freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] }],
		["every year on december 10th", { freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] }],
		["every 2 years on mar 1", { freq: "yearly", interval: 2, byMonth: [3], byMonthDay: [1] }],
		["4th thu of nov", { freq: "yearly", interval: 1, byMonth: [11], byDay: [{ day: "th", nth: 4 }] }],
		["every year on the 4th thursday of november", { freq: "yearly", interval: 1, byMonth: [11], byDay: [{ day: "th", nth: 4 }] }],
		["weekly until dec 31 2027", { freq: "weekly", interval: 1, until: "2027-12-31" }],
		["every day until 2027-01-15", { freq: "daily", interval: 1, until: "2027-01-15" }],
		["every monday, 10 times", { freq: "weekly", interval: 1, byDay: [{ day: "mo" }], count: 10 }],
		["Repeats every 2 weeks", { freq: "weekly", interval: 2 }],
		["", null],
		["sometimes", null],
		["every 0 days", null],
		["weekly until someday", null],
		["every funday", null],
	];
	for (const [text, rule] of cases) expect([text, parseRecurrence(text)]).toEqual([text, rule]);
	// What it describes, it reads back.
	for (const text of ["every other friday", "monthly on the 2nd tuesday", "yearly on december 10", "every 3 months on the 1st", "every weekday"]) {
		const rule = parseRecurrence(text)!;
		expect(parseRecurrence(describeRecurrence(rule))).toEqual(rule);
	}
});
