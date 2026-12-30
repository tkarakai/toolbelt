// The plugin side of the Toolbelt protocol (`@toolbelt/sdk`; docs/plugins.md is the contract).
//
//   import { definePlugin } from "@toolbelt/sdk";
//   definePlugin({
//     views: { "screen:main": { search: true, filters: { status: ["open"] } } },
//     actions: { done: { effect: "write" }, delete: { effect: "destructive" } },
//     forms: { settings: { effect: "write" } },
//     render: { "screen:main": (ctx, view) => page(view.search, view.filters.status) },
//     onEvent: (surface, name, payload, ctx, { instance, origin }) => { … ctx.invalidate(); },
//   });
//
// An action declared `preview: true` can describe what an agent's run of it would do before the
// person is asked to allow it: `onPreview` (same arguments as `onEvent`) returns light Markdown,
// a structured summary (a verb, the items and their facts, and what changes, which ToolBelt draws
// as the approval's headline) and marks on what changes. It must not change anything: the SDK
// ignores effects while it runs.
//
// Per-record history: `ctx.recorded({ row, field, from, to, revert })` while handling an event
// reports what it changed, sent with the event's result. An action declared `revertible: true` gets
// `onRevert(record, ctx, event)` when the person reverts one of its records; it throws
// `InvalidInput` to refuse.
//
// `render` functions are called once per open instance of a surface (every person's screens
// share one, each agent view has its own), whenever `ctx.invalidate()` is called, with that
// instance's view. Unchanged trees aren't sent again. Trees may use only declared action and
// form ids: the host rejects a render that uses another.
import {
  isRevertible,
  PERSON,
  PROTOCOL_VERSION,
  splitLines,
  type ActionDeclaration,
  type Declarations,
  type Field,
  type FormDeclaration,
  type HistoryDeclaration,
  type HostMessage,
  type InView,
  type Line,
  type PreviewMark,
  type PreviewSummary,
  PREVIEW_LIMITS,
  type Node,
  type Origin,
  type PluginMessage,
  type RecordChange,
  type RevertRecord,
  type TagSearchAnswer,
  type ToastAction,
  type ViewDeclaration,
  type ViewState,
  type VoiceStandbyState,
  type VoiceStopReason,
  TAG_SEARCH_LIMITS,
} from "../shared/protocol";
import type { DeclaredPlugin } from "./declare";
import { applyView, cleanView as cleanAnyView, resolveView, viewChange as changeAnyView, viewProblem, withoutFocus, type View } from "../shared/views";
import { checkRecords, previewProblem, resultDataProblem, serviceChangeProblem, serviceDataProblem } from "../shared/validation";
import { SERVICE_ERRORS, SERVICE_ID, SERVICE_METHOD, type ServiceCaller, type ServiceChange, type ServiceChangeNotice, type ServiceErrorCode, type ServiceState } from "../shared/services";
import { summaryMarkdown } from "../shared/summary";
import { offerings } from "../shared/actions";
import { checkExpect, isFieldExpect, type FieldExpect } from "../shared/expect";
import { withCatalogValues, withoutUnusedCatalogs } from "../shared/catalogs";
import { DEFAULT_PREFERENCES, formatNewerDateStyles, formatTree, localToday, preferencesOf, samePreferences, setLocalPreferences, validTimeZone, type Preferences } from "../shared/formats";
import { AsyncLocalStorage } from "node:async_hooks";
import { resolve, sep } from "node:path";
import {
  CAPABILITIES,
  LIMITS,
  SDK_VERSION,
  SECRET_NAME,
  type MigrationRequest,
} from "../shared/package";
export * from "../shared/package";

export type {
  Node,
  Cell,
  Column,
  Row,
  GroupLabel,
  Action,
  Field,
  EnvironmentEntry,
  Tone,
  Hue,
  Dot,
  DotColor,
  Tag,
  Mark,
  TextStyle,
  Segment,
  Target,
  Section,
  TagKey,
  TagCatalog,
  TagSearchAnswer,
  TagValueDetail,
  TagValue,
  OptionItem,
  Filter,
  EventPayloads,
  Dialog,
  LogLine,
  Message,
  ToolStatus,
  Suggestion,
  Meter,
  DetailItem,
  TimelineEntry,
  Manifest,
  HostMessage,
  PluginMessage,
  ToastAction,
  ViewState,
  ViewDeclaration,
  Effect,
  ActionDeclaration,
  FormDeclaration,
  FormFieldDeclaration,
  RecurrenceChoice,
  PreviewMark,
  PreviewSummary,
  SummaryChip,
  SummaryChange,
  SummaryGroup,
  SummaryRow,
  SummarySubject,
  SummaryChoice,
  SummaryChoiceItem,
  Declarations,
  HistoryDeclaration,
  RecordChange,
  RevertRecord,
  HistoryNodeActor,
  HistoryNodeRecord,
  FilledHistory,
  Origin,
  ComposerVoice,
  VoiceState,
  VoiceStandbyState,
  VoiceStopReason,
  InView,
  Line,
  LineAction,
  LineUrgency,
  Facts,
  FactValue,
  FactDeclaration,
  Rule,
  When,
  Choice,
  ChoiceSource,
  FieldType,
  TableDeclaration,
  ListDeclaration,
  FilterDeclaration,
  SurfaceDeclaration,
  DialogDeclaration,
  VocabularyEntry,
  Vocabularies,
  PageSidebar,
  SidebarItem,
  SidebarDeclaration,
} from "../shared/protocol";
export { declarePlugin, type ActionDefinition, type DeclaredPlugin, type DialogDefinition, type DialogOptions, type FactDefinition, type FieldDefinition, type FormDefinition, type FormOptions, type PluginDeclaration, type RuleDefinition, type SidebarDefinition, type SurfaceDefinition, type TableDefinition, type VocabularyDefinition, type WhenDefinition } from "./declare";
export { declarationProblem, fillTemplate, fitsTemplate, isDeclared, passes, renderProblem } from "../shared/declared";
export { DECLARED_LIMITS, FIELD_TYPES, HUES, LINE_LIMITS, LINE_URGENCIES, MAX_SECTION_DEPTH, MAX_SIDEBAR_ITEMS, PERSON, PREVIEW_LIMITS, RECORD_LIMITS, RESERVED_EVENTS, SCREEN_ROLES, SUMMARY_LIMITS, TAG_SEARCH_LIMITS } from "../shared/protocol";
export type { ScreenDeclaration, ScreenRole } from "../shared/protocol";

/**
 * Thrown from `onRevert` to refuse a revert, with a message the person reads ("#12 moved again
 * since."): nothing was put back. Any other error is a failed revert.
 */
export class InvalidInput extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidInput";
  }
}
/**
 * A service call that failed (capability `services`): `code` says why (`ServiceErrorCode`), the
 * message what to tell people. A provider's method throws one to fail a call with its own code,
 * such as `busy`; `InvalidInput` fails it as `invalid`, any other error as `failed`.
 */
export class ServiceCallError extends Error {
  constructor(
    readonly code: ServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ServiceCallError";
  }
}
export {
  apiServes,
  SERVICE_API,
  SERVICE_ERRORS,
  SERVICE_ID,
  SERVICE_METHOD,
  SERVICE_NEEDS,
  type ManifestServices,
  type ServiceCaller,
  type ServiceChange,
  type ServiceChangeNotice,
  type ServiceError,
  type ServiceErrorCode,
  type ServiceProvider,
  type ServiceProvision,
  type ServiceState,
  type ServiceUse,
} from "../shared/services";
export { applyView, cleanView, MAX_FOCUS, resolveView, selectedOf, viewProblem, withoutFocus, type View } from "../shared/views";
export { leastUsedHue } from "../shared/hues";
export { FIELD_EXPECT, sameFieldValue, type FieldExpect } from "../shared/expect";
export { duration, fullStamp, relative, stamp } from "../shared/time";
export {
  agentTyped,
  convertQuantity,
  CURRENCIES,
  CURRENCY_CODES,
  currencyOf,
  currencySymbol,
  DATE_STYLES,
  DEFAULT_PREFERENCES,
  formatDate,
  formatDateTime,
  formatDay,
  formatMonth,
  formatMonthDay,
  formatMoney,
  formatNumber,
  formatQuantity,
  formatStamp,
  formatTime,
  formatTimeOfDay,
  formatTree,
  formatTyped,
  formatWeekdayDate,
  isTyped,
  LANGUAGES,
  localDateOf,
  localDateParts,
  localToday,
  monthName,
  parseMoney,
  parseNumber,
  plainText,
  plainTyped,
  REGION_CODES,
  REGIONS,
  regionOf,
  typed,
  TYPED_KINDS,
  TYPED_LIMITS,
  UNITS,
  weekdayName,
  type Currency,
  type DateParts,
  type DateStyle,
  type Formatted,
  type Language,
  type Measurement,
  type Money,
  type Preferences,
  type Quantity,
  type RegionFormat,
  type TextValue,
  type TypedValue,
} from "../shared/formats";
export {
  describeRecurrence,
  isLocalDate,
  isRecurrence,
  nextOccurrence,
  occurrences,
  parseRecurrence,
  RECURRENCE_FREQS,
  RECURRENCE_LIMITS,
  recurrenceProblem,
  WEEKDAYS,
  type Recurrence,
  type RecurrenceFreq,
  type Weekday,
} from "../shared/recurrence";
export {
  CANCEL_WHEN,
  CLOSED_OUTCOMES,
  FACET_ID,
  FACET_LIMITS,
  facetsProblem,
  isFacets,
  isLinkPolicy,
  linkMemoryProblem,
  linkPolicyProblem,
  POLICY_RULES,
  reconcile,
  RECORD_DATE_KINDS,
  RECORD_EXISTENCES,
  RECORD_PHASES,
  RECORD_STATUSES,
  recordDateOn,
  type CancelWhen,
  type ClosedOutcome,
  type ItemOutcome,
  type LinkedItem,
  type LinkMemory,
  type LinkPolicy,
  type PolicyRule,
  type ReconcileContext,
  type Reconciliation,
  type RecordCondition,
  type RecordDate,
  type RecordDateKind,
  type RecordExistence,
  type RecordFacets,
  type RecordPhase,
  type RecordPhaseFacet,
  type RecordProgress,
  type RecordStatus,
  type RecordStatusFacet,
} from "./facets";

