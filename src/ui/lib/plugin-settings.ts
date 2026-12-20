// A plugin's settings screens live in ToolBelt's Settings, under Plugin settings
// (docs/plugins.md, "Screens and their roles"). Their Settings section is `plugin:<id>`, or
// `plugin:<id>:<screen>` for one page of several: ids are lowercase letters, digits and dashes, so
// the colons can't be part of them.
import { inToolsList, settingsScreens, type Manifest } from "../../shared/protocol";

const PREFIX = "plugin:";

/** The Settings section (`#/toolbelt/<section>`) that shows a plugin's settings, at one page if given. */
export const pluginSettingsSection = (plugin: string, screen?: string) => `${PREFIX}${plugin}${screen ? `:${screen}` : ""}`;

/** The plugin and page a Settings section names, if it is a plugin's settings. */
export function parsePluginSettingsSection(section: string | undefined): { plugin: string; screen?: string } | undefined {
	if (!section?.startsWith(PREFIX)) return undefined;
	const [plugin, screen] = section.slice(PREFIX.length).split(":");
	return plugin ? { plugin, screen: screen || undefined } : undefined;
}

/**
 * Where a route to a plugin's screen goes instead, as a Settings section: one of its settings
 * screens opens there, and so does the plugin itself when it has no content screens and no
 * floating window to open. Undefined when the route stays.
 */
export function settingsRedirect(m: Pick<Manifest, "id" | "screens" | "floating">, screen?: string): string | undefined {
	const settings = settingsScreens(m);
	if (screen && settings.some((s) => s.id === screen)) return pluginSettingsSection(m.id, screen);
	if (!inToolsList(m) && !m.floating && settings.length) return pluginSettingsSection(m.id);
	return undefined;
}

/** The plugins with settings screens, by name: Settings lists them under Plugin settings. */
export const withSettings = <P extends { manifest: Pick<Manifest, "name" | "screens"> }>(plugins: P[]): P[] =>
	plugins.filter((p) => settingsScreens(p.manifest).length > 0).sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
