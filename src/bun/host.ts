import { terminateOwned } from "./owned-process";
import { sandboxEnv } from "./sandbox";
// Finds plugins, starts each as a Bun child process, and relays its UI trees to the web views.
// No Electrobun imports here, so it can be tested on its own.
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import {
  PERSON,
  PROTOCOL_VERSION,
  parseManifest,
  requireProtocol,
  splitLines,
  type HostMessage,
  type InView,
  type Manifest,
  type Node,
  type PluginMessage,
  type ActionDeclaration,
  type Declarations,
  type Vocabularies,
  type FormDeclaration,
  type HistoryDeclaration,
  type PreviewMark,
  type PreviewSummary,
  type RecordChange,
  type RevertRecord,
  type Field,
  type ToastAction,
  type ViewDeclaration,
  type ViewState,
  type VoiceStandbyState,
  type VoiceStopReason,
  type Line,
  type TagCatalog,
  type TagSearchAnswer,
  isRevertible,
  TAG_SEARCH_LIMITS,
} from "../shared/protocol";
import {
  LIMITS,
  CAPABILITIES,
  parsePackageManifest,
  type PackageManifest,
} from "../shared/package";
import { checkLines, checkRecords, offeredLines, protocolReason, serviceDataProblem, validateMessage, validateEventPayload, validateVoicePcm } from "../shared/validation";
import { ServiceBroker, type ServiceEndpoint } from "./services";
import { ServiceGrants } from "./service-grants";
import {
  runtimeEnv,
  verifyPackageBytes,
  type Candidate,
  type Installed,
  readRegistry,
  checkCompatibility,
} from "./packages";
import type { PluginInfo, PluginState } from "../shared/plugin-state";
import type { AgentMode } from "../shared/agents";
import type { ChangeJournal } from "./journal";
import type { History } from "./history";
import type { HistoryActorFilter, RowHistoryPage } from "../shared/history";
import { fillHistory, hasHistory, historyNodes, HISTORY_PAGE, nodeRecord, type RowRecords } from "./history-node";
import { checkEvent, isRefused, offerings, screenNames, undeclared, type ScreenNames } from "../shared/actions";
import { declarationProblem, isDeclared, renderProblem } from "../shared/declared";
import { humanize } from "../shared/humanize";
import { FIELD_EXPECT, sameFieldValue, type FieldExpect } from "../shared/expect";
import { withCatalogValues } from "../shared/catalogs";
import { agentTyped, DEFAULT_PREFERENCES, replaceTyped, type Preferences } from "../shared/formats";
import { fieldText, oneLine } from "./agent/serialize";
import {
  annotateSecrets,
  entrySecret,
  findSecretField,
  planEnvironment,
  type PluginSecrets,
  type SecretStore,
} from "./secrets";

/** Whether a manifest declares a capability, required or optional. */
export const declares = (manifest: Manifest, capability: string) => {
  const c = (manifest as PackageManifest).capabilities;
  return !!c && [...(c.required ?? []), ...(c.optional ?? [])].includes(capability);
};

/** A message for the diagnostic log, without secret values. */
function redacted(msg: { type?: unknown; value?: unknown; pcm?: unknown }) {
  if (msg.type === "voice-audio" && typeof msg.pcm === "string") return { ...msg, pcm: `[${msg.pcm.length} characters]` };
  return msg.type === "secret" && msg.value !== undefined && msg.value !== null ? { ...msg, value: "[secret]" } : msg;
}

export type Discovered = { manifest: Manifest; dir: string };

/** Every `<dir>/<plugin>/toolbelt.json` under the given directories; first id wins. */
export function discover(
  dirs: string[],
  log: (msg: string) => void = console.error,
): Discovered[] {
  const found = new Map<string, Discovered>();
  for (const root of dirs) {
    if (!existsSync(root)) continue;
    const candidates = existsSync(join(root, "toolbelt.json"))
      ? [root]
      : readdirSync(root).map((d) => join(root, d));
    for (const dir of candidates) {
      const file = join(dir, "toolbelt.json");
      if (!existsSync(file)) continue;
      try {
        const manifest = parseManifest(JSON.parse(readFileSync(file, "utf8")));
        if (!found.has(manifest.id)) found.set(manifest.id, { manifest, dir });
      } catch (e) {
        log(`skipping ${file}: ${(e as Error).message}`);
      }
    }
  }
  return [...found.values()];
}

/**
 * Trees, viewers and render errors are kept per instance of a surface. The person's instance
 * is keyed by the surface alone; an agent instance by `surface\ninstance`.
 */
export const instanceKey = (surface: string, instance: string = PERSON) =>
  instance === PERSON ? surface : `${surface}\n${instance}`;
/**
 * Trees as agents read them, with keys' catalog values listed and typed values (`ui.typed-values`)
 * written out by the person's preferences, with the form that can't be misread ("€2,000.00
 * (2000.00 EUR)"); made once per tree and preferences.
 */
const readableTrees = new WeakMap<Node, { prefs: Preferences; tree: Node }>();
function readable(tree: Node, prefs: Preferences): Node {
  const done = readableTrees.get(tree);
  if (done?.prefs === prefs) return done.tree;
  const out = replaceTyped(withCatalogValues(tree), (v) => agentTyped(v, prefs)) as Node;
  readableTrees.set(tree, { prefs, tree: out });
  return out;
}

/** The most rows of one table whose drawers an instance is sent at once (`ui.lazy-panes`). */
export const PANE_ROWS = 32;
/** A source's pane ask, bounded: at most 8 tables of `PANE_ROWS` row ids of up to 512 characters. */
function boundedPanes(rows: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!rows || typeof rows !== "object") return out;
  for (const [table, ids] of Object.entries(rows).slice(0, 8)) {
    if (typeof table !== "string" || table.length > 512 || !Array.isArray(ids)) continue;
    const kept = [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 512))].slice(0, PANE_ROWS);
    if (kept.length) out[table] = kept;
  }
  return out;
}
const splitKey = (key: string) => {
  const i = key.indexOf("\n");
  return i < 0 ? { surface: key, instance: PERSON } : { surface: key.slice(0, i), instance: key.slice(i + 1) };
};

/** Where the host keeps the person's view of each surface (`views.json`, host-owned). */
export type PersonViews = {
  load(plugin: string, surface: string): ViewState | undefined;
  save(plugin: string, surface: string, view: ViewState): void;
};

/**
 * Who sent an event. A person acts from the Mac's window or popover, or from a paired device
 * (`remote`, named by `device` when it's paired). Agents act through a session (wave B1.3).
 */
export type PersonActor = { kind: "person"; via: "window" | "popover" | "remote"; device?: string };
export type AgentActor = { kind: "agent"; client: string; session: string; mode: AgentMode };
export type Actor = PersonActor | AgentActor;
/** The person in the Mac's window: the actor when a caller doesn't say. */
export const WINDOW: PersonActor = { kind: "person", via: "window" };

/** An event the host sent, once its result arrived or the wait for it ended. */
export type EventSettled = {
  id: string;
  plugin: string;
  surface: string;
  name: string;
  actor: Actor;
  /** `ok`: handled; `not-handled`: the plugin doesn't handle it; `no-answer`: no result in time (or the plugin stopped). */
  outcome: "ok" | "not-handled" | "error" | "no-answer";
  error?: string;
  data?: unknown;
  /**
   * Not handled because the field no longer held what an agent's change was made from (`expect`):
   * `value` is the field's value now, absent when it isn't shown anymore.
   */
  conflict?: { value?: unknown };
  /**
   * Handled, and nothing changed: it was so already (the plugin's `unchanged`). The outcome stays
   * `ok`, and the event carries no `change`, records or field: nothing is journaled for it.
   */
  unchanged?: true;
  /** What it may have changed (the change journal): absent for events that change no data. */
  change?: EventChange;
  /**
   * What the plugin's result said it changed, row by row (per-record history), checked
   * (`checkRecords`), without records for secret fields. Absent when it reported none.
   */
  records?: RecordChange[];
  /** The action was declared `revertible: true` when it settled: its records that carry `revert` can be reverted. */
  revertible?: boolean;
  /** A field event of a `write` form: the field and its value before and after, for the host's own record. */
  field?: FieldChange;
};

/**
 * A form field's change as the host records it (per-record history): the form and field, the
 * field's label, the drawer row, and the value before (from the tree the event was checked
 * against) and after, raw and as display text (option labels, not values; sensitive values
 * `••••••`). Never made for secret fields.
 */
export type FieldChange = {
  form: string;
  field: string;
  label: string;
  row?: string;
  sensitive: boolean;
  from: { value: unknown; text: string };
  to: { value: unknown; text: string };
  /** The field only adds what it is sent (a tags field drawn as its Add button): `to` is what was added, not what it holds. */
  adds?: true;
};

/** What sensitive values read as in records. */
const MASK = "••••••";
/** Display text in a record, at most (longer is cut with …). */
const RECORD_TEXT = 500;

/** Whether a field keeps a Keychain secret: never recorded. */
const secretField = (f: Field | { type: string }) => (f.type === "text" && (f as { secret?: unknown }).secret !== undefined) || (f.type === "environment" && (f as { secretPrefix?: unknown }).secretPrefix !== undefined);

/** A field's value as a record shows it: its display text (option labels), one line, cut; sensitive values masked. */
export function recordText(field: Field, value: unknown, now = Date.now()): string {
  if (field.type === "text" && field.sensitive) return value ? MASK : "";
  const text = oneLine(fieldText({ ...field, value } as Field, now)).trim();
  return text.length > RECORD_TEXT ? `${text.slice(0, RECORD_TEXT - 1)}…` : text;
}

/**
 * The host's record of a field event (`FieldChange`), from the tree it was checked against: the
 * field as that tree shows it (its value is the value before). Undefined for page controls,
 * secret fields and fields the tree doesn't have.
 */
export function fieldChangeOf(tree: Node, payload: unknown): FieldChange | undefined {
  const p = payload as { form?: unknown; field?: unknown; rowId?: unknown; value?: unknown; secret?: unknown } | null;
  if (!p || typeof p !== "object" || typeof p.form !== "string" || typeof p.field !== "string" || p.secret !== undefined) return undefined;
  const spot = offerings(tree).fields.find((f) => !f.control && f.form === p.form && f.field.id === p.field && f.row === (typeof p.rowId === "string" ? p.rowId : undefined));
  if (!spot || secretField(spot.field)) return undefined;
  const field = spot.field as Field;
  const now = Date.now();
  return {
    form: p.form,
    field: p.field,
    // An unlabeled field (a drawer's full-width description) is named by its id, as words.
    label: field.label || humanize(field.id),
    ...(spot.row !== undefined ? { row: spot.row } : {}),
    sensitive: field.type === "text" && !!field.sensitive,
    from: { value: field.value, text: recordText(field, field.value, now) },
    to: { value: p.value, text: recordText(field, p.value, now) },
    ...(field.type === "tags" && field.addOnly ? { adds: true as const } : {}),
  };
}

/** Labels and ids of the secret fields in a tree: plugin records naming one are refused. */
function secretNames(tree: Node | undefined): Set<string> {
  const names = new Set<string>();
  if (tree) for (const f of offerings(tree).fields) if (secretField(f.field)) names.add(f.field.id), f.field.label && names.add(f.field.label);
  return names;
}

/** The outcome of reverting one record through the plugin, or of the field event that reverts it. */
export type RevertOutcome = EventSettled;

/** Rows an event's change names, at most (the rest aren't recorded). */
export const CHANGE_ROWS = 200;

/**
 * What a `write`, `external` or `destructive` action, or a field of a `write` form, asked to
 * change, taken from the declarations and the resolved event when the host sent it.
 */
export type EventChange = {
  /** The action id, or `form.field` for a field event. */
  name: string;
  effect: "write" | "external" | "destructive";
  /** The ids of the rows it acts on (at most `CHANGE_ROWS`). */
  rows: string[];
  /** When the host sent the event (epoch ms). */
  at: number;
  /** For an agent's event: how it was allowed (wave B1.3). */
  approval?: "none" | "grant" | "once";
};

/** What a plugin message was sent for: the event it handled then (`event`), and who sent that. */
export type EventTag = { id: string; actor: Actor };

type Listener = {
  plugins(list: PluginInfo[]): void;
  /** A surface instance rendered: `instance` is PERSON for every person's view. */
  tree(plugin: string, surface: string, tree: Node, instance: string): void;
  /** The person's view of a surface changed (saved already). */
  view?(plugin: string, surface: string, view: ViewState): void;
  /** `event`: the event the plugin was handling when it sent the toast (B1.3 routes agents' ones). */
  toast(
    plugin: string,
    text: string,
    tone?: "default" | "success" | "error",
    action?: ToastAction,
    event?: EventTag,
  ): void;
  clipboard?(plugin: string, text: string, event?: EventTag): void;
  /**
   * Show the plugin's screen on the view that sent `event` (already checked: a declared screen, an
   * event the host sent within `NAVIGATE_GRACE_MS`, once per event).
   */
  navigate?(plugin: string, screen: string, select: string | undefined, event: EventTag): void;
  /** The person is done with `row`, on the view that sent `event` (already checked: an event the host sent within `NAVIGATE_GRACE_MS`). */
  moveOn?(plugin: string, row: string, event: EventTag): void;
  /** An event's result arrived, or the wait for it ended. */
  settled?(event: EventSettled): void;
  /** The plugin refused a view change; the instance keeps `view`. */
  viewRefused?(plugin: string, surface: string, instance: string, reason: string, view: ViewState): void;
  /**
   * Capability `ui.voice`: audio to play, ducking, flushing, or the session's end, for the device
   * holding the session. A session the plugin's process loses (a crash, a stop) ends with
   * `voice-end` too.
   */
  voice?(plugin: string, message: VoiceOut): void;
  /** Capability `ui.voice-standby`: the plugin asks to stand by for its call word, or stops (null, also when its process ends). */
  standby?(plugin: string, asked: { surface: string; composer: string; label: string } | null): void;
  /** Its call word was heard: open the conversation where it was heard. */
  called?(plugin: string, surface: string, composer: string): void;
  /** A conversation's microphone audio began, or the conversation ended. */
  conversing?(plugin: string, on: boolean): void;
  /** The plugin became ready in active mode (not a probe). */
  started?(plugin: string): void;
};

/**
 * What a plugin sends a voice session's device (`ui.voice`). A `voice-end` the host makes (the
 * session moved to another device, or its microphone went quiet) says `why`, for the person.
 */
export type VoiceOut = Extract<PluginMessage, { type: "voice-audio" | "voice-duck" | "voice-flush" }> | { type: "voice-end"; session: string; why?: string };
/** A voice session the host opened for a plugin. */
export type VoiceSession = { session: string; surface: string; instance: string; composer: string; actor: PersonActor; muted?: boolean; /** Its microphone audio began. */ heard?: boolean };
/** Microphone audio's sample rate (`voice-start`). */
export const VOICE_RATE = 16000;
/**
 * How long an unmuted session goes without microphone audio before it ends as `lost`. A device
 * sends audio every 60 ms while it listens, so a gap this long means its microphone stopped
 * reaching ToolBelt (a hidden window, a page the browser froze) while the session stayed open.
 */