/** This plugin's own folder for data (settings, state, logs). Toolbelt creates it. */
export function dataDir(): string {
  return (
    process.env.TOOLBELT_DATA_DIR ??
    `${process.env.TMPDIR ?? "/tmp"}/toolbelt-data/${process.env.TOOLBELT_PLUGIN ?? "plugin"}`
  );
}

/**
 * The command that reaches this ToolBelt's agent interface (`[bun, cli, "--socket", path]`), for a
 * plugin that starts an AI agent and gives it ToolBelt's MCP server: append `"mcp"` (and
 * `"--client", name`). Undefined when ToolBelt has no CLI to offer.
 */
export function agentCommand(): string[] | undefined {
  try {
    const command = JSON.parse(process.env.TOOLBELT_AGENT_COMMAND ?? "null");
    return Array.isArray(command) && command.every((c) => typeof c === "string") ? command : undefined;
  } catch {
    return undefined;
  }
}

export function packageRoot(): string {
  return process.env.TOOLBELT_PACKAGE_ROOT ?? process.cwd();
}
export function payload(relative: string): string {
  const root = resolve(packageRoot(), "payload");
  const path = resolve(root, relative);
  if (!path.startsWith(root + sep))
    throw new Error("payload path escapes package");
  return path;
}
export function asset(name: string): string {
  if (!/^[\w.-]+$/.test(name)) throw new Error("invalid asset name");
  return `asset:${process.env.TOOLBELT_PLUGIN}@${process.env.TOOLBELT_PLUGIN_VERSION}/${name}`;
}
export function defineMigration(
  run: (
    ctx: MigrationRequest & { progress(text: string): void },
  ) => void | Promise<void>,
) {
  void (async () => {
    const line = (await Bun.stdin.text()).trim();
    try {
      const request = JSON.parse(line) as MigrationRequest;
      if (
        request.type !== "migrate" ||
        !request.targetDir ||
        !request.transactionId
      )
        throw new Error("invalid migration request");
      await run({
        ...request,
        progress: (text) =>
          console.log(JSON.stringify({ type: "migration-progress", text })),
      });
      console.log(JSON.stringify({ type: "migration-complete" }));
    } catch (error) {
      console.log(
        JSON.stringify({ type: "migration-failed", error: String(error) }),
      );
      process.exitCode = 1;
    }
  })();
}

/**
 * The plugin's secrets in the macOS Keychain, kept by ToolBelt (capability `secrets`, declared in
 * toolbelt.json). Read a value when you use it, such as when starting a process that needs an API
 * key; don't copy it into settings, trees, logs or files. Names are 1–128 letters, digits and
 * `. _ / -`; values are non-empty text up to `LIMITS.secretBytes`. Calls reject when the host
 * lacks the capability, the manifest doesn't declare it, or the Keychain refuses.
 */
export type Secrets = {
  /** The value, or null when there's no such secret. */
  get(name: string): Promise<string | null>;
  has(name: string): Promise<boolean>;
  /** Saves (or replaces) a secret. Refused in probe mode. */
  set(name: string, value: string): Promise<void>;
  /** Deletes a secret; deleting one that doesn't exist is fine. Refused in probe mode. */
  delete(name: string): Promise<void>;
};

/**
 * Services of other plugins (capability `services`, with the ones it calls in the manifest's
 * `services.uses`; docs/plugins.md, "Services"). ToolBelt passes each call to the provider the person
 * allowed this plugin to use, and says who is calling.
 */
export type Services = {
  /**
   * Calls `method` of `service` with `params` (JSON, at most `LIMITS.serviceBytes`) and resolves
   * with the provider's answer. Rejects with a `ServiceCallError` whose `code` says why: the
   * service isn't available or allowed (`ctx.services.state` says which), too many calls wait,
   * no answer came in `LIMITS.serviceMs`, or the provider refused or failed the call. Have a
   * fallback for each: the person decides whether the provider is there.
   */
  call<T = unknown>(service: string, method: string, params?: unknown): Promise<T>;
  /** Whether it can call `service` now, as ToolBelt last said (`onServiceState` says when it changes). */
  state(service: string): ServiceState;
  /**
   * Tells the consumers of a service this plugin provides that its data changed (capability
   * `services.changes`): the `ids` it changed, or without them, anything. Send it once the change is
   * committed, so a consumer that asks again gets the new state. It carries no data: consumers ask
   * through their own calls. With `caller`, only that consumer hears it (for a provider that keeps
   * each caller's data apart); otherwise every consumer allowed to use it from this plugin. Sent
   * from a method answering a call, its consumer hears it as `yours`. At most
   * `LIMITS.serviceChangeIds` ids, each non-empty and at most `LIMITS.serviceChangeIdLength`
   * characters. Returns false and sends nothing without the capability, for a service it doesn't
   * provide (`services` in `definePlugin`), before it's ready, in probe mode or in a preview, and for
   * ids or a caller over the limits.
   */
  notify(service: string, change?: ServiceChangeNotice, options?: { caller?: { plugin: string; repo?: string } }): boolean;
};

/** A call a provider's method is answering: the service, the method and who called (set by ToolBelt). */
export type ServiceCall = { service: string; method: string; caller: ServiceCaller };

/**
 * A service the plugin provides (listed in the manifest's `services.provides`): its methods, each
 * answering one call with JSON (at most `LIMITS.serviceBytes`), and `forget`, which deletes what it
 * keeps for a caller. Keep each caller's data apart by `caller.plugin`: callers see only their own.
 */
export type ServiceDefinition = {
  methods: Record<string, (params: unknown, call: ServiceCall, ctx: Context) => unknown | Promise<unknown>>;
  /**
   * Deletes everything kept for `caller` (the person removed it with its data, or stopped allowing
   * it and chose to delete what it left). ToolBelt asks again at the next start until it resolves.
   */
  forget?: (caller: ServiceCaller, ctx: Context) => void | Promise<void>;
};

/** A voice session the person started on a composer (`ui.voice`): where, and on which device. */
export type VoiceStart = Omit<Extract<HostMessage, { type: "voice-start" }>, "type">;
/** A clip finished playing or was cut short (host clock, ms since the epoch). */
export type VoicePlayed = Omit<Extract<HostMessage, { type: "voice-played" }>, "type">;
/** Talking back on a voice session (capability `ui.voice`). Calls without the capability do nothing. */
export type Voice = {
  /**
   * Play mono PCM16 samples at `rate` Hz on the session's device, after what's already queued.
   * A clip (say, one sentence) can come in several calls; `last` on its final one, so the host
   * reports it in `voice.played`. Large buffers are split into chunks for you.
   */
  play(session: string, clip: string, pcm: Int16Array, options: { rate: number; last?: boolean }): void;
  /** Play quieter while someone talks over it, or at full volume again. */
  duck(session: string, on: boolean): void;
  /** Stop playing now and drop what's queued (clips not finished are reported `stopped`). */
  flush(session: string): void;
  /** End the conversation: the host closes the microphone and plays its closing tone. */
  end(session: string): void;
  /**
   * Listen for the plugin's call word while no conversation is on (capability
   * `ui.voice-standby`), or stop (null). The person allows it once; `voice.standby` says whether
   * ToolBelt listens, and each time it does, `voice.start` comes with `standby`. Ask again after
   * every start of the plugin. `composer` is the one a call talks to, `label` what it listens for.
   */
  standby(on: { surface: string; composer: string; label: string } | null): void;
  /**
   * The call word was heard in this standby session: ToolBelt opens the conversation on the Mac
   * (`voice.start` with `called`). The standby session's audio goes on until the conversation's
   * own begins (`voice.stop`), so what's said right after the call word isn't lost.
   */
  call(session: string): void;
};

