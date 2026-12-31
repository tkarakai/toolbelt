import type { NavigationSelection, WindowNavigation } from "../shared/navigation";
import { localControlRequest } from "./loopback";
import { materializeSeed } from "./seed";
import { EDIT_MENU } from "./edit-menu";
import { createCallPanel, createNativePopover, layoutNativePopover, trayIcon } from "./native-popover";
import { standbyEar } from "../shared/standby";
import { Standby } from "./standby";
import { standbyMicPath, startStandbyMic } from "./standby-mic";
import { DEFAULT_WINDOW_SIZE, placeFrame, WindowFrameStore } from "./window-frame";
// ToolBelt's main process: the menu bar icon and its popover, the main window, the global
// shortcut, and the plugin host that feeds both web views.
import Electrobun, {
  BrowserView,
  BrowserWindow,
  Screen,
  Updater,
  Utils,
  ApplicationMenu,
} from "electrobun/main";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  DEVELOPMENT_ENV,
  DevelopmentController,
  DiagnosticLog,
  LocalArchives,
  developmentProfileName,
  developmentRoot,
  profileSandbox,
} from "./development";
import { resolveSandbox } from "./sandbox";
import type { DevelopmentRequest } from "../shared/development";
import { approvalChimes } from "./approval-chime";
import { ApprovalNotifier, pushRequest } from "./approval-notify";
import { loadVapid, sendPush } from "./web-push";
import { PluginHost, configDir, voiceDevice, type PersonActor } from "./host";
import { ServiceGrants } from "./service-grants";
import { VoiceRoutes } from "./voice-routes";
import { ChangeJournal } from "./journal";
import { History, MAINTENANCE_MS, historyRoute } from "./history";
import { actorFilters } from "../shared/history";
import { HistoryService, recordRestore } from "./history-service";
import { EventRoutes } from "./event-routes";
import { InViewRoutes } from "./in-view";
import { PATHS } from "electrobun/main";
import { PackageManager, type Installed } from "./packages";
import { PluginManagerService } from "./plugin-manager-service";
import { pluginAsset } from "./plugin-assets";
import { FileIcons } from "./file-icon";
import { clearHotKey, displayAccelerator, setHotKey } from "./hotkey";
import {
  DEFAULTS,
  loadSettings,
  pluginColors,
  saveSettings,
  settingsDir,
  type Settings,
} from "./settings";
import { PreferencesService } from "./preferences";
import { KeepAwake } from "./keep-awake";
import {
  setTrayHighlighted,
  setTrayTemplate,
  trayDark,
  trayHighlighted,
  trayTemplate,
} from "./tray-highlight";
import {
  SOON,
  Updater as AppUpdater,
  bundleOf,
  type UpdateState,
} from "./updater";
import type { ToolbeltRPC } from "../shared/rpc";
import { captureFrontApplication, focusWindowContent, isFrontApplication, prepareAppHandoff } from "./activation";
import { appVariant } from "../shared/variant";
import { RemoteAccess } from "./remote-access";
import { buildIdOf, remoteSender } from "./remote-server";
import { REMOTE_DEFAULT_PORT } from "../shared/remote";
import { menuBarCount, popoverSettings } from "../shared/lines";
import { POPOVER_MAX_HEIGHT } from "../shared/popover";
import { createAgentInterface, declaredAccess } from "./agent";
import { ViewStore } from "./views";
import { KeychainBackend, SecretStore, profileKey } from "./secrets";
import { cleanView, withoutFocus } from "../shared/views";
import { PERSON } from "../shared/protocol";
import { updateReady } from "../shared/plugin-inspection";
import { WINDOW_BUTTONS, windowButtonsTop } from "../shared/window-buttons";
import pkg from "../../package.json" with { type: "json" };

// Nothing a plugin does, and no error after startup, ends ToolBelt: a stray one is logged instead.
process.on("uncaughtException", (error) => console.error("uncaught:", error));
process.on("unhandledRejection", (error) => console.error("unhandled rejection:", error));

/** The popover's last requested content height, reused when it's shown again. */
let listHeight = 520;
const channel = await Updater.localInfo.channel();
const variant = appVariant(channel === "dev");
/** This app's own profile: where it keeps the person's plugins without TOOLBELT_CONFIG_DIR. */
const ownProfile =
  channel === "dev"
    ? join(homedir(), "Library/Application Support", variant.settingsFolder)
    : configDir(homedir(), {});
if (channel === "dev" && !process.env.TOOLBELT_CONFIG_DIR)
  process.env.TOOLBELT_CONFIG_DIR = ownProfile;
let settings = loadSettings({
  ...DEFAULTS,
  shortcut: variant.shortcut,
  // ToolBelt Dev listens on the next port so both apps can serve at once.
  remote: { ...DEFAULTS.remote, port: REMOTE_DEFAULT_PORT + (channel === "dev" ? 1 : 0) },
});
// Plugin development mode (docs/plugin-development.md): one mode per process. Settings stay
// shared with normal mode; plugin registry, packages and data use the development profile.
const configRoot = configDir(homedir());
const developmentProfile = (() => {
  const requested = process.env[DEVELOPMENT_ENV];
  if (!requested) return null;
  try {
    return developmentProfileName(requested);
  } catch (error) {
    console.error(`${DEVELOPMENT_ENV}: ${String(error)}; starting in normal mode`);
    return null;
  }
})();
const profileRoot = developmentProfile
  ? developmentRoot(configRoot, developmentProfile)
  : configRoot;
mkdirSync(profileRoot, { recursive: true });
// Sandbox mode (src/bun/sandbox.ts): a sandboxed development profile, or TOOLBELT_SANDBOX=1 away
// from the app's own profile. Fixed for this process; changing it relaunches.
const sandbox = resolveSandbox({
  env: process.env,
  profileRoot,
  ownProfile,
  developmentProfile,
  profileSandbox: !!developmentProfile && profileSandbox(configRoot, developmentProfile),
  log: (line) => console.error(line),
});
/** The green menu-bar glyph marks ToolBelt Dev builds and development mode. */
const devTray = channel === "dev" || !!developmentProfile;
const devServer =
  channel === "dev" &&
  (await fetch("http://localhost:5173", { method: "HEAD" }).then(
    () => true,
    () => false,
  ));
const profileQuery = process.env.TOOLBELT_CONFIG_DIR || developmentProfile
  ? "?profile=" +
    new Bun.CryptoHasher("sha256")
      .update(profileRoot)
      .digest("hex")
      .slice(0, 24)
  : "";
const viewUrl = (hash = "") =>
  (devServer ? "http://localhost:5173/" : "views://ui/index.html") +
  profileQuery +
  hash;

const keepAwake = new KeepAwake();
keepAwake.set(settings.keepAwake);

