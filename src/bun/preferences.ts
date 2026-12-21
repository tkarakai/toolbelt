// The person's language and region preferences (Settings → Language & region,
// docs/architecture.md): each follows the Mac until the person picks another. The Mac's are read
// with `defaults export -g -`, never written, once a minute and whenever Settings asks; the
// effective values go to settings.json, to the web views and to plugins that declare
// `preferences` (`PluginHost.setPreferences`). Used by the app (index.ts) and the browser preview.
import { samePreferences, validTimeZone, type Preferences } from "../shared/formats";
import { applyChange, choicesOf, effectivePreferences, followingMac, followingRegion, macPreferencesFrom, type MacPreferences, type PreferenceChange, type PreferenceChoices, type PreferenceSettings, type PreferencesState } from "../shared/preferences";

/** How often the Mac's preferences are read again. */
export const MAC_READ_MS = 60_000;

/** The system's time zone, as Bun reads it. */
export function systemTimeZone(): string | undefined {
	try {
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return validTimeZone(zone) ? zone : undefined;
	} catch {
		return undefined;
	}
}

/**
 * The Mac's language and region values. `TOOLBELT_MAC_PREFERENCES` (JSON, the shape of
 * `MacPreferences`) stands in for the Mac in tests and previews; otherwise the global domain is
 * read with `defaults export -g -`, which only reads. Anything unreadable is left out.
 */
export async function readMacPreferences(env: Record<string, string | undefined> = process.env): Promise<MacPreferences> {
	const fake = env.TOOLBELT_MAC_PREFERENCES;
	if (fake !== undefined) {
		try {
			return choicesOf(JSON.parse(fake));
		} catch {
			return {};
		}
	}
	if (process.platform !== "darwin") return { language: "en", ...(systemTimeZone() ? { timeZone: systemTimeZone() } : {}) };
	try {
		const proc = Bun.spawn(["/usr/bin/defaults", "export", "-g", "-"], { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
		const timer = setTimeout(() => proc.kill(), 5_000);
		const xml = await new Response(proc.stdout).text();
		clearTimeout(timer);
		await proc.exited;
		return macPreferencesFrom(xml, systemTimeZone());
	} catch {
		return { language: "en", ...(systemTimeZone() ? { timeZone: systemTimeZone() } : {}) };
	}
}

export class PreferencesService {
	private mac: MacPreferences = {};
	private chosen: PreferenceChoices;
	private current: Preferences;
	private timer?: ReturnType<typeof setInterval>;
	private reading?: Promise<void>;

	constructor(
		private readonly o: {
			/** settings.json's `preferences` as saved (checked here). */
			saved: unknown;
			/** Saves the picks and the effective values. */
			save: (s: PreferenceSettings) => void;
			/** The effective values changed: tell the web views and plugins. */
			changed: (p: Preferences) => void;
			read?: () => Promise<MacPreferences>;
		},
	) {
		const saved = o.saved && typeof o.saved === "object" ? (o.saved as Record<string, unknown>) : {};
		this.chosen = choicesOf(saved.chosen);
		// Until the Mac is read, the values saved last time stand (or the picks over the defaults).
		this.current = effectivePreferences(choicesOf(saved.effective), this.chosen);
	}

	/** The effective preferences. */
	get preferences(): Preferences {
		return this.current;
	}

	/** What Settings shows. */
	state(): PreferencesState {
		return { effective: this.current, chosen: this.chosen, following: followingMac(this.mac, this.chosen), fromRegion: followingRegion(this.mac, this.chosen) };
	}

	/** Reads the Mac now and once a minute after. Resolves after the first read. */
	async start(intervalMs = MAC_READ_MS): Promise<void> {
		await this.refresh();
		this.timer ??= setInterval(() => void this.refresh(), intervalMs);
		(this.timer as { unref?: () => void }).unref?.();
	}

	stop() {
		clearInterval(this.timer);
		this.timer = undefined;
	}

	/** Reads the Mac's values again (one read at a time) and applies them. */
	refresh(): Promise<void> {
		this.reading ??= (this.o.read ?? (() => readMacPreferences()))()
			.then((mac) => {
				this.mac = mac;
				this.apply();
			})
			.catch(() => {})
			.finally(() => (this.reading = undefined));
		return this.reading;
	}

	/** A change from Settings: values are picked, nulls follow the Mac again. */
	choose(change: PreferenceChange): PreferencesState {
		this.chosen = applyChange(this.chosen, change);
		this.apply(true);
		return this.state();
	}

	private apply(save = false) {
		const next = effectivePreferences(this.mac, this.chosen);
		const changed = !samePreferences(next, this.current);
		this.current = next;
		if (changed || save) this.o.save({ chosen: this.chosen, effective: next });
		if (changed) this.o.changed(next);
	}
}