export type Context = {
  /** Probe startup must avoid external side effects; final activation uses active mode. */
  readonly mode: "probe" | "active";
  /** Negotiated host capabilities; authors provide fallbacks for unavailable optional features. */
  readonly capabilities: ReadonlySet<string>;
  /**
   * Sandbox mode (`TOOLBELT_SANDBOX=1`): ToolBelt is testing this plugin. Use fakes and scratch data
   * under `dataDir()`; never run real commands that change the system, reach the network or real
   * accounts, or read private data. False on older hosts and in normal use.
   */
  readonly sandbox: boolean;
  /** Re-render open surfaces (all, or the ones named), every open instance of each. */
  invalidate(...surfaces: string[]): void;
  badge(value: number | string | null): void;
  /**
   * Say what the plugin has for the person right now (capability `ui.lines`): each call replaces
   * the lines before it, and `[]` clears them. Call it whenever they change, not on a timer.
   * ToolBelt shows every plugin's lines together in the menu bar popover and on paired devices,
   * most pressing first. A line's button sends its `id` as an event with surface "lines" and
   * `{ rowId }`: the line's id; it must be a declared action that isn't `destructive`. Answer it
   * with a toast to say what happened (its button, such as Undo, shows on the handled line); for a
   * `leaves` button, show your screen with `navigate` and finish there. Returns false (and sends
   * nothing) when the host lacks the `ui.lines` capability.
   */
  lines(lines: Line[]): boolean;
  /**
   * A short notification in the main window. `action` adds a button that sends its event with
   * surface "toast"; with `ui.toast-key` its `key` (such as `"cmd+z"`) presses it too. Its id
   * must be declared in `actions`, or the toast shows without the button.
   */
  toast(
    text: string,
    tone?: "default" | "success" | "error",
    action?: ToastAction,
  ): void;
  /** Put text on the clipboard. */
  copy(text: string): void;
  /**
   * Show one of this plugin's screens (its manifest id, without `screen:`) on the screen that sent
   * the event being handled, optionally selecting the row/list item with id `select`. Call it
   * while handling an event (`onEvent`, including a toast button): the host ignores navigation
   * that isn't tagged with an event it sent shortly before. Returns false (and sends nothing) when
   * the host lacks the `navigate` capability.
   *
   * With `plugin`, it shows another installed plugin's screen instead, selecting `select` there
   * (an id that plugin uses, as a service it provides tells you). Returns false without the
   * `navigate.plugins` capability; the host ignores it when that plugin isn't installed and on, or
   * doesn't declare the screen.
   */
  navigate(screen: string, options?: { select?: string; plugin?: string }): boolean;
  /**
   * Say the person is done with row `row` (it went out of their way: watched, scheduled,
   * settled), on the screen that sent the event being handled. Where that row is selected, a
   * table beside its details drawer selects the row that took its place (the next one in its
   * section, else the previous); where details open in a sheet over the list (a phone), the sheet
   * closes and nothing stays selected. Call it while handling an event; the host ignores it
   * otherwise, and for an agent's events. Returns false (and sends nothing) when the host lacks
   * the `move-on` capability.
   */
  moveOn(row: string): boolean;
  /**
   * Chooses `item` in a page sidebar declared in `views[surface].sidebar` (capability
   * `ui.page-sidebar`), as if that instance's screen had chosen it: after adding an item, say, to
   * show it. `instance`: the person's screens by default; from `onEvent`, `info.instance` is the
   * one that sent the event. Returns false (and changes nothing) when the sidebar isn't declared,
   * the instance isn't open or the plugin's `onView` refuses it.
   */
  selectItem(surface: string, sidebar: string, item: string, instance?: string): boolean;
  /** Surfaces with at least one open instance: poll and watch only for these. */
  readonly open: ReadonlySet<string>;
  /**
   * The screen the person has open in ToolBelt's main window (capability `in-view`, declared in
   * the manifest): its plugin and screen by manifest id, with the names people read. Null when
   * the main window shows none of a plugin's screens (Settings, History, no window open), on
   * hosts without the capability and for plugins that don't declare it. A floating window is
   * never in view: it sits over what is. With several screens (the Mac's window, paired devices)
   * it is the one used last. `onInView` says when it changes.
   */
  readonly inView: InView | null;
  /**
   * The person's language and region preferences (capability `preferences`, declared in the
   * manifest): region format, first day of the week, measurement system, time zone, default
   * currency and language. Set before `start`; `onPreferences` says when they change. On hosts
   * without the capability and for plugins that don't declare it, US English formats at the
   * process's time zone. Pass them to `formatMoney`, `formatDate` and the other format functions
   * for text the plugin writes itself (notifications, lines, files); on screens, prefer typed
   * values (`typed.money(…)`), which ToolBelt formats. Count "today", "overdue" and times of day
   * by `preferences.timeZone`, the person's pick, not the process's own zone: `ctx.today()`, and
   * the format functions given these preferences. Once ToolBelt sends them, format functions
   * called without preferences use them too.
   */
  readonly preferences: Preferences;
  /** Today's date ("YYYY-MM-DD") in the person's time zone (`preferences.timeZone`). */
  today(): string;
  /** The plugin's secrets in the Keychain (capability `secrets`). */
  readonly secrets: Secrets;
  /** Other plugins' services it uses (capability `services`). */
  readonly services: Services;
  /** Voice sessions (capability `ui.voice`): play audio, duck, flush, end. */
  readonly voice: Voice;
  /**
   * Reports what the event being handled changed, one row (and field) at a time, for the person's
   * history (docs/plugins.md, "History"): `row` (with `rowTitle`, what to call a row no screen
   * names, such as "Upkeep settings"), `field` (its label as the person reads it), `from`
   * and `to` (display text, cut at `RECORD_LIMITS.text` characters), `kind` (`add` or `remove` for
   * a whole row) and, for actions declared `revertible: true`, `revert`: JSON `onRevert` gets back. The
   * SDK sends them with the event's result when it's handled (at most `RECORD_LIMITS.records`).
   * Mark values that mustn't be shown `sensitive`; never record a secret. Ignored outside an event
   * handler (logged once), and in `onPreview`. Report records for a field event only when you can
   * say more than the field did: the host records form fields itself when you don't.
   */
  recorded(change: RecordChange): void;
  /**
   * Re-read `views`, `actions` and `forms` (those that are functions) and send the declarations to
   * the host. Call it when the data they come from changed, such as filters built from labels the
   * person edits. The SDK does it itself once `start` has resolved.
   */
  declare(): void;
};

/** An instance of a surface: which one, and whether the person or an agent opened it. */
export type InstanceInfo = { instance: string; origin: Origin };

/**
 * What an event is about beyond its surface: its id, which instance sent it, whether the person
 * or an agent (`agent`: its client name) did, and that instance's view.
 */
export type EventInfo = { id: string; instance: string; origin: Origin; agent?: string; view: View };

/**
 * What `onEvent` returns: nothing (handled), `false` (not handled) or `{ data }`: JSON of at most
 * `LIMITS.resultBytes` for whoever sent the event, such as created ids or a started job's id.
 * `{ unchanged: true }` (capability `event.unchanged`): the request was understood and nothing
 * changed, because it was so already (the relation is there, the task is in that state). ToolBelt
 * journals no change for it and tells an agent "already so" instead of "done". Not for a request
 * the plugin can't perform: that is `false`, or an `InvalidInput` saying what to do instead.
 */
export type EventResult = void | false | { data?: unknown; unchanged?: boolean };

/** What `onRevert` is about: the revert's id (toasts and records sent while it runs carry it) and who asked (the person). */
export type RevertInfo = { id: string; origin: "person" };

/**
 * What `onPreview` returns: light Markdown prose (bold, italics, code, lists and paragraphs; at
 * most `PREVIEW_LIMITS.text` characters), a structured `summary` the approval draws as its
 * headline (`PreviewSummary`, `SUMMARY_LIMITS`; capability `agent.preview-summary`, on hosts
 * without it the SDK sends the summary as prose when there's no `text`), and optional marks on
 * what changes in the target's details (at most `PREVIEW_LIMITS.marks`); `{ unavailable }` with a
 * reason the person reads; or null: no preview for this payload.
 */
export type PreviewResult = { text: string; summary?: PreviewSummary; marks?: PreviewMark[] } | { text?: string; summary: PreviewSummary; marks?: PreviewMark[] } | { unavailable: string } | null;

/** Where a tag search comes from: the surface whose picker asked and its instance (the person's). */
export type TagSearchInfo = { surface: string; instance: string };

/**
 * What `onTagSearch` returns: values of the catalog, best first (`TagSearchAnswer`); the host
 * shows those the person's words didn't already match, at most `TAG_SEARCH_LIMITS.values`, under
 * `label` (default "More matches"), with `note` as a quiet line (why nothing more was found).
 * Null: nothing to add.
 */
export type TagSearchResult = TagSearchAnswer | null;

type Declared<T> = Record<string, T> | ((ctx: Context) => Record<string, T>);

