import { expect, test } from "bun:test";
import { dayBefore, dayMode, occurrenceLabel, readMonthDays, readWhole, ruleFor, unitWord, weekdayIndex, withDayMode, writeMonthDays } from "../src/ui/renderer/recurrence";
import { DEFAULT_PREFERENCES } from "../src/shared/formats";

// Thu Dec 10 2026.
const anchor = "2026-12-10";

test("a fresh rule starts on the anchor's weekday, day or date, keeping the interval and end of the same kind", () => {
	expect(weekdayIndex(anchor)).toBe(3);
	expect(ruleFor("daily", anchor)).toEqual({ freq: "daily", interval: 1 });
	expect(ruleFor("weekly", anchor)).toEqual({ freq: "weekly", interval: 1, byDay: [{ day: "th" }] });
	expect(ruleFor("monthly", anchor)).toEqual({ freq: "monthly", interval: 1, byMonthDay: [10] });
	expect(ruleFor("yearly", anchor)).toEqual({ freq: "yearly", interval: 1, byMonth: [12], byMonthDay: [10] });
	expect(ruleFor("weekly", anchor, { freq: "weekly", interval: 3, count: 5 })).toEqual({ freq: "weekly", interval: 3, count: 5, byDay: [{ day: "th" }] });
	expect(ruleFor("monthly", anchor, { freq: "weekly", interval: 3, until: "2027-01-01" })).toEqual({ freq: "monthly", interval: 1, until: "2027-01-01", byMonthDay: [10] });
});

test("a monthly rule's days read as a mode the editor offers, and set back", () => {
	expect(dayMode({ freq: "monthly", interval: 1 }, anchor)).toEqual({ kind: "days", days: [10] });
	expect(dayMode({ freq: "monthly", interval: 1, byMonthDay: [1, -1] }, anchor)).toEqual({ kind: "days", days: [1, -1] });
	expect(dayMode({ freq: "monthly", interval: 1, byDay: [{ day: "tu", nth: 2 }] }, anchor)).toEqual({ kind: "nth", nth: 2, day: "tu" });
	const business = { freq: "monthly" as const, interval: 1, byDay: ["mo", "tu", "we", "th", "fr"].map((day) => ({ day: day as "mo" })), bySetPos: [-1] };
	expect(dayMode(business, anchor)).toEqual({ kind: "weekday", pos: -1 });
	expect(dayMode({ freq: "monthly", interval: 1, byDay: [{ day: "mo" }, { day: "fr" }] }, anchor)).toEqual({ kind: "other" });
	expect(withDayMode(business, { kind: "nth", nth: -1, day: "fr" })).toEqual({ freq: "monthly", interval: 1, byDay: [{ day: "fr", nth: -1 }] });
	expect(withDayMode({ freq: "monthly", interval: 2, byDay: [{ day: "fr", nth: 1 }] }, { kind: "weekday", pos: 1 })).toEqual({ ...business, interval: 2, bySetPos: [1] });
});

test("typed days, numbers, units and preview dates", () => {
	expect(readMonthDays("1, 15, last")).toEqual([1, 15, -1]);
	expect(readMonthDays("1st and 15th")).toEqual([1, 15]);
	expect(readMonthDays("32")).toBeUndefined();
	expect(readMonthDays("")).toBeUndefined();
	expect(writeMonthDays([1, 15, -1])).toBe("1, 15, last");
	expect(readWhole("3")).toBe(3);
	expect(readWhole("0")).toBeUndefined();
	expect(readWhole("2.5")).toBeUndefined();
	expect(readWhole("12000", 9999)).toBeUndefined();
	expect(unitWord("weekly", 1)).toBe("week");
	expect(unitWord("monthly", 3)).toBe("months");
	expect(dayBefore("2027-01-01")).toBe("2026-12-31");
	expect(occurrenceLabel("2026-12-15", "2026-12-01", DEFAULT_PREFERENCES)).toBe("Tue, Dec 15");
	expect(occurrenceLabel("2027-01-12T09:00", "2026-12-01", DEFAULT_PREFERENCES)).toBe("Tue, Jan 12, 2027 · 9:00 AM");
	expect(occurrenceLabel("2027-01-12T09:00", "2026-12-01", { ...DEFAULT_PREFERENCES, region: "GB", hourCycle: "h23" })).toBe("Tue 12 Jan 2027 · 09:00");
});
