#!/usr/bin/env bun
import pkg from "../package.json";
import { localControlRequest } from "../src/bun/loopback";
// Toolbelt's UI in a plain browser, with the real plugins: serves dist/ (run `bun run views`
// first) and bridges the web view RPC over a WebSocket. For designing and screenshotting the
// UI without the app. Run: bun scripts/preview.ts  →  http://localhost:5174 (#popover too)
import { homedir } from "node:os";
import { join } from "node:path";
import { PluginHost, configDir, voiceDevice } from "../src/bun/host";
import { ServiceGrants } from "../src/bun/service-grants";
import { ChangeJournal } from "../src/bun/journal";
import { History, MAINTENANCE_MS, historyRoute } from "../src/bun/history";
import { HistoryService, recordRestore } from "../src/bun/history-service";
import { EventRoutes } from "../src/bun/event-routes";
import { VoiceRoutes } from "../src/bun/voice-routes";
import { InViewRoutes } from "../src/bun/in-view";
import { PackageManager } from "../src/bun/packages";
import { PluginManagerService } from "../src/bun/plugin-manager-service";
import { pluginAsset } from "../src/bun/plugin-assets";
import { buildIdOf, startRemoteServer, type RemoteClient } from "../src/bun/remote-server";
import type { ToolbeltRPC } from "../src/shared/rpc";
import { RemoteAccess } from "../src/bun/remote-access";
import { deviceName } from "../src/bun/pairing";
import { REMOTE_CLOSE } from "../src/shared/remote";
import type { Runner } from "../src/bun/tailscale";
import { DEFAULTS, pluginColors, type Settings } from "../src/bun/settings";
import { PreferencesService } from "../src/bun/preferences";
import { displayAccelerator } from "../src/bun/hotkey";
import { FileIcons } from "../src/bun/file-icon";
import type { Phase, UpdateState } from "../src/bun/updater";
import { githubMetadata } from "../src/bun/github-metadata";
import { mkdirSync } from "node:fs";
import { createAgentInterface, declaredAccess } from "../src/bun/agent";
import { ViewStore } from "../src/bun/views";
import { KeychainBackend, MemorySecretBackend, SecretStore, profileKey } from "../src/bun/secrets";
import { cleanView, withoutFocus } from "../src/shared/views";
import { actorFilters } from "../src/shared/history";
import { PERSON } from "../src/shared/protocol";
import { popoverSettings } from "../src/shared/lines";
import { isDevice, previewActor } from "../src/bun/preview-actor";
import type { EventSettled, PersonActor } from "../src/bun/host";
import {
  DEVELOPMENT_ENV,
  DevelopmentController,
  DiagnosticLog,
  LocalArchives,
  developmentProfileName,
  developmentRoot,
  profileSandbox,
} from "../src/bun/development";
import { previewSandbox, previewSandboxNotice } from "../src/bun/sandbox";
import { Standby } from "../src/bun/standby";
import { fakeStandbyMic } from "./standby-fake";
import { approvalChimes } from "../src/bun/approval-chime";
import { ApprovalNotifier, pushRequest } from "../src/bun/approval-notify";
import { loadVapid, sendPush } from "../src/bun/web-push";

// Settings live in memory here (the preview doesn't touch the app's settings file).
// The preview's pretend remote access listens away from the app's port.
// PREVIEW_AGENTS=1 starts with the agent interface on (docs/agent-interface.md).
let settings: Settings = {
  ...DEFAULTS,
  remote: { ...DEFAULTS.remote, port: Number(process.env.REMOTE_PORT ?? 47389) },
  agents: { ...DEFAULTS.agents, enabled: process.env.PREVIEW_AGENTS === "1" },
};

process.env.TOOLBELT_CONFIG_DIR ??= join(
  homedir(),
  "Library/Application Support/Toolbelt Preview V2",
);
const port = Number(process.env.PORT ?? 5174);
// TOOLBELT_DEVELOPMENT_PROFILE runs the preview on a development profile with local archives.
// Mode switches relaunch the app, so the preview only reports them.
const developmentProfile = process.env[DEVELOPMENT_ENV]
  ? developmentProfileName(process.env[DEVELOPMENT_ENV])
  : null;
const root = developmentProfile
  ? developmentRoot(configDir(homedir()), developmentProfile)
  : configDir(homedir());
