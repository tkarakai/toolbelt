// Settings → Language & region: each preference follows the Mac until the person picks another
// (docs/architecture.md, "Language & region"). The Mac's values are read, never written
// (src/bun/preferences.ts); the person's picks and the effective values are kept in
// settings.json as `preferences`.
import { currencyOf, LANGUAGES, preferencesOf, regionOf, REGIONS, validTimeZone, type Preferences } from "./formats";

export type PreferenceKey = keyof Preferences;
export const PREFERENCE_KEYS: readonly PreferenceKey[] = ["region", "language", "hourCycle", "firstDayOfWeek", "measurement", "timeZone", "currency"];

/** What the person picked; a key that's absent follows the Mac. */
export type PreferenceChoices = Partial<Preferences>;

/**
 * What the Mac says. Only what it sets: the region and time zone always; the clock, the first day
 * of the week, the measurement system and the currency only when the person chose them in
 * System Settings (otherwise they come with the region).
 */
export type MacPreferences = Partial<Preferences>;

/** settings.json's `preferences`. */
export type PreferenceSettings = { chosen: PreferenceChoices; effective: Preferences };

/**
 * What Settings shows: the effective values, the picks, what each would be following the Mac, and
 * which of those come from the region the person picked because the Mac doesn't set them (shown as
 * "Same as region" rather than "Same as Mac").
 */
export type PreferencesState = { effective: Preferences; chosen: PreferenceChoices; following: Preferences; fromRegion: PreferenceKey[] };

/** A change from Settings: a value picks it; null goes back to following the Mac. */
export type PreferenceChange = { [K in PreferenceKey]?: Preferences[K] | null };

/** Whether `value` is a valid value of preference `key`. */
export function validPreference(key: PreferenceKey, value: unknown): boolean {
	switch (key) {
		case "region":
			return typeof value === "string" && Object.hasOwn(REGIONS, value);
		case "language":
			return LANGUAGES.some((l) => l.code === value);
		case "hourCycle":
			return value === "h12" || value === "h23";
		case "firstDayOfWeek":
			return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 6;
		case "measurement":
			return value === "metric" || value === "us" || value === "uk";
		case "timeZone":
			return validTimeZone(value);
		case "currency":
			return !!currencyOf(value);
	}
}

/** The valid preferences in `value`, dropping the rest (saved picks, the Mac's values). */
export function choicesOf(value: unknown): PreferenceChoices {
	const v = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
	const out: Record<string, unknown> = {};
	for (const key of PREFERENCE_KEYS) if (validPreference(key, v[key])) out[key] = v[key];
	return out as PreferenceChoices;
}

/**
 * The preferences ToolBelt applies: each the person's pick, else the Mac's, else what comes with
 * the region (its clock, first day, measurement system and currency).
 */
export function effectivePreferences(mac: MacPreferences, chosen: PreferenceChoices): Preferences {
	const region = regionOf(chosen.region ?? mac.region ?? "US");
	return preferencesOf({
		region: region.code,
		language: chosen.language ?? mac.language ?? "en",
		hourCycle: chosen.hourCycle ?? mac.hourCycle ?? region.hourCycle,
		firstDayOfWeek: chosen.firstDayOfWeek ?? mac.firstDayOfWeek ?? region.firstDayOfWeek,
		measurement: chosen.measurement ?? mac.measurement ?? region.measurement,
		timeZone: chosen.timeZone ?? mac.timeZone ?? "UTC",
		currency: chosen.currency ?? mac.currency ?? region.currency,
	});
}

/** For each preference, what it would be if it alone followed the Mac (Settings' "Same as Mac (…)"). */
export function followingMac(mac: MacPreferences, chosen: PreferenceChoices): Preferences {
	const out: Record<string, unknown> = {};
	for (const key of PREFERENCE_KEYS) {
		const { [key]: _, ...others } = chosen;
		out[key] = effectivePreferences(mac, others)[key];
	}
	return out as Preferences;
}

/** The region-derived preferences the Mac doesn't set, while the person has picked a region: following them follows that region, not the Mac. */
export function followingRegion(mac: MacPreferences, chosen: PreferenceChoices): PreferenceKey[] {
	if (chosen.region === undefined) return [];
	return (["hourCycle", "firstDayOfWeek", "measurement", "currency"] as const).filter((key) => mac[key] === undefined);
}

/** `chosen` with `change` applied: values picked, nulls back to following the Mac, invalid values ignored. */
export function applyChange(chosen: PreferenceChoices, change: PreferenceChange): PreferenceChoices {
	const next: Record<string, unknown> = { ...chosen };
	for (const key of PREFERENCE_KEYS) {
		if (!Object.hasOwn(change, key)) continue;
		const value = change[key];
		if (value === null) delete next[key];
		else if (validPreference(key, value)) next[key] = value;
	}
	return next as PreferenceChoices;
}