export type PluginDefinition = {
  prepare?: (
    reason: string,
    ctx: Context,
  ) =>
    | { ready: boolean; reason?: string }
    | Promise<{ ready: boolean; reason?: string }>;
  stop?: (ctx: Context) => void | Promise<void>;
  /**
   * Surface → its view controls and their starting values. The SDK keeps each instance's view,
   * applies its `search`, `filter`, `filter-arrange`, `sort` and page-control `field` events
   * itself (they don't reach `onEvent`), fills the tree's `search.query`, filters' `selected`,
   * tables' `sort` and controls' `value` from it, and tells the host so it can save the person's.
   * `options` limits the values a filter or control takes. A function is read at the handshake,
   * after `start` and on `ctx.declare()`, for view controls that come from data (a filter per label).
   */
  views?: Declared<ViewDeclaration>;
  /**
   * Action id → what running it does (`effect`), for every action id the plugin's trees and toasts
   * use, on any surface. Built-in event names (`RESERVED_EVENTS`) can't be action ids. Static, or a
   * function read like `views`.
   */
  actions?: Declared<ActionDeclaration>;
  /** Form id → its `effect`, for every `form` node and every page control that isn't a view control. */
  forms?: Declared<FormDeclaration>;
  /**
   * Declared mode (capability `agent.declared-map`): what `declarePlugin` returned. It gives
   * `actions` and `forms` (don't pass them too), each screen's purpose, tables, facts and dialogs,
   * and the vocabularies, which the SDK reads after `start` and before every render and sends when
   * they changed. ToolBelt computes the plugin's map for agents from it and refuses a render that
   * doesn't match it.
   */
  declared?: DeclaredPlugin;
  /**
   * How ToolBelt snapshots the data folder after changes (docs/plugins.md, "History"):
   * `exclude` lists folders in it that are never snapshotted (caches, anything rebuilt), relative
   * and `/`-separated; `snapshots: false` turns snapshots (and restoring them) off. Sent with the
   * other declarations; hosts without snapshots ignore it.
   */
  history?: HistoryDeclaration;
  /**
   * Surface → its UI, rendered once per open instance. Surfaces: `screen:<id>` and, for a
   * floating plugin (manifest `floating`), `floating`, whose tree is a `floating` node.
   */
  render: Record<string, (ctx: Context, view: View) => Node | Promise<Node>>;
  /**
   * An event (an action, a field change, a selection). The SDK answers the host with its outcome
   * once this settles: see `EventResult`; a thrown error is reported as the event's error. Toasts,
   * clipboard text and navigation sent while it runs belong to this event.
   */
  onEvent?: (
    surface: string,
    name: string,
    payload: any,
    ctx: Context,
    event: EventInfo,
  ) => EventResult | Promise<EventResult>;
  /**
   * Describe what an agent's run of an action declared `preview: true` would do, before the person
   * is asked to allow it (same arguments as `onEvent`; `event.origin` is "agent"). Return
   * `PreviewResult`. It must not change anything: while it runs, the SDK ignores `invalidate`,
   * `badge`, `toast`, `copy`, `navigate`, `declare` and secret writes (logging each once), and the
   * plugin must not change its data. A thrown error counts as unavailable, without a reason. The
   * host waits at most 2 s, and messages are handled in order, so keep it quick.
   */
  onPreview?: (
    surface: string,
    name: string,
    payload: any,
    ctx: Context,
    event: EventInfo,
  ) => PreviewResult | Promise<PreviewResult>;
  /**
   * Capability `ui.tag-search`: rank the values of catalog `catalog` (one the page gives with
   * `search: true`) for `query`, what the person typed in a picker over it (trimmed, at least
   * `TAG_SEARCH_LIMITS.queryMin` characters), such as the tasks closest to it in meaning. Return
   * `TagSearchResult`: values the catalog details, best first. It runs alongside events, may wait
   * on a service, and must not change anything. The host waits at most `TAG_SEARCH_LIMITS.ms`
   * (2 s) and shows nothing more after that; a thrown error is logged and shows nothing. Hosts
   * without the capability never call it.
   */
  onTagSearch?: (catalog: string, query: string, ctx: Context, info: TagSearchInfo) => TagSearchResult | Promise<TagSearchResult>;
  /**
   * Put back one record of an action declared `revertible: true`: the person reverted it from their
   * history. `record` is what the plugin reported (`row`, `kind`, `field`, `from`, `to`; no `from`
   * or `to` when it was sensitive) with its `revert` payload, when it was made (`at`), its journal
   * entry (`seq`), the action (`name`) and surface it came from. Check the row is still as the
   * record left it, put it back and report what changed with `ctx.recorded` (the revert is a new
   * change in the history). Throw `InvalidInput` to refuse ("#12 moved again since."); return
   * false when it isn't yours to revert. Without `onRevert`, reverts are refused.
   */
  onRevert?: (record: RevertRecord, ctx: Context, event: RevertInfo) => void | false | Promise<void | false>;
  /**
   * An instance's view is about to change (a view event, the host setting it, or an instance
   * opening with a view), before it renders. Return false to refuse: the instance keeps its view
   * (an opening one starts from the declared defaults) and the host is told.
   */
  onView?: (surface: string, view: View, ctx: Context) => void | false;
  /**
   * Voice conversations on composers with `voice` (capability `ui.voice`). `start`: the person
   * tapped the microphone; `audio`: its mono PCM16 at the session's `rate`, about every 60 ms;
   * `played`: a clip the plugin sent finished or was cut short; `mute`: the person muted the
   * microphone (no audio meanwhile) or unmuted it; `stop`: the session ended on the
   * host's side (the person ended it, or their device went away). Voice messages are handled in
   * order among themselves, apart from events, so a slow event doesn't hold up the audio (and
   * the other way round): keep `audio` quick and do heavy work off it. With `ui.voice-standby`,
   * `start` also comes for a session that only listens for the call word (`start.standby`), and
   * `standby` says whether ToolBelt listens now, or why not (`until`: while paused, till when).
   */
  voice?: {
    start?: (start: VoiceStart, ctx: Context) => void | Promise<void>;
    audio?: (session: string, pcm: Int16Array, ctx: Context) => void | Promise<void>;
    played?: (played: VoicePlayed, ctx: Context) => void | Promise<void>;
    mute?: (session: string, on: boolean, ctx: Context) => void | Promise<void>;
    stop?: (session: string, reason: VoiceStopReason, ctx: Context) => void | Promise<void>;
    standby?: (state: VoiceStandbyState, until: number | undefined, ctx: Context) => void | Promise<void>;
  };
  /**
   * Services it provides, by id (capability `services`, each listed in the manifest's
   * `services.provides`). Calls arrive once it's ready and run alongside events and each other.
   */
  services?: Record<string, ServiceDefinition>;
  /**
   * Whether it can call a service it uses changed (capability `services`):
   * `ctx.services.state(service)` already holds `status`. Called as soon as the host says so.
   */
  onServiceState?: (service: string, status: ServiceState, ctx: Context) => void;
  /**
   * A provider of a service it uses says its data changed (capability `services.changes`): the
   * `ids` it changed, or `all` when anything may have (`ServiceChange`). Ask again through
   * `ctx.services.call` and `invalidate` what shows it; `yours`: every change in it was made while
   * the provider answered this plugin's own call, so it may already know. It isn't an event: it runs
   * alongside events, ToolBelt ignores a navigation or move on from it, and it shouldn't toast (the
   * person did nothing). ToolBelt keeps none while the
   * plugin isn't running: treat `onServiceState` reaching `available` (also at start) as "anything
   * may have changed". Hosts without the capability never call it.
   */
  onServiceChange?: (service: string, change: ServiceChange, ctx: Context) => void | Promise<void>;
  /** Called once after the host said hello. */
  start?: (ctx: Context) => void | Promise<void>;
  /**
   * The screen in view changed (capability `in-view`): `ctx.inView` already holds `inView`. Called
   * as soon as the host says so, also while an event is being handled.
   */
  onInView?: (inView: InView | null, ctx: Context) => void;
  /**
   * The person's preferences changed (capability `preferences`): `ctx.preferences` already holds
   * them. The SDK renders every open screen again afterwards; re-send what else the plugin wrote
   * with them, such as lines. Called as soon as the host says so, also while an event is being
   * handled.
   */
  onPreferences?: (preferences: Preferences, ctx: Context) => void;
  /** An instance of a surface opened (every instance; `ctx.open` already lists the surface). */
  onOpen?: (surface: string, ctx: Context, info: InstanceInfo) => void;
  /** An instance of a surface closed (`ctx.open` no longer lists the surface once its last one has). */
  onClose?: (surface: string, ctx: Context, info: InstanceInfo) => void;
};

const LAZY = Symbol.for("toolbelt.lazyPane");
type LazyPane = Node[] & { [LAZY]?: () => Node[] };

/**
 * A row's details drawer (`Row.pane`) built only when someone may look at it (capability
 * `ui.lazy-panes`): ToolBelt asks for the drawers of the rows a screen has selected (and those
 * beside them) and of the rows an agent reads or acts on, and the SDK calls `build` for those
 * alone, in the render that sends them. Every other row goes without its drawer (`lazyPane`), so
 * a table of thousands of rows stays small and quick to render. `build` runs synchronously in the
 * render, with the same data the rest of the tree saw. On a host without the capability, every
 * row's drawer is built, as with a plain `pane`.
 *
 *   rows: tasks.map((t) => ({ id: String(t.id), cells, pane: lazyPane(() => taskPane(t)) }))
 */
export function lazyPane(build: () => Node[]): Node[] {
  const marker: LazyPane = [];
  Object.defineProperty(marker, LAZY, { value: build });
  return marker;
}

/**
 * A rendered tree with its `lazyPane` drawers filled or dropped: a requested row (table id → row
 * ids) gets its drawer built, every other one is marked `lazyPane` without it. Without the host
 * capability (`all`), every drawer is built. A drawer that throws shows the error in its place.
 * The plugin's own objects are never changed (a plugin may reuse rows across renders): what
 * changes is copied, the rest is shared.
 */
function resolvePanes<T>(tree: T, requested: Record<string, string[]> | undefined, all: boolean, only?: string): T {
  const build = (fn: () => Node[]): Node[] => {
    try {
      return fn();
    } catch (e) {
      return [{ type: "empty", icon: "triangle-alert", title: "These details failed to render", description: String((e as Error)?.message ?? e) }];
    }
  };
  const row = (r: unknown, wanted: Set<string> | undefined): unknown => {
    if (!r || typeof r !== "object" || Array.isArray(r)) return r;
    const o = r as { id?: unknown; pane?: LazyPane; lazyPane?: boolean; children?: unknown };
    const fn = Array.isArray(o.pane) ? o.pane[LAZY] : undefined;
    let out: Record<string, unknown> = o;
    if (fn) {
      const { pane: _, ...rest } = o;
      // `only`: the one row (or a row standing in for it) whose drawer is wanted, in any table.
      const wantedHere = only !== undefined ? o.id === only || (o as { context?: unknown }).context === only : typeof o.id === "string" && !!wanted?.has(o.id);
      out = all ? { ...rest, pane: build(fn) } : { ...rest, lazyPane: true, ...(wantedHere ? { pane: build(fn) } : {}) };
    }
    const pane = Array.isArray(out.pane) ? walk(out.pane) : out.pane;
    const children = Array.isArray(o.children) ? rows(o.children, wanted) : o.children;
    if (pane !== out.pane || children !== o.children) out = { ...out, pane, ...(children !== undefined ? { children } : {}) };
    if (out.pane === undefined) delete out.pane;
    return out;
  };
  const rows = (list: unknown[], wanted: Set<string> | undefined): unknown[] => {
    const next = list.map((r) => row(r, wanted));
    return next.some((r, i) => r !== list[i]) ? next : list;
  };
  const walk = (v: unknown): unknown => {
    if (!v || typeof v !== "object") return v;
    if (Array.isArray(v)) {
      const next = v.map(walk);
      return next.some((x, i) => x !== v[i]) ? next : v;
    }
    const o = v as Record<string, unknown>;
    let out: Record<string, unknown> | null = null;
    for (const [k, child] of Object.entries(o)) {
      if (!child || typeof child !== "object") continue;
      const next =
        k === "rows" && o.type === "table" && Array.isArray(child)
          ? rows(child, typeof o.id === "string" && requested?.[o.id] ? new Set(requested[o.id]) : undefined)
          : walk(child);
      if (next !== child) (out ??= { ...o })[k] = next;
    }
    return out ?? o;
  };
  return walk(tree) as T;
}

/**
 * The field a `field` event names in a tree (its form, field id and drawer row), with only that
 * row's drawer built; null when the tree doesn't show it.
 */
function shownField(tree: Node, payload: unknown): Field | null {
  const p = payload as { form?: unknown; field?: unknown; rowId?: unknown } | null;
  if (!p || typeof p !== "object" || typeof p.form !== "string" || typeof p.field !== "string") return null;
  const row = typeof p.rowId === "string" ? p.rowId : undefined;
  const resolved = resolvePanes(tree, undefined, false, row ?? "\0none");
  const spot = offerings(resolved).fields.find((f) => !f.control && f.form === p.form && f.field.id === p.field && f.row === row);
  return spot ? (spot.field as Field) : null;
}

/** Whether an instance belongs to the person or an agent. */
const originOf = (instance: string): Origin => (instance === PERSON ? "person" : "agent");
const hasView = (state: ViewState) => Object.keys(state).length > 0;
/** Section focus (`ui.section-focus`) is the person's: an agent's instance never has one. */
const cleanView = (declared: Parameters<typeof cleanAnyView>[0], view: unknown, instance: string): ViewState =>
  instance === PERSON ? cleanAnyView(declared, view) : withoutFocus(cleanAnyView(declared, view));

/**
 * The tree with every `select` field drawn as a segmented control (`appearance: "segmented"`)
 * drawn as a dropdown instead: what hosts without `ui.segmented-field` accept. Copies only what changes.
 */
export function withoutSegmentedFields(tree: Node): Node {
  const walk = (v: unknown): unknown => {
    if (!v || typeof v !== "object") return v;
    if (Array.isArray(v)) {
      const next = v.map(walk);
      return next.some((x, i) => x !== v[i]) ? next : v;
    }
    const o = v as Record<string, unknown>;
    if (o.type === "select" && o.appearance === "segmented" && Array.isArray(o.options)) {
      const { appearance: _, ...rest } = o;
      return rest;
    }
    let out: Record<string, unknown> | null = null;
    for (const [k, child] of Object.entries(o)) {
      if (!child || typeof child !== "object") continue;
      const next = walk(child);
      if (next !== child) (out ??= { ...o })[k] = next;
    }
    return out ?? o;
  };
  return walk(tree) as Node;
}