mkdirSync(root, { recursive: true });
// Sandbox mode is on by default here (docs/plugins.md, "Sandbox mode"): plugins get
// TOOLBELT_SANDBOX=1 and use fakes. PREVIEW_SANDBOX=0 turns it off, unless TOOLBELT_SANDBOX=1 or a
// sandboxed development profile keeps it on. The preview always runs on its own profile.
const sandbox = previewSandbox({
  env: process.env,
  profileRoot: root,
  ownProfile: configDir(homedir(), {}),
  developmentProfile,
  profileSandbox: !!developmentProfile && profileSandbox(configDir(homedir()), developmentProfile),
  log: (line) => console.error(line),
});
const developmentLog = new DiagnosticLog();
const personViews = new ViewStore(join(root, "views.json"));
const journal = new ChangeJournal(join(root, "journal"));
const history = new History(join(root, "history"), {
  data: join(root, "data"),
  seq: (plugin) => journal.commit(plugin),
  cap: () => settings.history.capBytes,
});
// Per-record history: each journal entry's records, kept under its seq (history/<id>/records.sqlite).
journal.written = (entry, events) => history.keep(entry, events);
// Set once the agent interface exists (below); plugins started before that don't get it.
let agentCommand: string[] | null = null;
// Plugin secrets stay in memory unless PREVIEW_KEYCHAIN=1, which uses the login Keychain under
// this preview profile's own services (never the app's).
const secrets = new SecretStore(
  process.env.PREVIEW_KEYCHAIN === "1" ? new KeychainBackend() : new MemorySecretBackend(),
  profileKey(root, configDir(homedir(), {})),
);
const sourceDirs = (process.env.PREVIEW_PLUGIN_DIRS ?? "").split(":").filter(Boolean);
// Which plugins may use which plugins' services, as the person allowed (src/bun/service-grants.ts).
const serviceGrants = new ServiceGrants(join(root, "services.json"));
// Settings → Language & region, kept in memory like the rest of the preview's settings. The Mac's
// values are only read; TOOLBELT_MAC_PREFERENCES (JSON) stands in for them.
const preferences = new PreferencesService({
  saved: settings.preferences,
  save: (p) => void (settings = { ...settings, preferences: p }),
  changed: (p) => {
    host.setPreferences(p);
    broadcast("settingsChanged", {});
  },
});
const host = new PluginHost({
  preferences: preferences.preferences,
  agentCommand: () => agentCommand,
  sandbox,
  secrets,
  // `PREVIEW_PLUGIN_DIRS=/a:/b` runs these plugin folders from source instead of the installed ones.
  dirs: sourceDirs,
  registryRoot: sourceDirs.length ? undefined : root,
  bun: process.execPath,
  host: { name: "Toolbelt preview", version: pkg.version },
  data: join(root, "data"),
  views: personViews,
  journal,
  history,
  serviceGrants,
  diagnostic: (plugin, kind, detail) => developmentLog.record(kind, { plugin, detail }),
});
const packages = new PackageManager(
  root,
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
await packages.recover();
const manager = new PluginManagerService(packages, host);
const historyService = new HistoryService({
  history,
  journal,
  packages,
  cap: () => settings.history.capBytes,
  setCap: (capBytes) => {
    settings = { ...settings, history: { ...settings.history, capBytes } };
  },
  changed: () => broadcast("historyChanged", {}),
  names: (plugin) => host.screenNames(plugin),
  host,
});
// The agent interface, as the app has it; its socket lives in the preview's config folder.
const chimes = approvalChimes();
// Notifications as the app sends them: the Mac's are logged; paired connections
// (PREVIEW_REQUIRE_PAIRING) that turned push on get real pushes, from the preview's own key.
const vapid = loadVapid(join(process.env.TOOLBELT_CONFIG_DIR!, "remote-push.json"));
/** Paired connections whose page is in the background. */
const hiddenClients = new Set<number>();
const notifier = new ApprovalNotifier({
  settings: () => settings.agents.notify,
  mac: (notice) => console.log(`[notification] ${notice.title}: ${notice.body}${notice.silent ? " (silent)" : ""}`),
  chime: () => settings.agents.chime.enabled,
  targets: () =>
    remoteAccess.registry.pushTargets().map((t) => ({ ...t, showing: [...clients()].some((c) => c.device?.id === t.id && !hiddenClients.has(c.id)) })),
  push: async (target, notice, ttl) => sendPush(await vapid, target.push, notice, { ttl }),
  gone: (id) => remoteAccess.registry.setPush(id, null),
  changed: () => agents.core.refresh(),
});
const agents = createAgentInterface({
  host,
  // read_history reads the journal and per-record history.
  history: historyService,
  settings: () => settings.agents,
  save: (next) => {
    settings = { ...settings, agents: next };
  },
  app: () => ({ name: "Toolbelt preview", version: pkg.version, channel: "preview", developmentProfile, sandbox, location: join(import.meta.dir, "..") }),
  appUpdate: () => ({ available: update.available?.version ?? null, lastChecked: update.lastChecked }),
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
  configRoot: configDir(homedir()),
  profileRoot: root,
  cliScript: join(import.meta.dir, "../src/cli/toolbelt.ts"),
  bun: process.execPath,
  changed: (state) => {
    broadcast("agentsState", state);
    // Each preview tab stands for a screen of its own.
    const chime = chimes(state);
    if (chime) broadcast("chime", chime);
    notifier.update(state);
  },
  notifyDevices: () => ({ remote: true, subscribed: notifier.devices(remoteAccess.registry.pushTargets()) }),
  acted: () => {
    const { enabled, sound } = settings.agents.actionSound;
    if (enabled) broadcast("acted", { sound });
  },
  // The preview's browser tabs stand in for the person's screens.
  person: {
    devices: () => [{ name: "the browser preview", kind: "mac" as const, showing: true }],
    openWindow: () => {},
    navigate: (plugin, screen, selection) => broadcast("navigate", { plugin, screen, selection }),
    view: (plugin, surface) => host.personView(plugin, surface),
    setView: (plugin, surface, view) => {
      const { focus, lastFocus } = host.personView(plugin, surface) ?? {};
      const clean = { ...withoutFocus(cleanView(host.declaredView(plugin, surface) ?? undefined, view)), ...(focus ? { focus } : {}), ...(lastFocus ? { lastFocus } : {}) };
      if ((host.snapshot(plugin, surface, PERSON)?.viewers ?? 0) > 0) host.setView(plugin, surface, PERSON, clean);
      else personViews.save(plugin, surface, clean);
    },
  },
});
agentCommand = agents.command;

const icons = new FileIcons(join(root, "cache/icons"));
/** The browser tab that sent each recent plugin event. */
const eventClients = new EventRoutes<RemoteClient>();
/** The plugin screen each tab's main area shows (`in-view`), as in the app. */
const inView = new InViewRoutes<RemoteClient>(host);
/** Voice sessions (`ui.voice`) and the tab holding each, as the app routes them. */
const voice = new VoiceRoutes<RemoteClient>(host, {
  send: (client, message) => client.send("voice", message),
  broadcast: (message) => broadcast("voice", message),
});
const actorOf = (client: RemoteClient) => ({ kind: "person" as const, via: "remote" as const, ...(client.device ? { device: client.device.name } : {}) });
// Replaced by the server's broadcast once it listens.
let broadcast: (name: string, payload: unknown) => void = () => {};
// The server's connections, once it listens.
let clients: () => Iterable<RemoteClient> = () => [];
/** Settled events the `/event` route waits for, by id. */
const settling = new Map<string, (e: EventSettled) => void>();
const localArchives = developmentProfile
  ? new LocalArchives(packages, developmentLog, () => development.emit())
  : null;
const development = new DevelopmentController({
  configRoot: configDir(homedir()),
  profile: developmentProfile,
  sandbox,
  archives: localArchives,
  log: developmentLog,
  changed: (state) => broadcast("developmentState", state),
  switchMode: async (profile) => {
    throw new Error(
      profile && profile === developmentProfile
        ? "The browser preview can't relaunch to change sandbox mode. Restart it (PREVIEW_SANDBOX=0 turns the default sandbox off)."
        : `The browser preview can't relaunch. Restart it ${profile ? `with ${DEVELOPMENT_ENV}=${profile}` : `without ${DEVELOPMENT_ENV}`}.`,
    );
  },
});
host.subscribe({
  plugins: (list) => broadcast("plugins", list),
  tree: (plugin, surface, tree, instance) => {
    if (instance === PERSON) for (const client of clients()) client.send("tree", { plugin, surface, tree });
  },
  // As the app routes them: an agent's toasts reach the person only for changes, its clipboard
  // text and navigation never.
  toast: (plugin, text, tone, action, event) => {
    const route = agents.routing.toast(event);
    if (route.show) broadcast("toast", { plugin, text, tone, action, ...(route.source ? { source: route.source } : {}), ...(event ? { event: event.id } : {}) });
  },
  clipboard: (_plugin, text, event) => {
    if (!agents.routing.clipboard(event)) return;
    const p = Bun.spawn(["pbcopy"], { stdin: "pipe" });
    p.stdin.write(text);
    p.stdin.end();
  },
  // A plugin's navigation goes to the tab that sent the event it was handling.
  navigate: (plugin, screen, select, event) => {
    if (!agents.routing.navigate(event)) return;
    const client = eventClients.viewOf(event.id);
    client?.send("navigate", { plugin, screen, selection: select ? { item: select } : undefined });
  },
  settled: (event) => settling.get(event.id)?.(event),
  voice: (_plugin, message) => voice.fromPlugin(message),
});
void preferences.start();
host.start();
manager.start({ scheduledChecks: !developmentProfile });
localArchives?.resume();
manager.subscribe((state) => broadcast("pluginManagerState", state));

// A pretend update, to design the Updates card and dialog: a newer release is "available";
// Update runs through the phases on a timer. GET /update?phase=failed (downloading, verifying,
// installing, relaunching, idle), /update?available=0, /update?history=0 (only the latest
// release's notes) or /update?updatedFrom=0.0.9 sets the state directly.
const release = {
  version: "0.2.0",
  notes:
    "### Added\n\n- Toolbelt updates itself: a red dot on the menu bar icon when a new version is out, and **Update** on Toolbelt's page.\n- *Check for Updates…* in the app menu.\n\n### Fixed\n\n- The popover remembers the last tool.",
  page: "https://github.com/tkarakai/toolbelt/releases",
  dmg: "",
  size: 34_600_000,
  sha256: null,
  commit: "3f9c2d1e8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e",
  published: Date.now() - 2 * 86_400_000,
};
// The releases since the pretend installed 0.1.0, as the review lists them.
const releaseHistory = {
  entries: [
    { version: release.version, notes: release.notes, page: "https://github.com/tkarakai/toolbelt/releases/tag/v0.2.0", published: release.published },
    { version: "0.1.2", notes: "- **Quieter checks.** Update checks wait while GitHub asks to slow down.", page: "https://github.com/tkarakai/toolbelt/releases/tag/v0.1.2", published: Date.now() - 5 * 86_400_000 },
    { version: "0.1.1", notes: "### Fixed\n\n- The menu bar icon keeps its badge after waking.\n- Settings opens on the tab it was left on.", page: "https://github.com/tkarakai/toolbelt/releases/tag/v0.1.1", published: Date.now() - 9 * 86_400_000 },
  ],
  releases: "https://github.com/tkarakai/toolbelt/releases",
};
let update: UpdateState = {
  githubHistory: githubMetadata(join(configDir(homedir()), "cache/github-metadata.json")).history(),
  enabled: true,
  channel: "stable",
  version: "0.1.0",
  checking: false,
  lastChecked: Date.now() - 12 * 60_000,
  nextCheck: Date.now() + 5 * 3_600_000,
  lastError: null,
  latest: release,
  available: release,
  history: releaseHistory,
  phase: { kind: "idle" },
  appPath: "/Applications/Toolbelt.app",
  updatedFrom: null,
};
let sim: ReturnType<typeof setInterval> | null = null;
const setUpdate = (u: Partial<UpdateState>) =>
  broadcast("updateState", (update = { ...update, ...u }));
const setPhase = (phase: Phase) => setUpdate({ phase });
function simulate() {
  let got = 0;
  sim && clearInterval(sim);
  sim = setInterval(() => {
    got += 1_900_000;
    if (got < release.size)
      return setPhase({
        kind: "downloading",
        received: got,
        total: release.size,
        speed: 9_500_000,
      });
    clearInterval(sim!);
    setPhase({ kind: "verifying" });
    setTimeout(() => setPhase({ kind: "installing" }), 1500);
    setTimeout(() => setPhase({ kind: "relaunching" }), 3000);
    setTimeout(
      () =>
        setUpdate({
          phase: { kind: "idle" },
          version: release.version,
          available: null,
        }),
      5000,
    );
  }, 200);
}

// A pretend Tailscale for the Remote Access tab: never runs the real CLI. GET
// /remote?scenario=ok|missing|stopped|nohttps|conflict picks what it reports.
let tailscaleScenario = "ok";
const fakeRules = new Map<number, string>();
const fakeTailscale: Runner = async (_cli, args) => {
  const ok = (stdout: unknown) => ({ code: 0, stderr: "", stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout) });
  if (tailscaleScenario === "stopped") return { code: 1, stdout: "", stderr: "Tailscale is stopped." };
  if (args[0] === "status")
    return ok({
      BackendState: "Running",
      Self: { DNSName: "macbook.example-tailnet.ts.net.", UserID: 1, OS: "macOS", TailscaleIPs: ["100.64.0.1"], CapMap: tailscaleScenario === "nohttps" ? {} : { https: null } },
      Peer: {
        a: { DNSName: "iphone.example-tailnet.ts.net.", OS: "iOS", TailscaleIPs: ["100.64.0.2"], CurAddr: "203.0.113.4:41641" },
        b: { DNSName: "ipad.example-tailnet.ts.net.", OS: "iOS", TailscaleIPs: ["100.64.0.3"], Relay: "fra" },
      },
      User: { "1": { LoginName: "owner@example.com" } },
    });
  if (args.join(" ") === "serve status --json") {
    const rules = new Map(fakeRules);
    if (tailscaleScenario === "conflict") rules.set(settings.remote.port, "http://127.0.0.1:3000");
    return ok({
      TCP: Object.fromEntries([...rules.keys()].map((p) => [p, { HTTPS: true }])),
      Web: Object.fromEntries([...rules].map(([p, target]) => [`macbook.example-tailnet.ts.net:${p}`, { Handlers: { "/": { Proxy: target } } }])),
    });
  }
  const httpsPort = Number(args.find((a) => a.startsWith("--https="))?.slice(8));
  if (args.at(-1) === "off") fakeRules.delete(httpsPort);
  else fakeRules.set(httpsPort, args.at(-1)!);
  return ok("");
};
const remoteAccess: RemoteAccess = new RemoteAccess({
  settings: () => settings.remote,
  devicesFile: join(process.env.TOOLBELT_CONFIG_DIR!, "remote-devices.json"),
  save: (remote) => {
    settings = { ...settings, remote };
    broadcast("settingsChanged", {});
  },
  root: "dist",
  handlers: { request: () => { throw new Error("The preview's remote server serves no RPC"); } },
  changed: (state) => broadcast("remoteAccessState", state),
  findCli: () => (tailscaleScenario === "missing" ? null : "/Applications/Tailscale.app/Contents/MacOS/Tailscale"),
  runner: fakeTailscale,
  // The pretend ts.net address answers for the preview's own remote server.
  fetch: async (): Promise<Response> => Response.json({ instance: remoteAccess.instance }),
});
async function remoteRoute(url: URL): Promise<Response> {
  // /remote?pairing=start shows a pairing code (and returns it) without a paired view.
  if (url.searchParams.get("pairing") === "start") {
    const state = await remoteAccess.handle({ operation: "startPairing" });
    return Response.json(state.pairing);
  }
  const scenario = url.searchParams.get("scenario");
  if (scenario) tailscaleScenario = scenario;
  void remoteAccess.handle({ operation: "refresh" });
  return Response.json({ scenario: tailscaleScenario });
}