export const VOICE_SILENT_MS = 30_000;
/** How long a session stays muted before it ends as `lost`: a forgotten Mute shouldn't hold the microphone for hours. */
export const VOICE_MUTED_MS = 10 * 60_000;
/** A conversation that starts this soon after a call word was heard, on the Mac or the device that heard it, is that call's. */
const CALL_MS = 15_000;
/** Where a person acts from, as the voice messages name it. */
export const voiceDevice = (actor: PersonActor) => actor.device ?? (actor.via === "remote" ? "another device" : "the Mac");

/** The composer `id` in a tree, when it takes voice (`ui.voice`). */
export function voiceComposer(tree: Node | undefined, id: string): Extract<Node, { type: "composer" }> | null {
  const seen = (v: unknown): Extract<Node, { type: "composer" }> | null => {
    if (!v || typeof v !== "object") return null;
    if (Array.isArray(v)) {
      for (const x of v) {
        const hit = seen(x);
        if (hit) return hit;
      }
      return null;
    }
    const n = v as { type?: unknown; id?: unknown; voice?: unknown };
    if (n.type === "composer" && n.id === id && n.voice && typeof n.voice === "object") return n as Extract<Node, { type: "composer" }>;
    for (const x of Object.values(n)) {
      if (x && typeof x === "object") {
        const hit = seen(x);
        if (hit) return hit;
      }
    }
    return null;
  };
  return seen(tree);
}

/** How long after the host sent an event the plugin may still navigate the view that sent it. */
export const NAVIGATE_GRACE_MS = 10_000;
/** What an event's settlement says when no result came in time. */
export const NO_ANSWER = `no answer in ${LIMITS.resultMs / 1000} s (the plugin may still act)`;
/** Events kept for tags and navigation after they settle, at most. */
const RECENT_EVENTS = 200;
/** How long a toast's action button stays usable (toasts linger while hovered or hidden), and how many are kept. */
export const TOAST_ACTION_MS = 30 * 60_000;
const TOAST_ACTIONS = 20;
/** What the person sees when ToolBelt drops their event because the screen changed under it. */
export const STALE_EVENT = "That item changed. Try again.";
/** The capability a plugin's SDK has when it answers `tag-search`. */
const TAG_SEARCH = "ui.tag-search";
/** The capability of plugins that send and hear service change signals. */
const SERVICE_CHANGES = "services.changes";
/** How long the host waits for a plugin's approval preview (ms). */
export const PREVIEW_MS = 2000;
/**
 * A plugin's answer to `preview`: prose and marks, `unavailable` with its reason, neither (it has no
 * preview for this payload), or `failed`: ToolBelt's reason there's no answer (it didn't come in
 * time, was refused, or the host couldn't ask).
 */
export type PreviewAnswer = { text?: string; summary?: PreviewSummary; marks?: PreviewMark[]; unavailable?: string } | { failed: string };

/**
 * An event the host sent and waits on. `tree`: the tree it was checked against (its fields' values
 * are the values before); `field`: its `FieldChange`; `done`: called once it settles.
 */
type SentEvent = {
  surface: string;
  name: string;
  actor: Actor;
  sentAt: number;
  change?: EventChange;
  tree?: Node;
  field?: FieldChange;
  /** A field event whose name is a secret field's: its records are refused. */
  secret?: boolean;
  done?: (e: EventSettled) => void;
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
  navigated: boolean;
};