/**
 * The tree with every form drawn as a row of fields (`appearance: "row"`) drawn as usual instead:
 * what hosts without `ui.form-row` accept. Copies only what changes.
 */
export function withoutRowForms(tree: Node): Node {
  const walk = (v: unknown): unknown => {
    if (!v || typeof v !== "object") return v;
    if (Array.isArray(v)) {
      const next = v.map(walk);
      return next.some((x, i) => x !== v[i]) ? next : v;
    }
    const o = v as Record<string, unknown>;
    if (o.type === "form" && o.appearance === "row" && Array.isArray(o.fields)) {
      const { appearance: _, ...rest } = o;
      return rest;
    }
    let out: Record<string, unknown> | null = null;
    for (const [k, child] of Object.entries(o)) {
      if (!child || typeof child !== "object") continue;
      const next = walk(child);
      if (next !== child) (out ??= { ...o })[k] = next;
    }
    return out ?? o;
  };
  return walk(tree) as Node;
}

export function definePlugin(
  def: PluginDefinition,
  io: {
    write?: (line: string) => void;
    input?: AsyncIterable<Uint8Array>;
    /** Overrides `ctx.sandbox` (read from `TOOLBELT_SANDBOX` otherwise), for fake hosts. */
    sandbox?: boolean;
  } = {},
) {
  const write = io.write ?? ((line: string) => void process.stdout.write(line));
  const send = (m: PluginMessage) => write(JSON.stringify(m) + "\n");
  const open = new Set<string>();
  /** Surface → instance → its view state. */
  const instances = new Map<string, Map<string, ViewState>>();
  /** `${surface}\n${instance}` → the rows whose `lazyPane` drawers it asked for (`panes`). */
  const panes = new Map<string, Record<string, string[]>>();
  const capabilities = new Set<string>();
  let inView: InView | null = null;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let preferences: Preferences = { ...DEFAULT_PREFERENCES, timeZone: validTimeZone(zone) ? zone : DEFAULT_PREFERENCES.timeZone };
  const last = new Map<string, string>();
  let pending: Set<string> | "all" | null = null;
  let declarations: Declarations = { views: {}, actions: {}, forms: {} };
  const read = <T,>(d: Declared<T> | undefined): Record<string, T> => (typeof d === "function" ? d(ctx) : d) ?? {};
  // A revertible action goes out as both `revertible` and the older `revert`, which hosts before
  // `revertible` read (and later hosts read either).
  const wire = (actions: Record<string, ActionDeclaration>) =>
    Object.fromEntries(Object.entries(actions).map(([id, a]) => [id, isRevertible(a) ? { ...a, revertible: true, revert: true } : a]));
  if (def.declared && (def.actions || def.forms)) throw new Error("definePlugin: with `declared`, actions and forms come from the declaration: don't pass them too");
  const readDeclarations = () =>
    (declarations = def.declared
      ? { views: read(def.views), ...def.declared.declarations, actions: wire(def.declared.declarations.actions), ...(def.history ? { history: def.history } : {}) }
      : { views: read(def.views), actions: wire(read(def.actions)), forms: read(def.forms), ...(def.history ? { history: def.history } : {}) });
  /** The vocabularies last sent, as JSON. */
  let sentVocabularies: string | undefined;
  /** Reads the vocabularies again and sends them when they changed: before the render that shows the change. */
  const syncVocabularies = () => {
    if (!def.declared || !capabilities.has("agent.declared-map")) return;
    def.declared.refresh();
    let vocabularies;
    try {
      vocabularies = def.declared.vocabularies();
    } catch (e) {
      console.error(`toolbelt sdk: reading the vocabularies failed: ${String((e as Error)?.message ?? e)}`);
      return;
    }
    const json = JSON.stringify(vocabularies);
    if (json === sentVocabularies) return;
    sentVocabularies = json;
    write(`{"type":"vocabularies","vocabularies":${json}}\n`);
  };
  const views = () => declarations.views;

  // A preview running: effects called from its async context are ignored, each logged once.
  const previewing = new AsyncLocalStorage<Set<string>>();
  /** True (and logs once per preview) when an effect is called while a preview runs. */
  const quiet = (effect: string) => {
    const logged = previewing.getStore();
    if (!logged) return false;
    if (!logged.has(effect)) {
      logged.add(effect);
      console.error(`toolbelt sdk: ${effect} ignored: onPreview must not change anything`);
    }
    return true;
  };

  // The event being handled: messages sent from its handler's async context while it runs carry
  // its id. Timers and other work started elsewhere (or still running after it) carry none.
  const handling = new AsyncLocalStorage<string>();
  let running: string | undefined;
  /** Records `ctx.recorded` collected for the event running now. */
  let collected: RecordChange[] = [];
  let strayRecord = false;
  const tag = () => {
    const id = handling.getStore();
    return id !== undefined && id === running ? { event: id } : {};
  };

  /** Secret requests waiting for the host's answer. */
  const secretRequests = new Map<string, { resolve: (m: Extract<HostMessage, { type: "secret" }>) => void; timer: ReturnType<typeof setTimeout> }>();
  let secretId = 0;
  const secretRequest = (op: "get" | "has" | "set" | "delete", name: string, value?: string) =>
    new Promise<Extract<HostMessage, { type: "secret" }>>((resolve, reject) => {
      if (!capabilities.has("secrets")) return reject(new Error("This ToolBelt doesn't keep plugin secrets (no secrets capability)"));
      if (typeof name !== "string" || !SECRET_NAME.test(name)) return reject(new Error("A secret's name is 1–128 letters, digits and . _ / -"));
      if (op === "set" && (typeof value !== "string" || value === "" || Buffer.byteLength(value) > LIMITS.secretBytes))
        return reject(new Error(`A secret's value is non-empty text of at most ${LIMITS.secretBytes} bytes`));
      const requestId = `s${++secretId}`;
      // The Keychain may wait for the person to answer a macOS prompt; give up eventually.
      const timer = setTimeout(() => {
        secretRequests.delete(requestId);
        reject(new Error("ToolBelt didn't answer the secret request"));
      }, 150_000);
      secretRequests.set(requestId, {
        timer,
        resolve: (m) => (m.ok ? resolve(m) : reject(new Error(m.error ?? "The secret request failed"))),
      });
      send({ type: "secret", requestId, op, name, ...(op === "set" ? { value } : {}) });
    });
  const secrets: Secrets = {
    get: async (name) => (await secretRequest("get", name)).value ?? null,
    has: async (name) => (await secretRequest("has", name)).exists === true,
    set: async (name, value) => {
      if (quiet("secrets.set")) return;
      await secretRequest("set", name, value);
    },
    delete: async (name) => {
      if (quiet("secrets.delete")) return;
      await secretRequest("delete", name);
    },
  };

  /** Service calls waiting for the host's answer, by this plugin's call id. */
  const serviceCalls = new Map<string, { resolve: (data: unknown) => void; reject: (e: ServiceCallError) => void; timer: ReturnType<typeof setTimeout> }>();
  let serviceCallId = 0;
  /** What the host last said about each service it uses. */
  const serviceStates = new Map<string, ServiceState>();
  /** The host call a provider's method is answering: change signals sent from it carry its id (`yours`). */
  const answering = new AsyncLocalStorage<string>();
  /** It said `ready` since the last hello: ToolBelt takes change signals. */
  let isReady = false;
  /** Logs why a change signal wasn't sent, and says false. */
  const unsent = (why: string) => {
    console.error(`toolbelt sdk: ctx.services.notify sent nothing: ${why}`);
    return false;
  };
  const services: Services = {
    call: <T,>(service: string, method: string, params?: unknown) =>
      new Promise<T>((resolve, reject) => {
        const fail = (code: ServiceErrorCode, text: string) => reject(new ServiceCallError(code, text));
        if (!capabilities.has("services")) return fail("unavailable", "This ToolBelt doesn't pass service calls (no services capability)");
        if (typeof service !== "string" || !SERVICE_ID.test(service)) return fail("invalid", `${String(service)} isn't a service id`);
        if (typeof method !== "string" || !SERVICE_METHOD.test(method)) return fail("invalid", `${String(method)} isn't a method name`);
        const problem = serviceDataProblem(params);
        if (problem) return fail(problem.includes("limit") ? "too-large" : "invalid", `The params can't be sent: ${problem}`);
        const id = `c${++serviceCallId}`;
        // ToolBelt answers every call in `LIMITS.serviceMs`; this only covers a host that went away.
        const timer = setTimeout(() => {
          serviceCalls.delete(id);
          fail("timeout", "ToolBelt didn't answer the service call");
        }, LIMITS.serviceMs + 5000);
        serviceCalls.set(id, { resolve: (data) => resolve(data as T), reject, timer });
        send({ type: "service-call", id, service, method, ...(params !== undefined ? { params: JSON.parse(JSON.stringify(params)) } : {}) });
      }),
    state: (service) =>
      serviceStates.get(service) ??
      (capabilities.has("services")
        ? { state: "unavailable", reason: "ToolBelt hasn't said yet whether it can be used" }
        : { state: "unavailable", reason: "This ToolBelt doesn't pass service calls (no services capability)" }),
    notify(service, change, options) {
      if (quiet("services.notify") || !capabilities.has("services.changes") || ctx.mode === "probe" || !isReady) return false;
      if (typeof service !== "string" || !def.services || !Object.hasOwn(def.services, service)) return unsent(`it doesn't provide ${String(service)}`);
      const ids = change?.ids;
      if (ids !== undefined && (!Array.isArray(ids) || ids.length > LIMITS.serviceChangeIds || ids.some((id) => typeof id !== "string" || id === "" || id.length > LIMITS.serviceChangeIdLength)))
        return unsent(`ids are at most ${LIMITS.serviceChangeIds} non-empty strings of at most ${LIMITS.serviceChangeIdLength} characters`);
      const caller = options?.caller;
      if (caller !== undefined && (typeof caller?.plugin !== "string" || !/^[a-z0-9][a-z0-9-]{0,127}$/.test(caller.plugin) || (caller.repo !== undefined && (typeof caller.repo !== "string" || caller.repo === "" || caller.repo.length > 200))))
        return unsent("caller needs a plugin id, and a repo of at most 200 characters when given");
      const call = answering.getStore();
      send({
        type: "service-notify",
        service,
        ...(ids?.length ? { ids: [...new Set(ids)] } : {}),
        ...(caller ? { caller: { plugin: caller.plugin, ...(caller.repo !== undefined ? { repo: caller.repo } : {}) } } : {}),
        ...(call !== undefined ? { call } : {}),
      });
      return true;
    },
  };
  /** Answers a host `service-call` with the provider's method, or why it couldn't. */
  const runServiceCall = async (msg: Extract<HostMessage, { type: "service-call" }>) => {
    const answer = (m: { ok: true; data?: unknown } | { ok: false; error: { code: ServiceErrorCode; message: string } }) =>
      send({ type: "service-result", id: msg.id, ...m } as PluginMessage);
    const failed = (code: ServiceErrorCode, text: string) => answer({ ok: false, error: { code, message: text.slice(0, 1000) } });
    const provided = def.services && Object.hasOwn(def.services, msg.service) ? def.services[msg.service] : undefined;
    const method = provided && Object.hasOwn(provided.methods, msg.method) ? provided.methods[msg.method] : undefined;
    if (!method) return failed("unknown", provided ? `${msg.service} has no method ${msg.method}` : `This plugin doesn't provide ${msg.service}`);
    try {
      const data = await answering.run(msg.id, () => method(msg.params, { service: msg.service, method: msg.method, caller: msg.caller }, ctx));
      const problem = serviceDataProblem(data);
      if (problem) {
        console.error(`toolbelt sdk: ${msg.service}.${msg.method}'s answer was dropped: ${problem}`);
        return failed(problem.includes("limit") ? "too-large" : "failed", `Its answer can't be sent: ${problem}`);
      }
      answer(data === undefined ? { ok: true } : { ok: true, data: JSON.parse(JSON.stringify(data)) });
    } catch (e) {
      if (e instanceof ServiceCallError && (SERVICE_ERRORS as readonly string[]).includes(e.code)) return failed(e.code, message(e));
      if (e instanceof InvalidInput || (e as Error)?.name === "InvalidInput") return failed("invalid", message(e) || "refused");
      console.error(`toolbelt sdk: ${msg.service}.${msg.method} failed: ${message(e)}`);
      failed("failed", message(e) || "failed");
    }
  };
  /** Deletes what the provider keeps for a caller, when the host asks (`service-forget`). */
  const runServiceForget = async (msg: Extract<HostMessage, { type: "service-forget" }>) => {
    const provided = def.services && Object.hasOwn(def.services, msg.service) ? def.services[msg.service] : undefined;
    try {
      await provided?.forget?.(msg.caller, ctx);
      send({ type: "service-result", id: msg.id, ok: true });
    } catch (e) {
      console.error(`toolbelt sdk: forgetting ${msg.caller.plugin} in ${msg.service} failed: ${message(e)}`);
      send({ type: "service-result", id: msg.id, ok: false, error: { code: "failed", message: (message(e) || "failed").slice(0, 1000) } });
    }
  };

  const renderInstance = async (surface: string, instance: string, state: ViewState) => {
    const fn = def.render[surface];
    if (!fn) return;
    const declared = views()[surface];
    const view = resolveView(declared, state, instance);
    let tree: Node;
    try {
      const focus = instance === PERSON && capabilities.has("ui.section-focus") ? { last: state.lastFocus } : undefined;
      tree = resolvePanes(applyView(await fn(ctx, view), view, declared, focus), panes.get(`${surface}\n${instance}`), !capabilities.has("ui.lazy-panes"));
      // Catalogs only draw keys' values: one no key in this tree names (its drawers and dialogs
      // closed) isn't sent. Hosts without `ui.catalog-values` get keys' values listed.
      tree = withoutUnusedCatalogs(tree);
      if (!capabilities.has("ui.catalog-values")) tree = withCatalogValues(tree);
      // Hosts without `ui.segmented-field` draw segmented selects as dropdowns.
      if (!capabilities.has("ui.segmented-field")) tree = withoutSegmentedFields(tree);
      // Hosts without `ui.form-row` draw a row form as usual: a field to a row.
      if (!capabilities.has("ui.form-row")) tree = withoutRowForms(tree);
      // Hosts without `ui.typed-values` get typed values as text, formatted by `ctx.preferences`.
      if (!capabilities.has("ui.typed-values")) tree = formatTree(tree, preferences) as Node;
      // Hosts without `ui.date-styles` get dates in the newer styles ("day", "weekday", "month") as text.
      else if (!capabilities.has("ui.date-styles")) tree = formatNewerDateStyles(tree, preferences);
    } catch (e) {
      tree = {
        type: "empty",
        icon: "triangle-alert",
        title: "This view failed to render",
        description: String((e as Error)?.message ?? e),
      };
    }
    // The instance may have closed while rendering.
    if (!instances.get(surface)?.has(instance)) return;
    const json = JSON.stringify(tree);
    const key = `${surface}\n${instance}`;
    if (last.get(key) === json) return;
    last.set(key, json);
    write(
      `{"type":"render","surface":${JSON.stringify(surface)},"instance":${JSON.stringify(instance)},"tree":${json}}\n`,
    );
  };

  const flush = async () => {
    const which =
      pending === "all"
        ? [...open]
        : [...(pending ?? [])].filter((s) => open.has(s));
    pending = null;
    if (which.length) syncVocabularies();
    for (const surface of which)
      for (const [instance, state] of [...(instances.get(surface) ?? [])])
        await renderInstance(surface, instance, state);
  };

  const ctx: Context = {
    mode: process.env.TOOLBELT_LIFECYCLE_MODE === "probe" ? "probe" : "active",
    capabilities,
    sandbox: io.sandbox ?? process.env.TOOLBELT_SANDBOX === "1",
    invalidate(...surfaces) {
      if (quiet("invalidate")) return;
      const wasIdle = pending === null;
      if (surfaces.length === 0 || pending === "all") pending = "all";
      else {
        pending ??= new Set();
        for (const s of surfaces) pending.add(s);
      }
      // Coalesce bursts of invalidations into one render pass.
      if (wasIdle) queueMicrotask(() => void flush());
    },
    badge: (value) => void (quiet("badge") || send({ type: "badge", value })),
    lines(lines) {
      if (quiet("lines") || !capabilities.has("ui.lines")) return false;
      send({ type: "lines", lines });
      return true;
    },
    toast: (text, tone, action) => void (quiet("toast") || send({ type: "toast", text, tone, action, ...tag() })),
    copy: (text) => void (quiet("copy") || send({ type: "clipboard", text, ...tag() })),
    navigate(screen, options) {
      if (quiet("navigate") || !capabilities.has("navigate")) return false;
      if (options?.plugin !== undefined && !capabilities.has("navigate.plugins")) return false;
      send({ type: "navigate", screen, ...(options?.select !== undefined && { select: options.select }), ...(options?.plugin !== undefined && { plugin: options.plugin }), ...tag() });
      return true;
    },
    moveOn(row) {
      if (quiet("moveOn") || !capabilities.has("move-on")) return false;
      send({ type: "moveOn", row, ...tag() });
      return true;
    },
    open,
    selectItem(surface, sidebar, item, instance = PERSON) {
      if (quiet("selectItem")) return false;
      const declared = views()[surface];
      const state = instances.get(surface)?.get(instance);
      if (!state || !declared?.sidebar || !Object.hasOwn(declared.sidebar, sidebar) || typeof item !== "string" || !item) return false;
      if (state.sidebar?.[sidebar] === item) return true;
      return changeView(surface, instance, { ...state, sidebar: { ...state.sidebar, [sidebar]: item } }) === null;
    },
    get inView() {
      return inView;
    },
    get preferences() {
      return preferences;
    },
    today: () => localToday(preferences),
    secrets,
    services,
    recorded(change) {
      if (previewing.getStore()) return void quiet("recorded");
      const id = handling.getStore();
      if (id === undefined || id !== running) {
        if (!strayRecord) console.error("toolbelt sdk: recorded() ignored: call it while handling an event (onEvent or onRevert)");
        strayRecord = true;
        return;
      }
      collected.push(change);
    },
    voice: {
      play(session, clip, pcm, options) {
        if (quiet("voice") || !capabilities.has("ui.voice")) return;
        const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        // Whole samples per chunk, within LIMITS.voiceChunk characters of base64.
        const step = Math.floor(LIMITS.voiceChunk / 4) * 3;
        const rate = options.rate;
        if (!bytes.length) {
          if (options.last) send({ type: "voice-audio", session, clip, pcm: "", rate, last: true });
          return;
        }
        for (let i = 0; i < bytes.length; i += step) {
          const end = Math.min(bytes.length, i + step);
          send({ type: "voice-audio", session, clip, pcm: Buffer.from(bytes.subarray(i, end)).toString("base64"), rate, ...(options.last && end === bytes.length ? { last: true } : {}) });
        }
      },
      duck: (session, on) => void (quiet("voice") || !capabilities.has("ui.voice") || send({ type: "voice-duck", session, on })),
      flush: (session) => void (quiet("voice") || !capabilities.has("ui.voice") || send({ type: "voice-flush", session })),
      end: (session) => void (quiet("voice") || !capabilities.has("ui.voice") || send({ type: "voice-end", session })),
      standby: (on) => void (quiet("voice") || !capabilities.has("ui.voice-standby") || send(on ? { type: "voice-standby", on: true, surface: on.surface, composer: on.composer, label: on.label.slice(0, 60) } : { type: "voice-standby", on: false })),
      call: (session) => void (quiet("voice") || !capabilities.has("ui.voice-standby") || send({ type: "voice-call", session })),
    },
    declare() {
      if (quiet("declare")) return;
      send({ type: "declarations", declarations: readDeclarations() });
      // Declared ids may have gone: each instance keeps only what is still declared.
      for (const [surface, of] of instances)
        for (const [instance, state] of of) of.set(instance, cleanView(views()[surface], state, instance));
      ctx.invalidate();
    },
  };

  /** Tells the host an instance keeps its view, and why; it renders again so every screen shows it. */
  const refuseView = (surface: string, instance: string, reason: string) => {
    const state = instances.get(surface)?.get(instance) ?? {};
    send({ type: "view", surface, instance, view: state, refused: reason });
    last.delete(`${surface}\n${instance}`);
    ctx.invalidate(surface);
    return reason;
  };

  /**
   * Changes an open instance's view, unless a value is outside the declared options or `onView`
   * refuses it. Returns why it was refused, or null.
   */
  const changeView = (surface: string, instance: string, requested: unknown): string | null => {
    const of = instances.get(surface);
    if (!of?.has(instance)) return null;
    const declared = views()[surface];
    const problem = viewProblem(declared, requested);
    if (problem) return refuseView(surface, instance, problem);
    const state = cleanView(declared, requested, instance);
    if (def.onView?.(surface, resolveView(declared, state, instance), ctx) === false)
      return refuseView(surface, instance, "the plugin refused this view");
    of.set(instance, state);
    send({ type: "view", surface, instance, view: state });
    ctx.invalidate(surface);
    return null;
  };

  const result = (id: string, outcome: { handled: boolean; error?: string; data?: unknown; records?: RecordChange[]; conflict?: { value?: unknown }; unchanged?: boolean }) =>
    send({ type: "result", id, ...outcome });
  /**
   * The records collected while an event ran, checked as the host checks them (those that don't
   * fit are dropped and logged); none when it wasn't handled.
   */
  const takeRecords = (handled: boolean, name: string): { records?: RecordChange[] } => {
    const raw = collected;
    collected = [];
    if (!handled || !raw.length) return {};
    const { records, problems } = checkRecords(raw);
    for (const problem of problems) console.error(`toolbelt sdk: a record of ${JSON.stringify(name)} was dropped: ${problem}`);
    return records.length ? { records } : {};
  };
  const message = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 1000);

  /**
   * Whether the field an agent's event changes still holds what the change was made from: a fresh
   * render of the instance (without its view applied, so a filter doesn't hide the row) with only
   * the event's row's drawer built. The payload to handle, its value re-based for a tags field's
   * other tags (`checkExpect`), or the conflict to answer with.
   */
  const expected = async (surface: string, instance: string, state: ViewState, payload: unknown, expect: FieldExpect): Promise<{ payload: unknown } | { error: string; conflict: { value?: unknown } }> => {
    const fn = def.render[surface];
    if (!fn) return { payload };
    let field: Field | null;
    try {
      field = shownField(await fn(ctx, resolveView(views()[surface], state, instance)), payload);
    } catch (e) {
      return { error: `conflict: the screen failed to render, so the change wasn't checked or made (${message(e)})`, conflict: {} };
    }
    if (!field) return { error: "conflict: the field isn't shown anymore", conflict: {} };
    const value = (payload as { value?: unknown }).value;
    const checked = checkExpect(field, expect, value, field.value);
    if ("conflict" in checked) {
      const now = (field as { value?: unknown }).value;
      return { error: `conflict: ${JSON.stringify(field.label || field.id)} changed since it was read`, conflict: resultDataProblem(now) ? {} : { value: now } };
    }
    return { payload: checked.value === value ? payload : { ...(payload as object), value: checked.value } };
  };

  /** Runs an event and answers it with its result. */
  const runEvent = async (msg: Extract<HostMessage, { type: "event" }>) => {
    const instance = typeof msg.instance === "string" ? msg.instance : PERSON;
    const origin: Origin = msg.origin === "agent" ? "agent" : "person";
    const id = typeof msg.id === "string" ? msg.id : "";
    const declared = views()[msg.surface];
    const state = instances.get(msg.surface)?.get(instance);
    // A section focus is the person's to set, on a host that draws it.
    const focusing = msg.name === "section-focus" && (instance !== PERSON || origin === "agent" || !capabilities.has("ui.section-focus"));
    const next = state && !focusing ? changeAnyView(declared, state, msg.name, msg.payload) : null;
    if (next) {
      const refused = changeView(msg.surface, instance, next);
      return result(id, refused === null ? { handled: true } : { handled: false, error: `refused: ${refused}` });
    }
    if (!def.onEvent) return result(id, { handled: false });
    // An agent's field change made from a value it read (`expect`): checked against the screen as
    // it renders now, in the plugin's event order, so nothing changed by someone else is overwritten.
    let payload = msg.payload;
    if (msg.name === "field" && isFieldExpect(msg.expect)) {
      const checked = await expected(msg.surface, instance, state ?? {}, msg.payload, msg.expect);
      if ("conflict" in checked) return result(id, { handled: false, error: checked.error, conflict: checked.conflict });
      payload = checked.payload;
    }
    const info: EventInfo = {
      id,
      instance,
      origin,
      ...(origin === "agent" && typeof msg.agent === "string" ? { agent: msg.agent } : {}),
      view: resolveView(declared, state ?? {}, instance),
    };
    running = id;
    collected = [];
    try {
      const outcome = await handling.run(id, () => def.onEvent!(msg.surface, msg.name, payload, ctx, info));
      if (outcome === false) return result(id, { handled: false, ...takeRecords(false, msg.name) });
      const data = outcome && typeof outcome === "object" ? outcome.data : undefined;
      // Understood, and so already: no change, so no records either.
      if (outcome && typeof outcome === "object" && outcome.unchanged === true) return result(id, { handled: true, ...(capabilities.has("event.unchanged") ? { unchanged: true } : {}), ...(data !== undefined && !resultDataProblem(data) ? { data } : {}), ...takeRecords(false, msg.name) });
      const problem = resultDataProblem(data);
      if (problem) return result(id, { handled: true, error: `onEvent's result: ${problem}`, ...takeRecords(true, msg.name) });
      result(id, { handled: true, ...(data !== undefined ? { data } : {}), ...takeRecords(true, msg.name) });
    } catch (e) {
      result(id, { handled: true, error: message(e) || "the handler failed", ...takeRecords(true, msg.name) });
    } finally {
      running = undefined;
      collected = [];
    }
  };

  /**
   * Puts back one record (`onRevert`) and answers with a result: handled with the records it made,
   * not handled with the refusal (`InvalidInput`, or no handler), handled with an error when it failed.
   */
  const runRevert = async (msg: Extract<HostMessage, { type: "revert" }>) => {
    const id = typeof msg.id === "string" ? msg.id : "";
    if (!def.onRevert) return result(id, { handled: false, error: "this plugin can't revert changes" });
    running = id;
    collected = [];
    try {
      const outcome = await handling.run(id, () => def.onRevert!(msg.record, ctx, { id, origin: "person" }));
      if (outcome === false) return result(id, { handled: false, ...takeRecords(false, "revert") });
      result(id, { handled: true, ...takeRecords(true, msg.record?.name ?? "revert") });
    } catch (e) {
      if (e instanceof InvalidInput || (e as Error)?.name === "InvalidInput") return result(id, { handled: false, error: message(e) || "refused", ...takeRecords(false, "revert") });
      result(id, { handled: true, error: message(e) || "the revert failed", ...takeRecords(true, msg.record?.name ?? "revert") });
    } finally {
      running = undefined;
      collected = [];
    }
  };

  /**
   * Describes an agent event without running it: `onPreview`'s answer, checked against the limits.
   * No handler, null, a thrown error or an answer over the limits: no preview (the last two are
   * logged). Effects called meanwhile are ignored.
   */
  const runPreview = async (msg: Extract<HostMessage, { type: "preview" }>) => {
    const id = typeof msg.id === "string" ? msg.id : "";
    const answer = (a: { text?: string; summary?: PreviewSummary; marks?: PreviewMark[]; unavailable?: string }) => send({ type: "preview", id, ...a });
    if (!def.onPreview) return answer({});
    const instance = typeof msg.instance === "string" ? msg.instance : PERSON;
    const declared = views()[msg.surface];
    const info: EventInfo = {
      id,
      instance,
      origin: "agent",
      ...(typeof msg.agent === "string" ? { agent: msg.agent } : {}),
      view: resolveView(declared, instances.get(msg.surface)?.get(instance) ?? {}, instance),
    };
    try {
      const r = await previewing.run(new Set(), () => def.onPreview!(msg.surface, msg.name, msg.payload, ctx, info));
      if (!r || typeof r !== "object") return answer({});
      // A host that can't draw a summary gets it as prose, unless the plugin wrote its own.
      const summarized = !("unavailable" in r) && r.summary !== undefined && !capabilities.has("agent.preview-summary");
      const out =
        "unavailable" in r
          ? { unavailable: String(r.unavailable).slice(0, 1000) }
          : {
              ...(r.text !== undefined ? { text: r.text } : summarized && r.summary ? { text: summaryMarkdown(r.summary).slice(0, PREVIEW_LIMITS.text) } : {}),
              // A host that can't draw choices gets the summary without them.
              ...(r.summary !== undefined && !summarized ? { summary: r.summary.choices && !capabilities.has("agent.summary-choices") ? (({ choices: _, ...rest }) => rest)(r.summary) : r.summary } : {}),
              ...(r.marks !== undefined ? { marks: r.marks } : {}),
            };
      if (!("unavailable" in out) && out.text === undefined && out.summary === undefined) {
        console.error(`toolbelt sdk: onPreview's result for ${JSON.stringify(msg.name)} was dropped: it has neither text nor a summary`);
        return answer({});
      }
      // Checked as it is sent: keys set to undefined (`will: touched ? "change" : undefined`) go.
      const sent = JSON.parse(JSON.stringify(out)) as typeof out;
      const problem = previewProblem(sent);
      if (problem) {
        console.error(`toolbelt sdk: onPreview's result for ${JSON.stringify(msg.name)} was dropped: ${problem}`);
        return answer({});
      }
      answer(sent);
    } catch (e) {
      console.error(`toolbelt sdk: onPreview failed for ${JSON.stringify(msg.name)}: ${message(e)}`);
      answer({});
    }
  };

  /**
   * Answers a picker's search of a catalog: `onTagSearch`'s values (strings, each once, at most
   * `TAG_SEARCH_LIMITS.values`), heading and note cut to their limits. No handler, null or a thrown
   * error (logged): nothing to add.
   */
  const runTagSearch = async (msg: Extract<HostMessage, { type: "tag-search" }>) => {
    const id = typeof msg.id === "string" ? msg.id : "";
    const answer = (a: Partial<TagSearchAnswer>) => send({ type: "tag-search", id, ...a });
    if (!def.onTagSearch) return answer({});
    try {
      const r = await def.onTagSearch(String(msg.catalog), String(msg.query), ctx, { surface: String(msg.surface), instance: typeof msg.instance === "string" ? msg.instance : PERSON });
      if (!r || typeof r !== "object") return answer({});
      const values = Array.isArray(r.values) ? [...new Set(r.values.filter((v): v is string => typeof v === "string" && v.length <= 1000))].slice(0, TAG_SEARCH_LIMITS.values) : [];
      const cut = (t: unknown, most: number) => (typeof t === "string" && t.trim() ? (t.trim().length > most ? `${t.trim().slice(0, most - 1)}…` : t.trim()) : undefined);
      const label = cut(r.label, TAG_SEARCH_LIMITS.label);
      const note = cut(r.note, TAG_SEARCH_LIMITS.note);
      answer({ ...(values.length ? { values } : {}), ...(label ? { label } : {}), ...(note ? { note } : {}) });
    } catch (e) {
      console.error(`toolbelt sdk: onTagSearch failed for ${JSON.stringify(msg.catalog)}: ${message(e)}`);
      answer({});
    }
  };

  const handle = async (msg: HostMessage) => {
    switch (msg.type) {
      case "hello": {
        capabilities.clear();
        isReady = false;
        for (const capability of msg.capabilities ?? ["ui.core"])
          capabilities.add(capability);
        if (msg.protocol !== PROTOCOL_VERSION)
          throw new Error("incompatible host protocol");
        if (msg.preferences !== undefined) preferences = preferencesOf(msg.preferences, preferences);
        setLocalPreferences(preferences);
        send({
          type: "hello",
          protocol: PROTOCOL_VERSION,
          sdk: SDK_VERSION,
          capabilities: [...CAPABILITIES],
          declarations: readDeclarations(),
        });
        const greeted = JSON.stringify(declarations);
        await def.start?.(ctx);
        // Declarations that come from data loaded in start: send them without a manual declare().
        if (JSON.stringify(readDeclarations()) !== greeted) send({ type: "declarations", declarations });
        sentVocabularies = undefined;
        syncVocabularies();
        send({ type: "ready" });
        isReady = true;
        break;
      }
      case "prepare": {
        const result = (await def.prepare?.(msg.reason, ctx)) ?? {
          ready: true,
        };
        send({ type: "prepared", requestId: msg.requestId, ...result });
        break;
      }
      case "shutdown":
        await def.stop?.(ctx);
        break;
      case "open": {
        const instance = typeof msg.instance === "string" ? msg.instance : PERSON;
        const info: InstanceInfo = { instance, origin: originOf(instance) };
        const declared = views()[msg.surface];
        let of = instances.get(msg.surface);
        if (!of) instances.set(msg.surface, (of = new Map()));
        // The person's saved view loses what's no longer declared or allowed; an agent's view is
        // refused instead when a value is outside the declared options.
        const wanted = cleanView(declared, msg.view, instance);
        of.set(instance, {});
        last.delete(`${msg.surface}\n${instance}`); // a new viewer needs the full tree
        open.add(msg.surface);
        def.onOpen?.(msg.surface, ctx, info);
        let refused = instance === PERSON ? null : viewProblem(declared, msg.view);
        if (!refused && hasView(wanted) && def.onView?.(msg.surface, resolveView(declared, wanted, instance), ctx) === false)
          refused = "the plugin refused this view";
        if (refused) refuseView(msg.surface, instance, refused);
        else of.set(instance, wanted);
        ctx.invalidate(msg.surface);
        break;
      }
      case "close": {
        const instance = typeof msg.instance === "string" ? msg.instance : PERSON;
        const of = instances.get(msg.surface);
        if (!of?.has(instance)) break;
        of.delete(instance);
        last.delete(`${msg.surface}\n${instance}`);
        panes.delete(`${msg.surface}\n${instance}`);
        if (of.size === 0) {
          instances.delete(msg.surface);
          open.delete(msg.surface);
        }
        def.onClose?.(msg.surface, ctx, { instance, origin: originOf(instance) });
        break;
      }
      case "view": {
        // The host sets an instance's view; it gets the cleaned state back (or a refusal).
        changeView(msg.surface, msg.instance, msg.view);
        break;
      }
      case "panes": {
        // Only that instance renders again: the rows whose drawers it shows changed.
        const instance = typeof msg.instance === "string" ? msg.instance : PERSON;
        const state = instances.get(msg.surface)?.get(instance);
        if (!state || !msg.rows || typeof msg.rows !== "object") break;
        const rows: Record<string, string[]> = {};
        for (const [table, ids] of Object.entries(msg.rows))
          if (Array.isArray(ids)) rows[table] = ids.filter((id): id is string => typeof id === "string");
        panes.set(`${msg.surface}\n${instance}`, rows);
        syncVocabularies();
        await renderInstance(msg.surface, instance, state);
        break;
      }
      case "secret": {
        const waiting = secretRequests.get(msg.requestId);
        if (!waiting) break;
        clearTimeout(waiting.timer);
        secretRequests.delete(msg.requestId);
        waiting.resolve(msg);
        break;
      }
      case "service-result": {
        const waiting = serviceCalls.get(msg.id);
        if (!waiting) break;
        clearTimeout(waiting.timer);
        serviceCalls.delete(msg.id);
        if (msg.ok) waiting.resolve(msg.data);
        else
          waiting.reject(
            new ServiceCallError((SERVICE_ERRORS as readonly string[]).includes(msg.error?.code) ? msg.error.code : "failed", String(msg.error?.message ?? "The service call failed")),
          );
        break;
      }
      case "service-state": {
        const status = msg.status;
        if (typeof msg.service !== "string" || !status || typeof status !== "object") break;
        if (JSON.stringify(serviceStates.get(msg.service)) === JSON.stringify(status)) break;
        serviceStates.set(msg.service, status);
        def.onServiceState?.(msg.service, status, ctx);
        break;
      }
      case "service-change": {
        // Checked as strictly as the host checks a provider's signal; it isn't an event, so nothing it sends is tagged to one.
        const problem = serviceChangeProblem(msg);
        if (problem) {
          console.error(`toolbelt sdk: a service change was ignored: ${problem}`);
          break;
        }
        const { type: _t, service, ...change } = msg;
        await def.onServiceChange?.(service, change, ctx);
        break;
      }
      case "service-call":
        await runServiceCall(msg);
        break;
      case "service-forget":
        await runServiceForget(msg);
        break;
      case "event":
        await runEvent(msg);
        break;
      case "preview":
        await runPreview(msg);
        break;
      case "tag-search":
        await runTagSearch(msg);
        break;
      case "revert":
        await runRevert(msg);
        break;
      case "in-view": {
        const v = msg.view;
        const next: InView | null =
          v && typeof v === "object" && typeof v.plugin === "string" && typeof v.screen === "string"
            ? { plugin: v.plugin, name: typeof v.name === "string" ? v.name : v.plugin, screen: v.screen, title: typeof v.title === "string" ? v.title : v.screen }
            : null;
        if (JSON.stringify(next) === JSON.stringify(inView)) break;
        inView = next;
        def.onInView?.(inView, ctx);
        break;
      }
      case "preferences": {
        const next = preferencesOf(msg.preferences, preferences);
        if (samePreferences(next, preferences)) break;
        preferences = next;
        setLocalPreferences(preferences);
        try {
          def.onPreferences?.(preferences, ctx);
        } finally {
          ctx.invalidate();
        }
        break;
      }
      case "voice-start": {
        const { type: _t, ...start } = msg;
        await def.voice?.start?.(start, ctx);
        break;
      }
      case "voice-audio": {
        const b = Buffer.from(msg.pcm, "base64");
        // Copied so the samples are aligned whatever offset Buffer's pool gave them.
        const pcm = new Int16Array(b.byteLength >> 1);
        new Uint8Array(pcm.buffer).set(b.subarray(0, pcm.byteLength));
        await def.voice?.audio?.(msg.session, pcm, ctx);
        break;
      }
      case "voice-played": {
        const { type: _t, ...played } = msg;
        await def.voice?.played?.(played, ctx);
        break;
      }
      case "voice-mute":
        await def.voice?.mute?.(msg.session, msg.on, ctx);
        break;
      case "voice-stop":
        await def.voice?.stop?.(msg.session, msg.reason, ctx);
        break;
      case "voice-standby-state":
        await def.voice?.standby?.(msg.state, msg.until, ctx);
        break;
    }
  };

  const input = io.input ?? Bun.stdin.stream();
  (async () => {
    // Messages are handled one at a time, in order, except secret answers: an event handler (or
    // start) waiting for a secret must get its answer while it's still running. What is in view
    // (`in-view`) and the person's preferences are taken at once too: a long event mustn't leave `ctx.inView` behind. Service
    // messages too: an event may wait on a call's answer, and a provider answers calls alongside
    // its events and each other.
    let queue = Promise.resolve();
    // Voice messages keep their own order, apart from events (a slow event mustn't stall audio).
    let voiceQueue = Promise.resolve();
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of input) {
      const { lines, rest } = splitLines(
        buf + decoder.decode(chunk, { stream: true }),
      );
      buf = rest;
      for (const line of lines) {
        let msg: HostMessage;
        try {
          msg = JSON.parse(line);
        } catch {
          console.error("toolbelt sdk: bad JSON from host");
          continue;
        }
        const message = msg;
        if (message?.type === "secret" || message?.type === "service-result") void handle(message);
        else if (typeof message?.type === "string" && message.type.startsWith("service-")) void handle(message).catch((e) => console.error("toolbelt sdk:", e));
        else if (message?.type === "in-view" || message?.type === "preferences") void handle(message).catch((e) => console.error("toolbelt sdk:", e));
        // A picker's search runs alongside events too: it may wait on a service, and a slow event mustn't make it late.
        else if (message?.type === "tag-search") void handle(message).catch((e) => console.error("toolbelt sdk:", e));
        else if (typeof message?.type === "string" && message.type.startsWith("voice-"))
          voiceQueue = voiceQueue.then(() => handle(message)).catch((e) => console.error("toolbelt sdk:", e));
        else queue = queue.then(() => handle(message)).catch((e) => console.error("toolbelt sdk:", e));
      }
    }
    await queue;
    await voiceQueue;
    // The host closed our stdin: Toolbelt quit or stopped us.
    if (!io.input) process.exit(0);
  })();

  return ctx;
}
export { search, editDistance, type Search } from "./search";
export { validatePackage } from "./package";