// PREVIEW_REQUIRE_PAIRING=1: this preview's own connections must pair, as remote devices do,
// against the pretend remote access's paired devices (docs/remote-access.md, "Pairing").
const previewPairing = process.env.PREVIEW_REQUIRE_PAIRING === "1"
  ? {
      verify: (token: unknown) => remoteAccess.registry.verify(token),
      pair: (secret: unknown, label: unknown) => {
        const result = remoteAccess.registry.pair(secret, deviceName("preview", label));
        void remoteAccess.handle({ operation: "read" });
        return result;
      },
    }
  : undefined;

/**
 * POST /event?plugin=<id>&surface=<surface>&name=<event>[&device=<name>], with the event's payload
 * as a JSON body: sends a person's event as the window (or, with `device`, a paired device by that
 * name), checked against the person's screen like a click, opening that screen for the event if no
 * tab has it open; answers when it settles. For scripts that make changes to look at
 * (test/fixtures/records/tasks/demo.ts).
 */
async function eventRoute(req: Request, url: URL): Promise<Response> {
  if (req.method !== "POST") return new Response("POST", { status: 405 });
  const plugin = url.searchParams.get("plugin") ?? "";
  const surface = url.searchParams.get("surface") ?? "";
  const name = url.searchParams.get("name") ?? "";
  const device = url.searchParams.get("device");
  if (!plugin || !surface || !name) return Response.json({ error: "plugin, surface and name required" }, { status: 400 });
  const body = await req.text();
  let payload: unknown;
  try {
    payload = body ? JSON.parse(body) : undefined;
  } catch {
    return Response.json({ error: "the body must be JSON" }, { status: 400 });
  }
  const actor: PersonActor = device ? { kind: "person", via: "remote", device } : { kind: "person", via: "window" };
  const open = !host.snapshot(plugin, surface)?.tree;
  try {
    if (open) {
      host.open(plugin, surface);
      for (let i = 0; i < 80 && !host.snapshot(plugin, surface)?.tree; i++) await Bun.sleep(50);
    }
    let resolve!: (e: EventSettled | null) => void;
    const done = new Promise<EventSettled | null>((r) => (resolve = r));
    const id = host.event(plugin, surface, name, payload, actor);
    if (!id) return Response.json({ error: "the person's screen doesn't offer that event" }, { status: 409 });
    settling.set(id, resolve);
    const timer = setTimeout(() => resolve(null), 12_000);
    const settled = await done;
    clearTimeout(timer);
    settling.delete(id);
    return Response.json({ id, outcome: settled?.outcome ?? "no-answer", ...(settled?.error ? { error: settled.error } : {}) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 409 });
  } finally {
    if (open) host.close(plugin, surface);
  }
}

