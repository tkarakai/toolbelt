import { isAbsolute } from "node:path";
import { parseManifest, type Manifest } from "./protocol";

export const PACKAGE_FORMAT = 1;
export const SDK_VERSION = "0.45.0";
/**
 * The ToolBelt version this SDK matches: the first app release that speaks its `PROTOCOL_VERSION`
 * and offers its `CAPABILITIES`. Plugin release tooling probes packages as this host version unless
 * a release config names another (docs/releases.md). A host change that adds to the protocol or the
 * capabilities, or to what a declaration may hold, sets it to the app version that will ship the change.
 */
export const HOST_VERSION = "0.60.0";
export const CAPABILITIES = [
  "ui.core",
  "ui.action-key",
  "ui.terminal",
  "ui.conversation",
  "assets",
  "lifecycle",
  "native.handoff",
  "ui.split-action",
  "navigate",
  "ui.rich-fields",
  "ui.row-select",
  "ui.row-reorder",
  "ui.modifier-keys",
  "ui.timeline",
  "ui.row-pane",
  "ui.composer",
  "ui.sub-sections",
  "ui.toast-key",
  "ui.options-field",
  "ui.nested-sections",
  "ui.filter-group",
  "ui.row-tree",
  "ui.choice-control",
  "ui.context-select",
  "ui.section-pill",
  "ui.row-dot",
  "ui.pane-buttons",
  "ui.tag-multiple",
  "ui.heading-note",
  "ui.cell-prefix",
  "ui.cell-suffix",
  "ui.list-open",
  "ui.tag-open",
  "ui.list-inset",
  "ui.duration-field",
  "ui.filter-sections",
  "ui.floating",
  "ui.collapsible-cards",
  "secrets",
  "ui.history",
  "ui.voice",
  "ui.voice-standby",
  "ui.conversation-more",
  "ui.floating-meter",
  "ui.conversation-steps",
  "ui.tag-create",
  "ui.recurrence-field",
  "ui.card-segments",
  "ui.list-rail-dot",
  "ui.tag-add-only",
  "ui.focus-tag-key",
  "ui.card-pinned",
  "ui.card-description-at",
  "ui.history-created",
  "ui.tag-add-button",
  "ui.rich-tag-picker",
  "move-on",
  "ui.lines",
  "ui.lazy-panes",
  "ui.section-more",
  "ui.catalog-values",
  "ui.section-focus",
  "agent.preview-summary",
  "agent.field-expect",
  "in-view",
  "agent.declared-map",
  "agent.lists",
  "event.unchanged",
  "ui.list-subject",
  "ui.choice-cards",
  "ui.card-boxed",
  "ui.recurrence-choices",
  "ui.select-unpicked",
  "agent.required-fields",
  "agent.summary-choices",
  "ui.row-swipe",
  "services",
  "ui.composer-lines",
  "ui.tag-search",
  "navigate.plugins",
  "services.changes",
  "ui.group-add",
  "preferences",
  "ui.typed-values",
  "ui.date-styles",
  "ui.segmented-field",
  "ui.section-button-label",
  "ui.card-icon",
  "ui.options-columns",
  "ui.card-color",
  "ui.form-row",
  "ui.tag-placeholder",
  "ui.tag-select",
  "agent.entry-options",
  "ui.page-sidebar",
  "ui.cell-tag-open",
  "ui.row-tray",
  "agent.guide",
] as const;
export const LIMITS = {
  archiveBytes: 64 * 1024 * 1024,
  expandedBytes: 256 * 1024 * 1024,
  files: 10000,
  messageBytes: 4 * 1024 * 1024,
  depth: 32,
  nodes: 50000,
  logs: 64 * 1024,
  messagesPerSecond: 120,
  /**
   * Messages a plugin may send beyond `messagesPerSecond` for each message the host sent it in
   * this second or the one before: an event is answered by a result and renders of every open
   * copy of the screen, so a burst of the host's own (an agent's batch) isn't a runaway plugin.
   */
  messagesPerHostMessage: 8,
  messageBytesPerSecond: 16 * 1024 * 1024,
  rendersPerSecond: 30,
  handshakeMs: 10000,
  prepareMs: 10000,
  migrationMs: 60000,
  /** The longest secret value, in UTF-8 bytes (`secrets`). */
  secretBytes: 16 * 1024,
  /** The most secrets one plugin keeps (`secrets`). */
  secrets: 256,
  /** Secret requests a plugin may have waiting at once (`secrets`). */
  secretRequests: 16,
  /** The largest `data` an event's `result` may carry, as JSON in UTF-8 bytes. */
  resultBytes: 64 * 1024,
  /** How long the host waits for an event's `result` before reporting no answer. */
  resultMs: 10000,
  /** The longest base64 `pcm` in one `voice-audio` message, either way (`ui.voice`). */
  voiceChunk: 64 * 1024,
  /**
   * `voice-*` messages a plugin may send per second (`ui.voice`). They have their own budget,
   * outside `messagesPerSecond`, so streaming a voice doesn't crowd out renders.
   */
  voiceMessagesPerSecond: 100,
  /** The sample rates `voice-audio` may use (`ui.voice`). */
  voiceRates: [8000, 48000] as [number, number],
  /** The largest `params` of a service call, and `data` of its answer, as JSON in UTF-8 bytes (`services`). */
  serviceBytes: 1024 * 1024,
  /** Service calls one plugin may have waiting at once, over every service it uses (`services`). */
  serviceCalls: 16,
  /** How long ToolBelt waits for a provider's answer before the call fails with `timeout` (`services`). */
  serviceMs: 30000,
  /** The most ids one change signal carries, and a consumer hears before it reads "anything changed" (`services.changes`). */
  serviceChangeIds: 100,
  /** The longest id a change signal carries, in characters (`services.changes`). */
  serviceChangeIdLength: 200,
  /** Signals one provider sends one consumer for one service within this many ms reach it as one change (`services.changes`). */
  serviceChangeMs: 250,
  /** Change signals one provider may send per second; ToolBelt drops the rest (`services.changes`). */
  serviceChangesPerSecond: 20,
  /** How long after answering a consumer's call a signal sent from that call still counts as caused by it (`yours`, `services.changes`). */
  serviceChangeYoursMs: 1000,
};
/**
 * A secret's name (`secrets`): what the plugin calls it, such as `openai/api-key`. Environment
 * fields store secret entries as `<secretPrefix>/<KEY>`, which must fit this too.
 */