export class PluginProcess implements ServiceEndpoint {
  private readyResolve?: () => void;
  private readyReject?: (error: Error) => void;
  private handshakeTimer?: ReturnType<typeof setTimeout>;
  private greeted = false;
  /** SDK version from the latest handshake. */
  private sdk?: string;
  /** Capabilities the plugin's SDK said it has in the latest handshake. */
  private pluginCapabilities = new Set<string>();
  private startupMessages: PluginMessage[] = [];
  private prepared = new Map<
    string,
    {
      resolve: () => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private messageWindow = Date.now();
  private messageCount = 0;
  /** Messages the host sent the plugin in this second and the one before: each earns it answers (`LIMITS.messagesPerHostMessage`). */
  private sentWindow = Date.now();
  private sentCount = 0;
  private sentBefore = 0;
  private inputWindow = Date.now();
  private inputBytes = 0;
  /** Renders this second, per instance key: the render rate is per instance (each open view re-renders on an invalidation). */
  private renderCounts = new Map<string, number>();
  private stderrWindow = Date.now();
  private stderrBytes = 0;
  waitReady() {
    if (this.state === "running") return Promise.resolve();
    if (this.state === "crashed")
      return Promise.reject(
        new Error(this.error ?? "Plugin activation failed"),
      );
    return new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
  }
  async prepare(reason: string) {
    if (this.state !== "running") return;
    const requestId = crypto.randomUUID();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.prepared.delete(requestId);
        reject(new Error("Plugin preparation timed out"));
      }, LIMITS.prepareMs);
      this.prepared.set(requestId, { resolve, reject, timer });
      this.send({ type: "prepare", requestId, reason });
    });
  }
  async stopAndWait() {
    const proc = this.proc;
    this.stop();
    if (proc) await this.terminate(proc);
  }
  private terminations = new WeakMap<ReturnType<typeof Bun.spawn>, Promise<void>>();
  private terminate(proc: ReturnType<typeof Bun.spawn>) {
    const existing = this.terminations.get(proc);
    if (existing) return existing;
    const work = terminateOwned(proc);
    this.terminations.set(proc, work);
    void work.catch(() => {});
    return work;
  }

  state: PluginState = "stopped";
  badge: number | string | null = null;
  /** The plugin's lines as it sent them (`checkLines`), and as shown: without undeclared or destructive buttons. */
  private sentLines: Line[] = [];
  lines: Line[] = [];
  error?: string;
  /** Instance key (`instanceKey`) → its latest tree. */
  trees = new Map<string, Node>();
  /** Instance key → when its tree arrived (epoch ms). */
  treeAt = new Map<string, number>();
  /** Instance keys whose last render was rejected, with why: they show the host's error tree. */
  renderErrors = new Map<string, string>();
  /** Instance key → how many viewers have it open. */
  viewers = new Map<string, number>();
  /** Agent instance key → the view it was opened with, as the plugin last reported it. */
  instanceViews = new Map<string, ViewState>();
  /**
   * Instance key → who asks for which rows' `lazyPane` drawers (`ui.lazy-panes`): each of the
   * person's screens, and agents, by a source name of their own. The plugin gets their union.
   */
  private paneSources = new Map<string, Map<string, Record<string, string[]>>>();
  /** Instance key → the union last sent to the running process (JSON). */
  private panesSent = new Map<string, string>();
  /** Surface → its view declaration, from the handshake (or the latest `declarations`). */
  declaredViews: Record<string, ViewDeclaration> = {};
  /** Action id → its declaration; trees may use only these. */
  declaredActions: Record<string, ActionDeclaration> = {};
  /** Form id → its declaration; trees may use only these. */
  declaredForms: Record<string, FormDeclaration> = {};
  /** How its data is snapshotted (`history` in its declarations), kept after it stops. */
  declaredHistory?: HistoryDeclaration;
  /**
   * Everything it declared. In declared mode (`surfaces`), its map for agents is computed from
   * this alone and every render is checked against it (`renderProblem`).
   */
  declaredAll: Declarations = { views: {}, actions: {}, forms: {} };
  /** Declared mode: its vocabularies as it last sent them, by declared name. */
  vocabularies: Vocabularies = {};
  /** While above zero, events wait (`holdEvents`); `heldSends` sends them in order afterwards. */
  private holds = 0;
  private heldSends: (() => void)[] = [];
  /** Events sent to this process: waiting for their result, or settled within the grace window. */
  private events = new Map<string, SentEvent>();
  /** Approval previews waiting for the plugin's answer. */
  private previews = new Map<string, (answer: PreviewAnswer) => void>();
  /** Tag searches waiting for the plugin's answer (`ui.tag-search`); null: none will come. */
  private tagSearches = new Map<string, (answer: Extract<PluginMessage, { type: "tag-search" }> | null) => void>();
  /** The voice session on, if any (`ui.voice`): one device holds a plugin's microphone at a time. */
  voiceSession?: VoiceSession;
  /** When the session's microphone audio last arrived (or it started, or was unmuted). */
  private voiceHeard = 0;
  /** When the session was muted (while it is). */
  private voiceMutedAt = 0;
  private voiceTimer?: ReturnType<typeof setInterval>;
  /** What the plugin asked to stand by for (`ui.voice-standby`), and the session listening for it. */
  private standby?: { surface: string; composer: string; label: string };
  private standbySession?: string;
  /** The paired device that session's audio comes from; undefined: the Mac's microphone. */
  private standbyDevice?: string;
  /** When its call word was last heard: the conversation that follows is `called`. */
  private calledAt = 0;
  private voiceWindow = 0;
  private voiceCount = 0;
  private proc?: ReturnType<typeof Bun.spawn>;
  private stderrTail: string[] = [];
  private restarts = 0;
  private stopping = false;
  private restartTimer?: ReturnType<typeof setTimeout>;

  constructor(
    readonly manifest: Manifest,
    readonly dir: string,
    private readonly opts: {
      bun: string;
      env: Record<string, string | undefined>;
      host: { name: string; version: string };
      data: string;
      configRoot?: string;
      mode?: "probe" | "active";
      diagnostic?: (plugin: string, kind: string, detail: unknown) => void;
      verify?: () => void;
      views?: PersonViews;
      /** How to start `toolbelt` against this ToolBelt (null while there's no CLI script). */
      agentCommand?: () => string[] | null;
      /** Run with `TOOLBELT_SANDBOX=1` (src/bun/sandbox.ts). */
      sandbox?: boolean;
      /** The plugin's secrets, when its manifest declares the `secrets` capability. */
      secrets?: PluginSecrets;
      /** A row's newest records, to fill `history` nodes (src/bun/history-node.ts); none without it. */
      records?: RowRecords;
      /** The screen the person has open in the main window, for plugins that declare `in-view`. */
      inView?: () => InView | null;
      /** The person's language and region preferences, for plugins that declare `preferences`. */
      preferences?: () => Preferences;
      /** Passes its service calls on (`services`); a probe has none, so its calls are refused. */
      services?: ServiceBroker;
      /** Whether another plugin that is installed and on declares `screen` (`navigate.plugins`). */
      screenOf?: (plugin: string, screen: string) => boolean;
      /** `VOICE_SILENT_MS`, shorter in tests. */
      voiceSilentMs?: number;
      /** `VOICE_MUTED_MS`, shorter in tests. */
      voiceMutedMs?: number;
    },
    private readonly changed: () => void,
    private readonly listener: Listener,
  ) {
    // Fields show whether their secret is saved; redraw them when that changes.
    this.unsubscribe = opts.secrets?.subscribe(() => this.secretsChanged());
  }
  private unsubscribe?: () => void;
  /** This process is replaced or gone: it stops following its plugin's secrets. */
  dispose() {
    this.unsubscribe?.();
  }

  info(): PluginInfo {
    return {
      manifest: this.manifest,
      state: this.state,
      badge: this.badge,
      // Lines say what waits now: a plugin that isn't running has none.
      ...(this.state === "running" && this.lines.length ? { lines: this.lines } : {}),
      error: this.error,
      ...(this.sdk ? { sdk: this.sdk } : {}),
    };
  }

  start() {
    try {
      this.opts.verify?.();
      this.startUnchecked();
    } catch (error) {
      this.state = "crashed";
      this.error = String(error);
      this.readyReject?.(new Error(this.error));
      this.changed();
    }
  }
  /** Host messages sent in the current second, after moving on from an older one: what was sent longer ago earns nothing now. */
  private sentNow(): number {
    const age = Date.now() - this.sentWindow;
    if (age >= 1000) {
      this.sentBefore = age < 2000 ? this.sentCount : 0;
      this.sentCount = 0;
      this.sentWindow = Date.now();
    }
    return this.sentCount;
  }

  private startUnchecked() {
    this.messageWindow = Date.now();
    this.messageCount = 0;
    this.sentWindow = Date.now();
    this.sentCount = 0;
    this.sentBefore = 0;
    this.inputWindow = Date.now();
    this.inputBytes = 0;
    this.renderCounts.clear();
    this.stopping = false;
    this.greeted = false;
    this.startupMessages = [];
    this.state = "starting";
    this.error = undefined;
    this.stderrTail = [];
    // A new process renders afresh: trees from the previous one no longer describe it.
    this.trees.clear();
    this.panesSent.clear();
    this.treeAt.clear();
    this.renderErrors.clear();
    this.toastActions = [];
    this.sentLines = [];
    this.lines = [];
    this.abandonEvents("the plugin restarted before answering");
    this.opts.services?.gone(this);
    void this.opts.secrets?.load();
    const entry = resolve(this.dir, this.manifest.entry);
    const data =
      (this as any).dataOverride ?? join(this.opts.data, this.manifest.id);
    try {
      mkdirSync(data, { recursive: true });
    } catch (e) {
      throw new Error(
        `can't create its data folder ${data}: ${(e as Error).message}`,
      );
    }
    const proc = Bun.spawn([this.opts.bun, entry], {
      cwd: this.dir,
      detached: true,
      env: {
        ...runtimeEnv(
          { manifest: this.manifest as PackageManifest, packageRoot: this.dir },
          data,
        ),
        TOOLBELT_CONFIG_DIR:
          this.opts.configRoot ?? resolve(this.opts.data, ".."),
        TOOLBELT_LIFECYCLE_MODE: this.opts.mode ?? "active",
        // The command that reaches this ToolBelt's agent socket (`… mcp` is its MCP server), for
        // plugins that hand ToolBelt to an agent they start, like an in-app chat.
        ...(this.opts.agentCommand?.() ? { TOOLBELT_AGENT_COMMAND: JSON.stringify(this.opts.agentCommand()) } : {}),
        // Only the host's own setting: never inherited from ToolBelt's environment.
        ...sandboxEnv(this.opts.sandbox),
        ...Object.fromEntries(
          Object.entries(this.opts.env).filter(([k]) =>
            k.startsWith("TOOLBELT_TEST_"),
          ),
        ),
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    this.proc = proc;
    // Plugins that declare `preferences` have them before `start`, and hear each change.
    const preferences = declares(this.manifest, "preferences") ? (this.opts.preferences?.() ?? DEFAULT_PREFERENCES) : undefined;
    this.preferencesSent = preferences && JSON.stringify(preferences);
    this.send({
      type: "hello",
      protocol: PROTOCOL_VERSION,
      capabilities: [...CAPABILITIES],
      plugin: { id: this.manifest.id },
      host: this.opts.host,
      ...(preferences ? { preferences } : {}),
    });
    this.handshakeTimer = setTimeout(
      () => this.fail("Plugin handshake timed out"),
      LIMITS.handshakeMs,
    );
    this.changed();
    void this.read(proc.stdout as ReadableStream<Uint8Array>, proc).catch(
      (error) => {
        if (this.proc === proc) this.fail(String(error));
      },
    );
    void this.readErr(proc.stderr as ReadableStream<Uint8Array>, proc).catch(
      (error) => {
        if (this.proc === proc) this.fail(String(error));
      },
    );
    void proc.exited.then((code) => this.exited(proc, code));
  }

  /** The process is gone or going: its voice session ends for the device holding it. */
  private loseVoice() {
    this.standbySession = undefined;
    if (this.standby) {
      this.standby = undefined;
      this.listener.standby?.(this.manifest.id, null);
    }
    const v = this.voiceSession;
    if (!v) return;
    this.clearVoice();
    this.listener.voice?.(this.manifest.id, { type: "voice-end", session: v.session });
  }

  /** The session is over on the host's side: no more audio is awaited for it. */
  private clearVoice() {
    this.voiceSession = undefined;
    clearInterval(this.voiceTimer);
    this.voiceTimer = undefined;
    this.listener.conversing?.(this.manifest.id, false);
  }

  /**
   * Ends the session from the host: the plugin hears `voice-stop` with `reason`, and the device
   * holding it hears `voice-end` saying `why`.
   */
  private endVoice(reason: VoiceStopReason, why: string) {
    const v = this.voiceSession;
    if (!v) return;
    this.clearVoice();
    this.send({ type: "voice-stop", session: v.session, reason });
    this.listener.voice?.(this.manifest.id, { type: "voice-end", session: v.session, why });
  }

  /**
   * An unmuted session whose microphone audio stopped arriving ends (`VOICE_SILENT_MS`), and so
   * does one left muted (`VOICE_MUTED_MS`).
   */
  private checkVoiceHeard() {
    const v = this.voiceSession;
    if (!v) return;
    if (v.muted) {
      const muted = this.opts.voiceMutedMs ?? VOICE_MUTED_MS;
      if (Date.now() - this.voiceMutedAt < muted) return;
      const minutes = Math.round(muted / 60_000);
      this.log(`voice: muted on ${voiceDevice(v.actor)} for ${Math.round(muted / 1000)} s; ending the session`);
      this.endVoice("lost", `Talking ended: muted for ${minutes === 1 ? "a minute" : `${minutes} minutes`}`);
      return;
    }
    const limit = this.opts.voiceSilentMs ?? VOICE_SILENT_MS;
    if (Date.now() - this.voiceHeard < limit) return;
    this.log(`voice: no microphone audio from ${voiceDevice(v.actor)} for ${Math.round(limit / 1000)} s; ending the session`);
    this.endVoice("lost", `Talking ended: no sound came from the microphone for ${Math.round(limit / 1000)} seconds`);
  }

  stop() {
    this.loseVoice();
    this.stopping = true;
    this.opts.services?.gone(this);
    clearTimeout(this.handshakeTimer);
    this.send({ type: "shutdown" });
    clearTimeout(this.restartTimer);
    try {
      (this.proc?.stdin as import("bun").FileSink | undefined)?.end();
    } catch {}
    if (this.proc) void this.terminate(this.proc);
  }

  async restart() {
    await this.stopAndWait();
    this.restarts = 0;
    this.start();
    await this.waitReady();
  }

  /** `quiet`: not in the development diagnostics, which standby's stream of audio would fill. */
  send(msg: HostMessage, quiet = false) {
    const stdin = this.proc?.stdin as import("bun").FileSink | undefined;
    if (!stdin || this.state === "crashed") return;
    try {
      if (!quiet) this.opts.diagnostic?.(this.manifest.id, "host-message", redacted(msg));
      stdin.write(JSON.stringify(msg) + "\n");
      stdin.flush();
      this.sentCount = this.sentNow() + 1;
    } catch {}
  }

  /** The view an instance opens with: the person's saved view, or the agent instance's own. */
  private viewOf(surface: string, instance: string) {
    return instance === PERSON
      ? this.opts.views?.load(this.manifest.id, surface)
      : this.instanceViews.get(instanceKey(surface, instance));
  }

  /** Counts a viewer of an instance (the person's by default); an agent instance starts with `view`. */
  open(surface: string, instance: string = PERSON, view?: ViewState) {
    const key = instanceKey(surface, instance);
    const n = (this.viewers.get(key) ?? 0) + 1;
    this.viewers.set(key, n);
    if (n === 1 && instance !== PERSON) this.instanceViews.set(key, view ?? {});
    if (n === 1 && this.state === "running") {
      this.send({ type: "open", surface, instance, view: this.viewOf(surface, instance) });
      this.sendPanes(surface, instance);
    }
    return this.trees.get(key) ?? null;
  }

  /**
   * Sets the rows (table id → row ids) whose `lazyPane` drawers `source` wants of an instance
   * (`ui.lazy-panes`); null or no rows drops its ask. The plugin is told when the union changes.
   */
  setPanes(surface: string, instance: string, source: string, rows: Record<string, string[]> | null) {
    const key = instanceKey(surface, instance);
    let of = this.paneSources.get(key);
    const kept = rows ? boundedPanes(rows) : {};
    if (Object.keys(kept).length) {
      if (!of) this.paneSources.set(key, (of = new Map()));
      of.set(source, kept);
    } else if (of) {
      of.delete(source);
      if (!of.size) this.paneSources.delete(key);
    }
    this.sendPanes(surface, instance);
  }

  /** What the running process was last told is in view (JSON); undefined: nothing yet. */
  private inViewSent?: string;
  /**
   * Tells the running process which screen the person has open in the main window, when its
   * manifest declares `in-view` and it changed since the process was last told.
   */
  sendInView() {
    if (this.state !== "running" || (this.opts.mode ?? "active") !== "active" || !declares(this.manifest, "in-view")) return;
    const view = this.opts.inView?.() ?? null;
    const json = JSON.stringify(view);
    if (this.inViewSent === json) return;
    this.inViewSent = json;
    this.send({ type: "in-view", view });
  }

  /** The preferences the process was last told (JSON): in its hello, then in `preferences`. */
  private preferencesSent?: string;
  /**
   * Tells the process the person's language and region preferences, when its manifest declares
   * `preferences` and they changed since it was last told (its hello carried them).
   */
  sendPreferences() {
    if (!this.proc || this.stopping || !declares(this.manifest, "preferences")) return;
    const preferences = this.opts.preferences?.() ?? DEFAULT_PREFERENCES;
    const json = JSON.stringify(preferences);
    if (this.preferencesSent === json) return;
    this.preferencesSent = json;
    this.send({ type: "preferences", preferences });
  }

  /** Tells the running process an instance's pane union, when it changed since it was last told. */
  private sendPanes(surface: string, instance: string) {
    const key = instanceKey(surface, instance);
    if (this.state !== "running" || !this.viewers.get(key)) return;
    const union: Record<string, string[]> = {};
    for (const rows of this.paneSources.get(key)?.values() ?? [])
      for (const [table, ids] of Object.entries(rows)) union[table] = [...new Set([...(union[table] ?? []), ...ids])].slice(0, PANE_ROWS);
    // Compared without order: the same rows asked in another order change nothing.
    const json = JSON.stringify(Object.fromEntries(Object.entries(union).sort(([a], [b]) => a.localeCompare(b)).map(([t, ids]) => [t, [...ids].sort()])));
    if ((this.panesSent.get(key) ?? "{}") === json) return;
    this.panesSent.set(key, json);
    this.send({ type: "panes", surface, instance, rows: union });
  }

  close(surface: string, instance: string = PERSON) {
    const key = instanceKey(surface, instance);
    const n = Math.max(0, (this.viewers.get(key) ?? 0) - 1);
    this.viewers.set(key, n);
    if (n === 0) {
      this.send({ type: "close", surface, instance });
      // The plugin forgets a closed instance's panes; they're sent again when it opens.
      this.panesSent.delete(key);
      if (instance !== PERSON) {
        this.viewers.delete(key);
        this.instanceViews.delete(key);
        this.paneSources.delete(key);
        this.trees.delete(key);
        this.treeAt.delete(key);
        this.renderErrors.delete(key);
      }
    }
  }

  /** Sets an open instance's view (the plugin reports it back cleaned, and re-renders). */
  setView(surface: string, instance: string, view: ViewState) {
    if (this.state === "running") this.send({ type: "view", surface, instance, view });
  }

  private async read(
    stream: ReadableStream<Uint8Array>,
    proc: ReturnType<typeof Bun.spawn>,
  ) {
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of stream) {
      if (this.proc !== proc || this.stopping) return;
      if (Date.now() - this.inputWindow >= 1000) {
        this.inputWindow = Date.now();
        this.inputBytes = 0;
        this.renderCounts.clear();
      }
      this.inputBytes += chunk.length;
      if (this.inputBytes > LIMITS.messageBytesPerSecond) {
        this.fail("Protocol byte rate exceeded");
        return;
      }
      const { lines, rest } = splitLines(
        buf + decoder.decode(chunk, { stream: true }),
      );
      buf = rest;
      if (Buffer.byteLength(buf) > LIMITS.messageBytes) {
        this.fail("Unterminated protocol frame exceeds limit");
        return;
      }
      for (const line of lines) {
        // A message that failed or stopped the plugin ends the read: the lines after it, already
        // on their way (its `ready` after a refused declaration), aren't handled.
        if (this.proc !== proc || this.stopping) return;
        if (Buffer.byteLength(line) > LIMITS.messageBytes) {
          this.fail("Protocol frame exceeds limit");
          return;
        }
        let msg: PluginMessage;
        try {
          msg = JSON.parse(line);
        } catch {
          this.fail("Invalid protocol message: not JSON");
          return;
        }
        // Voice messages stream audio and have their own budget (`ui.voice`).
        const voice = typeof (msg as { type?: unknown } | null)?.type === "string" && (msg as { type: string }).type.startsWith("voice-");
        if (voice) {
          if (Date.now() - this.voiceWindow >= 1000) {
            this.voiceWindow = Date.now();
            this.voiceCount = 0;
          }
          if (++this.voiceCount > LIMITS.voiceMessagesPerSecond) {
            this.fail("Voice message rate exceeds limit");
            return;
          }
        } else {
          if (Date.now() - this.messageWindow >= 1000) {
            this.messageWindow = Date.now();
            this.messageCount = 0;
          }
          // What the plugin sends on its own is capped; what it sends in answer to the host isn't a
          // runaway (an agent's batch is dozens of events in a second, each answered by a result and renders).
          if (++this.messageCount > LIMITS.messagesPerSecond + (this.sentNow() + this.sentBefore) * LIMITS.messagesPerHostMessage) {
            this.fail("Protocol message rate exceeds limit");
            return;
          }
        }
        try {
          validateMessage(msg);
        } catch (error) {
          // A running plugin's invalid screen costs only that screen: the tree never reaches the
          // renderer, and the plugin and its other screens keep working.
          if (this.renderable(msg)) {
            this.rejectRender(msg.surface, protocolReason(error), typeof msg.instance === "string" ? msg.instance : PERSON);
            continue;
          }
          // One past the render rate failed the plugin for that.
          if (this.stopping) return;
          // A result too large (or otherwise wrong) costs only that event, a preview only itself.
          const result = msg as { type?: unknown; id?: unknown } | null;
          if (result && typeof result === "object" && result.type === "result" && typeof result.id === "string" && this.events.has(result.id)) {
            this.settle(result.id, { outcome: "error", error: `its result was refused (${protocolReason(error)})` });
            continue;
          }
          if (result && typeof result === "object" && result.type === "preview" && typeof result.id === "string" && this.previews.has(result.id)) {
            this.log(`preview refused: ${protocolReason(error)}`);
            this.previews.get(result.id)!({ failed: "its answer was refused" });
            continue;
          }
          if (result && typeof result === "object" && result.type === "tag-search" && typeof result.id === "string" && this.tagSearches.has(result.id)) {
            this.log(`tag search answer refused: ${protocolReason(error)}`);
            this.tagSearches.get(result.id)!(null);
            continue;
          }
          // A service call or answer that doesn't fit costs only that call.
          if (this.serviceRefused(msg, protocolReason(error))) continue;
          // Say what was wrong (which field, or which limit), so a plugin author can fix it.
          this.fail(`Invalid protocol message: ${protocolReason(error)}`);
          return;
        }
        this.opts.diagnostic?.(
          this.manifest.id,
          "plugin-message",
          msg.type === "secret" ? JSON.stringify(redacted(msg)) : msg.type === "voice-audio" ? JSON.stringify({ ...msg, pcm: `[${msg.pcm.length} characters]` }) : line.slice(0, 16000),
        );
        this.handle(msg);
      }
    }
  }

  private async readErr(
    stream: ReadableStream<Uint8Array>,
    proc: ReturnType<typeof Bun.spawn>,
  ) {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      if (this.proc !== proc || this.stopping) return;
      if (Date.now() - this.stderrWindow >= 1000) {
        this.stderrWindow = Date.now();
        this.stderrBytes = 0;
      }
      this.stderrBytes += chunk.length;
      if (this.stderrBytes > LIMITS.logs) {
        this.fail("Diagnostic log rate exceeded");
        return;
      }
      const text = decoder.decode(chunk, { stream: true });
      for (const line of text.split("\n").filter(Boolean)) {
        this.stderrTail.push(line.slice(0, 4096));
        if (this.stderrTail.length > 20) this.stderrTail.shift();
        this.log(line.slice(0, 4096));
      }
    }
  }

  private fail(error: string) {
    // The first failure is the reason the person and the log see. Once the plugin has failed or is
    // being stopped, what follows (a message already on its way, a stream error as it exits) is
    // logged, not put in its place.
    if (this.stopping) {
      this.log(`after it ${this.state === "crashed" ? "failed" : "was stopped"}, also: ${error}`);
      return;
    }
    this.loseVoice();
    this.abandonEvents("the plugin stopped before answering");
    this.opts.services?.gone(this);
    this.readyReject?.(new Error(error));
    this.readyReject = undefined;
    this.stop();
    this.state = "crashed";
    this.error = error;
    this.changed();
  }

  /** A render for a declared surface, sent while running, within the render rate. */
  private renderable(msg: unknown): msg is { type: "render"; surface: string; instance?: unknown } {
    const m = msg as { type?: unknown; surface?: unknown } | null;
    if (!m || typeof m !== "object" || m.type !== "render" || typeof m.surface !== "string" || this.state !== "running") return false;
    if (!this.declared(m.surface)) return false;
    if (!this.countRender(m.surface, (msg as { instance?: unknown }).instance)) {
      this.fail("Render rate exceeded");
      return false;
    }
    return true;
  }

  /** Counts a render of one instance; false past `LIMITS.rendersPerSecond` for that instance this second. */
  private countRender(surface: string, instance: unknown) {
    const key = instanceKey(surface, typeof instance === "string" ? instance : PERSON);
    const n = (this.renderCounts.get(key) ?? 0) + 1;
    this.renderCounts.set(key, n);
    return n <= LIMITS.rendersPerSecond;
  }

  private declared(surface: string) {
    return this.manifest.screens.some((s) => `screen:${s.id}` === surface) || (!!this.manifest.floating && surface === "floating");
  }

  /** Shows the host's error in place of an instance's invalid tree, and logs why. */
  private rejectRender(surface: string, reason: string, instance: string = PERSON, logged: string = reason) {
    if (this.state !== "running") return;
    const key = instanceKey(surface, instance);
    if (instance !== PERSON && !this.viewers.get(key)) return; // a closed agent instance
    this.log(`Rejected a render of ${surface}${instance === PERSON ? "" : ` (${instance})`}: ${logged}`);
    const previous = this.renderErrors.get(key);
    this.renderErrors.set(key, reason);
    const tree: Node = {
      type: "empty",
      icon: "triangle-alert",
      title: "This screen couldn't be shown",
      description: `${this.manifest.name} sent a screen ToolBelt can't display (${reason}). The rest of the plugin keeps working; it shows the screen again once it sends a valid one.`,
    };
    this.trees.set(key, tree);
    this.treeAt.set(key, Date.now());
    // The same error again needn't redraw.
    if (previous !== reason) this.listener.tree(this.manifest.id, surface, tree, instance);
  }

  private handle(msg: PluginMessage) {
    if (msg.type === "hello") {
      if (
        this.greeted ||
        msg.protocol !== PROTOCOL_VERSION ||
        ((this.manifest as PackageManifest).capabilities?.required ?? []).some(
          (c) => !msg.capabilities.includes(c),
        )
      ) {
        this.fail("Plugin handshake mismatch");
        return;
      }
      this.greeted = true;
      this.sdk = typeof msg.sdk === "string" ? msg.sdk.slice(0, 64) : undefined;
      this.pluginCapabilities = new Set(msg.capabilities);
      this.declare(msg.declarations);
      return;
    }
    // Declarations from `start` arrive before ready; renders need them at once.
    if (msg.type === "declarations" && this.greeted) {
      this.declare(msg.declarations);
      return;
    }
    // Vocabularies too: the renders that follow are checked against them.
    if (msg.type === "vocabularies" && this.greeted) {
      const names = this.declaredAll.vocabularies ?? {};
      const undeclaredName = Object.keys(msg.vocabularies).find((name) => !Object.hasOwn(names, name));
      if (undeclaredName !== undefined) this.log(`vocabulary ${JSON.stringify(undeclaredName.slice(0, 64))} ignored: it isn't declared in vocabularies`);
      this.vocabularies = Object.fromEntries(Object.entries(msg.vocabularies).filter(([name]) => Object.hasOwn(names, name)));
      return;
    }
    if (msg.type === "ready") {
      if (!this.greeted || this.state !== "starting") {
        this.fail("Unexpected ready message");
        return;
      }
      clearTimeout(this.handshakeTimer);
      this.state = "running";
      const queued = this.startupMessages;
      this.startupMessages = [];
      for (const message of queued) {
        this.handle(message);
        // A queued message that failed the plugin ends its start: it isn't ready, and doesn't start.
        if (this.stopping) return;
      }
      this.readyResolve?.();
      this.readyResolve = undefined;
      if ((this.opts.mode ?? "active") === "active") this.listener.started?.(this.manifest.id);
      for (const [key, n] of this.viewers)
        if (n > 0) {
          const { surface, instance } = splitKey(key);
          this.send({ type: "open", surface, instance, view: this.viewOf(surface, instance) });
          this.sendPanes(surface, instance);
        }
      // A new process hasn't been told anything yet.
      this.inViewSent = undefined;
      this.sendInView();
      this.changed();
      return;
    }
    if (msg.type === "prepared") {
      const pending = this.prepared.get(msg.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.prepared.delete(msg.requestId);
        if (msg.ready) pending.resolve();
        else pending.reject(new Error(msg.reason ?? "Plugin busy"));
      }
      return;
    }
    // Secrets can be read while starting (a plugin's start() may need one).
    if (msg.type === "secret") {
      if (!this.greeted) {
        this.fail("Message before hello");
        return;
      }
      this.secretRequest(msg);
      return;
    }
    // Service calls can be made while starting too (a plugin's start() may need one).
    if (msg.type === "service-call" || msg.type === "service-result") {
      if (!this.greeted) {
        this.fail("Message before hello");
        return;
      }
      if (!declares(this.manifest, "services")) {
        this.fail("Service message without the services capability");
        return;
      }
      const services = this.opts.services;
      if (msg.type === "service-result") services?.result(this, msg);
      else if (services) services.call(this, msg);
      else
        this.send({
          type: "service-result",
          id: msg.id,
          ok: false,
          error: { code: "unavailable", message: "Services aren't available while ToolBelt checks an update" },
        });
      return;
    }
    if (msg.type === "voice-standby" || msg.type === "voice-call") {
      if (!declares(this.manifest, "ui.voice-standby") || !declares(this.manifest, "ui.voice")) {
        this.fail("Voice standby message without the ui.voice and ui.voice-standby capabilities");
        return;
      }
      // Asked for in the plugin's start(): kept until it's ready.
      if (this.state === "starting" && this.greeted && this.startupMessages.length < 32) this.startupMessages.push(msg);
      if (this.state !== "running" || this.opts.mode === "probe") return;
      if (msg.type === "voice-call") {
        // Late, or a conversation is on already: there's nothing to open.
        if (!this.standby || this.standbySession !== msg.session || this.voiceSession) return;
        this.calledAt = Date.now();
        this.log("voice: called from standby");
        this.listener.called?.(this.manifest.id, this.standby.surface, this.standby.composer);
        return;
      }
      if (!msg.on) this.endStandby("person");
      this.standby = msg.on ? { surface: msg.surface, composer: msg.composer, label: msg.label } : undefined;
      this.listener.standby?.(this.manifest.id, this.standby ?? null);
      return;
    }
    if (msg.type === "voice-audio" || msg.type === "voice-duck" || msg.type === "voice-flush" || msg.type === "voice-end") {
      if (!declares(this.manifest, "ui.voice")) {
        this.fail("Voice message without the ui.voice capability");
        return;
      }
      // A session that already ended (the person tapped End as the plugin answered) drops it.
      if (this.state !== "running" || this.voiceSession?.session !== msg.session) return;
      if (msg.type === "voice-end") {
        this.clearVoice();
        this.listener.voice?.(this.manifest.id, { type: "voice-end", session: msg.session });
      } else this.listener.voice?.(this.manifest.id, msg);
      return;
    }
    if (this.state !== "running") {
      if (
        this.greeted &&
        msg.type !== "render" &&
        this.startupMessages.length < 32
      ) {
        this.startupMessages.push(msg);
        return;
      }
      this.fail("Message before ready");
      return;
    }
    switch (msg.type) {
      case "render":
        if (!this.countRender(msg.surface, msg.instance)) {
          this.fail("Render rate exceeded");
          return;
        }
        if (!this.declared(msg.surface)) {
          this.fail("Undeclared surface");
          return;
        }
        // A render for an instance that has closed (or never opened) is late, not wrong.
        if (msg.instance !== PERSON && !this.viewers.get(instanceKey(msg.surface, msg.instance))) return;
        let secretFields = false;
        try {
          const check = (value: unknown): void => {
            if (!value || typeof value !== "object") return;
            const field = value as { type?: unknown; secret?: unknown; secretPrefix?: unknown };
            if ((field.type === "text" && field.secret !== undefined) || (field.type === "environment" && field.secretPrefix !== undefined)) secretFields = true;
            for (const [key, child] of Object.entries(value)) {
              if (
                key === "icon" &&
                typeof child === "string" &&
                child.startsWith("asset:")
              ) {
                const prefix = `asset:${this.manifest.id}@${this.manifest.version}/`;
                if (
                  !child.startsWith(prefix) ||
                  !(this.manifest as PackageManifest).assets?.[
                    child.slice(prefix.length)
                  ]
                )
                  throw new Error(
                    "Undeclared or cross-package asset reference",
                  );
              }
              if (child && typeof child === "object") check(child);
            }
          };
          check(msg.tree);
          if (secretFields && !this.opts.secrets)
            throw new Error("Secret fields need the secrets capability in toolbelt.json");
          // Every action and form id must be declared: the host knows what each one does.
          const missing = undeclared(msg.tree, { actions: this.declaredActions, forms: this.declaredForms, view: this.declaredViews[msg.surface] });
          if (missing) throw new Error(missing);
          // Declared mode: what is rendered is what was declared, so the map agents act from is true.
          const mismatch = renderProblem(msg.tree, msg.surface, this.declaredAll, this.vocabularies);
          if (mismatch) {
            // The screen shows the start of the reason; the log has all of it (a rule and a row's facts run long).
            const reason = `doesn't match the declaration: ${mismatch}`;
            this.rejectRender(msg.surface, protocolReason(new Error(reason)), msg.instance, reason.slice(0, 1000));
            return;
          }
        } catch (error) {
          this.rejectRender(msg.surface, protocolReason(error), msg.instance);
          return;
        }
        {
          const secrets = this.opts.secrets;
          const annotated = secrets && secretFields ? annotateSecrets(msg.tree, (name) => secrets.stored(name)) : msg.tree;
          // `history` nodes are filled with their rows' records before the tree goes anywhere.
          const tree = fillHistory(annotated, this.rowRecords);
          const key = instanceKey(msg.surface, msg.instance);
          this.renderErrors.delete(key);
          this.trees.set(key, tree);
          this.treeAt.set(key, Date.now());
          this.listener.tree(this.manifest.id, msg.surface, tree, msg.instance);
        }
        break;
      case "view":
        if (!this.declared(msg.surface)) {
          this.fail("Undeclared surface");
          return;
        }
        if (msg.refused !== undefined) {
          this.log(`refused a view of ${msg.surface}${msg.instance === PERSON ? "" : ` (${msg.instance})`}: ${msg.refused.slice(0, 200)}`);
          this.listener.viewRefused?.(this.manifest.id, msg.surface, msg.instance, msg.refused.slice(0, 1000), msg.view);
        }
        if (msg.instance === PERSON) {
          this.opts.views?.save(this.manifest.id, msg.surface, msg.view);
          this.listener.view?.(this.manifest.id, msg.surface, msg.view);
        } else if (this.viewers.get(instanceKey(msg.surface, msg.instance)))
          this.instanceViews.set(instanceKey(msg.surface, msg.instance), msg.view);
        break;
      case "result":
        if (!this.events.get(msg.id) || this.events.get(msg.id)!.settled) {
          this.log(`result for an unknown or settled event ignored`);
          break;
        }
        this.settle(msg.id, {
          // Not handled (`error` may say why, such as a refused view change); handled with an error: it failed.
          outcome: !msg.handled ? "not-handled" : msg.error !== undefined ? "error" : "ok",
          ...(msg.error !== undefined ? { error: msg.error.slice(0, 1000) } : {}),
          ...(msg.data !== undefined ? { data: msg.data } : {}),
          ...(!msg.handled && msg.conflict && typeof msg.conflict === "object" ? { conflict: Object.hasOwn(msg.conflict, "value") ? { value: msg.conflict.value } : {} } : {}),
          ...(msg.handled && msg.error === undefined && msg.unchanged === true ? { unchanged: true as const } : {}),
          ...(msg.handled && msg.records !== undefined ? { records: this.keptRecords(msg.id, msg.records) } : {}),
        });
        break;
      case "preview": {
        const answer = this.previews.get(msg.id);
        if (!answer) {
          this.log("preview answer for an unknown or finished request ignored");
          break;
        }
        answer({ ...(msg.text !== undefined ? { text: msg.text } : {}), ...(msg.summary !== undefined ? { summary: msg.summary } : {}), ...(msg.marks !== undefined ? { marks: msg.marks } : {}), ...(msg.unavailable !== undefined ? { unavailable: msg.unavailable } : {}) });
        break;
      }
      case "tag-search": {
        const answer = this.tagSearches.get(msg.id);
        if (answer) answer(msg);
        else this.log("tag search answer for an unknown or finished request ignored");
        break;
      }
      case "badge":
        this.badge = msg.value;
        this.changed();
        break;
      case "lines": {
        const { lines, problems } = checkLines(msg.lines);
        for (const problem of problems) this.log(`lines: ${problem}`);
        this.sentLines = lines;
        this.showLines(true);
        break;
      }
      case "toast": {
        let action = msg.action;
        // A toast button runs an action like any other: its id must be declared.
        if (action && !Object.hasOwn(this.declaredActions, action.id)) {
          this.log(`toast shown without its button: action ${JSON.stringify(action.id.slice(0, 64))} isn't declared in actions`);
          action = undefined;
        }
        if (action)
          this.toastActions = [...this.toastActions, { id: action.id, payload: JSON.stringify(action.payload ?? null), at: Date.now() }].slice(-TOAST_ACTIONS);
        this.listener.toast(this.manifest.id, msg.text, msg.tone, action, this.tagOf(msg.event));
        break;
      }
      case "clipboard":
        this.listener.clipboard?.(this.manifest.id, msg.text, this.tagOf(msg.event));
        break;
      case "navigate": {
        // Navigation goes back to the view that sent the event the plugin was handling.
        const event = msg.event !== undefined ? this.events.get(msg.event) : undefined;
        // `plugin`: another plugin's screen (`navigate.plugins`), which must be installed, on and declare it.
        const target = msg.plugin ?? this.manifest.id;
        const elsewhere = target !== this.manifest.id;
        if (elsewhere && !this.opts.screenOf?.(target, msg.screen))
          this.log(`navigate ignored: no plugin ${JSON.stringify(target.slice(0, 64))} with screen ${JSON.stringify(msg.screen.slice(0, 64))}`);
        else if (!elsewhere && !this.manifest.screens.some((s) => s.id === msg.screen))
          this.log(`navigate ignored: undeclared screen ${JSON.stringify(msg.screen.slice(0, 64))}`);
        else if (!event || Date.now() - event.sentAt > NAVIGATE_GRACE_MS)
          this.log("navigate ignored: not in response to a recent event");
        else if (event.navigated) this.log("navigate ignored: the event already navigated");
        else {
          event.navigated = true; // one navigation per event
          this.listener.navigate?.(target, msg.screen, msg.select, { id: msg.event!, actor: event.actor });
        }
        break;
      }
      case "service-notify":
        // A provider's data changed (`services.changes`); a probe has no consumers to tell.
        if (this.opts.services) this.opts.services.notify(this, msg);
        else this.log("service change ignored: services aren't available while ToolBelt checks an update");
        break;
      case "moveOn": {
        // Like navigation, it goes back to the view that sent the event being handled.
        const event = msg.event !== undefined ? this.events.get(msg.event) : undefined;
        if (!event || Date.now() - event.sentAt > NAVIGATE_GRACE_MS) this.log("moveOn ignored: not in response to a recent event");
        else this.listener.moveOn?.(this.manifest.id, msg.row, { id: msg.event!, actor: event.actor });
        break;
      }
    }
  }

  /**
   * A result's records as the host keeps them: checked (`checkRecords`; those that don't fit are
   * dropped and logged), without records for a secret field (one the event's tree has with that
   * label or id, or any record of a secret field's event).
   */
  private keptRecords(id: string, raw: unknown): RecordChange[] {
    const { records, problems } = checkRecords(raw);
    for (const problem of problems.slice(0, 5)) this.log(`record dropped: ${problem}`);
    const event = this.events.get(id);
    if (event?.secret && records.length) {
      this.log("records refused: they're for a secret field");
      return [];
    }
    const secrets = secretNames(event?.tree);
    const kept = records.filter((r) => r.field === undefined || !secrets.has(r.field));
    if (kept.length < records.length) this.log(`${records.length - kept.length} record(s) refused: they name a secret field`);
    return kept;
  }

  /** Takes the plugin's declarations, keeping views only for surfaces the manifest has. */
  private declare(d: Declarations) {
    // Declared mode: a declaration that doesn't hold together can't be the source of a map.
    const problem = isDeclared(d) ? declarationProblem(d, this.manifest.screens.map((s) => s.id)) : null;
    if (problem) {
      this.fail(`Invalid declaration: ${problem}`);
      return;
    }
    this.declaredAll = d;
    this.declaredViews = Object.fromEntries(Object.entries(d.views).filter(([surface]) => this.declared(surface)));
    this.declaredActions = d.actions;
    this.declaredForms = d.forms;
    this.declaredHistory = d.history;
    this.showLines(false);
  }

  /** The lines people see (`offeredLines`), from the ones the plugin sent; `explain` logs what was dropped (once, when they arrive). */
  private showLines(explain: boolean) {
    const { lines, problems } = offeredLines(this.sentLines, this.declaredActions, this.manifest.screens.map((s) => s.id));
    if (explain) for (const problem of problems) this.log(problem);
    if (JSON.stringify(lines) === JSON.stringify(this.lines)) return;
    this.lines = lines;
    this.changed();
  }

  /**
   * Runs `work` while this plugin's events wait: events sent meanwhile are recorded (their result
   * wait starts) and reach the plugin, in order, when it ends. The history clones the data folder
   * this way, so no event is handled mid-clone.
   */
  async holdEvents<T>(work: () => Promise<T>): Promise<T> {
    this.holds++;
    try {
      return await work();
    } finally {
      if (--this.holds === 0) for (const send of this.heldSends.splice(0)) send();
    }
  }

  /** The event a plugin message is tagged with, while the host still knows it. */
  private tagOf(id: string | undefined): EventTag | undefined {
    const event = id !== undefined ? this.events.get(id) : undefined;
    return event ? { id: id!, actor: event.actor } : undefined;
  }

  /**
   * Sends an event and waits (`LIMITS.resultMs`) for its result. `change`: what it may change
   * (`changeOf`). `tree`: the tree it was checked against; a field event of a `write` form (or
   * one `record` asks for: a revert's) gets its `FieldChange` from it. `done`: called once it settles.
   */
  private sendEvent(id: string, surface: string, instance: string, name: string, payload: unknown, actor: Actor, change?: Omit<EventChange, "at">, opts: { tree?: Node; record?: boolean; done?: (e: EventSettled) => void; expect?: FieldExpect } = {}) {
    const sentAt = Date.now();
    const field = name === "field" && (change || opts.record) && opts.tree ? fieldChangeOf(opts.tree, payload) : undefined;
    const p = name === "field" && !!payload && typeof payload === "object" ? (payload as { form?: unknown; field?: unknown; rowId?: unknown; secret?: unknown }) : null;
    const secret = !!p && (p.secret !== undefined || (!!opts.tree && !!findSecretField(opts.tree, String(p.form), String(p.field), typeof p.rowId === "string" ? p.rowId : undefined)));
    const record: SentEvent = {
      surface,
      name,
      actor,
      sentAt,
      ...(change ? { change: { ...change, at: sentAt } } : {}),
      ...(opts.tree ? { tree: opts.tree } : {}),
      ...(field ? { field } : {}),
      ...(secret ? { secret } : {}),
      ...(opts.done ? { done: opts.done } : {}),
      settled: false,
      navigated: false,
    };
    record.timer = setTimeout(() => this.settle(id, { outcome: "no-answer", error: NO_ANSWER }), LIMITS.resultMs);
    this.events.set(id, record);
    const message: HostMessage = {
      type: "event",
      id,
      surface,
      instance,
      name,
      payload,
      origin: actor.kind,
      ...(actor.kind === "agent" ? { agent: actor.client } : {}),
      ...(opts.expect ? { expect: opts.expect } : {}),
    };
    // A held event goes once the hold ends, unless it settled meanwhile (the process restarted).
    if (this.holds > 0) this.heldSends.push(() => record.settled || this.send(message));
    else this.send(message);
    // Forget settled events past the grace window, and the oldest beyond a bound.
    const now = Date.now();
    for (const [key, e] of this.events)
      if (e.settled && (now - e.sentAt > NAVIGATE_GRACE_MS || this.events.size > RECENT_EVENTS)) this.events.delete(key);
  }

  /** Records an event's outcome once, and tells the listeners. */
  private settle(id: string, outcome: Pick<EventSettled, "outcome" | "error" | "data" | "records" | "conflict" | "unchanged">) {
    const event = this.events.get(id);
    if (!event || event.settled) return;
    event.settled = true;
    clearTimeout(event.timer);
    if (outcome.outcome === "error" || outcome.outcome === "no-answer")
      this.log(`event ${JSON.stringify(event.name.slice(0, 64))} on ${event.surface}: ${outcome.outcome}${outcome.error ? ` (${outcome.error.slice(0, 200)})` : ""}`);
    const { records, ...rest } = outcome;
    // Nothing changed: no change to journal, no records, no field to record.
    const same = outcome.unchanged === true;
    const declared = Object.hasOwn(this.declaredActions, event.name) ? this.declaredActions[event.name] : undefined;
    const settled: EventSettled = {
      id,
      plugin: this.manifest.id,
      surface: event.surface,
      name: event.name,
      actor: event.actor,
      ...rest,
      ...(event.change && !same ? { change: event.change } : {}),
      ...(records?.length && !same ? { records } : {}),
      ...(isRevertible(declared) && !same ? { revertible: true } : {}),
      ...(event.field && !same ? { field: event.field } : {}),
    };
    // A revert's waiter first: it reads the outcome before listeners see an event that changed nothing they journal.
    try {
      event.done?.(settled);
    } catch {}
    this.listener.settled?.(settled);
  }

  /** Events this process will never answer (it stopped or restarted): no answer. */
  private abandonEvents(reason: string) {
    for (const [id, e] of this.events) if (!e.settled) this.settle(id, { outcome: "no-answer", error: reason });
    this.events.clear();
    for (const answer of [...this.previews.values()]) answer({ failed: reason });
    for (const answer of [...this.tagSearches.values()]) answer(null);
  }

  /** Answers a plugin's `secret` request; values never reach the logs. */
  private pendingSecrets = 0;
  private secretRequest(msg: Extract<PluginMessage, { type: "secret" }>) {
    const reply = (answer: Omit<Extract<HostMessage, { type: "secret" }>, "type" | "requestId">) =>
      this.send({ type: "secret", requestId: msg.requestId, ...answer });
    const secrets = this.opts.secrets;
    if (!secrets) return reply({ ok: false, error: "Declare the secrets capability in toolbelt.json to keep secrets" });
    if ((msg.op === "set" || msg.op === "delete") && (this.opts.mode ?? "active") === "probe")
      return reply({ ok: false, error: "Secrets can't change while ToolBelt checks an update (probe mode)" });
    if (this.pendingSecrets >= LIMITS.secretRequests) return reply({ ok: false, error: "Too many secret requests at once" });
    const proc = this.proc;
    this.pendingSecrets++;
    void (async () => {
      try {
        if (msg.op === "get") return { ok: true, value: await secrets.get(msg.name) };
        if (msg.op === "has") return { ok: true, exists: await secrets.has(msg.name) };
        if (msg.op === "set") await secrets.set(msg.name, msg.value!);
        else await secrets.delete(msg.name);
        return { ok: true };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.log(`secrets: ${msg.op} ${msg.name} failed: ${reason}`);
        return { ok: false, error: reason };
      }
    })().then((answer) => {
      this.pendingSecrets--;
      // A restarted process has its own requests.
      if (this.proc === proc) reply(answer);
    });
  }

  /** Running in active mode, with an SDK that speaks `services` (`ServiceEndpoint`). */
  servesServices() {
    return this.state === "running" && (this.opts.mode ?? "active") === "active" && this.pluginCapabilities.has("services") && declares(this.manifest, "services");
  }

  /**
   * Sends a service message (`ServiceEndpoint`). Calls and deletions wait while events are held, as
   * events do, so a provider changes nothing mid-snapshot; `live` says whether one still stands.
   */
  deliver(message: HostMessage, live: () => boolean) {
    if (this.holds > 0 && (message.type === "service-call" || message.type === "service-forget")) this.heldSends.push(() => live() && this.send(message));
    else this.send(message);
  }

  /** Logs a line in the plugin's log (`ServiceEndpoint`). */
  note(line: string) {
    this.log(line);
  }

  /** Declares `services.changes` and its SDK speaks it (`ServiceEndpoint`). */
  speaksChanges() {
    return declares(this.manifest, SERVICE_CHANGES) && this.pluginCapabilities.has(SERVICE_CHANGES);
  }

  /**
   * A service message that didn't validate: true when it was contained to its call (the caller is
   * answered, or the call it answers fails), false when it can't be and the plugin fails.
   */
  private serviceRefused(msg: unknown, reason: string) {
    const m = msg as { type?: unknown; id?: unknown; params?: unknown; data?: unknown; service?: unknown; method?: unknown } | null;
    if (!m || typeof m !== "object" || !this.greeted || !declares(this.manifest, "services")) return false;
    // A change signal that doesn't fit is only dropped: no one waits for it.
    if (m.type === "service-notify") {
      this.log(`service change refused: ${reason}`);
      return true;
    }
    if (typeof m.id !== "string" || !/^[A-Za-z0-9_.:-]{1,64}$/.test(m.id)) return false;
    if (m.type === "service-call") {
      const tooLarge = serviceDataProblem(m.params) !== null;
      this.log(`service call refused: ${reason}`);
      this.send({ type: "service-result", id: m.id, ok: false, error: { code: tooLarge ? "too-large" : "invalid", message: `ToolBelt refused the call: ${reason}` } });
      return true;
    }
    if (m.type === "service-result") {
      const tooLarge = serviceDataProblem(m.data) !== null;
      this.opts.services?.refused(this, m.id, tooLarge ? "too-large" : "failed", reason);
      return true;
    }
    return false;
  }

  /** Rows' records as `history` nodes show them, read once per row until records change. */
  private recordPages = new Map<string, ReturnType<RowRecords>>();
  private readonly rowRecords: RowRecords = (row) => {
    let page = this.recordPages.get(row);
    if (!page) {
      page = this.opts.records?.(row) ?? { records: [], more: false };
      this.recordPages.set(row, page);
    }
    return page;
  };

  /** The plugin's records changed (kept, pruned or deleted): refills and redraws trees with `history` nodes. */
  recordsChanged() {
    this.recordPages.clear();
    for (const [key, tree] of this.trees) {
      if (this.renderErrors.has(key) || !hasHistory(tree)) continue;
      const next = fillHistory(tree, this.rowRecords);
      this.trees.set(key, next);
      const { surface, instance } = splitKey(key);
      this.listener.tree(this.manifest.id, surface, next, instance);
    }
  }

  /** Redraws trees whose secret fields' saved state changed. */
  private secretsChanged() {
    const secrets = this.opts.secrets;
    if (!secrets) return;
    for (const [key, tree] of this.trees) {
      if (this.renderErrors.has(key)) continue;
      const annotated = annotateSecrets(tree, (name) => secrets.stored(name));
      if (annotated === tree) continue;
      // A copy of a filled tree is filled again, so it stays one (`hasHistory`).
      const next = hasHistory(tree) ? fillHistory(annotated, this.rowRecords) : annotated;
      this.trees.set(key, next);
      const { surface, instance } = splitKey(key);
      this.listener.tree(this.manifest.id, surface, next, instance);
    }
  }

  /** Toast action buttons this process offered recently (surface "toast" events answer them). */
  private toastActions: { id: string; payload: string; at: number }[] = [];

  /**
   * Whether a person's event matches what their screen offers: the rows it acts on, or why not.
   * Events are checked against the person instance's current tree (`checkEvent`,
   * src/shared/actions.ts), which is never older than what their screens show; a surface with no
   * tree offers nothing. Toast buttons are checked against the toasts this process sent, and
   * lines' buttons (surface "lines") against the lines it has now.
   */
  private check(surface: string, name: string, payload: unknown): { refused: string } | { rows: string[] } {
    if (surface === "toast") {
      const sent = JSON.stringify(payload ?? null);
      const now = Date.now();
      return this.toastActions.some((t) => t.id === name && t.payload === sent && now - t.at <= TOAST_ACTION_MS) ? { rows: [] } : { refused: "no recent toast offers it" };
    }
    if (surface === "lines") {
      // A line's button: the line must still be there and offer it; its payload is the line's id alone.
      const p = payload as { rowId?: unknown } | null;
      const line = p && typeof p === "object" && Object.keys(p).length === 1 && typeof p.rowId === "string" && this.state === "running" ? this.lines.find((l) => l.id === p.rowId) : undefined;
      return line?.actions?.some((a) => a.id === name) ? { rows: [line.id] } : { refused: "no line offers it" };
    }
    if (!this.declared(surface)) return { refused: "the surface isn't declared" };
    const tree = this.trees.get(instanceKey(surface));
    if (!tree) return { refused: "nothing is shown there yet" };
    const resolved = checkEvent(tree, name, payload, this.declaredViews[surface]);
    return isRefused(resolved) ? resolved : { rows: resolved.rows.map((r) => r.id) };
  }

  /**
   * What an event may change, from the declarations as they are now: `write`, `external` and
   * `destructive` actions, fields of `write` forms, and `reorder` (a row moved, often into another
   * section: a write, though it has no declaration). Undefined for everything else (view events,
   * `select`, `view` actions and forms, page controls the SDK keeps in the view), which changes no
   * data. Built-in event names can't be declared as actions.
   */
  private changeOf(name: string, payload: unknown, rows: string[]): Omit<EventChange, "at"> | undefined {
    const capped = rows.slice(0, CHANGE_ROWS);
    if (name === "reorder" || name === "sidebar-reorder") return { name, effect: "write", rows: capped };
    if (name === "field") {
      const p = payload as { form?: unknown; field?: unknown } | null;
      if (!p || typeof p.form !== "string" || typeof p.field !== "string" || !Object.hasOwn(this.declaredForms, p.form)) return undefined;
      return this.declaredForms[p.form].effect === "write" ? { name: `${p.form}.${p.field}`, effect: "write", rows: capped } : undefined;
    }
    const effect = Object.hasOwn(this.declaredActions, name) ? this.declaredActions[name].effect : "view";
    return effect === "view" ? undefined : { name, effect, rows: capped };
  }

  /** Person's events waiting behind a Keychain write, so they reach the plugin in order. */
  private eventChain: Promise<void> | null = null;
  /**
   * A person's event, delivered only when their screen offers it. A refused one is dropped and
   * logged, and the person is told (quietly) unless it was a selection or a dialog closing,
   * which they didn't ask to happen. A secret field's value goes to the Keychain; the plugin
   * hears only the outcome. Returns the event's id, or null when it was refused.
   */
  /**
   * The person tapped a composer's microphone (`ui.voice`): opens a voice session when the plugin
   * declares the capability, is running, and the person's tree shows that composer with `voice`.
   * A session already on moves here: the person talks from one place at a time, so the device
   * that held it hears `voice-end` and the plugin `voice-stop` (`person`) before the new start.
   */
  voiceStart(surface: string, composer: string, actor: PersonActor): { session: string } | { refused: string } {
    if (!declares(this.manifest, "ui.voice")) return { refused: `${this.manifest.name} doesn't take voice` };
    if (this.state !== "running") return { refused: `${this.manifest.name} isn't running` };
    if (!voiceComposer(this.trees.get(instanceKey(surface, PERSON)), composer)) return { refused: "that composer doesn't take voice" };
    if (this.voiceSession) {
      this.log(`voice: the session moves from ${voiceDevice(this.voiceSession.actor)} to ${voiceDevice(actor)}`);
      this.endVoice("person", `Talking moved to ${voiceDevice(actor)}`);
    }
    const session = `v${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    this.voiceSession = { session, surface, instance: PERSON, composer, actor };
    this.voiceHeard = Date.now();
    const limit = this.opts.voiceSilentMs ?? VOICE_SILENT_MS;
    const muted = this.opts.voiceMutedMs ?? VOICE_MUTED_MS;
    this.voiceTimer = setInterval(() => this.checkVoiceHeard(), Math.max(10, Math.min(5000, limit / 4, muted / 4)));
    (this.voiceTimer as { unref?: () => void }).unref?.();
    this.send({ type: "voice-start", session, surface, instance: PERSON, composer, rate: VOICE_RATE, via: actor.via, ...(actor.device ? { device: actor.device } : {}), ...((actor.via === "remote" ? voiceDevice(actor) : undefined) === this.standbyDevice && Date.now() - this.calledAt < CALL_MS ? { called: true as const } : {}) });
    this.calledAt = 0;
    return { session };
  }

  /** Whether ToolBelt listens for this plugin now (`voice-standby-state`). */
  standbyState(state: VoiceStandbyState, until?: number) {
    if (this.state !== "running") return;
    // While a conversation starts, standby goes on until that conversation's own audio is here.
    if (state !== "listening") this.endStandby(state === "talking" ? "person" : "lost");
    this.send({ type: "voice-standby-state", state, ...(until !== undefined ? { until } : {}) });
  }

  /** Audio from the standby microphone, or from the paired device listening; the first of it opens the plugin's standby session. */
  standbyAudio(pcm: string, device?: string) {
    if (this.state !== "running" || !this.standby) return;
    // Another microphone: what a detector learnt from the last one doesn't carry over.
    if (this.standbyDevice !== device) this.endStandby("lost");
    if (!this.standbySession) {
      this.standbyDevice = device;
      this.standbySession = `v${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
      this.send({ type: "voice-start", session: this.standbySession, surface: this.standby.surface, instance: PERSON, composer: this.standby.composer, rate: VOICE_RATE, ...(device !== undefined ? { via: "remote", device } : { via: "window" }), standby: true });
    }
    this.send({ type: "voice-audio", session: this.standbySession, pcm }, true);
  }

  private endStandby(reason: VoiceStopReason) {
    if (!this.standbySession) return;
    this.send({ type: "voice-stop", session: this.standbySession, reason });
    this.standbySession = undefined;
  }

  /** Microphone audio for the session on (dropped for any other). */
  voiceAudio(session: string, pcm: string) {
    if (this.voiceSession?.session !== session) return;
    validateVoicePcm(pcm);
    this.voiceHeard = Date.now();
    if (!this.voiceSession.heard) {
      this.voiceSession.heard = true;
      this.endStandby("person");
      this.listener.conversing?.(this.manifest.id, true);
    }
    this.send({ type: "voice-audio", session, pcm });
  }

  voicePlayed(session: string, clip: string, outcome: "played" | "stopped", startedAt: number | undefined, endedAt: number) {
    if (this.voiceSession?.session !== session || typeof clip !== "string" || clip.length > 64) return;
    this.send({ type: "voice-played", session, clip, outcome, ...(startedAt !== undefined ? { startedAt } : {}), endedAt });
  }

  /** The person muted the session's microphone, or unmuted it. */
  voiceMute(session: string, on: boolean) {
    const v = this.voiceSession;
    if (v?.session !== session) return;
    if (on && !v.muted) this.voiceMutedAt = Date.now();
    v.muted = on;
    // Unmuted, the microphone gets the whole quiet spell again before it counts as gone.
    if (!on) this.voiceHeard = Date.now();
    this.send({ type: "voice-mute", session, on });
  }

  /** The session ends on the host's side: the person ended it, or its device went away. */
  voiceStop(session: string, reason: VoiceStopReason) {
    if (this.voiceSession?.session !== session) return;
    this.clearVoice();
    this.send({ type: "voice-stop", session, reason });
  }

  personEvent(surface: string, name: string, payload: unknown, actor: PersonActor = WINDOW): string | null {
    const checked = this.check(surface, name, payload);
    if ("refused" in checked) {
      const refused = checked.refused;
      const marked = name === "field" && !!payload && typeof payload === "object" && (payload as { secret?: unknown }).secret !== undefined;
      this.log(`refused ${JSON.stringify(name.slice(0, 64))} on ${surface}: ${refused}`);
      if (marked) this.secretProblem("That field changed before ToolBelt could save it. Type it again.");
      else if (name !== "select" && name !== "dialog-close") this.listener.toast(this.manifest.id, STALE_EVENT);
      return null;
    }
    const id = crypto.randomUUID();
    const secret = name === "field" ? this.secretField(surface, payload) : null;
    const change = this.changeOf(name, payload, checked.rows);
    const tree = this.trees.get(instanceKey(surface));
    const deliver = (out: unknown) => this.sendEvent(id, surface, PERSON, name, out, actor, change, tree ? { tree } : {});
    if (!secret && !this.eventChain) {
      deliver(payload);
      return id;
    }
    const chain: Promise<void> = (this.eventChain ?? Promise.resolve())
      .then(async () => {
        const out = secret ? await secret() : payload;
        if (out === undefined) return;
        deliver(out);
      })
      .catch((error) => this.log(`event failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        if (this.eventChain === chain) this.eventChain = null;
      });
    this.eventChain = chain;
    return id;
  }

  /**
   * An agent's event on one of its own instances of a screen (never the person's), delivered only
   * when that instance's current tree offers it. Agents never send `select`, `reorder` or
   * `sidebar-select` (an agent picks a sidebar's item with its view, `view.sidebar`), actions
   * or forms declared `agent: false`, or secret fields. `approval` says how the change was allowed
   * (the change journal records it). `expect` (a `field` event): what the change was made from;
   * refused when the instance's tree no longer shows it, and sent on for the plugin to check again
   * when its SDK has `agent.field-expect`. Returns the event's id, or why it was refused.
   */
  agentEvent(surface: string, instance: string, name: string, payload: unknown, actor: AgentActor, approval: "none" | "grant" | "once", expect?: FieldExpect): { id: string } | { refused: string } {
    if (instance === PERSON) return { refused: "agents act only in their own instances" };
    if (!surface.startsWith("screen:") || !this.declared(surface)) return { refused: "agents act on screens only" };
    if (this.state !== "running") return { refused: `the plugin is ${this.state}` };
    const key = instanceKey(surface, instance);
    const tree = this.renderErrors.has(key) ? undefined : this.trees.get(key);
    if (!tree) return { refused: "nothing is shown there yet" };
    if (name === "select" || name === "reorder") return { refused: `${name} isn't offered to agents` };
    if (name === "sidebar-select") return { refused: "agents choose a sidebar's item with their view (view.sidebar)" };
    if (name !== "field" && Object.hasOwn(this.declaredActions, name) && this.declaredActions[name].agent === false) return { refused: `${JSON.stringify(name)} isn't offered to agents` };
    const resolved = checkEvent(tree, name, payload, this.declaredViews[surface]);
    if (isRefused(resolved)) return resolved;
    if (name === "field") {
      const p = payload as { form: string; field: string; rowId?: string; secret?: unknown };
      if (this.declaredForms[p.form]?.agent === false) return { refused: `form ${JSON.stringify(p.form)} isn't offered to agents` };
      if (this.declaredForms[p.form]?.fields?.[p.field]?.agent === false) return { refused: `field ${JSON.stringify(p.field)} of form ${JSON.stringify(p.form)} is the person's` };
      if (p.secret !== undefined || findSecretField(tree, p.form, p.field, p.rowId)) return { refused: "secret fields aren't offered to agents" };
      if (expect) {
        const spot = offerings(tree).fields.find((f) => !f.control && f.form === p.form && f.field.id === p.field && f.row === p.rowId);
        if (!spot || !sameFieldValue(spot.field as Field, expect.value, (spot.field as Field).value, expect.keys)) return { refused: `conflict: field ${JSON.stringify(p.field)} changed since it was read` };
      }
    }
    const id = crypto.randomUUID();
    const change = this.changeOf(name, payload, resolved.rows.map((r) => r.id));
    this.sendEvent(id, surface, instance, name, payload, actor, change ? { ...change, approval } : undefined, { tree, ...(expect && name === "field" && this.pluginCapabilities.has(FIELD_EXPECT) ? { expect } : {}) });
    return { id };
  }

  /**
   * A field event ToolBelt sends for the person on an instance of its own (`toolbelt:…`, opened by
   * the host to revert a record): checked against that instance's tree, never journaled itself (the
   * revert is), and recorded as a field change. Resolves once it settles, or with why it was refused.
   */
  hostFieldEvent(surface: string, instance: string, payload: Record<string, unknown>, actor: PersonActor): Promise<EventSettled> | { refused: string } {
    if (!instance.startsWith("toolbelt:")) return { refused: "the host acts only in its own instances" };
    if (this.state !== "running") return { refused: `the plugin is ${this.state}` };
    const key = instanceKey(surface, instance);
    const tree = this.renderErrors.has(key) ? undefined : this.trees.get(key);
    if (!tree) return { refused: "nothing is shown there yet" };
    const resolved = checkEvent(tree, "field", payload, this.declaredViews[surface]);
    if (isRefused(resolved)) return resolved;
    if (payload.secret !== undefined || findSecretField(tree, String(payload.form), String(payload.field), typeof payload.rowId === "string" ? payload.rowId : undefined)) return { refused: "secret fields are never reverted" };
    const id = crypto.randomUUID();
    return new Promise<EventSettled>((done) => this.sendEvent(id, surface, instance, "field", payload, actor, undefined, { tree, record: true, done }));
  }

  /**
   * Asks the plugin to put back one record of an action declared `revertible: true` (`revert`,
   * answered by a `result`). Resolves once it settles: `ok` (put back, with its records),
   * `not-handled` (refused, `error` says why), `error` or `no-answer`. Never journaled itself.
   */
  revert(record: RevertRecord, actor: PersonActor): Promise<EventSettled> | { refused: string } {
    if (this.state !== "running") return { refused: `the plugin is ${this.state}` };
    const declared = Object.hasOwn(this.declaredActions, record.name) ? this.declaredActions[record.name] : undefined;
    if (!isRevertible(declared)) return { refused: `${JSON.stringify(record.name)} isn't declared revertible` };
    const id = crypto.randomUUID();
    return new Promise<EventSettled>((done) => {
      const sent: SentEvent = { surface: record.surface, name: record.name, actor, sentAt: Date.now(), done, settled: false, navigated: false };
      sent.timer = setTimeout(() => this.settle(id, { outcome: "no-answer", error: NO_ANSWER }), LIMITS.resultMs);
      this.events.set(id, sent);
      const message: HostMessage = { type: "revert", id, record, origin: "person" };
      if (this.holds > 0) this.heldSends.push(() => sent.settled || this.send(message));
      else this.send(message);
    });
  }

  /**
   * Asks the plugin to describe an agent's event on one of its own instances before the person is
   * asked to allow it (an action declared `preview: true` that the instance's tree offers). The
   * answer, or `failed` after `PREVIEW_MS`. Nothing is journaled: a preview changes nothing.
   */
  preview(surface: string, instance: string, name: string, payload: unknown, actor: AgentActor): Promise<PreviewAnswer> {
    const refuse = (failed: string) => Promise.resolve({ failed });
    if (instance === PERSON || !surface.startsWith("screen:") || !this.declared(surface)) return refuse("previews are for agents' screens");
    if (this.state !== "running") return refuse(`the plugin is ${this.state}`);
    const declared = Object.hasOwn(this.declaredActions, name) ? this.declaredActions[name] : undefined;
    if (!declared || declared.preview !== true || declared.agent === false) return refuse("the action has no preview");
    const key = instanceKey(surface, instance);
    const tree = this.renderErrors.has(key) ? undefined : this.trees.get(key);
    if (!tree || isRefused(checkEvent(tree, name, payload, this.declaredViews[surface]))) return refuse("the screen doesn't offer it");
    const id = crypto.randomUUID();
    return new Promise<PreviewAnswer>((resolve) => {
      const timer = setTimeout(() => finish({ failed: `no answer in ${PREVIEW_MS / 1000} s` }), PREVIEW_MS);
      const finish = (answer: PreviewAnswer) => {
        if (!this.previews.delete(id)) return;
        clearTimeout(timer);
        resolve(answer);
      };
      this.previews.set(id, finish);
      this.send({ type: "preview", id, surface, instance, name, ...(payload !== undefined ? { payload } : {}), origin: "agent", agent: actor.client });
    });
  }

  /**
   * Asks the plugin to rank catalog `catalog`'s values for what the person typed (capability
   * `ui.tag-search`), for a picker on the person's instance of `surface`: only when that tree shows
   * the catalog with `search`, the plugin's SDK has the capability and `query` (trimmed) is
   * `TAG_SEARCH_LIMITS.queryMin`–`query` characters long. Resolves with the values it answered that
   * the catalog details when the answer comes, each once, at most `TAG_SEARCH_LIMITS.values`, with
   * its heading and note; null when it wasn't asked, didn't answer in `TAG_SEARCH_LIMITS.ms`, its
   * answer was refused, or it had nothing to add. Nothing is journaled: a search changes nothing.
   */
  tagSearch(surface: string, catalog: string, query: string): Promise<TagSearchAnswer | null> {
    const q = query.trim();
    if (this.state !== "running" || !this.pluginCapabilities.has(TAG_SEARCH) || q.length < TAG_SEARCH_LIMITS.queryMin || q.length > TAG_SEARCH_LIMITS.query) return Promise.resolve(null);
    const shown = (): TagCatalog | undefined => {
      const catalogs = this.renderErrors.has(surface) ? undefined : (this.trees.get(surface) as { tagCatalogs?: Record<string, TagCatalog> } | undefined)?.tagCatalogs;
      return catalogs && Object.hasOwn(catalogs, catalog) ? catalogs[catalog] : undefined;
    };
    if (shown()?.search !== true) return Promise.resolve(null);
    const id = crypto.randomUUID();
    return new Promise<TagSearchAnswer | null>((resolve) => {
      const timer = setTimeout(() => finish(null), TAG_SEARCH_LIMITS.ms);
      const finish = (m: Extract<PluginMessage, { type: "tag-search" }> | null) => {
        if (!this.tagSearches.delete(id)) return;
        clearTimeout(timer);
        // Values as the screen shows the catalog now: one it no longer details can't be picked.
        const details = shown()?.details;
        const values = [...new Set(m?.values ?? [])].filter((v) => !!details && Object.hasOwn(details, v)).slice(0, TAG_SEARCH_LIMITS.values);
        const label = m?.label?.trim();
        const note = m?.note?.trim();
        resolve(values.length || note ? { values, ...(label ? { label } : {}), ...(note ? { note } : {}) } : null);
      };
      this.tagSearches.set(id, finish);
      this.send({ type: "tag-search", id, surface, instance: PERSON, catalog, query: q });
    });
  }

  private secretProblem(text: string) {
    this.log(`secrets: ${text}`);
    this.listener.toast(this.manifest.id, text, "error");
  }

  /**
   * For a `field` event on a secret field (as the person's tree has it): the work that stores or
   * removes the secret and returns the payload the plugin gets (undefined: none). Null for other
   * fields. An event the renderer marked secret for a field that is no longer one is dropped.
   */
  private secretField(surface: string, payload: unknown): (() => Promise<unknown>) | null {
    const p = payload as { form?: unknown; field?: unknown; value?: unknown; rowId?: unknown; secret?: unknown } | null;
    if (!p || typeof p !== "object" || typeof p.form !== "string" || typeof p.field !== "string") return null;
    const rowId = typeof p.rowId === "string" ? p.rowId : undefined;
    const base = { form: p.form, field: p.field, ...(rowId !== undefined ? { rowId } : {}) };
    const field = findSecretField(this.trees.get(instanceKey(surface)), p.form, p.field, rowId);
    const secrets = this.opts.secrets;
    if (!field || !secrets) {
      if (p.secret === undefined) return null;
      return async () => {
        this.secretProblem("That field changed before ToolBelt could save it. Type it again.");
        return undefined;
      };
    }
    if (field.type === "text") {
      const name = field.secret!;
      return async () => {
        try {
          if (p.value === null || p.value === false) {
            await secrets.delete(name);
            return { ...base, value: false, secret: name };
          }
          if (typeof p.value !== "string" || p.value === "") return undefined;
          await secrets.set(name, p.value);
          return { ...base, value: true, secret: name };
        } catch (error) {
          this.secretProblem(`${field.label || name}: ${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        }
      };
    }
    const prefix = field.secretPrefix!;
    const entries = Array.isArray(p.value) ? p.value : null;
    if (
      !entries ||
      !entries.every(
        (e) => e && typeof e === "object" && typeof e.key === "string" && typeof e.value === "string" && typeof e.selected === "boolean" && typeof e.secret === "boolean",
      )
    )
      return async () => undefined;
    const plan = planEnvironment(prefix, entries, field.value);
    return async () => {
      const failures: string[] = [];
      for (const { name, value } of plan.writes)
        await secrets.set(name, value).catch((error) => failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`));
      for (const name of plan.deletes)
        await secrets.delete(name).catch((error) => failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`));
      if (plan.invalid.length)
        this.secretProblem(
          `ToolBelt didn't save the value of ${plan.invalid.map((k) => k || "an unnamed variable").join(", ")}: a variable kept in the Keychain needs a name of letters, digits and . _ - (with the prefix, at most 128 characters).`,
        );
      if (failures.length) this.secretProblem(`${field.label || "Environment"}: ${failures.join("; ")}`);
      return {
        ...base,
        value: plan.entries.map((e) => {
          if (!e.secret) return e;
          const name = entrySecret(prefix, e.key);
          return { ...e, stored: name ? secrets.stored(name) : false };
        }),
      };
    };
  }

  private async exited(proc: ReturnType<typeof Bun.spawn>, code: number | null) {
    if (proc !== this.proc) return; // an older process after a restart
    clearTimeout(this.handshakeTimer);
    this.loseVoice();
    this.abandonEvents("the plugin stopped before answering");
    this.opts.services?.gone(this);
    this.readyReject?.(
      new Error(
        `Plugin exited before ready (${code}): ${this.stderrTail.slice(-8).join("\n")}`,
      ),
    );
    this.readyReject = undefined;
    try {
      await this.terminate(proc);
    } catch (error) {
      // A plugin that already failed keeps that reason; the failure to stop it is logged.
      if (this.state === "crashed" && this.error) this.log(`after it failed, also: ${String(error)}`);
      else {
        this.state = "crashed";
        this.error = String(error);
      }
      this.changed();
      return;
    }
    if (proc !== this.proc) return;
    if (this.stopping) {
      if (this.state !== "crashed") this.state = "stopped";
      this.changed();
      return;
    }
    this.log(`exited with ${code}`);
    // Restart a crashing plugin a few times, backing off; then leave it crashed.
    if (this.restarts < 3) {
      this.restarts++;
      this.state = "starting";
      this.changed();
      this.restartTimer = setTimeout(
        () => this.start(),
        500 * 2 ** this.restarts,
      );
      return;
    }
    this.state = "crashed";
    this.error = this.stderrTail.slice(-8).join("\n") || `exited with ${code}`;
    this.changed();
  }

  private log(line: string) {
    this.opts.diagnostic?.(this.manifest.id, "stderr", line.slice(0, 4096));
    console.error(`[${this.manifest.id}] ${line.slice(0, 4096)}`);
  }
}

export class PluginHost {
  private restarting = new Map<string, Promise<void>>();
  private plugins = new Map<string, PluginProcess>();
  private listeners = new Set<Listener>();
  /** Passes service calls between running plugins, by the person's permissions (src/bun/services.ts). */
  readonly services: ServiceBroker;

  /** `data`: the folder that holds each plugin's data folder (`<data>/<id>/`). */
  constructor(
    private readonly opts: {
      registryRoot?: string;
      diagnostic?: (plugin: string, kind: string, detail: unknown) => void;
      dirs: string[];
      bun: string;
      env?: Record<string, string | undefined>;
      host: { name: string; version: string };
      data: string;
      /** Where the person's views are saved; without it they last only while the plugin runs. */
      views?: PersonViews;
      /** How to start `toolbelt` against this ToolBelt, passed to plugins as `TOOLBELT_AGENT_COMMAND`. */
      agentCommand?: () => string[] | null;
      /** Plugin processes (probes too) get `TOOLBELT_SANDBOX=1` (docs/plugins.md, "Sandbox mode"). */
      sandbox?: boolean;
      /** Where plugins that declare `secrets` keep them; without it they're refused. */
      secrets?: SecretStore;
      /** Records every settled event that may have changed data (src/bun/journal.ts). */
      journal?: ChangeJournal;
      /** Snapshots plugin data after changes, at start and before upgrades (src/bun/history.ts). */
      history?: History;
      /** The person's service permissions; without them, ones kept only while ToolBelt runs. */
      serviceGrants?: ServiceGrants;
      /** `VOICE_SILENT_MS`, shorter in tests. */
      voiceSilentMs?: number;
      /** `VOICE_MUTED_MS`, shorter in tests. */
      voiceMutedMs?: number;
      /** The person's language and region preferences at start (`setPreferences` changes them). */
      preferences?: Preferences;
    },
  ) {
    this.prefs = opts.preferences ?? DEFAULT_PREFERENCES;
    this.services = new ServiceBroker(opts.serviceGrants ?? new ServiceGrants(), () => this.plugins.values());
    opts.history?.attach({
      hold: (plugin, work) => this.holdEvents(plugin, work),
      info: (plugin) => this.historyInfo(plugin),
      recordsChanged: (plugin) => this.plugins.get(plugin)?.recordsChanged(),
    });
  }

  /** Runs `work` while the plugin's events wait (`PluginProcess.holdEvents`). */
  holdEvents<T>(plugin: string, work: () => Promise<T>): Promise<T> {
    const p = this.plugins.get(plugin);
    return p ? p.holdEvents(work) : work();
  }

  /** What the history records about a plugin: its version, data schema and `history` declaration. */
  historyInfo(plugin: string): { version: string; schema: number | null; history?: HistoryDeclaration } | null {
    const p = this.plugins.get(plugin);
    if (!p) return null;
    let schema: number | null = (p.manifest as PackageManifest).data?.schema ?? null;
    if (this.opts.registryRoot)
      try {
        const record = readRegistry(this.opts.registryRoot).plugins[plugin];
        schema = record?.dataSchema ?? record?.manifest.data.schema ?? schema;
      } catch {}
    return { version: p.manifest.version, schema, ...(p.declaredHistory ? { history: p.declaredHistory } : {}) };
  }

  /** What a plugin's person screens, as last rendered, call its actions, fields and rows (empty when it isn't running). */
  screenNames(plugin: string): ScreenNames {
    const names: ScreenNames = { actions: new Map(), fields: new Map(), rows: new Map() };
    const p = this.plugins.get(plugin);
    if (!p) return names;
    for (const [key, tree] of p.trees) if (!key.includes("\n") && !p.renderErrors.has(key)) screenNames(tree, names);
    return names;
  }

  /** Deletes a plugin's secrets (removing it with its data). Failures are logged, not thrown. */
  async deleteSecrets(plugin: { id: string; name: string; repo?: string }) {
    await this.opts.secrets?.deleteAll(plugin);
  }

  start() {
    let entries: { manifest: Manifest; dir: string }[] = [];
    try {
      entries = this.opts.registryRoot
        ? Object.values(readRegistry(this.opts.registryRoot).plugins)
            .filter((p) => p.enabled && !p.removed)
            .map((p) => ({ manifest: p.manifest, dir: p.packageRoot }))
        : discover(this.opts.dirs);
    } catch (error) {
      // A plugin list ToolBelt can't read starts no plugins; the plugin manager says why.
      console.error(`plugins: ${(error as Error).message}`);
    }
    for (const { manifest, dir } of entries) {
      const p = this.makeProcess(manifest, dir, this.opts.data);
      this.plugins.set(manifest.id, p);
      try {
        requireProtocol(manifest);
        if (this.opts.registryRoot) {
          const record = readRegistry(this.opts.registryRoot).plugins[
            manifest.id
          ];
          if (record)
            verifyPackageBytes(
              this.opts.registryRoot,
              record,
              this.opts.host.version,
            );
        }
        if (this.opts.registryRoot) {
          checkCompatibility(
            parsePackageManifest(manifest),
            this.opts.host.version,
          );
        }
        p.start();
      } catch (error) {
        p.state = "crashed";
        p.error = String(error);
        this.emitPlugins();
      }
    }
  }

  stop() {
    this.opts.history?.stop();
    for (const p of this.plugins.values()) p.stop();
    // Stopping settles what plugins never answered; write and sync it before ToolBelt quits.
    this.opts.journal?.flush();
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  list(): PluginInfo[] {
    return [...this.plugins.values()].map((p) => p.info());
  }

  private inView: InView | null = null;
  /**
   * The screen the person has open in the main window (null: none of a plugin's screens), as
   * their screens report it (src/bun/in-view.ts). Plugins that declare `in-view` are told when it
   * changes. A plugin or screen the host doesn't know counts as none.
   */
  setInView(view: { plugin: string; screen: string } | null) {
    const manifest = view ? this.plugins.get(view.plugin)?.manifest : undefined;
    const screen = manifest?.screens.find((s) => s.id === view?.screen);
    this.inView = manifest && screen ? { plugin: manifest.id, name: manifest.name, screen: screen.id, title: screen.title } : null;
    for (const p of this.plugins.values()) p.sendInView();
  }

  private prefs: Preferences;
  /**
   * The person's language and region preferences (src/bun/preferences.ts): plugins that declare
   * `preferences` are told when they change, and agents read typed values by them.
   */
  setPreferences(preferences: Preferences) {
    this.prefs = preferences;
    for (const p of this.plugins.values()) p.sendPreferences();
  }

  /** The preferences plugins and agents get. */
  preferences(): Preferences {
    return this.prefs;
  }

  /** The screen in view, as plugins that declare `in-view` were told. */
  inViewNow(): InView | null {
    return this.inView;
  }

  /** Counts a viewer of a surface instance: the person's by default, or an agent's with its view. */
  open(plugin: string, surface: string, instance: string = PERSON, view?: ViewState) {
    return this.get(plugin).open(surface, instance, view);
  }

  close(plugin: string, surface: string, instance: string = PERSON) {
    this.plugins.get(plugin)?.close(surface, instance);
  }

  /** Sets which rows' `lazyPane` drawers `source` (one of the person's screens, an agent) wants of an instance. */
  setPanes(plugin: string, surface: string, instance: string, source: string, rows: Record<string, string[]> | null) {
    this.plugins.get(plugin)?.setPanes(surface, instance, source, rows);
  }

  /** Sets an open instance's view: the person's (an agent showing them something, Restore). */
  setView(plugin: string, surface: string, instance: string, view: ViewState) {
    this.get(plugin).setView(surface, instance, view);
  }

  /** A surface's view declaration from the plugin's handshake (null when it declares none). */
  declaredView(plugin: string, surface: string): ViewDeclaration | null {
    return this.plugins.get(plugin)?.declaredViews[surface] ?? null;
  }

  /** The person's view of a surface: saved state, else nothing (the declared defaults apply). */
  personView(plugin: string, surface: string): ViewState {
    return this.opts.views?.load(plugin, surface) ?? {};
  }

  /** An agent instance's view, as the plugin last reported it (undefined when it isn't open). */
  instanceView(plugin: string, surface: string, instance: string): ViewState | undefined {
    return this.plugins.get(plugin)?.instanceViews.get(instanceKey(surface, instance));
  }

  /** The latest tree of a surface's person instance, without counting a viewer. */
  tree(plugin: string, surface: string) {
    return this.get(plugin).trees.get(surface) ?? null;
  }

  /**
   * Older records of a row whose `history` node the person's tree of `surface` shows ("Show more"):
   * `HISTORY_PAGE` records before record `before`, newest first, masked. `actors` (the timeline's Who filter) keeps only the records of those who match
   * any of them. `actors` in the answer: everyone who made any of the row's records, for the filter's
   * choices. Refused for a row the screen shows no `history` node for.
   */
  rowHistory(plugin: string, surface: string, row: string, before: number | undefined, actors?: readonly HistoryActorFilter[]): RowHistoryPage {
    const tree = this.plugins.get(plugin)?.trees.get(surface);
    if (!tree || !historyNodes(tree).some((n) => n.row === row)) throw new Error(`${plugin} shows no history for row ${JSON.stringify(row)} on ${surface}`);
    const page = this.opts.history?.rowRecords(plugin, row, HISTORY_PAGE, before, actors) ?? { records: [], more: false };
    const records = page.records.map(nodeRecord);
    return { records, more: page.more, actors: this.opts.history?.rowActors(plugin, row) ?? [] };
  }

  /**
   * The latest tree of an instance with when it arrived, and how many viewers have it open. Its
   * `tags` keys list their catalogs' values (`ui.catalog-values`), as agents read them.
   */
  snapshot(plugin: string, surface: string, instance: string = PERSON) {
    const p = this.plugins.get(plugin);
    if (!p) return null;
    const key = instanceKey(surface, instance);
    const tree = p.renderErrors.has(key) ? null : (p.trees.get(key) ?? null);
    return {
      tree: tree && readable(tree, this.prefs),
      at: p.treeAt.get(key) ?? 0,
      viewers: p.viewers.get(key) ?? 0,
      ...(p.renderErrors.has(key) ? { error: p.renderErrors.get(key)! } : {}),
    };
  }

  /**
   * A person's event (every person's screen is the PERSON instance), from `actor` (the Mac's window
   * by default). Returns its id, which tags what the plugin sends while handling it and names its
   * result (`settled`), or null when the person's screen doesn't offer it.
   */
  event(plugin: string, surface: string, name: string, payload?: unknown, actor: PersonActor = WINDOW): string | null {
    if (
      typeof name !== "string" ||
      name.length > 256 ||
      typeof surface !== "string" ||
      surface.length > 256
    )
      throw new Error("Invalid event metadata");
    validateEventPayload(payload);
    return this.get(plugin).personEvent(surface, name, payload, actor);
  }

  /** The person tapped a composer's microphone on `actor`'s device (`PluginProcess.voiceStart`). */
  voiceStart(plugin: string, surface: string, composer: string, actor: PersonActor = WINDOW): { session: string } | { refused: string } {
    if (typeof surface !== "string" || surface.length > 256 || typeof composer !== "string" || composer.length > 256) throw new Error("Invalid voice metadata");
    return this.get(plugin).voiceStart(surface, composer, actor);
  }

  /** Standby for a plugin's call word (`PluginProcess.standbyState`, `standbyAudio`); a plugin that's gone hears nothing. */
  standbyState(plugin: string, state: VoiceStandbyState, until?: number) {
    this.plugins.get(plugin)?.standbyState(state, until);
  }
  standbyAudio(plugin: string, pcm: string, device?: string) {
    this.plugins.get(plugin)?.standbyAudio(pcm, device);
  }

  /** The plugin whose voice session this is, if one is on. */
  voiceOwner(session: string): PluginProcess | undefined {
    for (const p of this.plugins.values()) if (p.voiceSession?.session === session) return p;
    return undefined;
  }

  /** An agent's event on one of its own instances (`PluginProcess.agentEvent`). */
  agentEvent(plugin: string, surface: string, instance: string, name: string, payload: unknown, actor: AgentActor, approval: "none" | "grant" | "once", expect?: FieldExpect): { id: string } | { refused: string } {
    if (typeof name !== "string" || name.length > 256 || typeof surface !== "string" || surface.length > 256 || typeof instance !== "string" || instance.length > 256)
      throw new Error("Invalid event metadata");
    validateEventPayload(payload);
    if (expect !== undefined) validateEventPayload(expect);
    const p = this.plugins.get(plugin);
    if (!p) return { refused: "the plugin isn't installed" };
    return p.agentEvent(surface, instance, name, payload, actor, approval, expect);
  }

  /** An approval preview of an agent's event (`PluginProcess.preview`). */
  preview(plugin: string, surface: string, instance: string, name: string, payload: unknown, actor: AgentActor): Promise<PreviewAnswer> {
    if (typeof name !== "string" || name.length > 256 || typeof surface !== "string" || surface.length > 256 || typeof instance !== "string" || instance.length > 256)
      return Promise.resolve({ failed: "invalid preview metadata" });
    try {
      validateEventPayload(payload);
    } catch {
      return Promise.resolve({ failed: "invalid payload" });
    }
    const p = this.plugins.get(plugin);
    if (!p) return Promise.resolve({ failed: "the plugin isn't installed" });
    return p.preview(surface, instance, name, payload, actor);
  }

  /** A person's picker asking the plugin to rank a catalog's values (`PluginProcess.tagSearch`); null when it can't. */
  tagSearch(plugin: string, surface: string, catalog: string, query: string): Promise<TagSearchAnswer | null> {
    if (typeof surface !== "string" || surface.length > 256 || typeof catalog !== "string" || catalog.length > 256 || typeof query !== "string") return Promise.resolve(null);
    return this.plugins.get(plugin)?.tagSearch(surface, catalog, query) ?? Promise.resolve(null);
  }

  /** A field event the host sends for the person on its own instance (`PluginProcess.hostFieldEvent`). */
  hostFieldEvent(plugin: string, surface: string, instance: string, payload: Record<string, unknown>, actor: PersonActor): Promise<EventSettled> | { refused: string } {
    const p = this.plugins.get(plugin);
    if (!p) return { refused: "the plugin isn't running" };
    validateEventPayload(payload);
    return p.hostFieldEvent(surface, instance, payload, actor);
  }

  /** Asks the plugin to put back one record (`PluginProcess.revert`). */
  revert(plugin: string, record: RevertRecord, actor: PersonActor): Promise<EventSettled> | { refused: string } {
    const p = this.plugins.get(plugin);
    if (!p) return { refused: "the plugin isn't running" };
    return p.revert(record, actor);
  }

  /** Resolves once an instance renders again (true), or after `ms` (false). */
  nextTree(plugin: string, surface: string, instance: string, ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const listener: Listener = {
        plugins: () => {},
        toast: () => {},
        tree: (p, s, _tree, i) => {
          if (p === plugin && s === surface && i === instance) finish(true);
        },
      };
      const timer = setTimeout(() => finish(false), ms);
      const finish = (rendered: boolean) => {
        clearTimeout(timer);
        this.listeners.delete(listener);
        resolve(rendered);
      };
      this.listeners.add(listener);
    });
  }

  /** What a plugin declares its actions and forms do (empty until its hello). */
  declarations(plugin: string): Declarations | null {
    const p = this.plugins.get(plugin);
    return p ? { ...p.declaredAll, actions: p.declaredActions, forms: p.declaredForms } : null;
  }

  /** A declared-mode plugin's vocabularies as it last sent them (empty for others). */
  vocabularies(plugin: string): Vocabularies {
    return this.plugins.get(plugin)?.vocabularies ?? {};
  }

  async restart(plugin: string) {
    const existing = this.restarting.get(plugin);
    if (existing) return existing;
    const p = this.get(plugin),
      work = (async () => {
        await p.prepare("restart");
        await p.restart();
      })();
    this.restarting.set(plugin, work);
    try {
      await work;
    } finally {
      if (this.restarting.get(plugin) === work) this.restarting.delete(plugin);
    }
  }

  async prepare(id: string, reason: string) {
    await this.plugins.get(id)?.prepare(reason);
  }
  async stopPlugin(id: string) {
    await this.plugins.get(id)?.stopAndWait();
  }
  remove(id: string) {
    this.plugins.get(id)?.stop();
    this.plugins.get(id)?.dispose();
    this.plugins.delete(id);
    this.emitPlugins();
  }
  async activate(installed: Installed) {
    const previous = this.plugins.get(installed.id);
    const viewers = new Map(previous?.viewers ?? []);
    const instanceViews = new Map(previous?.instanceViews ?? []);
    this.remove(installed.id);
    const p = this.makeProcess(
      installed.manifest,
      installed.packageRoot,
      this.opts.data,
    );
    for (const [key, count] of viewers) p.viewers.set(key, count);
    for (const [key, view] of instanceViews) p.instanceViews.set(key, view);
    this.plugins.set(installed.id, p);
    p.start();
    await p.waitReady();
    this.emitPlugins();
  }
  async probe(candidate: Candidate, dataDir: string) {
    const p = this.makeProcess(
      candidate.manifest,
      candidate.packageRoot,
      resolve(dataDir, ".."),
    );
    // Probe uses explicit staged path, not a production plugin data location.
    (p as any).opts.data = resolve(dataDir, "..");
    (p as any).dataOverride = dataDir;
    (p as any).opts.mode = "probe";
    // A probe neither calls nor serves other plugins.
    (p as any).opts.services = undefined;
    p.start();
    try {
      await p.waitReady();
    } finally {
      p.dispose();
      await p.stopAndWait();
    }
  }
  private makeProcess(manifest: Manifest, dir: string, data: string) {
    return new PluginProcess(
      manifest,
      dir,
      {
        bun: this.opts.bun,
        env: this.opts.env ?? {},
        host: this.opts.host,
        data,
        configRoot: this.opts.registryRoot,
        diagnostic: this.opts.diagnostic,
        views: this.opts.views,
        agentCommand: this.opts.agentCommand,
        sandbox: this.opts.sandbox,
        secrets:
          this.opts.secrets && declares(manifest, "secrets")
            ? this.opts.secrets.forPlugin({ id: manifest.id, name: manifest.name, repo: (manifest as PackageManifest).repo })
            : undefined,
        records: (row) => this.opts.history?.rowRecords(manifest.id, row, HISTORY_PAGE) ?? { records: [], more: false },
        inView: () => this.inView,
        preferences: () => this.prefs,
        services: this.services,
        screenOf: (plugin, screen) => !!this.plugins.get(plugin)?.info().manifest.screens.some((s) => s.id === screen),
        voiceSilentMs: this.opts.voiceSilentMs,
        voiceMutedMs: this.opts.voiceMutedMs,
        verify: this.opts.registryRoot
          ? () => {
              const m = parsePackageManifest(manifest),
                hash = basename(dir).slice(m.version.length + 1);
              if (
                !/^[a-f0-9]{64}$/.test(hash) ||
                resolve(dir) !==
                  resolve(
                    this.opts.registryRoot!,
                    "plugins/packages",
                    m.id,
                    `${m.version}-${hash}`,
                  )
              )
                throw new Error("Unapproved package activation path");
              verifyPackageBytes(
                this.opts.registryRoot!,
                { manifest: m, hash, packageRoot: dir, repo: m.repo },
                this.opts.host.version,
              );
            }
          : undefined,
      },
      () => this.emitPlugins(),
      {
        plugins: () => {},
        tree: (plugin, surface, tree, instance) =>
          this.listeners.forEach((l) => {
            try {
              l.tree(plugin, surface, tree, instance);
            } catch {}
          }),
        view: (plugin, surface, view) =>
          this.listeners.forEach((l) => {
            try {
              l.view?.(plugin, surface, view);
            } catch {}
          }),
        toast: (plugin, text, tone, action, event) =>
          this.listeners.forEach((l) => {
            try {
              l.toast(plugin, text, tone, action, event);
            } catch {}
          }),
        clipboard: (plugin, text, event) =>
          this.listeners.forEach((l) => {
            try {
              l.clipboard?.(plugin, text, event);
            } catch {}
          }),
        navigate: (plugin, screen, select, event) =>
          this.listeners.forEach((l) => {
            try {
              l.navigate?.(plugin, screen, select, event);
            } catch {}
          }),
        moveOn: (plugin, row, event) =>
          this.listeners.forEach((l) => {
            try {
              l.moveOn?.(plugin, row, event);
            } catch {}
          }),
        settled: (event) => {
          // The journal never throws: a journal that can't be written doesn't hold up an event.
          this.opts.journal?.record(event);
          // Nor does the history: it only schedules a snapshot.
          this.opts.history?.changed(event);
          this.listeners.forEach((l) => {
            try {
              l.settled?.(event);
            } catch {}
          });
        },
        viewRefused: (plugin, surface, instance, reason, view) =>
          this.listeners.forEach((l) => {
            try {
              l.viewRefused?.(plugin, surface, instance, reason, view);
            } catch {}
          }),
        voice: (plugin, message) =>
          this.listeners.forEach((l) => {
            try {
              l.voice?.(plugin, message);
            } catch {}
          }),
        standby: (plugin, asked) =>
          this.listeners.forEach((l) => {
            try {
              l.standby?.(plugin, asked);
            } catch {}
          }),
        called: (plugin, surface, composer) =>
          this.listeners.forEach((l) => {
            try {
              l.called?.(plugin, surface, composer);
            } catch {}
          }),
        conversing: (plugin, on) =>
          this.listeners.forEach((l) => {
            try {
              l.conversing?.(plugin, on);
            } catch {}
          }),
        started: (plugin) => this.opts.history?.started(plugin),
      },
    );
  }

  private get(id: string) {
    const p = this.plugins.get(id);
    if (!p) throw new Error(`no plugin ${id}`);
    return p;
  }

  private emitPlugins() {
    // Plugins that started, stopped or went: consumers learn what they can call now.
    this.services.refresh();
    const list = this.list();
    this.listeners.forEach((l) => {
      try {
        l.plugins(list);
      } catch {}
    });
  }
}

/** Toolbelt's folder: settings, plugins, plugin data. `TOOLBELT_CONFIG_DIR` overrides it. */
export const configDir = (
  home: string,
  env: Record<string, string | undefined> = process.env,
) =>
  env.TOOLBELT_CONFIG_DIR ?? join(home, "Library/Application Support/Toolbelt");

/** Where plugins live: bundled ones, the person's installed ones, and `TOOLBELT_PLUGINS`. */
export function pluginDirs(opts: {
  bundled?: string;
  home: string;
  extra?: string;
}) {
  return [
    ...(opts.extra ? opts.extra.split(":").filter(Boolean) : []),
    join(opts.home, "Library/Application Support/Toolbelt/plugins"),
    ...(opts.bundled ? [opts.bundled] : []),
  ];
}