// The update simulation's controls: GET /update?phase=… (see above).
function updateRoute(url: URL): Response {
  const q = url.searchParams;
  const kind = q.get("phase");
  if (kind === "failed")
    setPhase({
      kind,
      message: "The download is damaged (checksum mismatch). Try again.",
    });
  else if (kind === "downloading")
    setPhase({
      kind,
      received: 12_400_000,
      total: release.size,
      speed: 8_300_000,
    });
  else if (kind) setPhase({ kind } as Phase);
  if (q.has("available"))
    setUpdate({
      available: q.get("available") === "0" ? null : release,
      history: q.get("available") === "0" ? null : releaseHistory,
      version: q.get("available") === "0" ? release.version : "0.1.0",
    });
  if (q.has("history")) setUpdate({ history: q.get("history") === "0" ? null : releaseHistory });
  if (q.has("error")) setUpdate({ lastError: q.get("error") || null });
  // /update?updatedFrom=0.0.9 stands in for the first launch after an upgrade (its toast).
  if (q.has("updatedFrom")) setUpdate({ updatedFrom: q.get("updatedFrom") || null });
  if (q.has("recovery")) {
    const kind = q.get("recovery") as "quota" | "throttled" | "missing" | "network" | "service";
    const message = kind === "quota" ? "GitHub’s request quota is exhausted." : kind === "throttled" ? "GitHub is temporarily slowing requests." : kind === "missing" ? "No public release was found for this channel." : kind === "network" ? "Couldn’t connect to GitHub. Check your connection and try again." : "GitHub’s release service is having trouble.";
    const retryAt = kind === "quota" || kind === "throttled" ? Date.now()+12*60000 : undefined;
    setUpdate({lastError:message, failure:{kind, message, retryAt, retrySource:retryAt ? "quota-reset" : undefined, at:Date.now(), status:kind === "quota" ? 403 : kind === "throttled" ? 429 : kind === "missing" ? 404 : kind === "service" ? 503 : undefined}, retryAt});
  }
  if (q.has("channel"))
    setUpdate({
      channel: q.get("channel")!,
      enabled: q.get("channel") === "stable",
    });
  return Response.json(update);
}

