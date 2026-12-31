import { GitHubError } from "../../shared/github";
import type { NavigationSelection } from "../../shared/navigation";
import { useOrderedPlugins } from "./plugin-order";
// The web side of Toolbelt: one RPC connection to the main process, and a tiny store of what
// it sent (plugins, UI trees) that React reads with useSyncExternalStore.
import { Electroview } from "electrobun/view";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { showPluginToast } from "./plugin-toast";
import { claimLineToast } from "./lines";
import { inApp } from "./device";
import type { StandbyRequest, StandbyView } from "../../shared/standby";
import { createSocketTransport, type ConnectionStatus } from "./connection";
import { deviceLabel, installContext } from "./install";
import type { RemoteAccessRequest, RemoteAccessState } from "../../shared/remote";
import type { AgentsRequest, AgentsState, ApprovalDetails, AuditFilter, AuditPage } from "../../shared/agents";
import { chimeFor } from "./chime";
import { playAction } from "./action-sound";
import { closeAnsweredNotifications, syncPush } from "./push";
import type { Node } from "../../shared/formatted";
import type { Node as SentNode } from "../../shared/protocol";
import { formatTree, type Preferences } from "../../shared/formats";
import { preferences, setPreferences, subscribePreferences } from "./preferences";
import type { PluginInfo, ToolbeltRPC, UpdateState } from "../../shared/rpc";
import {
  UNAVAILABLE_DEVELOPMENT,
  type DevelopmentRequest,
  type DevelopmentResponse,
  type DevelopmentState,
} from "../../shared/development";

/** `pluginsKnown`: the host has sent the plugin list (an empty list means none installed). */
type State = { plugins: PluginInfo[]; pluginsKnown: boolean; trees: Record<string, SentNode> };
let state: State = { plugins: [], pluginsKnown: false, trees: {} };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next, ...(next.plugins ? { pluginsKnown: true } : {}) };
  listeners.forEach((l) => l());
};
const key = (plugin: string, surface: string) => `${plugin}\n${surface}`;

// Render timing: when each surface's latest tree arrived, and how long until React committed it
// (window.__tbPerf, newest last). Read by the debug channel.
const arrived = new Map<string, number>();
const perf: { surface: string; ms: number }[] = [];
(window as { __tbPerf?: unknown }).__tbPerf = perf;
export function committed(plugin: string, surface: string) {
  const t = arrived.get(key(plugin, surface));
  if (t === undefined) return;
  arrived.delete(key(plugin, surface));
  perf.push({ surface: `${plugin}/${surface}`, ms: performance.now() - t });
  if (perf.length > 300) perf.shift();
}

type NavListener = (plugin: string, screen?: string, selection?: NavigationSelection) => void;
const navListeners = new Set<NavListener>();
const shownListeners = new Set<() => void>();
const hidingListeners = new Set<() => void>();
const settingsListeners = new Set<() => void>();
const commandListeners = new Set<(name: string) => void>();
/** The History screen and Settings' history controls reload on `historyChanged`. */
export const historyListeners = new Set<() => void>();
/** Rows the person is done with (`moveOn`): tables where they're selected move on. */
export const moveOnListeners = new Set<(plugin: string, row: string) => void>();
export const selectionListeners = new Set<(payload: { plugin: string; selection: NavigationSelection | null; at?: number }) => void>();
/** Pushed update states (src/ui/Updates.tsx subscribes). */
export const updateListeners = new Set<(s: UpdateState) => void>();

/** App-menu commands sent to this window (toggleSidebar…). */
export function useCommand(fn: (name: string) => void) {
  useEffect(() => {
    commandListeners.add(fn);
    return () => void commandListeners.delete(fn);
  }, [fn]);
}

/** Voice messages (src/ui/lib/voice.ts registers itself, so the store doesn't import audio code). */
let voiceListener: ((m: Messages["voice"]) => void) | null = null;
export const onVoice = (fn: (m: Messages["voice"]) => void) => void (voiceListener = fn);

