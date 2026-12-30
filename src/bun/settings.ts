// Toolbelt's own settings, in ~/Library/Application Support/Toolbelt/settings.json
// (TOOLBELT_CONFIG_DIR overrides the folder, for tests and trial runs).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { REMOTE_DEFAULT_PORT, validPort, type RemoteSettings } from "../shared/remote";
import { AGENT_DEFAULTS, agentSettings, type AgentSettings } from "../shared/agents";
import { POPOVER_DEFAULTS, popoverSettings, type PopoverSettings } from "../shared/lines";
import { HUES, type Hue } from "../shared/protocol";
import { preferenceSettings, type PreferenceSettings } from "../shared/preferences";
import { STANDBY_DEFAULTS, standbySettings, type StandbySettings } from "../shared/standby";
import { DEFAULT_PREFERENCES } from "../shared/formats";

export type Settings = {
	/** Global shortcut for the menu bar popover, Electron-style ("Control+Option+Shift+T"). */
	shortcut: string;
	/** Color theme id (src/ui/themes.ts). */
	theme: string;
	mode: "system" | "light" | "dark";
	/** The Mac doesn't go to sleep by itself while ToolBelt runs (src/bun/keep-awake.ts). */
	keepAwake: boolean;
	/** The standby microphone (docs/architecture.md, "Standby microphone"). */
	standby: StandbySettings;
	/** Remote access (docs/remote-access.md). */
	remote: RemoteSettings;
	/** The agent interface (docs/agent-interface.md). */
	agents: AgentSettings;
	/** Plugin data snapshots (docs/architecture.md, "History"). */
	history: HistorySettings;
	/** How the menu bar popover shows plugins' lines (docs/architecture.md, "Lines"). */
	popover: PopoverSettings;
	/** The color the person chose for each plugin's icon, by plugin id; none: the plain icon. */
	pluginColors: Record<string, Hue>;
	/**
	 * Settings → Language & region (src/bun/preferences.ts): what the person picked (the rest
	 * follows the Mac) and the effective values, as applied last.
	 */
	preferences: PreferenceSettings;
};

export type HistorySettings = {
	/** The most each plugin's snapshots may take on disk (bytes); the oldest go first. */
	capBytes: number;
};

export const DEFAULTS: Settings = {
	shortcut: "Control+Option+Shift+T",
	theme: "graphite",
	mode: "system",
	keepAwake: false,
	standby: STANDBY_DEFAULTS,
	remote: { enabled: false, port: REMOTE_DEFAULT_PORT, badgePlugins: [] },
	agents: AGENT_DEFAULTS,
	history: { capBytes: 1024 ** 3 },
	popover: POPOVER_DEFAULTS,
	pluginColors: {},
	preferences: { chosen: {}, effective: DEFAULT_PREFERENCES },
};

/** Saved plugin colors: entries whose color isn't a hue are dropped. */
export function pluginColors(saved: unknown): Record<string, Hue> {
	if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
	return Object.fromEntries(Object.entries(saved).filter((e): e is [string, Hue] => (HUES as readonly unknown[]).includes(e[1])));
}

/** Saved history settings; a cap that isn't a whole number of bytes, at least 1 MiB, takes the default. */
export function historySettings(saved: unknown, defaults: HistorySettings): HistorySettings {
	const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
	return { capBytes: Number.isSafeInteger(s.capBytes) && (s.capBytes as number) >= 1024 ** 2 ? (s.capBytes as number) : defaults.capBytes };
}

/** Saved language and region settings: the picks checked, the effective values kept as saved where valid. */
export function savedPreferences(saved: unknown): PreferenceSettings {
	const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
	const { chosen } = preferenceSettings(saved);
	return { chosen, effective: preferenceSettings({ chosen: s.effective }).effective };
}

/** ToolBelt's settings folder (TOOLBELT_CONFIG_DIR, or the variant's Application Support). */
export const settingsDir = () => process.env.TOOLBELT_CONFIG_DIR ?? join(homedir(), "Library/Application Support/Toolbelt");
const file = () => join(settingsDir(), "settings.json");

/** Saved remote access settings, each field checked; anything malformed takes its default. */
export function remoteSettings(saved: unknown, defaults: RemoteSettings): RemoteSettings {
	const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
	return {
		enabled: typeof s.enabled === "boolean" ? s.enabled : defaults.enabled,
		port: validPort(s.port) ? s.port : defaults.port,
		badgePlugins: Array.isArray(s.badgePlugins)
			? [...new Set(s.badgePlugins.filter((p): p is string => typeof p === "string"))]
			: defaults.badgePlugins,
	};
}

export function loadSettings(defaults: Settings = DEFAULTS): Settings {
	try {
		const saved = JSON.parse(readFileSync(file(), "utf8"));
		return { ...defaults, ...saved, keepAwake: saved.keepAwake === true, standby: standbySettings(saved.standby), remote: remoteSettings(saved.remote, defaults.remote), agents: agentSettings(saved.agents), history: historySettings(saved.history, defaults.history), popover: popoverSettings(saved.popover, defaults.popover), pluginColors: pluginColors(saved.pluginColors), preferences: savedPreferences(saved.preferences) };
	} catch {
		return { ...defaults };
	}
}

export function saveSettings(s: Settings) {
	mkdirSync(settingsDir(), { recursive: true });
	writeFileSync(file(), JSON.stringify(s, null, "\t") + "\n");
}