// Standing by for call words (docs/architecture.md, "Standby microphone"), with a pretend microphone:
// GET /standby?battery=1&locked=1&lid=1&app=Zoom&permission=denied changes what it sees, and a POST
// of raw 16 kHz mono PCM16 is heard as speech. A call opens in the newest tab (the panel: /#call);
// GET /standby?call=<plugin>/<surface>/<composer> opens one without a call word.
const pretendMic = fakeStandbyMic();
const standby = new Standby({
  host,
  settings: () => settings.standby,
  save: (next) => void (settings = { ...settings, standby: next }),
  start: pretendMic.start,
  changed: (state) => broadcast("standbyState", state),
  level: (level) => clients().forEach((c) => !isDevice(c) && c.send("standbyLevel", level)),
  ended: (client, why) => (client as RemoteClient).send("standbyEnded", { why }),
  log: (line) => console.log(line),
});
const openCall = (plugin: string, surface: string, composer: string) => ((standby.listening() as RemoteClient | null) ?? [...clients()].at(-1))?.send("openCall", { plugin, surface, composer });
host.subscribe({
  standby: (plugin, asked) => standby.request(plugin, asked),
  conversing: (plugin, on) => standby.conversation(plugin, on),
  called: openCall,
});
async function standbyRoute(req: Request, url: URL): Promise<Response> {
  if (req.method === "POST") return Response.json({ heard: await pretendMic.hear(Buffer.from(await req.arrayBuffer())) });
  const call = url.searchParams.get("call")?.split("/");
  if (call?.length === 3) openCall(...(call as [string, string, string]));
  pretendMic.see(url.searchParams);
  return Response.json(standby.view());
}