/** This device doesn't stand by any more, and the connection to the Mac came back (voice.ts too). */
let standbyEndedListener: ((why: string) => void) | null = null;
export const onStandbyEnded = (fn: (why: string) => void) => void (standbyEndedListener = fn);
let reconnectedListener: (() => void) | null = null;
export const onReconnected = (fn: () => void) => void (reconnectedListener = fn);

/** A call word was heard: this view opens the conversation (src/ui/Call.tsx). */
let callListener: ((m: Messages["openCall"]) => void) | null = null;
export const onCall = (fn: ((m: Messages["openCall"]) => void) | null) => void (callListener = fn);

export const pluginManagerListeners = new Set<
  (state: Messages["pluginManagerState"]) => void
>();
const handlers: { [K in keyof Messages]: (p: Messages[K]) => void } = {
  plugins: (plugins) => {
    const active = new Map(
      plugins.map((p) => [p.manifest.id, p.manifest.version]),
    );
    const previous = new Map(
      state.plugins.map((p) => [p.manifest.id, p.manifest.version]),
    );
    const trees = Object.fromEntries(
      Object.entries(state.trees).filter(([key]) => {
        const id = key.split("\n")[0]!;
        return active.has(id) && active.get(id) === previous.get(id);
      }),
    );
    set({ plugins, trees });
  },
  selectionChanged: payload => selectionListeners.forEach(listener => listener(payload)),
  pluginManagerState: (state) =>
    pluginManagerListeners.forEach((listener) => listener(state)),
  tree: ({ plugin, surface, tree }) => {
    arrived.set(key(plugin, surface), performance.now());
    set({ trees: { ...state.trees, [key(plugin, surface)]: tree } });
  },
  toast: ({ plugin, text, tone, action, source, event, at }) => {
    // The answer to a line's button pressed here shows on that line, not as a toast.
    if (claimLineToast({ text, tone, action, event })) return;
    const plugged =
      state.plugins.find((p) => p.manifest.id === plugin)?.manifest.name ??
      plugin;
    // A toast answering an agent's change says which agent made it; its button is still yours.
    const name = source ? `${plugged} · by ${source}` : plugged;
    // The app's main process shares this view's clock; a paired device's may not.
    showPluginToast(name, text, tone, action, (a) =>
      sendEvent(plugin, "toast", a.id, a.payload),
      inApp && at !== undefined ? at : Date.now(),
    );
  },
  navigate: ({ plugin, screen, selection }) =>
    navListeners.forEach((l) => l(plugin, screen, selection)),
  moveOn: ({ plugin, row }) => moveOnListeners.forEach((l) => l(plugin, row)),
  popoverShown: () => shownListeners.forEach((l) => l()),
  popoverHiding: () => hidingListeners.forEach((l) => l()),
  settingsChanged: () => {
    loadPreferences();
    settingsListeners.forEach((l) => l());
  },
  updateState: (s) => updateListeners.forEach((l) => l(s)),
  developmentState: (s) => setDevelopment(s),
  remoteAccessState: (s) => setRemoteAccess(s),
  agentsState: (s) => setAgents(s),
  chime: ({ id, sound }) => chimeFor(id, sound),
  acted: ({ sound }) => playAction(sound),
  historyChanged: () => historyListeners.forEach((l) => l()),
  command: ({ name }) => commandListeners.forEach((l) => l(name)),
  voice: (m) => voiceListener?.(m),
  openCall: (m) => callListener?.(m),
  standbyState: (s) => setStandby(s),
  standbyLevel: (level) => setStandbyLevel(level),
  standbyEnded: ({ why }) => standbyEndedListener?.(why),
  confirmQuit: () => commandListeners.forEach((l) => l("confirmQuit")),
};

type Messages = ToolbeltRPC["webview"]["messages"];
type Requests = ToolbeltRPC["bun"]["requests"];
type BunMessages = ToolbeltRPC["bun"]["messages"];
export type Transport = {
  request: {
    [K in keyof Requests]: (
      p: Requests[K]["params"],
    ) => Promise<Requests[K]["response"]>;
  };
  send: { [K in keyof BunMessages]: (p: BunMessages[K]) => void };
};