export const SECRET_NAME = /^[A-Za-z0-9._/-]{1,128}$/;
export type PackageManifest = Manifest & {
  formatVersion: 1;
  repo: string;
  requires: { host: string; bun: string; platforms: string[] };
  capabilities: { required: string[]; optional: string[] };
  data: { schema: number; supports?: number[] };
  assets?: Record<string, string>;
  migration?: { entry: string };
  cli?: {
    command: string;
    entry?: string;
    path?: string;
    cleanupScreen?: string;
  };
};
export function safeRelative(path: unknown): asserts path is string {
  if (
    typeof path !== "string" ||
    !path ||
    isAbsolute(path) ||
    path.includes("\\") ||
    path.includes("\0") ||
    path.split("/").some((p) => p === ".." || p === "" || p === ".")
  )
    throw new Error("unsafe package path");
}
export function parsePackageManifest(value: unknown): PackageManifest {
  const m = parseManifest(value) as PackageManifest;
  if (
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(
      m.version,
    ) ||
    m.version.length > 128 ||
    m.id.length > 128
  )
    throw new Error("invalid package version/id");
  if (
    m.formatVersion !== 1 ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(
      m.repo ?? "",
    ) ||
    [".", ".."].includes(m.repo?.split("/")[1] ?? "")
  )
    throw new Error("package formatVersion/repo required");
  safeRelative(m.entry);
  const screenIds = new Set<string>();
  for (const screen of m.screens) {
    if (
      !/^[a-z0-9][a-z0-9-]{0,127}$/.test(screen.id) ||
      screenIds.has(screen.id)
    )
      throw new Error("Invalid or duplicate screen id");
    screenIds.add(screen.id);
  }
  if (
    !m.requires ||
    typeof m.requires.host !== "string" ||
    typeof m.requires.bun !== "string" ||
    !Array.isArray(m.requires.platforms) ||
    !m.requires.platforms.length ||
    m.requires.platforms.some((x) => typeof x !== "string")
  )
    throw new Error("package compatibility required");
  if (
    !m.capabilities ||
    !Array.isArray(m.capabilities.required) ||
    !Array.isArray(m.capabilities.optional) ||
    [...m.capabilities.required, ...m.capabilities.optional].some(
      (x) => typeof x !== "string",
    )
  )
    throw new Error("package capabilities required");
  if (!m.data || !Number.isSafeInteger(m.data.schema) || m.data.schema < 0)
    throw new Error("package data schema required");
  if (
    m.handoffActions !== undefined &&
    (!Array.isArray(m.handoffActions) ||
      m.handoffActions.some(
        (id) => typeof id !== "string" || !id || id.length > 256,
      ) ||
      ![...m.capabilities.required, ...m.capabilities.optional].includes(
        "native.handoff",
      ))
  )
    throw new Error(
      "handoffActions requires valid action IDs and native.handoff capability",
    );
  if (m.floating && !m.capabilities.required.includes("ui.floating"))
    throw new Error("floating requires the ui.floating capability");
  if (
    (m.services?.provides?.length || m.services?.uses?.length) &&
    ![...m.capabilities.required, ...m.capabilities.optional].includes("services")
  )
    throw new Error("services requires the services capability");
  if (
    [...m.capabilities.required, ...m.capabilities.optional].includes("services.changes") &&
    ![...m.capabilities.required, ...m.capabilities.optional].includes("services")
  )
    throw new Error("services.changes requires the services capability");
  if (
    m.data.supports !== undefined &&
    (!Array.isArray(m.data.supports) ||
      m.data.supports.some((x) => !Number.isSafeInteger(x) || x < 0))
  )
    throw new Error("Invalid supported data schemas");
  if (m.cli) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(m.cli.command))
      throw new Error("Invalid CLI command");
    if (m.cli.entry) safeRelative(m.cli.entry);
    if (m.cli.path) safeRelative(m.cli.path);
    if (
      m.cli.cleanupScreen !== undefined &&
      !m.screens.some((screen) => screen.id === m.cli?.cleanupScreen)
    )
      throw new Error("Invalid CLI cleanup screen");
  }
  if (m.migration) safeRelative(m.migration.entry);
  for (const [name, path] of Object.entries(m.assets ?? {})) {
    if (!/^[\w.-]+$/.test(name)) throw new Error("invalid asset name");
    safeRelative(path);
  }
  return m;
}
export type MigrationRequest = {
  type: "migrate";
  transactionId: string;
  fromVersion: string | null;
  toVersion: string;
  fromSchema: number | null;
  toSchema: number;
  sourceDir: string;
  targetDir: string;
};
