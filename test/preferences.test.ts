// Settings → Language & region: the Mac's values (read, never written), the person's picks over
// them and the effective preferences (src/shared/preferences.ts, src/bun/preferences.ts).
import { describe, expect, test } from "bun:test";
import { DEFAULT_PREFERENCES, type Preferences } from "../src/shared/formats";
import { applyChange, effectivePreferences, followingMac, followingRegion, macPreferencesFrom, preferenceSettings } from "../src/shared/preferences";
import { PreferencesService, readMacPreferences } from "../src/bun/preferences";

const plist = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AppleLanguages</key>
	<array>
		<string>en-US</string>
		<string>hu-US</string>
	</array>
${body}
</dict>
</plist>`;

describe("the Mac's values", () => {
	test("region from AppleLocale; only what the Mac sets", () => {
		expect(macPreferencesFrom(plist("<key>AppleLocale</key>\n<string>en_US</string>"), "America/Denver")).toEqual({ region: "US", language: "en", timeZone: "America/Denver" });
		expect(macPreferencesFrom(plist("<key>AppleLocale</key><string>hu_HU</string>"))).toEqual({ region: "HU", language: "en" });
		expect(macPreferencesFrom(plist("<key>AppleLocale</key><string>zh-Hant_TW</string>")).region).toBe("TW");
		// A region the table doesn't have: the world's formats.
		expect(macPreferencesFrom(plist("<key>AppleLocale</key><string>en_AQ</string>")).region).toBe("001");
		expect(macPreferencesFrom(plist("<key>AppleLocale</key><string>en_001</string>")).region).toBe("001");
		// Not set at all, or not a time zone.
		expect(macPreferencesFrom(plist(""), "Nowhere/Land")).toEqual({ language: "en" });
	});
	test("locale keywords: region override, currency, measurement, first day, hours", () => {
		const mac = macPreferencesFrom(plist("<key>AppleLocale</key><string>en_US@rg=gbzzzz;currency=EUR;ms=uksystem;fw=mon;hours=h23</string>"));
		expect(mac).toEqual({ region: "GB", currency: "EUR", measurement: "uk", firstDayOfWeek: 1, hourCycle: "h23", language: "en" });
		expect(macPreferencesFrom(plist("<key>AppleLocale</key><string>de_DE@cu=chf;ms=ussystem</string>"))).toMatchObject({ currency: "CHF", measurement: "us" });
		expect(macPreferencesFrom(plist("<key>AppleLocale</key><string>de_DE@currency=XYZ</string>")).currency).toBeUndefined();
	});
	test("System Settings' own keys win over the keywords", () => {
		const mac = macPreferencesFrom(
			plist(`<key>AppleLocale</key><string>en_US@fw=sun</string>
	<key>AppleFirstWeekday</key>
	<dict>
		<key>gregorian</key>
		<integer>2</integer>
	</dict>
	<key>AppleMeasurementUnits</key>
	<string>Inches</string>
	<key>AppleMetricUnits</key>
	<true/>
	<key>AppleICUForce24HourTime</key>
	<true/>`),
		);
		expect(mac).toMatchObject({ firstDayOfWeek: 1, measurement: "uk", hourCycle: "h23" });
		expect(macPreferencesFrom(plist("<key>AppleMeasurementUnits</key><string>Centimeters</string><key>AppleMetricUnits</key><true/>")).measurement).toBe("metric");
		expect(macPreferencesFrom(plist("<key>AppleMeasurementUnits</key><string>Inches</string><key>AppleMetricUnits</key><false/>")).measurement).toBe("us");
		expect(macPreferencesFrom(plist("<key>AppleICUForce12HourTime</key><true/>")).hourCycle).toBe("h12");
		expect(macPreferencesFrom(plist("<key>AppleFirstWeekday</key><dict><key>gregorian</key><integer>7</integer></dict>")).firstDayOfWeek).toBe(6);
	});
	test("TOOLBELT_MAC_PREFERENCES stands in for the Mac; bad values are dropped", async () => {
		expect(await readMacPreferences({ TOOLBELT_MAC_PREFERENCES: JSON.stringify({ region: "HU", timeZone: "Europe/Budapest", currency: "nope" }) })).toEqual({ region: "HU", timeZone: "Europe/Budapest" });
		expect(await readMacPreferences({ TOOLBELT_MAC_PREFERENCES: "{" })).toEqual({});
	});
});

describe("effective preferences", () => {
	const mac = { region: "HU", timeZone: "Europe/Budapest", language: "en" as const };
	test("the pick, else the Mac, else what comes with the region", () => {
		expect(effectivePreferences(mac, {})).toEqual({ region: "HU", language: "en", hourCycle: "h23", firstDayOfWeek: 1, measurement: "metric", timeZone: "Europe/Budapest", currency: "HUF" });
		// Picking a region brings its clock, week and currency along unless the Mac or a pick sets them.
		expect(effectivePreferences(mac, { region: "US" })).toMatchObject({ region: "US", hourCycle: "h12", firstDayOfWeek: 0, measurement: "us", currency: "USD", timeZone: "Europe/Budapest" });
		expect(effectivePreferences({ ...mac, hourCycle: "h23" }, { region: "US" }).hourCycle).toBe("h23");
		expect(effectivePreferences({ ...mac, hourCycle: "h23" }, { region: "US", hourCycle: "h12" }).hourCycle).toBe("h12");
		expect(effectivePreferences({}, {})).toEqual(DEFAULT_PREFERENCES);
	});
	test("Same as Mac: what each would be if it alone followed the Mac", () => {
		const chosen = { region: "US", currency: "EUR" };
		const following = followingMac(mac, chosen);
		expect(following.region).toBe("HU");
		expect(following.currency).toBe("USD"); // follows the region the person picked
		expect(following.hourCycle).toBe("h12");
	});
	test("Same as region: what the Mac doesn't set follows the region the person picked", () => {
		expect(followingRegion(mac, {})).toEqual([]);
		expect(followingRegion({ region: "US" }, { region: "DE" })).toEqual(["hourCycle", "firstDayOfWeek", "measurement", "currency"]);
		expect(followingRegion({ region: "US", currency: "USD", hourCycle: "h12" }, { region: "DE" })).toEqual(["firstDayOfWeek", "measurement"]);
	});
	test("changes: values picked, null follows the Mac again, invalid values ignored", () => {
		let chosen = applyChange({}, { region: "DE", currency: "EUR" });
		expect(chosen).toEqual({ region: "DE", currency: "EUR" });
		chosen = applyChange(chosen, { region: null, timeZone: "Mars/Base", firstDayOfWeek: 6 });
		expect(chosen).toEqual({ currency: "EUR", firstDayOfWeek: 6 });
		expect(applyChange(chosen, { measurement: "imperial" as never })).toEqual(chosen);
	});
	test("saved settings are checked", () => {
		expect(preferenceSettings({ chosen: { region: "XX", currency: "EUR" } }, mac)).toEqual({ chosen: { currency: "EUR" }, effective: { ...effectivePreferences(mac, {}), currency: "EUR" } });
		expect(preferenceSettings("nonsense").chosen).toEqual({});
	});
});

describe("the service", () => {
	const service = (mac: () => Record<string, unknown>, saved?: unknown) => {
		const saves: unknown[] = [];
		const changes: Preferences[] = [];
		let reads = 0;
		const s = new PreferencesService({
			saved,
			save: (x) => saves.push(x),
			changed: (p) => changes.push(p),
			read: async () => (reads++, mac() as never),
		});
		return { s, saves, changes, reads: () => reads };
	};
	test("starts with what was saved, then follows the Mac", async () => {
		let mac: Record<string, unknown> = { region: "HU", timeZone: "Europe/Budapest" };
		const { s, changes, saves } = service(() => mac, { chosen: { currency: "EUR" }, effective: { region: "DE", timeZone: "Europe/Berlin" } });
		expect(s.preferences).toMatchObject({ region: "DE", currency: "EUR", timeZone: "Europe/Berlin" });
		await s.start(60_000);
		expect(s.preferences).toMatchObject({ region: "HU", currency: "EUR", timeZone: "Europe/Budapest" });
		expect(changes).toHaveLength(1);
		expect(saves).toHaveLength(1);
		// The Mac didn't change: nobody is told.
		await s.refresh();
		expect(changes).toHaveLength(1);
		mac = { region: "HU", timeZone: "Asia/Tokyo" };
		await s.refresh();
		expect(changes.at(-1)?.timeZone).toBe("Asia/Tokyo");
		s.stop();
	});
	test("choices save, tell when the effective values change, and show what Same as Mac means", async () => {
		const { s, changes, saves } = service(() => ({ region: "US", timeZone: "America/Denver" }));
		await s.refresh();
		changes.length = 0;
		saves.length = 0;
		const state = s.choose({ region: "HU" });
		expect(state.effective.region).toBe("HU");
		expect(state.chosen).toEqual({ region: "HU" });
		expect(state.following.region).toBe("US");
		expect(changes).toHaveLength(1);
		expect(saves.at(-1)).toEqual({ chosen: { region: "HU" }, effective: state.effective });
		// Picking what is already effective saves the pick without telling anyone.
		s.choose({ timeZone: "America/Denver" });
		expect(changes).toHaveLength(1);
		expect(saves).toHaveLength(2);
		s.choose({ region: null, timeZone: null });
		expect(s.preferences.region).toBe("US");
		expect(s.state().chosen).toEqual({});
	});
	test("one read at a time; a failed read changes nothing", async () => {
		let fail = false;
		const saves: unknown[] = [];
		let reads = 0;
		const s = new PreferencesService({
			saved: undefined,
			save: (x) => saves.push(x),
			changed: () => {},
			read: async () => {
				reads++;
				await Bun.sleep(5);
				if (fail) throw new Error("defaults failed");
				return { region: "GB" };
			},
		});
		await Promise.all([s.refresh(), s.refresh(), s.refresh()]);
		expect(reads).toBe(1);
		expect(s.preferences.region).toBe("GB");
		fail = true;
		await s.refresh();
		expect(s.preferences.region).toBe("GB");
	});
});