// Request handlers, as the app's main process has them (minus the native windows' geometry);
// the type makes a method the RPC gains fail typecheck here. Unknown methods fail closed.
type Requests = ToolbeltRPC["bun"]["requests"];
const handlers: { [K in Exclude<keyof Requests, "popoverLayout" | "callLayout">]: (p: Requests[K]["params"], client: RemoteClient) => unknown } = {
  pluginAsset: (p) => pluginAsset(packages, p.reference),
  pluginManager: (p) => manager.handle(p),
  initialNavigation: () => null,
  plugins: () => host.list(),
  // One viewer count per connection and surface, however often it opens or closes (as the app).
  open: (p, client) => {
    const key = `${p.plugin}\n${p.surface}`;
    if (client.opened.has(key)) return host.tree(p.plugin, p.surface);
    client.opened.add(key);
    return host.open(p.plugin, p.surface);
  },
  close: (p, client) => {
    if (client.opened.delete(`${p.plugin}\n${p.surface}`)) {
      host.setPanes(p.plugin, p.surface, PERSON, `view:${client.id}`, null);
      host.close(p.plugin, p.surface);
    }
    return true;
  },
  panes: (p, client) => {
    if (client.opened.has(`${p.plugin}\n${p.surface}`)) host.setPanes(p.plugin, p.surface, PERSON, `view:${client.id}`, p.rows);
    return true;
  },
  event: (p, client) => {
    // The preview's own tabs are the Mac's window; paired connections are devices (src/bun/preview-actor.ts).
    inView.used(client);
    eventClients.record(host.event(p.plugin, p.surface, p.name, p.payload, previewActor(client)), client);
    return true;
  },
  lineAction: (p, client) => {
    const event = host.event(p.plugin, "lines", p.action, { rowId: p.line }, previewActor(client));
    eventClients.record(event, client);
    return { event };
  },
  standby: (p, client) => {
    if (isDevice(client) && p.operation !== "read") throw new Error("Only on the Mac");
    return standby.handle(p);
  },
  standbyListen: (p, client) => (isDevice(client) ? standby.listen(client, voiceDevice(previewActor(client)), p.plugins) : { refused: "only a paired device listens this way" }),
  voiceStart: (p, client) => (inView.used(client), voice.start(client, previewActor(client), p)),
  restartPlugin: async (p) => (await host.restart(p.plugin), true),
  settings: () => ({
    ...settings,
    shortcutLabel: displayAccelerator(settings.shortcut),
    shortcutError: null,
    badgePlugins: settings.remote.badgePlugins,
    preferences: preferences.state(),
  }),
  setPreferences: async (change) => {
    if (Object.keys(change ?? {}).length) preferences.choose(change);
    else await preferences.refresh();
    broadcast("settingsChanged", {});
    return preferences.state();
  },
  setPopover: (p) => {
    settings = { ...settings, popover: popoverSettings({ ...settings.popover, ...p }) };
    broadcast("settingsChanged", {});
    return true;
  },
  setPluginColor: ({ plugin, color }) => {
    const { [plugin]: _, ...rest } = settings.pluginColors;
    settings = { ...settings, pluginColors: pluginColors(color === null ? rest : { ...rest, [plugin]: color }) };
    broadcast("settingsChanged", {});
    return true;
  },
  setAppearance: (p) => {
    settings = {
      ...settings,
      ...(p.theme ? { theme: p.theme } : {}),
      ...(p.mode ? { mode: p.mode as Settings["mode"] } : {}),
    };
    broadcast("settingsChanged", {});
    return true;
  },
  // Only the switch: the preview never keeps the Mac awake.
  setKeepAwake: ({ on }) => {
    settings = { ...settings, keepAwake: on === true };
    broadcast("settingsChanged", {});
    return true;
  },
  setShortcut: (p) => {
    settings = { ...settings, shortcut: p.accelerator };
    broadcast("settingsChanged", {});
    return { ok: true, label: displayAccelerator(p.accelerator) };
  },
  pauseShortcut: () => true,
  fileIcon: (p) => icons.get(p.path),
  openUrl: () => false, // the browser opens links itself
  development: (p) => development.request(p),
  remoteAccess: async (p) => {
    const state = await remoteAccess.handle(p);
    // With PREVIEW_REQUIRE_PAIRING, removing a device also ends this preview's connections for it.
    if (p.operation === "revoke" && !state.lastError)
      for (const client of server.clients) if (client.device?.id === p.id) client.close(REMOTE_CLOSE.revoked, "Pairing removed");
    return state;
  },
  agents: (p) => agents.handle(p),
  // The preview's own browser tabs stand in for the Mac's window, paired connections are devices (previewActor).
  history: (p, client) => historyService.handle(p, previewActor(client)),
  rowHistory: (p) => host.rowHistory(p.plugin, p.surface, p.row, typeof p.before === "number" ? p.before : undefined, actorFilters(p.actors)),
  tagSearch: (p) => host.tagSearch(p.plugin, p.surface, p.catalog, p.query),
  buildId: () => buildIdOf("dist"),
  push: (p, client) => pushRequest({ vapid, registry: remoteAccess.registry, changed: () => agents.core.refresh() }, client.device?.id, p),
  updateState: () => update,
  checkForUpdates: () => {
    setUpdate({ checking: true });
    setTimeout(
      () => setUpdate({ checking: false, lastChecked: Date.now() }),
      1200,
    );
    return true;
  },
  installUpdate: () => (simulate(), true),
  cancelUpdate: () => {
    sim && clearInterval(sim);
    setPhase({ kind: "idle" });
    return true;
  },
  dismissUpdate: () => (setPhase({ kind: "idle" }), true),
  acknowledgeUpdated: () => (setUpdate({ updatedFrom: null }), true),
};