// ── plugins ──────────────────────────────────────────────────────────────
const developmentLog = new DiagnosticLog();
// The person's view of each screen, shared by every person's screen and saved by the host.
const personViews = new ViewStore(join(profileRoot, "views.json"));
const windowFrame = new WindowFrameStore(join(profileRoot, "window.json"));
// Every change made through a plugin's screens (docs/architecture.md, "Change journal"); checked now.
const journal = new ChangeJournal(join(profileRoot, "journal"));
// Snapshots of each plugin's data after changes (docs/architecture.md, "History").
const history = new History(join(profileRoot, "history"), {
  data: join(profileRoot, "data"),
  seq: (plugin) => journal.commit(plugin),
  cap: () => settings.history.capBytes,
});
// Per-record history: each journal entry's records, kept under its seq (history/<id>/records.sqlite).
journal.written = (entry, events) => history.keep(entry, events);
// Set once the agent interface exists (below); plugins started before that don't get it.
let agentCommand: string[] | null = null;
// Plugin secrets live in the login Keychain; other profiles (ToolBelt Dev, TOOLBELT_CONFIG_DIR,
// development mode) get Keychain services of their own.
const secrets = new SecretStore(new KeychainBackend(), profileKey(profileRoot, configDir(homedir(), {})));
// Which plugins may use which plugins' services, as the person allowed (src/bun/service-grants.ts).
const serviceGrants = new ServiceGrants(join(profileRoot, "services.json"));
// Settings → Language & region: each preference follows the Mac until the person picks another.
const preferences = new PreferencesService({
  saved: settings.preferences,
  save: (p) => {
    settings = { ...settings, preferences: p };
    saveSettings(settings);
  },
  changed: (p) => {
    host.setPreferences(p);
    views.forEach((v) => v.send.settingsChanged({}));
  },
});
const host = new PluginHost({
  preferences: preferences.preferences,
  agentCommand: () => agentCommand,
  sandbox,
  secrets,
  dirs: [],
  registryRoot: profileRoot,
  bun: process.execPath,
  host: { name: variant.name, version: pkg.version },
  data: join(profileRoot, "data"),
  views: personViews,
  journal,
  history,
  serviceGrants,
  ...(developmentProfile
    ? {
        diagnostic: (plugin: string, kind: string, detail: unknown) =>
          developmentLog.record(kind, { plugin, detail }),
      }
    : {}),
});
const packages = new PackageManager(
  profileRoot,
  {
    prepare: (id, reason) => host.prepare(id, reason),
    stop: (id) => host.stopPlugin(id),
    probe: (candidate, data) => host.probe(candidate, data),
    activate: (p) => host.activate(p),
    remove: (id) => host.remove(id),
    deleteSecrets: (p) => host.deleteSecrets({ id: p.id, name: p.manifest.name, repo: p.repo }),
    snapshot: (p) => history.beforeUpgrade(p.id, { version: p.version, schema: p.dataSchema ?? p.manifest.data.schema }),
    deleteHistory: (id) => history.delete(id),
    forgetServices: (p) => serviceGrants.removed({ id: p.id, name: p.manifest.name, repo: p.repo }),
    restored: (record) => recordRestore(history, journal, record),
  },
  pkg.version,
  undefined,
  undefined,
  !!developmentProfile,
  sandbox,
);
// Recovery problems are reported in Settings → Plugins; they never stop ToolBelt from starting.
await packages.recover().catch((error) => {
  console.error("plugin recovery:", error);
  packages.recoveryWarnings.push(`Plugin recovery stopped: ${error instanceof Error ? error.message : String(error)}`);
});
const manager = new PluginManagerService(packages, host);
// The History screen, Settings' history controls and the debug API's restore routes.
const historyService = new HistoryService({
  history,
  journal,
  packages,
  cap: () => settings.history.capBytes,
  setCap: (capBytes) => {
    settings = { ...settings, history: { ...settings.history, capBytes } };
    saveSettings(settings);
  },
  changed: () => views.forEach((v) => v.send.historyChanged({})),
  names: (plugin) => host.screenNames(plugin),
  host,
});
// ── agent interface (docs/agent-interface.md) ─────────────────────────────────────
const chimes = approvalChimes();
/** The views that sound, once per device: each paired one, and on the Mac the window, else the popover's view. */
const soundViews = () => {
  const mac = winRPC ?? popRPC;
  return [...views].filter((v) => v === mac || remoteViews.has(v));
};
// Notifications as an agent asks (off by default): macOS's on the Mac, push on paired devices.
// The VAPID key lives beside settings.json, shared by normal and plugin development mode like the devices file.
const vapid = loadVapid(join(settingsDir(), "remote-push.json"));
vapid.catch((error) => console.error("push key:", error));
/** Whether a paired device has ToolBelt in front now: a connection whose page isn't hidden. */
const deviceShowing = (id: string) => [...views].some((v) => remoteDeviceIds.get(v) === id && !hiddenViews.has(v));
const notifier = new ApprovalNotifier({
  settings: () => settings.agents.notify,
  mac: (notice) => Utils.showNotification(notice),
  chime: () => settings.agents.chime.enabled,
  targets: () => (settings.remote.enabled ? remoteAccess.registry.pushTargets().map((t) => ({ ...t, showing: deviceShowing(t.id) })) : []),
  push: async (target, notice, ttl) => sendPush(await vapid, target.push, notice, { ttl }),
  gone: (id) => remoteAccess.registry.setPush(id, null),
  changed: () => refreshNotify(true),
});
const notifyDevices = () => ({ remote: settings.remote.enabled, subscribed: notifier.devices(remoteAccess.registry.pushTargets()) });
let notifyShown = "";
/** Settings → Agent Access shows who gets push notifications: refreshed when that changes. */
function refreshNotify(force = false) {
  const now = JSON.stringify(notifyDevices());
  if (!force && now === notifyShown) return;
  notifyShown = now;
  agents.core.refresh();
}
const agents = createAgentInterface({
  host,
  // read_history reads the journal and per-record history.
  history: historyService,
  settings: () => settings.agents,
  save: (next) => {
    settings = { ...settings, agents: next };
    saveSettings(settings);
  },
  // The bundle this process runs from (…/ToolBelt Dev.app/Contents/MacOS/bun), so agents can tell builds apart.
  app: () => ({ name: variant.name, version: pkg.version, channel, developmentProfile, sandbox, location: process.execPath.match(/^(.*?\.app)\//)?.[1] ?? null }),
  appUpdate: () => {
    const s = updater.state();
    return { available: s.available?.version ?? null, lastChecked: s.lastChecked };
  },
  installed: () =>
    manager.read().plugins.map((p) => ({
      id: p.id,
      name: p.manifest.name,
      version: p.manifest.version,
      repo: p.repo,
      enabled: p.enabled,
      phase: p.phase,
      availableVersion: p.availableVersion,
      availableBlocked: p.availableBlocked,
      channel: p.channel,
      declared: declaredAccess(p.manifest),
    })),
  configRoot,
  profileRoot,
  cliScript: join(PATHS.RESOURCES_FOLDER, "app/cli/toolbelt.js"),
  bun: process.execPath,
  // Paired remote devices are trusted like the Mac: they get Settings → Agent Access too.
  changed: (state) => {
    views.forEach((v) => v.send.agentsState(state));
    const chime = chimes(state);
    if (chime) soundViews().forEach((v) => v.send.chime(chime));
    notifier.update(state);
  },
  notifyDevices,
  // An approved change ran: every screen plays the action sound.
  acted: () => {
    const { enabled, sound } = settings.agents.actionSound;
    if (enabled) soundViews().forEach((v) => v.send.acted({ sound }));
  },
  // What show_screen changes: the person's screens (the Mac's window and paired devices).
  person: {
    devices: () => [
      { name: "the Mac", kind: "mac" as const, showing: !!win },
      ...remoteAccess.devices().map((d) => ({ name: d.name, kind: "device" as const, showing: d.connected })),
    ],
    openWindow: () => showWindow(),
    navigate: (plugin, screen, selection) => {
      if (win) winRPC?.send.navigate({ plugin, screen, selection });
      for (const view of views) if (remoteViews.has(view)) view.send.navigate({ plugin, screen, selection });
    },
    view: (plugin, surface) => host.personView(plugin, surface),
    setView: (plugin, surface, view) => {
      // The section focus stays the person's: a view set for them (an agent showing something)
      // neither carries one nor ends theirs.
      const { focus, lastFocus } = host.personView(plugin, surface) ?? {};
      const clean = { ...withoutFocus(cleanView(host.declaredView(plugin, surface) ?? undefined, view)), ...(focus ? { focus } : {}), ...(lastFocus ? { lastFocus } : {}) };
      // Open somewhere: the plugin applies it and reports it back to be saved. Else saved for next time.
      if ((host.snapshot(plugin, surface, PERSON)?.viewers ?? 0) > 0) host.setView(plugin, surface, PERSON, clean);
      else personViews.save(plugin, surface, clean);
    },
  },
});
agentCommand = agents.command;
const seedDemo = () =>
  materializeSeed(packages, join(PATHS.RESOURCES_FOLDER, "app/seed"));

const icons = new FileIcons(join(profileRoot, "cache/icons"));
const localArchives = developmentProfile
  ? new LocalArchives(packages, developmentLog, () => broadcastDevelopment())
  : null;

let debugReport: (id: number, value: unknown) => void = () => {};

// Each web view gets its own RPC object, and each remote connection (src/bun/remote-access.ts)
// a view of its own; all of them see every plugin message.
type ViewRPC = ReturnType<typeof makeRPC>;
type View = { send: ViewRPC["send"] };
const views = new Set<View>();
// Which surfaces each view has open, so a closed window releases them.
const opened = new Map<View, Set<string>>();
const remoteViews = new WeakSet<View>();
/** Views whose page is hidden (`viewHidden`): they get no trees, and catch up when shown. */
const hiddenViews = new WeakSet<View>();
/** Each view's name as a source of pane asks (`ui.lazy-panes`): the rows whose drawers it shows. */
const paneSources = new WeakMap<View, string>();
let paneSourceCount = 0;
const paneSource = (view: View) => {
  let name = paneSources.get(view);
  if (!name) paneSources.set(view, (name = `view:${++paneSourceCount}`));
  return name;
};
/** Paired devices' names, by their connection's view. */
const remoteDevices = new WeakMap<View, string>();
/** Paired devices' ids, by their connection's view. */
const remoteDeviceIds = new WeakMap<View, string>();
/** The view that sent each recent plugin event: its navigation goes back there. */
const eventViews = new EventRoutes<View>();
/** Voice sessions (`ui.voice`) and the view holding each. */
const voice = new VoiceRoutes<View>(host, {
  send: (view, message) => views.has(view) && view.send.voice(message),
  broadcast: (message) => views.forEach((v) => v.send.voice(message)),
});
/** Standing by for plugins' call words (`ui.voice-standby`), on this Mac's microphone or a paired device's. */
const standby = new Standby({
  host,
  settings: () => settings.standby,
  save: (next) => {
    settings = { ...settings, standby: next };
    saveSettings(settings);
  },
  start: (on) => {
    const helper = standbyMicPath(PATHS.RESOURCES_FOLDER);
    return helper ? startStandbyMic([helper], on) : null;
  },
  ended: (view, why) => views.has(view as View) && (view as View).send.standbyEnded({ why }),
  level: (level) => views.forEach((v) => v !== popRPC && v !== callRPC && !remoteViews.has(v) && !hiddenViews.has(v) && v.send.standbyLevel(level)),
  changed: (state) => {
    views.forEach((v) => v.send.standbyState(state));
    if (state.plugins.some((p) => p.allowed)) prepareCallPanel();
    showTrayImage();
  },
  log: (line) => console.log(line),
});
/** The plugin screen each view's main area shows (`in-view`): plugins hear the one used last. */
const inView = new InViewRoutes<View>(host);
/** Registers ToolBelt as the foreground application before a plugin's action hands focus to another app (`handoffActions`). */
async function prepareHandoff(plugin: string, action: string) {
  if (!win || !host.list().find((p) => p.manifest.id === plugin)?.manifest.handoffActions?.includes(action)) return;
  await win.activate();
  prepareAppHandoff();
}
/** Who an event from this view comes from, for the host's records. */
function actorOf(view: View): PersonActor {
  if (remoteViews.has(view)) {
    const device = remoteDevices.get(view);
    return { kind: "person", via: "remote", ...(device ? { device } : {}) };
  }
  return { kind: "person", via: view === popRPC ? "popover" : "window" };
}
let pluginUpdateAvailable = manager.read().plugins.some(updateReady);
manager.subscribe((state) => {
  views.forEach((view) => view.send.pluginManagerState(state));
  pluginUpdateAvailable = state.plugins.some(updateReady);
  showTrayAlert(pluginUpdateAvailable || !!updater.state().available);
});

type Requests = ToolbeltRPC["bun"]["requests"];
type RequestHandlers = {
  [K in keyof Requests]: (
    params: Requests[K]["params"],
  ) => Requests[K]["response"] | Promise<Requests[K]["response"]>;
};

/** The request handlers for one view (web view or remote connection). */
function requestHandlers(view: () => View): RequestHandlers {
  return {
        initialNavigation: () => {
          if (view() !== winRPC) return null;
          if (pendingWindowFocus && win) {
            pendingWindowFocus = false;
            prepareAppHandoff();
            win.activate();
            focusWindowContent(win.ptr);
          }
          const navigation = pendingWindowNavigation;
          pendingWindowNavigation = null;
          return navigation;
        },
        popoverLayout: ({ height }) => {
          listHeight = Number.isFinite(height) ? Math.max(120, Math.min(POPOVER_MAX_HEIGHT, height)) : 520;
          return layoutNativePopover(tray, popover, listHeight);
        },
        pluginManager: (request) => manager.handle(request),
        pluginAsset: ({ reference }) => pluginAsset(packages, reference),
        plugins: () => host.list(),
        // The host counts viewers per surface, so each view holds at most one count: a view that
        // opens again (a remote reconnect or resync) or closes twice must not change it.
        open: ({ plugin, surface }) => {
          const surfaces = opened.get(view());
          const key = `${plugin}\n${surface}`;
          if (!surfaces || surfaces.has(key)) return host.tree(plugin, surface);
          surfaces.add(key);
          return host.open(plugin, surface);
        },
        close: ({ plugin, surface }) => {
          if (opened.get(view())?.delete(`${plugin}\n${surface}`)) {
            host.setPanes(plugin, surface, PERSON, paneSource(view()), null);
            host.close(plugin, surface);
          }
          return true;
        },
        // The rows whose drawers this view may show (`ui.lazy-panes`): its tables' selected rows and those beside them.
        panes: ({ plugin, surface, rows }) => {
          if (opened.get(view())?.has(`${plugin}\n${surface}`)) host.setPanes(plugin, surface, PERSON, paneSource(view()), rows);
          return true;
        },
        event: async ({ plugin, surface, name, payload }): Promise<true> => {
          if (packages.upgradingHost)
            throw new Error(
              "ToolBelt is preparing to update; plugin actions are temporarily deferred",
            );
          await prepareHandoff(plugin, name);
          inView.used(view());
          eventViews.record(host.event(plugin, surface, name, payload, actorOf(view())), view());
          return true;
        },
        lineAction: async ({ plugin, line, action }) => {
          if (packages.upgradingHost) throw new Error("ToolBelt is preparing to update; plugin actions are temporarily deferred");
          await prepareHandoff(plugin, action);
          const event = host.event(plugin, "lines", action, { rowId: line }, actorOf(view()));
          eventViews.record(event, view());
          return { event };
        },
        standby: (request) => {
          // The Mac's microphone is the Mac's: a paired device sees what it does, and stands by itself.
          if (remoteViews.has(view()) && request.operation !== "read") throw new Error("Only on the Mac");
          return standby.handle(request);
        },
        standbyListen: ({ plugins }) => (remoteViews.has(view()) ? standby.listen(view(), voiceDevice(actorOf(view())), plugins) : { refused: "only a paired device listens this way" }),
        callLayout: ({ height }) => {
          if (callPanel && view() === callRPC && Number.isFinite(height)) layoutNativePopover(tray, callPanel, height);
          return true;
        },
        voiceStart: (params) => (inView.used(view()), voice.start(view(), actorOf(view()), params)),
        openUrl: ({ url }) =>
          /^(https?:|mailto:)/i.test(url) && Utils.openExternal(url),
        restartPlugin: async ({ plugin }): Promise<true> => {
          try {
            await host.restart(plugin);
          } catch (error) {
            views.forEach((view) =>
              view.send.toast({ plugin, text: String(error), tone: "error", at: Date.now() }),
            );
            throw error;
          }
          return true;
        },
        settings: () => ({
          shortcut: settings.shortcut,
          shortcutLabel: displayAccelerator(settings.shortcut),
          shortcutError,
          theme: settings.theme,
          mode: settings.mode,
          keepAwake: settings.keepAwake,
          badgePlugins: settings.remote.badgePlugins,
          popover: settings.popover,
          pluginColors: settings.pluginColors,
          preferences: preferences.state(),
        }),
        setPreferences: async (change) => {
          if (Object.keys(change ?? {}).length) preferences.choose(change);
          else await preferences.refresh();
          views.forEach((v) => v.send.settingsChanged({}));
          return preferences.state();
        },
        setPluginColor: ({ plugin, color }) => {
          const { [plugin]: _, ...rest } = settings.pluginColors;
          settings = { ...settings, pluginColors: pluginColors(color === null ? rest : { ...rest, [plugin]: color }) };
          saveSettings(settings);
          views.forEach((v) => v.send.settingsChanged({}));
          return true;
        },
        setPopover: (changes) => {
          settings = { ...settings, popover: popoverSettings({ ...settings.popover, ...changes }) };
          saveSettings(settings);
          views.forEach((v) => v.send.settingsChanged({}));
          showTrayCount();
          return true;
        },
        remoteAccess: (request) => remoteAccess.handle(request),
        agents: (request) => agents.handle(request),
        // Every person's screen, the Mac's and paired devices', has History and reverts: as the view's actor.
        history: (request) => historyService.handle(request, actorOf(view())),
        rowHistory: ({ plugin, surface, row, before, actors }) => host.rowHistory(plugin, surface, row, typeof before === "number" ? before : undefined, actorFilters(actors)),
        tagSearch: ({ plugin, surface, catalog, query }) => host.tagSearch(plugin, surface, catalog, query),
        buildId: () => (remoteViews.has(view()) ? buildIdOf(remoteRoot) : null),
        push: (params) => pushRequest({ vapid, registry: remoteAccess.registry, changed: () => refreshNotify(true) }, remoteDeviceIds.get(view()), params),
        setAppearance: ({ theme, mode }) => {
          settings = {
            ...settings,
            ...(theme ? { theme } : {}),
            ...(mode ? { mode: mode as Settings["mode"] } : {}),
          };
          saveSettings(settings);
          views.forEach((v) => v.send.settingsChanged({}));
          return true;
        },
        setKeepAwake: ({ on }) => {
          settings = { ...settings, keepAwake: on === true };
          saveSettings(settings);
          keepAwake.set(settings.keepAwake);
          views.forEach((v) => v.send.settingsChanged({}));
          return true;
        },
        setShortcut: ({ accelerator }) => {
          const error = setHotKey(accelerator, togglePopover);
          if (error) {
            // Put the working one back.
            setHotKey(settings.shortcut, togglePopover);
            return { ok: false, error };
          }
          settings = { ...settings, shortcut: accelerator };
          saveSettings(settings);
          shortcutError = null;
          views.forEach((v) => v.send.settingsChanged({}));
          return { ok: true, label: displayAccelerator(accelerator) };
        },
        // While the window records a new shortcut, the current one mustn't swallow the keys.
        fileIcon: ({ path }) => icons.get(path),
        pauseShortcut: ({ paused }) => {
          if (paused) clearHotKey();
          else setHotKey(settings.shortcut, togglePopover);
          return true;
        },
        development: (request) => developmentRequest(request),
        updateState: () => updater.state(),
        checkForUpdates: () => (void updater.check(), true),
        installUpdate: () => (void updater.install(), true),
        cancelUpdate: () => (updater.cancel(), true),
        dismissUpdate: () => (updater.dismiss(), true),
        acknowledgeUpdated: () => (updater.acknowledgeUpdated(), true),
  };
}

function makeRPC() {
  const rpc: any = BrowserView.defineRPC<ToolbeltRPC>({
    maxRequestTime: 300_000,
    handlers: {
      requests: requestHandlers(() => rpc),
      messages: {
        selectionChanged: payload => views.forEach(view => view.send.selectionChanged(payload)),
        showWindow: ({ plugin, screen, selection }) => {
          showWindow(plugin, screen, selection);
        },
        hidePopover: () => hidePopover(false, true),
        hideCall: () => void (rpc === callRPC && callPanel?.hide()),
        callReady: () => {
          if (rpc !== callRPC) return;
          callReady = true;
          if (waitingCall) rpc.send.openCall(waitingCall);
          waitingCall = null;
        },
        viewHidden: ({ hidden }) => void (hidden ? hiddenViews.add(rpc) : hiddenViews.delete(rpc)),
        inView: (payload) => inView.report(rpc, payload),
        closeWindow: () => win?.close(),
        // Double-clicking the title area: zoom like a native title bar.
        zoomWindow: () => {
          if (!win) return;
          if (win.isMaximized()) win.unmaximize();
          else win.maximize();
        },
        titleBarHeight: ({ height }) => {
          titleBarHeight = height;
          placeWindowButtons();
        },
        debugReport: ({ id, value }) => debugReport(id, value),
        quit: () => Utils.quit(),
        voiceAudio: (payload) => voice.message(rpc, "voiceAudio", payload),
        voicePlayed: (payload) => voice.message(rpc, "voicePlayed", payload),
        voiceMute: (payload) => voice.message(rpc, "voiceMute", payload),
        voiceStop: (payload) => voice.message(rpc, "voiceStop", payload),
      },
    },
  });
  views.add(rpc);
  opened.set(rpc, new Set());
  return rpc as ReturnType<typeof BrowserView.defineRPC<ToolbeltRPC>>;
}

function releaseView(rpc: View) {
  // A closed window or a dropped connection lets go of its microphone.
  voice.viewClosed(rpc);
  standby.unlisten(rpc);
  inView.viewClosed(rpc);
  for (const key of opened.get(rpc) ?? []) {
    const [plugin, surface] = key.split("\n");
    host.setPanes(plugin, surface, PERSON, paneSource(rpc), null);
    host.close(plugin, surface);
  }
  opened.delete(rpc);
  views.delete(rpc);
}

host.subscribe({
  plugins: (list) => {
    views.forEach((v) => v.send.plugins(list));
    showTrayCount();
  },
  // People's screens show the person's instance; agent instances are the agent interface's.
  tree: (plugin, surface, tree, instance) => {
    if (instance === PERSON) views.forEach((v) => !hiddenViews.has(v) && v.send.tree({ plugin, surface, tree }));
  },
  // An agent's event: its toasts reach the person only for changes (as from the agent), its
  // clipboard text and navigation never (the agent gets them in its result).
  toast: (plugin, text, tone, action, event) => {
    const route = agents.routing.toast(event);
    if (route.show) views.forEach((v) => v.send.toast({ plugin, text, tone, action, at: Date.now(), ...(route.source ? { source: route.source } : {}), ...(event ? { event: event.id } : {}) }));
  },
  clipboard: (_plugin, text, event) => {
    if (agents.routing.clipboard(event)) Utils.clipboardWriteText(text);
  },
  navigate: (plugin, screen, select, event) => {
    if (!agents.routing.navigate(event)) return;
    const selection = select ? { item: select } : undefined;
    // The host honors navigation only for an event it sent moments ago; it goes to the view that
    // sent that event: a paired device, or the Mac's window (from the window or the popover).
    const origin = eventViews.viewOf(event.id);
    if (origin && remoteViews.has(origin)) {
      if (views.has(origin)) origin.send.navigate({ plugin, screen, selection });
      return;
    }
    if (event.actor.kind === "person" && event.actor.via !== "remote") showWindow(plugin, screen, selection);
  },
  // Only to the person's view that sent the event: an agent's change never moves their selection.
  moveOn: (plugin, row, event) => {
    if (event.actor.kind === "agent") return;
    const origin = eventViews.viewOf(event.id);
    if (origin && views.has(origin)) origin.send.moveOn({ plugin, row });
  },
  // Voice goes only to the view holding the session.
  voice: (_plugin, message) => voice.fromPlugin(message),
  standby: (plugin, asked) => standby.request(plugin, asked),
  conversing: (plugin, on) => standby.conversation(plugin, on),
  called: (plugin, surface, composer) => openCall({ plugin, surface, composer }),
});

// ── remote access (docs/remote-access.md) ───────────────────────────────
// Remote connections get the same request handlers as a web view, minus the ones that only
// make sense on the Mac: the popover's geometry, plugin development mode's control plane, the
// global shortcut (a dropped connection while recording would leave it paused).
const REMOTE_EXCLUDED = new Set<string>(["popoverLayout", "callLayout", "development", "setShortcut", "pauseShortcut"]);
const remoteRoot = join(PATHS.VIEWS_FOLDER, "ui");
const remoteClients = new Map<number, { view: View; handlers: RequestHandlers }>();
const remoteAccess = new RemoteAccess({
  settings: () => settings.remote,
  // Beside settings.json: shared by normal and plugin development mode, like the settings.
  devicesFile: join(settingsDir(), "remote-devices.json"),
  save: (remote) => {
    const badgeChanged = remote.badgePlugins.join("\n") !== settings.remote.badgePlugins.join("\n");
    settings = { ...settings, remote };
    saveSettings(settings);
    if (badgeChanged) views.forEach((v) => v.send.settingsChanged({}));
  },
  root: remoteRoot,
  changed: (state) => {
    views.forEach((v) => v.send.remoteAccessState(state));
    refreshNotify();
  },
  handlers: {
    opened: (client) => {
      const view: View = { send: remoteSender<ViewRPC["send"]>(client) };
      remoteViews.add(view);
      if (client.device) remoteDevices.set(view, client.device.name);
      if (client.device) remoteDeviceIds.set(view, client.device.id);
      views.add(view);
      opened.set(view, client.opened);
      remoteClients.set(client.id, { view, handlers: requestHandlers(() => view) });
      // It hears where each voice session is held, as the views already connected did.
      voice.replay(view);
    },
    closed: (client) => {
      const entry = remoteClients.get(client.id);
      remoteClients.delete(client.id);
      if (entry) releaseView(entry.view);
    },
    request: (client, method, params) => {
      const entry = remoteClients.get(client.id);
      const handler = entry && !REMOTE_EXCLUDED.has(method)
        ? (entry.handlers as Record<string, ((p: unknown) => unknown) | undefined>)[method]
        : undefined;
      // Unknown methods fail closed.
      if (!handler) throw new Error(`Unknown method ${method}`);
      return handler(params);
    },
    message: (client, name, payload) => {
      if (name === "selectionChanged")
        views.forEach((view) => view.send.selectionChanged(payload as never));
      else if (name === "quit") Utils.quit();
      else if (name === "voiceAudio" || name === "voicePlayed" || name === "voiceMute" || name === "voiceStop") {
        const entry = remoteClients.get(client.id);
        if (entry) voice.message(entry.view, name, payload);
      } else if (name === "standbyAudio" || name === "standbyStop") {
        const entry = remoteClients.get(client.id);
        if (entry) standby.message(entry.view, name, payload);
      } else if (name === "inView") {
        const entry = remoteClients.get(client.id);
        if (entry) inView.report(entry.view, payload);
      } else if (name === "viewHidden") {
        // A device's page in the background: it gets no trees, and push notifications reach it.
        const entry = remoteClients.get(client.id);
        const hidden = (payload as { hidden?: unknown } | null)?.hidden === true;
        if (entry) void (hidden ? hiddenViews.add(entry.view) : hiddenViews.delete(entry.view));
      }
    },
  },
});

// ── main window ──────────────────────────────────────────────────────────
// Created on demand and destroyed when closed. The Dock icon (and ⌘-Tab) only while it's open.
let win: BrowserWindow | null = null;
/** The main window's title bar (px), as its page last reported it: it follows the app's zoom. */
let titleBarHeight = 48;
/** Centers the macOS window buttons in the title bar. In full screen macOS shows its own bar. */
function placeWindowButtons() {
  if (!win || win.isFullScreen()) return;
  win.setWindowButtonPosition(WINDOW_BUTTONS.left, windowButtonsTop(titleBarHeight));
}
let winRPC: ViewRPC | null = null;

let pendingWindowNavigation: WindowNavigation | null = null;
let pendingWindowFocus = false;
function showWindow(plugin?: string, screen?: string, selection?: NavigationSelection) {
  hidePopover(true);
  prepareAppHandoff();
  if (win) {
    win.unminimize();
    win.show();
    win.activate();
    focusWindowContent(win.ptr);
    if (plugin) winRPC?.send.navigate({ plugin, screen, selection });
    return;
  }
  Utils.setDockIconVisible(true);
  updater.checkIfDue(SOON, "window"); // opening the window checks if it's been an hour
  winRPC = makeRPC();
  pendingWindowNavigation = plugin ? { plugin, screen, selection } : null;
  const hash = plugin ? `#/${plugin}${screen ? `/${screen}` : ""}` : "";
  pendingWindowFocus = true;
  win = new BrowserWindow({
    title: developmentProfile
      ? `${variant.name} — Plugin development (${developmentProfile}${sandbox ? ", sandbox" : ""})`
      : sandbox
        ? `${variant.name} — Sandbox`
        : variant.name,
    url: viewUrl(hash),
    // Where the person last left it, if that still fits the displays; else centered.
    frame: placeFrame(windowFrame.get(), Screen.getAllDisplays().map((d) => d.workArea)) ?? DEFAULT_WINDOW_SIZE,
    titleBarStyle: "hiddenInset",
    trafficLightOffset: { x: 6, y: 6 },
    rpc: winRPC,
  });
  placeWindowButtons();
  win.activate();
  // Remember its place and size as the person moves and resizes it. Minimized or full screen
  // isn't a frame to open in.
  const remember = () => {
    if (!win || win.isMinimized() || win.isFullScreen()) return;
    windowFrame.save(win.getFrame());
  };
  win.on("move", remember);
  win.on("resize", remember);
  // macOS lays the buttons out again when the window changes size or leaves full screen.
  win.on("resize", placeWindowButtons);
  win.on("close", () => {
    windowFrame.flush();
    if (winRPC) releaseView(winRPC);
    win = null;
    winRPC = null;
    pendingWindowNavigation = null;
    pendingWindowFocus = false;
    Utils.setDockIconVisible(false);
  });
}

// ── the call panel (docs/architecture.md, "Standby microphone") ─────────
// Made once a plugin may listen, so it's there the moment its call word is heard.
let callPanel: BrowserWindow | null = null;
let callRPC: ViewRPC | null = null;
let callReady = false;
/** A call its page isn't there for yet. */
let waitingCall: { plugin: string; surface: string; composer: string } | null = null;
function prepareCallPanel() {
  if (callPanel) return;
  callRPC = makeRPC();
  callPanel = createCallPanel({ title: variant.name, url: viewUrl("#call"), rpc: callRPC });
}
/** Opens a called plugin's conversation where the person is: on the device that heard it, in the window while it's in front, else in the panel. */
function openCall(call: { plugin: string; surface: string; composer: string }) {
  const device = standby.listening() as View | null;
  if (device) return device.send.openCall(call);
  // The display may be off; the person is talking to the Mac.
  Bun.spawn(["/usr/bin/caffeinate", "-u", "-t", "2"], { stdio: ["ignore", "ignore", "ignore"] }).unref();
  if (win && winRPC && !win.isMinimized() && isFrontApplication() && !popover.isVisible()) return winRPC.send.openCall(call);
  prepareCallPanel();
  hidePopover(true);
  layoutNativePopover(tray, callPanel!, 120);
  callPanel!.showInactive();
  if (callReady) callRPC!.send.openCall(call);
  else waitingCall = call;
}

// ── menu bar icon + popover ──────────────────────────────────────────────
// No native menu: a click sends `tray-clicked`, and we show our own (shadcn) popover under it.
const popRPC = makeRPC();
const { tray, popover } = createNativePopover({
  title: variant.name,
  url: viewUrl("#popover"),
  image: trayIcon(devTray, false, null),
  template: !devTray,
  rpc: popRPC,
});
let popoverShownAt = 0;

/** How long the popover's closing animation plays before the window hides (ms). */
const POPOVER_CLOSE_MS = 160;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let hiddenAt = 0;

let restorePopoverApplication: (() => void) | undefined;
function showPopover() {
  if (!popover.isVisible()) restorePopoverApplication = captureFrontApplication();
  clearTimeout(hideTimer);
  hideTimer = undefined;
  layoutNativePopover(tray, popover, listHeight);
  popover.show();
  popover.activate();
  setTrayHighlighted(true);
  popoverShownAt = Date.now();
  popRPC.send.popoverShown({});
}

/** Plays the closing animation, then hides the window. `now`: skip the animation. */
function hidePopover(now = false, restore = false) {
  setTrayHighlighted(false);
  if (now) {
    clearTimeout(hideTimer);
    hideTimer = undefined;
    restorePopoverApplication = undefined;
    if (popover.isVisible()) { hiddenAt = Date.now(); popover.hide(); }
    return;
  }
  if (!popover.isVisible() || hideTimer) return;
  hiddenAt = Date.now();
  popRPC.send.popoverHiding({});
  hideTimer = setTimeout(() => {
    hideTimer = undefined;
    popover.hide();
    if (restore) restorePopoverApplication?.();
    restorePopoverApplication = undefined;
  }, POPOVER_CLOSE_MS);
}

// A click on the menu bar icon while the popover is open blurs it first (which starts hiding);
// that click means "close", not "open again".
const togglePopover = () =>
  popover.isVisible() && !hideTimer
    ? hidePopover()
    : Date.now() - hiddenAt < 300
      ? undefined
      : showPopover();

setTimeout(() => setTrayTemplate(!trayAlert && !devTray), 500);
tray.on("tray-clicked", () => togglePopover());
// Clicking anywhere else dismisses it (ignore the blur that the click on the icon itself causes).
popover.on("blur", () => {
  if (Date.now() - popoverShownAt > 150) hidePopover();
});

// The number beside the menu bar icon: lines waiting on the person (Settings → Popover).
let trayCount = 0;
function showTrayCount() {
  trayCount = menuBarCount(host.list(), settings.popover, Date.now());
  showTrayTitle();
}
let trayTitle = "";
function showTrayTitle() {
  const title = trayCount ? String(trayCount) : "";
  if (title !== trayTitle) tray.setTitle((trayTitle = title));
}
// A coming line turns late by the clock, with no message from its plugin.
setInterval(showTrayCount, 30_000);

// ── updates (official builds only; src/bun/updater.ts) ───────────────────
// Available updates use a neutral badge drawn for the menu bar’s current shade.
let trayAlert: null | "light" | "dark" = null;
function showTrayAlert(on: boolean) {
  const want = on ? (trayDark() ? "dark" : "light") : null;
  if (want === trayAlert) return;
  trayAlert = want;
  showTrayImage();
}
/** The icon: with an ear beside it while the Mac's microphone stands by, and the update badge. */
let trayImage = trayIcon(devTray, false, null);
function showTrayImage() {
  const image = trayIcon(devTray, standbyEar(standby.view()) === "on", trayAlert);
  if (image === trayImage) return;
  tray.setImage((trayImage = image));
  // Electrobun keeps the template flag it was created with; fix it once the image is in.
  for (const ms of [10, 50, 400])
    setTimeout(() => setTrayTemplate(!trayAlert && !devTray), ms);
}

// App updates and mode switches stop this process: every running plugin must prepare first.
// A refusal (or failure) leaves the refusing plugin untouched and reactivates the others.
let preparedForRelaunch: Installed[] = [];
async function prepareForRelaunch(reason: string) {
  packages.beginHostUpgrade();
  for (const plugin of host.list().filter((p) => p.state === "running")) {
    const installed = packages.registry().plugins[plugin.manifest.id];
    if (installed) {
      try {
        await host.prepare(installed.id, reason);
      } catch (error) {
        throw new Error(
          `${installed.manifest.name} can't stop right now: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      preparedForRelaunch.push(installed);
    }
  }
}
async function resumeAfterRelaunchFailure() {
  packages.endHostUpgrade();
  for (const p of preparedForRelaunch.splice(0)) {
    const current = packages.registry().plugins[p.id];
    if (current?.enabled && !current.removed) await host.activate(current);
  }
}
/** Starts `app` once this process is gone (TOOLBELT_* settings kept, as given), then quits. */
function relaunch(app: string, environment: Record<string, string | undefined>) {
  const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;
  const env = Object.entries(environment)
    .filter(
      ([k, v]) =>
        (k.startsWith("TOOLBELT_") ||
          ["HOME", "SHELL", "PATH", "TMPDIR", "LANG", "LC_ALL", "USER"].includes(k)) &&
        v !== undefined,
    )
    .map(([k, v]) => `--env ${q(`${k}=${v}`)}`)
    .join(" ");
  Bun.spawn(
    ["/bin/sh", "-c", `(sleep 1; /usr/bin/open -n ${q(app)} ${env}) >/dev/null 2>&1 &`],
    { stdio: ["ignore", "ignore", "ignore"] },
  ).unref();
  Utils.quit();
}
const updater = new AppUpdater({
  prepareInstall: () => prepareForRelaunch("host-upgrade"),
  resumeInstall: resumeAfterRelaunchFailure,
  preflight: (version) => {
    const incompatible = Object.values(packages.registry().plugins).filter(
      (p) =>
        p.enabled &&
        !p.removed &&
        !Bun.semver.satisfies(version, p.manifest.requires.host),
    );
    if (incompatible.length)
      throw new Error(
        `Update or disable these plugins before installing ToolBelt ${version}: ${incompatible.map((p) => p.manifest.name).join(", ")}`,
      );
  },
  version: pkg.version,
  channel,
  feed: process.env.TOOLBELT_UPDATE_FEED,
  // Development mode never replaces the app; its update state stays in the development profile.
  ...(developmentProfile ? { enabled: false } : {}),
  stateFile: join(profileRoot, "update.json"),
  appPath: bundleOf(process.execPath),
  onChange: (s: UpdateState) => {
    views.forEach((v) => v.send.updateState(s));
    showTrayAlert(pluginUpdateAvailable || !!s.available);
  },
  // Start the new version once this one is gone, with its window open (and TOOLBELT_*
  // settings such as a test feed kept), then quit.
  relaunch: (app) => relaunch(app, { ...process.env, TOOLBELT_OPEN_WINDOW: "1" }),
});

// ── plugin development mode (src/bun/development.ts) ────────────────────
const development = new DevelopmentController({
  configRoot,
  profile: developmentProfile,
  sandbox,
  archives: localArchives,
  log: developmentLog,
  changed: (state) => views.forEach((v) => v.send.developmentState(state)),
  chooseArchive: async (startingFolder) => {
    const [path] = await Utils.openFileDialog({
      startingFolder: startingFolder ?? "~/",
      allowedFileTypes: "gz",
      canChooseFiles: true,
      canChooseDirectory: false,
      allowsMultipleSelection: false,
    });
    return path || null;
  },
  // Prepare every running plugin, then relaunch; a refusal reactivates the prepared ones.
  switchMode: async (profile) => {
    const app = bundleOf(process.execPath);
    if (!app) throw new Error("ToolBelt can't find its app bundle to relaunch");
    const phase = updater.state().phase.kind;
    if (phase !== "idle" && phase !== "failed")
      throw new Error("Wait for the app update to finish before switching modes");
    try {
      await prepareForRelaunch("mode-switch");
    } catch (error) {
      await resumeAfterRelaunchFailure();
      throw error;
    }
    localArchives?.closeWatches();
    relaunch(app, {
      ...process.env,
      TOOLBELT_OPEN_WINDOW: "1",
      [DEVELOPMENT_ENV]: profile ?? undefined,
    });
    // Quitting is under way; keep reporting a switch in progress until the process ends.
    await new Promise(() => {});
  },
});
const developmentRequest = (request: DevelopmentRequest) => development.request(request);
function broadcastDevelopment() {
  development.emit();
}

let shortcutError = setHotKey(settings.shortcut, togglePopover);
if (shortcutError) console.error(`shortcut: ${shortcutError}`);

// ── app menu (Edit gives copy/paste/select-all in the web views) ─────────
ApplicationMenu.setApplicationMenu([
  {
    label: variant.name,
    submenu: [
      { label: "About ToolBelt", role: "about" },
      { type: "separator" },
      {
        label: `Open ${variant.name}`,
        action: "open-window",
        accelerator: "CommandOrControl+O",
      },
      {
        label: "Settings…",
        action: "settings",
        accelerator: "CommandOrControl+,",
      },
      { label: "Check for Updates…", action: "check-updates" },
      ...(developmentProfile
        ? [{ label: "Return to Normal Mode", action: "exit-development" }]
        : []),
      { type: "separator" },
      { role: "hide", accelerator: "CommandOrControl+H" },
      { role: "hideOthers", accelerator: "CommandOrControl+Option+H" },
      { type: "separator" },
      {
        label: `Quit ${variant.name}…`,
        action: "quit",
        accelerator: "CommandOrControl+Q",
      },
    ],
  },
  EDIT_MENU as any,
  {
    label: "View",
    submenu: [
      {
        label: "Toggle Sidebar",
        action: "toggle-sidebar",
        accelerator: "CommandOrControl+B",
      },
      {
        label: "Toggle Details",
        action: "toggle-details",
        accelerator: "CommandOrControl+Alt+B",
      },
      { type: "separator" },
      {
        label: "Actual Size",
        action: "zoomReset",
        accelerator: "CommandOrControl+0",
      },
      {
        label: "Zoom In",
        action: "zoomIn",
        accelerator: "CommandOrControl+Plus",
      },
      {
        label: "Zoom Out",
        action: "zoomOut",
        accelerator: "CommandOrControl+Minus",
      },
    ],
  },
  {
    label: "Window",
    submenu: [
      { role: "minimize", accelerator: "CommandOrControl+M" },
      {
        label: "Close Window",
        role: "close",
        accelerator: "CommandOrControl+W",
      },
    ],
  },
]);
Electrobun.events.on("application-menu-clicked", (e: any) => {
  const action = e?.data?.action;
  if (action === "open-window") showWindow();
  if (action === "quit") requestQuit();
  if (action === "settings") showWindow("toolbelt");
  if (action === "check-updates") {
    showWindow("toolbelt", "updates");
    void updater.check();
  }
  if (action === "exit-development")
    void developmentRequest({ operation: "exit" }).then((r) => {
      if (r.error) views.forEach((v) => v.send.toast({ plugin: "toolbelt", text: r.error!, tone: "error", at: Date.now() }));
    });
  if (action === "toggle-sidebar")
    winRPC?.send.command({ name: "toggleSidebar" });
  if (action === "toggle-details")
    winRPC?.send.command({ name: "toggleDetails" });
  if (action === "zoomIn" || action === "zoomOut" || action === "zoomReset")
    winRPC?.send.command({ name: action });
});
/** ⌘Q: ask first, in the popover if it's open, else in the window, else open the popover to ask. */
function requestQuit() {
  if (popover.isVisible()) return popRPC.send.confirmQuit({});
  if (win) {
    win.activate();
    return winRPC?.send.confirmQuit({});
  }
  showPopover();
  popRPC.send.confirmQuit({});
}

// Clicking the Dock icon while the window is closed (shouldn't happen, but be kind).
Electrobun.events.on("reopen", () => showWindow());
Electrobun.events.on("before-quit", () => {
  keepAwake.set(false);
  standby.stop();
  localArchives?.closeWatches();
  void remoteAccess.stop();
  agents.stop();
  host.stop();
  personViews.flush();
  windowFrame.flush();
});

// ── debug channel (dev builds, TOOLBELT_DEBUG_PORT) ─────────────────────
// Drive and inspect the real app without screen recording: show/hide things, read state, and
// evaluate JavaScript in a web view (the value comes back through RPC).
const reports = new Map<number, (v: unknown) => void>();
let reportId = 1;
function evalIn(target: "popover" | "window" | "call", js: string): Promise<unknown> {
  const view = target === "popover" ? popover.webview : target === "call" ? callPanel?.webview : win?.webview;
  if (!view) return Promise.resolve({ error: `no ${target}` });
  const id = reportId++;
  view.executeJavascript(
    `Promise.resolve().then(() => (${js})).then((v) => window.__tbReport(${id}, v), (e) => window.__tbReport(${id}, { error: String(e) }))`,
  );
  return new Promise((ok) => {
    reports.set(id, ok);
    setTimeout(
      () => reports.has(id) && (reports.delete(id), ok({ error: "timeout" })),
      30_000,
    );
  });
}
debugReport = (id, value) => {
  reports.get(id)?.(value);
  reports.delete(id);
};
// Also on an official build trying out an update (TOOLBELT_UPDATE_FEED), or with TOOLBELT_DEBUG.
if (
  (channel === "dev" ||
    process.env.TOOLBELT_UPDATE_FEED ||
    process.env.TOOLBELT_DEBUG) &&
  process.env.TOOLBELT_DEBUG_PORT
) {
  Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.TOOLBELT_DEBUG_PORT),
    async fetch(req) {
      if (!localControlRequest(req))
        return new Response("Forbidden origin", { status: 403 });
      const url = new URL(req.url);
      const q = url.searchParams;
      if (url.pathname === "/development") {
        if (req.method !== "POST") return new Response("POST JSON", { status: 405 });
        const request = await req.json().catch(() => null);
        if (!request || typeof request !== "object")
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        return Response.json(await developmentRequest(request as DevelopmentRequest));
      }
      // Reading only: nothing edits or deletes journal entries.
      if (url.pathname === "/journal")
        return Response.json({ ...journal.status(), newest: journal.read(Number(q.get("limit") ?? 50) || 50) });
      const historyResponse = (await historyService.route(req, url)) ?? (await historyRoute(history, req, url));
      if (historyResponse) return historyResponse;
      switch (url.pathname) {
        case "/popover":
          showPopover();
          break;
        // As when a call word is heard (docs/architecture.md, "Standby microphone").
        case "/call":
          openCall({ plugin: q.get("plugin") ?? "", surface: q.get("surface") ?? "floating", composer: q.get("composer") ?? "ask" });
          break;
        case "/hide":
          hidePopover();
          break;
        case "/window":
          showWindow(
            q.get("plugin") ?? undefined,
            q.get("screen") ?? undefined,
          );
          break;
        case "/close":
          win?.close();
          break;
        // Moves and sizes the open window as the person would (its frame is then remembered).
        case "/window-frame":
          win?.setFrame(Number(q.get("x")), Number(q.get("y")), Number(q.get("width")), Number(q.get("height")));
          break;
        case "/quit":
          requestQuit();
          break;
        case "/eval":
          return Response.json(
            await evalIn(
              q.get("target") === "window" ? "window" : q.get("target") === "call" ? "call" : "popover",
              await req.text(),
            ),
          );
      }
      return Response.json({
        popover: { visible: popover.isVisible(), frame: popover.getFrame() },
        window: win
          ? {
              visible: win.isVisible(),
              frame: win.getFrame(),
              buttons: win.getWindowButtonPosition(),
            }
          : null,
        shortcut: { accelerator: settings.shortcut, error: shortcutError },
        tray: tray.getBounds(),
        trayHighlighted: trayHighlighted(),
        trayTemplate: trayTemplate(),
        trayAlert,
        trayCount,
        trayTitle,
        trayImage,
        standby: standby.view(),
        call: callPanel ? { visible: callPanel.isVisible(), frame: callPanel.getFrame() } : null,
        front: isFrontApplication(),
        update: updater.state(),
        development: development.state(),
        remote: remoteAccess.state(),
        journal: (({ breaks: _, ...summary }) => summary)(journal.status()),
        history: history.status(),
        profile: profileRoot,
        pid: process.pid,
        execPath: process.execPath,
        display: Screen.getPrimaryDisplay(),
        dock: Utils.isDockIconVisible(),
        plugins: host
          .list()
          .map((p) => ({ id: p.manifest.id, state: p.state, badge: p.badge, lines: p.lines?.length ?? 0 })),
      });
    },
  });
  console.log(`debug channel on 127.0.0.1:${process.env.TOOLBELT_DEBUG_PORT}`);
}

Utils.setDockIconVisible(false);
void preferences.start();
host.start();
// Pruning at start (also clears what an interrupted snapshot left) and daily, with the journal's old files.
void history.pruneAll();
setInterval(() => {
  journal.prune();
  void history.pruneAll();
}, MAINTENANCE_MS).unref?.();
// Development profiles start empty: no seed and no scheduled plugin update checks.
if (!developmentProfile)
  void seedDemo().catch((error) => console.error("SDK demo seed:", error));
// Archives the developer chose to watch keep reloading after a relaunch into this profile.
localArchives?.resume();
if (process.env.TOOLBELT_OPEN_WINDOW) showWindow();
updater.start();
manager.start({ scheduledChecks: !developmentProfile });
void remoteAccess.start().catch((error) => console.error("remote access:", error));
void agents.start();
// Wake from sleep: the network takes a moment to come back, then see if a check is due (the
// 15-minute tick would get there too). Noticed as a gap in a once-a-minute heartbeat.
let heartbeat = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - heartbeat > 3 * 60_000)
    setTimeout(() => updater.checkIfDue(undefined, "wake"), 20_000);
  heartbeat = now;
  if (trayAlert) showTrayAlert(true); // the menu bar may have changed shade
}, 60_000);
console.log(
  `ToolBelt ${pkg.version} (${channel}${developmentProfile ? `, development profile ${developmentProfile}` : ""}${sandbox ? ", sandbox" : ""}) — plugins: ${
    host
      .list()
      .map((p) => p.manifest.id)
      .join(", ") || "none"
  }`,
);
