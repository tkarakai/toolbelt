// Screen roles (docs/plugins.md, "Screens and their roles"): what the manifest accepts, which
// screens the window shows as tabs, where settings screens open, and the SDK's packaging check.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contentScreens, defaultScreen, floatingOnly, inToolsList, parseManifest, PROTOCOL_VERSION, settingsScreens, type Manifest } from "../src/shared/protocol";
import { parsePluginSettingsSection, pluginSettingsSection, settingsRedirect, withSettings } from "../src/ui/lib/plugin-settings";
import { validatePackage } from "../src/sdk/package";

const manifest = (screens: unknown[], extra: Record<string, unknown> = {}) => ({ id: "tasks", name: "Tasks", entry: "index.js", protocol: PROTOCOL_VERSION, agent: { access: "read" }, screens, ...extra });
const m = (screens: Manifest["screens"], extra: Partial<Manifest> = {}) => parseManifest(manifest(screens, extra));

describe("manifest", () => {
	test("accepts content and settings roles, and screens without one", () => {
		const parsed = m([{ id: "list", title: "List", role: "content" }, { id: "old", title: "Old" }, { id: "prefs", title: "Settings", role: "settings" }]);
		expect(parsed.screens.map((s) => s.role)).toEqual(["content", undefined, "settings"]);
	});
	test("refuses another role", () => {
		expect(() => parseManifest(manifest([{ id: "list", title: "List", role: "config" }]))).toThrow('screen "list": `role` must be content or settings');
	});
	test("a settings screen can't be the default or have a shortcut", () => {
		expect(() => m([{ id: "list", title: "List", role: "content" }, { id: "prefs", title: "Settings", role: "settings", default: true }])).toThrow("a settings screen can't be the default or have a shortcut");
		expect(() => m([{ id: "list", title: "List", role: "content" }, { id: "prefs", title: "Settings", role: "settings", shortcut: "s" }])).toThrow("a settings screen can't be the default or have a shortcut");
	});
	test("a plugin may have only settings screens", () => {
		expect(m([{ id: "prefs", title: "Settings", role: "settings" }]).screens).toHaveLength(1);
	});
});

describe("which screens are tabs", () => {
	const upkeep = m([{ id: "watching", title: "Watching", role: "content" }, { id: "settings", title: "Settings", role: "settings" }, { id: "queue", title: "Queue", role: "content", default: true }]);
	const service = m([{ id: "prefs", title: "Settings", role: "settings" }]);
	test("content and settings screens keep manifest order", () => {
		expect(contentScreens(upkeep).map((s) => s.id)).toEqual(["watching", "queue"]);
		expect(settingsScreens(upkeep).map((s) => s.id)).toEqual(["settings"]);
	});
	test("a missing role is content", () => {
		expect(contentScreens(m([{ id: "a", title: "A" }])).map((s) => s.id)).toEqual(["a"]);
	});
	test("the default screen is a content screen", () => {
		expect(defaultScreen(upkeep)).toBe("queue");
		expect(defaultScreen(m([{ id: "prefs", title: "Settings", role: "settings" }, { id: "list", title: "List", role: "content" }]))).toBe("list");
		expect(defaultScreen(service)).toBeUndefined();
	});
	test("only plugins with a content screen are in the tools list", () => {
		expect(inToolsList(upkeep)).toBe(true);
		expect(inToolsList(service)).toBe(false);
	});
	test("a floating plugin with only settings screens lives in its window", () => {
		const floating = m([{ id: "prefs", title: "Settings", role: "settings" }], { floating: {} });
		expect(floatingOnly(floating)).toBe(true);
		expect(floatingOnly(upkeep)).toBe(false);
	});
});

describe("Settings routes", () => {
	const upkeep = m([{ id: "watching", title: "Watching", role: "content" }, { id: "settings", title: "Settings", role: "settings" }]);
	const service = m([{ id: "prefs", title: "Settings", role: "settings" }], { id: "retrieval", name: "Retrieval" });
	test("sections name a plugin and maybe a page", () => {
		expect(pluginSettingsSection("upkeep")).toBe("plugin:upkeep");
		expect(pluginSettingsSection("upkeep", "settings")).toBe("plugin:upkeep:settings");
		expect(parsePluginSettingsSection("plugin:upkeep:settings")).toEqual({ plugin: "upkeep", screen: "settings" });
		expect(parsePluginSettingsSection("plugin:upkeep")).toEqual({ plugin: "upkeep", screen: undefined });
		expect(parsePluginSettingsSection("plugins")).toBeUndefined();
		expect(parsePluginSettingsSection("plugin:")).toBeUndefined();
		expect(parsePluginSettingsSection(undefined)).toBeUndefined();
	});
	test("a settings screen opens in Settings; content screens stay", () => {
		expect(settingsRedirect(upkeep, "settings")).toBe("plugin:tasks:settings");
		expect(settingsRedirect(upkeep, "watching")).toBeUndefined();
		expect(settingsRedirect(upkeep)).toBeUndefined();
	});
	test("a plugin with only settings screens opens in Settings", () => {
		expect(settingsRedirect(service)).toBe("plugin:retrieval");
		expect(settingsRedirect(service, "gone")).toBe("plugin:retrieval");
	});
	test("a floating plugin with only settings screens opens its window, unless a settings screen is named", () => {
		const floating = m([{ id: "prefs", title: "Settings", role: "settings" }], { id: "voice", floating: {} });
		expect(settingsRedirect(floating)).toBeUndefined();
		expect(settingsRedirect(floating, "prefs")).toBe("plugin:voice:prefs");
	});
	test("Settings lists plugins with settings screens by name", () => {
		const plugins = [{ manifest: upkeep }, { manifest: m([{ id: "a", title: "A", role: "content" }], { id: "plain", name: "Plain" }) }, { manifest: service }];
		expect(withSettings(plugins).map((p) => p.manifest.name)).toEqual(["Retrieval", "Tasks"]);
	});
});

describe("SDK packaging", () => {
	const pack = (screens: unknown[]) => {
		const root = mkdtempSync(join(tmpdir(), "toolbelt-roles-"));
		writeFileSync(join(root, "index.js"), "");
		writeFileSync(join(root, "toolbelt.json"), JSON.stringify({
			...manifest(screens),
			formatVersion: 1,
			repo: "example/tasks",
			version: "1.0.0",
			requires: { host: ">=0.1.0", bun: ">=1.3.0", platforms: ["portable"] },
			capabilities: { required: ["ui.core", "lifecycle"], optional: [] },
			data: { schema: 1 },
		}));
		return () => validatePackage(root);
	};
	test("requires every screen's role", () => {
		expect(pack([{ id: "list", title: "List" }, { id: "prefs", title: "Settings", role: "settings" }, { id: "more", title: "More" }])).toThrow('every screen needs a "role": "content" (one of the plugin\'s tabs) or "settings" (a page in ToolBelt\'s Settings); missing on "list", "more"');
	});
	test("packages screens that say their role", () => {
		expect(pack([{ id: "list", title: "List", role: "content" }, { id: "prefs", title: "Settings", role: "settings" }])().screens).toHaveLength(2);
	});
});