const server = startRemoteServer({
  port,
  root: "dist",
  pairing: previewPairing,
  check: (req, peer) =>
    localControlRequest(req) && (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1")
      ? { ok: true, ip: null }
      : { ok: false, status: 403, reason: "Forbidden origin" },
  route: (req, url) => {
    if (url.pathname === "/history" || url.pathname.startsWith("/history/")) return historyService.route(req, url).then((r) => r ?? historyRoute(history, req, url));
    if (url.pathname === "/journal") return Response.json({ ...journal.status(), newest: journal.read(Number(url.searchParams.get("limit") ?? 50) || 50) });
    if (url.pathname === "/update") return updateRoute(url);
    if (url.pathname === "/remote") return remoteRoute(url);
    if (url.pathname === "/development" && req.method === "POST") return req.json().then((body) => development.request(body)).then((r) => Response.json(r), (e) => Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 409 }));
    if (url.pathname === "/standby") return standbyRoute(req, url);
    if (url.pathname === "/event") return eventRoute(req, url);
    // The app bundle copies the home-screen icons; the preview serves them from assets/.
    const icon = url.pathname.match(/^\/pwa\/icon-(180|192|512)\.png$/)?.[1];
    if (icon) return new Response(Bun.file(`assets/web-app-icon-${icon}.png`), { headers: { "content-type": "image/png" } });
  },
  // A tab that connects hears where each voice session is held.
  opened: (client) => voice.replay(client),
  request: (client, method, params) => {
    const handler = (handlers as Record<string, ((p: unknown, c: RemoteClient) => unknown) | undefined>)[method];
    if (!handler) throw new Error(`Unknown method ${method}`);
    return handler(params, client);
  },
  message: (client, name, payload) => {
    if (name === "selectionChanged") broadcast("selectionChanged", payload);
    else if (name === "voiceAudio" || name === "voicePlayed" || name === "voiceMute" || name === "voiceStop") voice.message(client, name, payload);
    else if (name === "standbyAudio" || name === "standbyStop") standby.message(client, name, payload);
    else if (name === "inView") inView.report(client, payload);
    else if (name === "viewHidden") void ((payload as { hidden?: unknown } | null)?.hidden === true ? hiddenClients.add(client.id) : hiddenClients.delete(client.id));
  },
  closed: (client) => {
    hiddenClients.delete(client.id);
    voice.viewClosed(client);
    standby.unlisten(client);
    inView.viewClosed(client);
    for (const k of client.opened) {
      const [plugin, surface] = k.split("\n") as [string, string];
      host.setPanes(plugin, surface, PERSON, `view:${client.id}`, null);
      host.close(plugin, surface);
    }
  },
});
broadcast = server.broadcast;
clients = () => server.clients;
void agents.start();
void history.pruneAll();
setInterval(() => {
  journal.prune();
  void history.pruneAll();
}, MAINTENANCE_MS).unref?.();
console.log(
  `Toolbelt preview: http://localhost:${port}  (popover: http://localhost:${port}/#popover, call panel: /#call)`,
);
console.log(previewSandboxNotice(sandbox));
process.on("SIGINT", () => (agents.stop(), host.stop(), process.exit(0)));
process.on("SIGTERM", () => (agents.stop(), host.stop(), process.exit(0)));