/** Inside Toolbelt: Electrobun's RPC. In a browser (remote access, the preview): a WebSocket. */
let socket: ReturnType<typeof createSocketTransport> | null = null;

function connect(): Transport {
  if (inApp) {
    const r = Electroview.defineRPC<ToolbeltRPC>({
      maxRequestTime: 300_000,
      handlers: { requests: {}, messages: handlers as never },
    });
    new Electroview({ rpc: r });
    // The main window, hidden (covered, minimized, the screen locked or asleep), gets no trees:
    // WebKit holds a hidden page's work, so they'd pile up and play back when it's shown. Shown,
    // it opens its surfaces again for current trees. The popover keeps getting them, to show
    // current lines the moment it opens.
    if (location.hash !== "#popover" && location.hash !== "#call")
      document.addEventListener("visibilitychange", () => {
        const hidden = document.visibilityState === "hidden";
        r.send.viewHidden({ hidden });
        if (!hidden) resync();
      });
    return r as unknown as Transport;
  }
  socket = createSocketTransport({
    url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/rpc`,
    message: (name, payload) =>
      (handlers as Record<string, (p: unknown) => void>)[name]?.(payload),
    connected: (again) => {
      void checkBuild();
      // Whether this page is in front decides if the Mac sends it push notifications.
      socket!.send("viewHidden", { hidden: document.visibilityState === "hidden" });
      void syncPush();
      // The first connection resyncs too if the plugin list hasn't arrived yet.
      if (again || !state.pluginsKnown) resync();
      if (again) {
        if (standby) void standbyRequest({ operation: "read" }).catch(() => {});
        reconnectedListener?.();
      }
    },
    suspended: (hidden) => {
      socket!.send("viewHidden", { hidden });
      if (hidden) suspendSurfaces();
      else resync();
    },
    label: () =>
      deviceLabel(
        installContext(navigator.userAgent, navigator.maxTouchPoints),
        matchMedia("(display-mode: standalone)").matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone === true,
      ),
  });
  const proxy = <T>(fn: (name: string, p: unknown) => T) =>
    new Proxy(
      {},
      { get: (_, name: string) => (p: unknown) => fn(name, p) },
    ) as never;
  return {
    request: proxy((method, params) => socket!.request(method, params)),
    send: proxy((name, payload) => socket!.send(name, payload)),
  };
}

/** The browser connection's state (always "open" inside the app). */
export function useConnection(): [ConnectionStatus, () => void] {
  const status = useSyncExternalStore(
    (l) => socket?.subscribe(l) ?? (() => {}),
    () => socket?.status() ?? "open",
  );
  return [status, () => socket?.reconnect()];
}

/** Whether this page has ever reached the Mac (always true inside the app). */
export function useEverConnected(): boolean {
  return useSyncExternalStore(
    (l) => socket?.subscribe(l) ?? (() => {}),
    () => socket?.everConnected() ?? true,
  );
}

/** Pairs this browser with the Mac (docs/remote-access.md, "Pairing"); see connection.ts. */
export function pairDevice(secret: string): Promise<boolean> {
  return socket ? socket.pair(secret) : Promise.reject(new Error("Not connected to your Mac"));
}

/** The paired device this view is (remote devices only), to mark it in Remote Access. */
export const thisDevice = () => socket?.device() ?? null;

/** A newer UI build on the server: reload once to pick it up (the service worker revalidates). */
async function checkBuild() {
  const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.split("/").pop() ?? null;
  const served = await rpc.request.buildId({}).catch(() => null);
  if (!served || !mine || served === mine) return;
  try {
    if (sessionStorage.getItem("toolbelt.reloaded-for") === served) return;
    sessionStorage.setItem("toolbelt.reloaded-for", served);
  } catch {
    return;
  }
  await navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
  location.reload();
}

export const rpc = connect();
/** The person's language and region preferences, as the main process applies them. */
function loadPreferences() {
  void rpc.request.settings({}).then((s) => setPreferences(s.preferences.effective)).catch(() => {});
}
loadPreferences();
(window as { __tbReport?: unknown }).__tbReport = (
  id: number,
  value: unknown,
) => rpc.send.debugReport({ id, value });

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

let loaded = false;
export function usePlugins(): PluginInfo[] {
  useEffect(() => {
    if (loaded) return;
    loaded = true;
    void rpc.request.plugins({}).then((plugins) => set({ plugins })).catch(() => {});
  }, []);
  return useOrderedPlugins(useSyncExternalStore(subscribe, () => state.plugins));
}

/** Whether the host has sent the plugin list yet (until then, "no plugins" means "not known"). */
export function usePluginsKnown(): boolean {
  return useSyncExternalStore(subscribe, () => state.pluginsKnown);
}

// Surfaces this view watches, with how many components watch each. The main process hears one
// open per surface; reconnecting or coming back to the foreground opens them again.
const watched = new Map<string, { plugin: string; surface: string; count: number }>();
const openSurface = (plugin: string, surface: string) =>
  rpc.request.open({ plugin, surface }).then((tree) => {
    const k = key(plugin, surface);
    if (tree && watched.has(k)) set({ trees: { ...state.trees, [k]: tree } });
  });
/** What this view last said its main area shows (`reportInView`); undefined: nothing yet. */
let inViewSent: { plugin?: string; screen?: string } | undefined;
/**
 * Tells the main process which plugin screen this view's main area shows (null: none), for
 * plugins that declare `in-view`. The main window and paired devices call it; the popover never does.
 */
export function reportInView(shown: { plugin: string; screen: string } | null) {
  const next: { plugin?: string; screen?: string } = shown ?? {};
  if (inViewSent && inViewSent.plugin === next.plugin && inViewSent.screen === next.screen) return;
  inViewSent = next;
  rpc.send.inView(next);
}
/** After a reconnect or a return to the foreground: fresh plugins and current trees. */
function resync() {
  loadPreferences();
  void rpc.request.plugins({}).then((plugins) => handlers.plugins(plugins)).catch(() => {});
  // A new connection is a new view to the main process: say again what this one shows.
  if (inViewSent) rpc.send.inView(inViewSent);
  // A reconnect while hidden leaves surfaces closed; showing the page opens them.
  if (document.visibilityState === "hidden") return;
  // The main process forgot this view's pane asks with its surfaces: say them again once open.
  paneSent.clear();
  for (const { plugin, surface } of watched.values()) {
    void openSurface(plugin, surface).catch(() => {});
    sendPanesSoon(plugin, surface);
  }
}
/** The page is hidden: stop receiving trees until it's shown again. */
function suspendSurfaces() {
  for (const { plugin, surface } of watched.values())
    void rpc.request.close({ plugin, surface }).catch(() => {});
  paneSent.clear();
}

// Capability `ui.lazy-panes`: the rows whose drawers this view may show, per surface, by the
// table (or other component) asking. The main process hears their union, at most every
// `PANE_GAP_MS` (holding an arrow key mustn't make the plugin render past its rate).
const paneAsks = new Map<string, Map<symbol, Record<string, string[]>>>();
const paneSent = new Map<string, string>();
const paneTimers = new Map<string, ReturnType<typeof setTimeout>>();
const paneLast = new Map<string, number>();
const PANE_GAP_MS = 80;
function sendPanesSoon(plugin: string, surface: string) {
  const k = key(plugin, surface);
  if (paneTimers.has(k)) return;
  const wait = Math.max(0, PANE_GAP_MS - (performance.now() - (paneLast.get(k) ?? -Infinity)));
  paneTimers.set(
    k,
    setTimeout(() => {
      paneTimers.delete(k);
      if (!watched.has(k)) return;
      const rows: Record<string, string[]> = {};
      for (const ask of paneAsks.get(k)?.values() ?? [])
        for (const [table, ids] of Object.entries(ask)) rows[table] = [...new Set([...(rows[table] ?? []), ...ids])];
      const json = JSON.stringify(rows);
      if ((paneSent.get(k) ?? "{}") === json) return;
      paneSent.set(k, json);
      paneLast.set(k, performance.now());
      void rpc.request.panes({ plugin, surface, rows }).catch(() => paneSent.delete(k));
    }, wait),
  );
}
/**
 * Says which rows' `lazyPane` drawers `asker` may show on a surface (table id → row ids; null
 * when it no longer shows any). The plugin then sends those rows with their `pane`.
 */
export function askPanes(plugin: string, surface: string, asker: symbol, rows: Record<string, string[]> | null) {
  const k = key(plugin, surface);
  let asks = paneAsks.get(k);
  if (rows && Object.keys(rows).length) {
    if (!asks) paneAsks.set(k, (asks = new Map()));
    asks.set(asker, rows);
  } else if (asks) {
    asks.delete(asker);
    if (!asks.size) paneAsks.delete(k);
  } else return;
  sendPanesSoon(plugin, surface);
}

/**
 * A tree as this view draws it: its typed values (`ui.typed-values`) formatted by the person's
 * preferences. Made once per tree and preferences, so a redraw gets the same object back.
 */
const formatted = new WeakMap<SentNode, { prefs: Preferences; tree: Node }>();
function shown(tree: SentNode | undefined): Node | null {
  if (!tree) return null;
  const prefs = preferences();
  const done = formatted.get(tree);
  if (done?.prefs === prefs) return done.tree;
  const out = formatTree(tree, prefs);
  formatted.set(tree, { prefs, tree: out });
  return out;
}
// A preference change redraws every screen: trees are formatted again as they're read.
subscribePreferences(() => listeners.forEach((l) => l()));

/** A surface's latest tree, if this view has one (for keyboard shortcuts outside React). */
export const treeOf = (plugin: string, surface: string): Node | null => shown(state.trees[key(plugin, surface)]);
/** Re-renders as trees arrive, for reading surfaces other components watch with `treeOf`. */
export const useTreesChanged = () => void useSyncExternalStore(subscribe, () => state.trees);

/** Watch a surface while mounted; returns its latest UI tree (or null until the first one). */
export function useSurface(plugin: string, surface: string): Node | null {
  const k = key(plugin, surface);
  useEffect(() => {
    let live = true;
    const entry = watched.get(k);
    if (entry) entry.count++;
    else {
      watched.set(k, { plugin, surface, count: 1 });
      void rpc.request.open({ plugin, surface }).then((tree) => {
        if (live && tree && !state.trees[k])
          set({ trees: { ...state.trees, [k]: tree } });
      }).catch(() => {});
    }
    return () => {
      live = false;
      const current = watched.get(k);
      if (current && --current.count > 0) return;
      watched.delete(k);
      paneSent.delete(k);
      void rpc.request.close({ plugin, surface }).catch(() => {});
    };
  }, [plugin, surface, k]);
  return useSyncExternalStore(subscribe, () => shown(state.trees[k]));
}

/** Open a web link in the person's browser (only http, https and mailto). */
export function openUrl(url: string) {
  if (!/^(https?:|mailto:)/i.test(url)) return;
  if (inApp) void rpc.request.openUrl({ url });
  else window.open(url, "_blank", "noopener,noreferrer");
}

export const sendEvent = (
  plugin: string,
  surface: string,
  name: string,
  payload?: unknown,
) => void rpc.request.event({ plugin, surface, name, payload });
// For the debug channel: send plugin events from evaluated scripts.
(window as { __tbEvent?: unknown }).__tbEvent = sendEvent;

export function useNavigate(fn: NavListener) {
  useEffect(() => {
    navListeners.add(fn);
    // Asking after subscription covers first creation as well as an already-open window.
    void rpc.request.initialNavigation({}).then(navigation => { if (navigation) handlers.navigate(navigation); });
    return () => void navListeners.delete(fn);
  }, [fn]);
}

export function usePopoverShown(fn: () => void) {
  useEffect(() => {
    shownListeners.add(fn);
    return () => void shownListeners.delete(fn);
  }, [fn]);
}

export function usePopoverHiding(fn: () => void) {
  useEffect(() => {
    hidingListeners.add(fn);
    return () => void hidingListeners.delete(fn);
  }, [fn]);
}

export type ToolbeltSettings = Awaited<
  ReturnType<Transport["request"]["settings"]>
>;

/** Toolbelt's own settings, kept fresh when they change in another view. */
export function useSettings(): [ToolbeltSettings | null, () => void] {
  const [s, setS] = useState<ToolbeltSettings | null>(null);
  const load = useCallback(() => void rpc.request.settings({}).then(setS), []);
  useEffect(() => {
    load();
    settingsListeners.add(load);
    return () => void settingsListeners.delete(load);
  }, [load]);
  return [s, load];
}

// The manager talks to the same production control plane in app and browser transports.
import {
  registerPluginManagerAdapter,
  type ManagerState,
  type Candidate as ManagerCandidate,
} from "../plugin-manager-model";
async function managerRequest(
  params: Parameters<Transport["request"]["pluginManager"]>[0],
) {
  const response = await rpc.request.pluginManager(params);
  if (response.failure) throw new GitHubError(response.failure);
  if (response.error) throw new Error(response.error);
  return response;
}
registerPluginManagerAdapter({
  read: async () => {
    const response = await managerRequest({ operation: "read" });
    return response.state as ManagerState;
  },
  subscribe: (listener) => {
    const handler = (state: Messages["pluginManagerState"]) =>
      listener(state as ManagerState);
    pluginManagerListeners.add(handler);
    return () => {
      pluginManagerListeners.delete(handler);
    };
  },
  resolve: async (input) => {
    const response = await managerRequest({ operation: "resolve", ...input });
    if (!response.candidate) throw new Error("Missing candidate");
    return response.candidate as ManagerCandidate;
  },
  install: async (token) => {
    await managerRequest({ operation: "install", token });
  },
  enable: async (id, enabled) => {
    await managerRequest({ operation: "enable", id, enabled });
  },
  remove: async (id, deleteData) => {
    await managerRequest({ operation: "remove", id, deleteData });
  },
  cancel: async (operationId) => {
    await managerRequest({ operation: "cancel", operationId });
  },
  discard: async (token) => {
    await managerRequest({ operation: "discard", token });
  },
  restart: async (id) => { await rpc.request.restartPlugin({plugin: id}); },
  checkUpdates: async () => {
    await managerRequest({ operation: "checkUpdates" });
  },
  checkUpdate: async (id) => {
    await managerRequest({ operation: "checkUpdate", id });
  },
  setChannel: async (id, channel) => {
    await managerRequest({ operation: "setChannel", id, channel });
  },
  cleanup: async (id) => {
    const response = await managerRequest({ operation: "cleanup", id });
    if (response.navigate)
      navListeners.forEach((listener) =>
        listener(response.navigate!.plugin, response.navigate!.screen),
      );
  },
  recover: async (id, choiceId) => {
    await managerRequest({ operation: "recover", id, choiceId });
  },
  allowService: async (id, service, provider, deleteData) => {
    await managerRequest({ operation: "serviceAllow", id, service, provider, deleteData });
  },
});

// ── plugin development mode (docs/plugin-development.md) ──────────────────
let development: DevelopmentState | null = null;
const developmentListeners = new Set<() => void>();
function setDevelopment(next: DevelopmentState) {
  development = next;
  developmentListeners.forEach((l) => l());
}
let developmentAsked = false;
/** Runs a development request; hosts without development mode report it unavailable. */
export async function developmentRequest(
  request: DevelopmentRequest,
): Promise<DevelopmentResponse> {
  try {
    const response = await rpc.request.development(request);
    setDevelopment(response.state);
    return response;
  } catch (error) {
    if (request.operation === "state") {
      setDevelopment(UNAVAILABLE_DEVELOPMENT);
      return { state: UNAVAILABLE_DEVELOPMENT };
    }
    return { state: development ?? UNAVAILABLE_DEVELOPMENT, error: String(error) };
  }
}
/** Null until the host answers. */
export function useDevelopment(): DevelopmentState | null {
  useEffect(() => {
    if (developmentAsked) return;
    developmentAsked = true;
    void developmentRequest({ operation: "state" });
  }, []);
  return useSyncExternalStore(
    (l) => {
      developmentListeners.add(l);
      return () => void developmentListeners.delete(l);
    },
    () => development,
  );
}

// ── remote access (docs/remote-access.md) ──────────────────────────────────
let remoteAccess: RemoteAccessState | null = null;
const remoteAccessListeners = new Set<() => void>();
function setRemoteAccess(next: RemoteAccessState) {
  remoteAccess = next;
  remoteAccessListeners.forEach((l) => l());
}
/** Runs a remote access operation; the new state also arrives as a message. */
export async function remoteAccessRequest(request: RemoteAccessRequest) {
  const next = await rpc.request.remoteAccess(request);
  setRemoteAccess(next);
  return next;
}
/** Null until the host answers. Reading it refreshes Tailscale's status. */
export function useRemoteAccess(): RemoteAccessState | null {
  useEffect(() => {
    void remoteAccessRequest({ operation: "read" }).catch(() => {});
  }, []);
  return useSyncExternalStore(
    (l) => {
      remoteAccessListeners.add(l);
      return () => void remoteAccessListeners.delete(l);
    },
    () => remoteAccess,
  );
}

// ── the standby microphone (docs/architecture.md, "Standby microphone") ────────────────
let standby: StandbyView | null = null;
const standbyListeners = new Set<() => void>();
function setStandby(next: StandbyView) {
  standby = next;
  standbyListeners.forEach((l) => l());
}
/** The answer is dropped if a newer state came while it was on its way. */
export async function standbyRequest(request: StandbyRequest) {
  const before = standby;
  const answer = await rpc.request.standby(request);
  if (standby === before) setStandby(answer);
}
let standbyLevel = 0;
const standbyLevelListeners = new Set<() => void>();
function setStandbyLevel(level: number) {
  standbyLevel = level;
  standbyLevelListeners.forEach((l) => l());
}
/** How loud the Mac's standby microphone is, 0–1; on the Mac's own window only. */
export const useStandbyLevel = () => useSyncExternalStore((l) => (standbyLevelListeners.add(l), () => void standbyLevelListeners.delete(l)), () => standbyLevel);
/** Null until the host answers. */
export function useStandby(): StandbyView | null {
  useEffect(() => {
    if (!standby) void standbyRequest({ operation: "read" }).catch(() => {});
  }, []);
  return useSyncExternalStore(
    (l) => {
      standbyListeners.add(l);
      return () => void standbyListeners.delete(l);
    },
    () => standby,
  );
}

// ── agents (docs/agent-interface.md) ─────────────────────────────────────────────────
let agents: AgentsState | null = null;
const agentsListeners = new Set<() => void>();
function setAgents(next: AgentsState) {
  agents = next;
  closeAnsweredNotifications(next.approvals.map((a) => a.id));
  agentsListeners.forEach((l) => l());
}
/** Runs a Settings → Agent Access operation; the new state also arrives as a message. */
export async function agentsRequest(request: Exclude<AgentsRequest, { operation: "audit" | "approvalDetails" }>) {
  const next = (await rpc.request.agents(request)) as AgentsState;
  setAgents(next);
  return next;
}
/**
 * What a pending change's target row (or, without `target`, its dialog) showed when the agent
 * asked: null once the approval isn't pending. Fetched only when the person opens View details.
 */
export async function approvalDetails(id: string, target?: string, step?: number) {
  return (await rpc.request.agents({ operation: "approvalDetails", id, ...(target !== undefined ? { target } : {}), ...(step ? { step } : {}) })) as ApprovalDetails | null;
}
/** A page of agent activity, newest first: older than `before`, or newer than `after`. */
export async function agentAudit(query: { before?: number; after?: number; limit?: number; filter?: AuditFilter }) {
  return (await rpc.request.agents({ operation: "audit", ...query })) as AuditPage;
}
/** Null until the host answers. */
export function useAgents(): AgentsState | null {
  useEffect(() => {
    void agentsRequest({ operation: "read" }).catch(() => {});
  }, []);
  return useSyncExternalStore(
    (l) => {
      agentsListeners.add(l);
      return () => void agentsListeners.delete(l);
    },
    () => agents,
  );
}