/** Saved preference settings, each part checked. */
export function preferenceSettings(saved: unknown, mac: MacPreferences = {}): PreferenceSettings {
	const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
	const chosen = choicesOf(s.chosen);
	return { chosen, effective: effectivePreferences(mac, chosen) };
}

// ---------------------------------------------------------------------------------------------
// The Mac's values, from `defaults export -g -` (an XML property list of the global domain)

const plistValue = (xml: string, key: string): string | undefined => {
	const at = xml.indexOf(`<key>${key}</key>`);
	if (at < 0) return undefined;
	const rest = xml.slice(at + key.length + 11).trimStart();
	const m = /^<(string|integer|real)>([^<]*)<\/\1>|^<(true|false)\s*\/>|^<dict>([\s\S]*?)<\/dict>/.exec(rest);
	if (!m) return undefined;
	if (m[3]) return m[3];
	if (m[4] !== undefined) return m[4];
	return m[2]!.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
};

/** A locale's keywords ("en_US@rg=gbzzzz;currency=EUR" → { rg: "gbzzzz", currency: "EUR" }). */
const keywords = (locale: string): Record<string, string> =>
	Object.fromEntries(
		(locale.split("@")[1] ?? "")
			.split(";")
			.map((kv) => kv.split("=").map((s) => s.trim()))
			.filter((kv) => kv.length === 2 && kv[0] && kv[1])
			.map(([k, v]) => [k!.toLowerCase(), v!]),
	);

/**
 * What the Mac's global preferences set: `AppleLocale` (its region, and the `rg`, `currency`/`cu`,
 * `ms`, `fw` and `hours` keywords), `AppleFirstWeekday`, `AppleMeasurementUnits` with
 * `AppleMetricUnits`, `AppleICUForce24HourTime`/`AppleICUForce12HourTime`, and `AppleLanguages`.
 * `timeZone` is the system's. A region the table doesn't know reads as the world's formats.
 */
export function macPreferencesFrom(plist: string, timeZone?: string): MacPreferences {
	const out: MacPreferences = {};
	const locale = plistValue(plist, "AppleLocale") ?? "";
	const kw = keywords(locale);
	const region = (kw.rg ? kw.rg.slice(0, 2) : (/^[a-z]{2,3}(?:[_-][A-Za-z]{4})?[_-]([A-Za-z]{2}|\d{3})\b/.exec(locale.split("@")[0]!)?.[1] ?? "")).toUpperCase();
	if (region) out.region = Object.hasOwn(REGIONS, region) ? region : "001";
	const currency = (kw.currency ?? kw.cu ?? "").toUpperCase();
	if (currencyOf(currency)) out.currency = currency;
	const ms = (kw.ms ?? "").toLowerCase();
	if (ms === "metric") out.measurement = "metric";
	else if (ms === "ussystem") out.measurement = "us";
	else if (ms === "uksystem") out.measurement = "uk";
	else {
		const units = plistValue(plist, "AppleMeasurementUnits");
		const metric = plistValue(plist, "AppleMetricUnits");
		if (units === "Inches") out.measurement = metric === "true" ? "uk" : "us";
		else if (units === "Centimeters" || metric === "true") out.measurement = "metric";
		else if (metric === "false") out.measurement = "us";
	}
	const fw = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }[(kw.fw ?? "").toLowerCase()];
	const weekday = plistValue(plist, "AppleFirstWeekday");
	const gregorian = weekday ? /<key>gregorian<\/key>\s*<integer>(\d)<\/integer>/.exec(weekday)?.[1] : undefined;
	if (gregorian && Number(gregorian) >= 1 && Number(gregorian) <= 7) out.firstDayOfWeek = (Number(gregorian) - 1) as Preferences["firstDayOfWeek"];
	else if (fw !== undefined) out.firstDayOfWeek = fw as Preferences["firstDayOfWeek"];
	if (plistValue(plist, "AppleICUForce24HourTime") === "true") out.hourCycle = "h23";
	else if (plistValue(plist, "AppleICUForce12HourTime") === "true") out.hourCycle = "h12";
	else if (kw.hours === "h23" || kw.hours === "h24") out.hourCycle = "h23";
	else if (kw.hours === "h12" || kw.hours === "h11") out.hourCycle = "h12";
	// English is the only language ToolBelt speaks: whatever the Mac's first language, it's English.
	out.language = "en";
	if (validTimeZone(timeZone)) out.timeZone = timeZone;
	return out;
}
