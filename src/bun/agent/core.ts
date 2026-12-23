// The agent interface's core (docs/agent-interface.md): sessions, per-plugin access, the agent's own view
// of plugin surfaces, the registry of agent operations, and the audit log. Transports (the MCP
// socket, the CLI) are adapters over `call`. Agents read through shared instances of each surface
// with a view of their own. They change the person's view (`show_screen`) under a grant the person
// gives on their own screens, and in plugins at `act` they run actions and fill forms in an acting
// instance of their own, with the person approving on ToolBelt's screens wherever it matters.
import { AsyncLocalStorage } from "node:async_hooks";
import { sheetLines } from "../../shared/lines";
import { summaryLines } from "../../shared/summary";
import { defaultScreen, PERSON, screenRole, type Action, type Cell, type Declarations, type Field, type Manifest, type Node, type PreviewSummary, type Row, type ViewDeclaration, type ViewState, type Vocabularies } from "../../shared/protocol";
import type { PluginInfo } from "../../shared/plugin-state";
import { cleanView as cleanAnyView, viewProblem, withoutFocus } from "../../shared/views";

import type { NavigationSelection } from "../../shared/navigation";
import type { EventSettled, EventTag, PreviewAnswer } from "../host";
import { checkEvent, isRefused } from "../../shared/actions";
import { LIMITS } from "../../shared/package";
import { sameFieldValue, type FieldExpect } from "../../shared/expect";
import { declaredMap, mapRules } from "./map";
import { screenMap } from "./generated-map";
import { isDeclared, placeOf } from "../../shared/declared";
import { actionEffect, changes, ruledOutRowAction, ruleRefusal, FILLER_WORDS, detailsDigest, dialogFields, dialogValues, DIALOG_MARKS, missingRequired, requiredText, fillMarks, forAgents, hasWord, keepDetails, nameFits, openDialog, placeMarks, ownRowIds, pressesOnly, rowIds as rowIdSet, rowName, rowTitles, withOccurrences, targetFinder, tellingWords, pickAction, pickForm, sameFill, type KeptDetails, type MissingRow, type MissingValue, type Picked, type PickedForm, type Refusal } from "./act";
import {
	agentSettings,
	atLeast,
	BATCH_STEPS,
	DEFAULT_GRANT,
	declaredAccess,
	effectiveAccess,
	grantEnd,
	GRANT_DURATIONS,
	type AgentAccess,
	type AgentMode,
	type AgentPlugin,
	type AgentSession,
	type AgentSettings,
	type AgentsRequest,
	type AgentsState,
	type AuditEntry,
	type AuditPage,
	type ActionEffect,
	type ApprovalDetails,
	type ChangeApprovalOutcome,
	type ChangePreview,
	type ChangeRequest,
	type ChangeStep,
	type ChangeTarget,
	type TargetSuffix,
	type GrantDuration,
	type NotifyDevice,
	type ShownView,
	type ViewApproval,
	type ViewGrant,
	type WriteGrant,
	worstEffect,
	WRITE_GRANT_DURATIONS,
} from "../../shared/agents";
import { AuditLog } from "./audit";
import type { HistoryEntry, HistoryRecord } from "../../shared/history";
import { labelled, NameRefusal, resolveNames, type NamedView, type ViewNames } from "./names";
import { isTyped, plainText } from "../../shared/formats";
import { cellText, changeText, choices, effectNote, fieldText, findRow, listedRowHits, maskSecrets, oneLine, recordWho, redact, rowText, searchText, stem, treeJson, treeText, when, type Declared, type Hidden, type SearchHit } from "./serialize";
import { offerings, type Offering } from "../../shared/actions";
import { AGENT_TOOLS, BULK_ROWS, CHANGE_TOOLS, HISTORY_BY, type AgentTool } from "../../shared/agent-tools";

/** Agents neither see nor set the person's section focus (`ui.section-focus`). */
const cleanView = (declared: Parameters<typeof cleanAnyView>[0], view: unknown): ViewState => withoutFocus(cleanAnyView(declared, view));

export { BULK_ROWS };

/** The parts of PluginHost the agent interface uses. Instances default to the person's. */
export type AgentHost = {
	list(): PluginInfo[];
	open(plugin: string, surface: string, instance?: string, view?: ViewState): unknown;
	close(plugin: string, surface: string, instance?: string): void;
	/** The instance's cached tree; `error` when its last render was rejected (the tree is then null). */
	snapshot(plugin: string, surface: string, instance?: string): { tree: Node | null; at: number; viewers: number; error?: string } | null;
	/** The surface's view declaration from the plugin's handshake. */
	declaredView(plugin: string, surface: string): ViewDeclaration | null;
	subscribe(listener: {
		plugins(list: PluginInfo[]): void;
		tree(plugin: string, surface: string, tree: Node, instance: string): void;
		toast(plugin: string, text: string, tone?: "default" | "success" | "error", action?: { id: string; label: string }, event?: EventTag): void;
		clipboard?(plugin: string, text: string, event?: EventTag): void;
		navigate?(plugin: string, screen: string, select: string | undefined, event: EventTag): void;
		settled?(event: EventSettled): void;
		view?(plugin: string, surface: string, view: ViewState): void;
		viewRefused?(plugin: string, surface: string, instance: string, reason: string, view: ViewState): void;
	}): () => void;
	/** What a plugin declares its actions and forms do (acting needs it). */
	declarations?(plugin: string): Declarations | null;
	/** A declared-mode plugin's vocabularies as it last sent them. */
	vocabularies?(plugin: string): Vocabularies;
	/** Sets an open agent instance's view (an acting instance's `view`). */
	setView?(plugin: string, surface: string, instance: string, view: ViewState): void;
	/** Asks an open instance for these rows' `lazyPane` drawers (table id → row ids), as `source`; null drops the ask. */
	setPanes?(plugin: string, surface: string, instance: string, source: string, rows: Record<string, string[]> | null): void;
	/**
	 * An agent's event on one of its own instances: its id, or why the host refused it. `expect`: what
	 * a field change was made from (`FieldExpect`), refused as a "conflict: …" when it no longer holds.
	 */
	agentEvent?(plugin: string, surface: string, instance: string, name: string, payload: unknown, actor: { kind: "agent"; client: string; session: string; mode: AgentMode }, approval: "none" | "grant" | "once", expect?: FieldExpect): { id: string } | { refused: string };
	/** Asks the plugin to describe an agent's event before the person is asked to allow it (an approval preview). */
	preview?(plugin: string, surface: string, instance: string, name: string, payload: unknown, actor: { kind: "agent"; client: string; session: string; mode: AgentMode }): Promise<PreviewAnswer>;
};

/** A device that can show ToolBelt: the Mac's window, or a paired device with ToolBelt open. */
export type PersonDevice = { name: string; kind: "mac" | "device"; showing: boolean };

/** The person's screens, for `show_screen`: provided by the app, absent in tests that don't need it. */
export type PersonScreens = {
	/** The Mac (whether its window is open) and each paired device (whether it has ToolBelt open). */
	devices(): PersonDevice[];
	/** Opens the main window on the Mac. */
	openWindow(): void;
	/** Shows a plugin screen on every person's screen that is open, optionally with a row selected (and its details open). */
	navigate(plugin: string, screen: string, selection?: NavigationSelection): void;
	/** The person's current view of a surface. */
	view(plugin: string, surface: string): ViewState;
	/** Sets the person's view of a surface: applied at once where it's open, else saved for next time. */
	setView(plugin: string, surface: string, view: ViewState): void;
};

/** What an agent asks to see: the person's own view, or its own (declared defaults overlaid). */
export type ViewInput = "person" | { search?: string; filters?: Record<string, string[]>; sort?: Record<string, string | null>; controls?: Record<string, string>; /** Page sidebar id → the item to show (`ui.page-sidebar`). */ sidebar?: Record<string, string> };

export type InstalledSummary = {
	id: string;
	name: string;
	version: string;
	repo?: string;
	enabled: boolean;
	phase?: string;
	availableVersion?: string;
	/** Why this ToolBelt can't run the available version ("Needs ToolBelt 0.55.0 or newer"). */
	availableBlocked?: string;
	channel?: string;
	/** The manifest's `agent.access`. */
	declared: AgentAccess;
};

export type AgentCoreOptions = {
	host: AgentHost;
	settings(): AgentSettings;
	save(next: AgentSettings): void;
	/** `location`: the app bundle (or source folder) answering, so agents can tell builds apart. */
	/** `sandbox`: plugins run in sandbox mode, on fakes (docs/plugins.md, "Sandbox mode"). */
	app(): { name: string; version: string; channel: string; developmentProfile: string | null; sandbox?: boolean; location?: string | null };
	appUpdate?(): { available: string | null; lastChecked: number | null };
	installed?(): InstalledSummary[];
	auditFile: string;
	socket: string;
	command: string[] | null;
	/** Why `command` may not keep working (a development build), shown in Settings → Agent Access. */
	commandWarning?: string | null;
	/** Settings → Agent Access changed. */
	changed(state: AgentsState): void;
	/**
	 * An agent's change that needed the person's approval (asked once, or covered by a grant) was
	 * just sent to its plugin: once per action or form fill, each step of a batch on its own. The app
	 * plays the action sound on every screen (`src/bun/approval-chime.ts`).
	 */
	acted?(): void;
	/**
	 * Push notifications' reach for Settings: whether remote access is on, and the paired devices
	 * that turned them on (`src/bun/approval-notify.ts`). None without it.
	 */
	notifyDevices?(): { remote: boolean; subscribed: NotifyDevice[] };
	/** How long the agent keeps a surface open after its last read (ms). Default 60 s. */
	holdMs?: number;
	/** How long a read waits for a surface's first render (ms). Default 4 s. */
	renderWaitMs?: number;
	/** The clock for relative times in plugin content ("in 2h"). Tests fix it; default `Date.now`. */
	now?: () => number;
	/** The person's screens; without them `show_screen` is unavailable. */
	person?: PersonScreens;
	/** How long `show_screen`, `run_action` and `fill_form` wait for the person to answer (ms). Default 60 s. */
	approvalMs?: number;
	/**
	 * How long a change's approval may wait in all, from when the agent asked, while the person
	 * inspects its details (ms): each `inspecting` signal moves the end to `approvalMs` from then,
	 * up to this. Default 5 minutes (`INSPECT_MS`).
	 */
	inspectMs?: number;
	/** How long an acting instance stays open after its session's last call (ms). Default 10 minutes. */
	actingHoldMs?: number;
	/** How long `run_action` and `fill_form` wait for the acting instance's next render after the plugin answers (ms). Default 2 s. */
	settleRenderMs?: number;
	/** Agent instances one plugin may have open at once; opening another closes the longest idle. Default 6. */
	maxAgentInstances?: number;
	/**
	 * How long a lookup waits for screens' own searches (ms): search_screens, and a row named by
	 * words that fit no title. Default 3 s (`OWN_SEARCH_MS`), past a plugin's own short wait for
	 * results it finds by meaning.
	 */
	ownSearchMs?: number;
	/** Per-record history (`read_history`); without it the tool says there's none. */
	history?: HistoryReads;
};

/** What `read_history` reads (`HistoryService` has it): journal entries with their records, masked. */
export type HistoryReads = {
	agentEntries(plugin: string, q: { row?: string; since?: number; by?: (actor: HistoryEntry["actor"]) => boolean; limit?: number }): { entries: (HistoryEntry & { changes: HistoryRecord[] })[]; more: boolean };
};

const SINCE_UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
/** `read_history`'s `since`: an ISO 8601 date or time, a span back from now ("90m", "24h", "7d", "2w"), or epoch ms (a number, or 10 digits or more). */
export function parseSince(v: unknown, now: number): number | undefined {
	if (v === undefined) return undefined;
	if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
	if (typeof v === "string") {
		if (/^\s*\d{10,}\s*$/.test(v)) return Number(v);
		const span = /^\s*(\d+(?:\.\d+)?)\s*([mhdw])\s*$/i.exec(v);
		if (span) return now - Number(span[1]) * SINCE_UNITS[span[2]!.toLowerCase()]!;
		const at = Date.parse(v.trim());
		if (Number.isFinite(at)) return at;
	}
	throw new AgentRefusal('since must be a time: epoch milliseconds, an ISO 8601 date or time ("2026-11-30", "2026-11-30T09:00"), or a span back from now ("90m", "24h", "7d", "2w").');
}

/** What a transport lets a call do while it runs: report progress, and be cancelled by the agent. */
export type CallHooks = { progress?(message: string, progress: number, total: number): void; signal?: AbortSignal };

/** Agents' changes a session may start in a minute, at most. */
export const ACTIONS_PER_MINUTE = 60;
/**
 * Whether a step's refusal is one an earlier step of its batch may cure: it names a row, a tag or
 * a choice that isn't there, and the steps before it pass that name in their values (a bank that
 * step 1 adds and step 2 puts in a role). A name no earlier step passes is simply wrong, and the
 * batch is refused whole, as before anything ran. Every word of the name has to be passed, or, for
 * a word of six letters or more, one that starts with its first five (insures, for Insurance).
 */
export function namesWhatEarlierStepsMake(refusal: string, earlier: unknown[]): boolean {
	const QUOTED = /"((?:[^"\\]|\\.)*)"/g;
	const names: string[] = [];
	for (const m of refusal.matchAll(/\bhas no (?:row|tag|value|option|choice|item) ("(?:[^"\\]|\\.)*"|\[[^\]]*\])/g)) names.push(...[...m[1]!.matchAll(QUOTED)].map((x) => x[1]!));
	for (const m of refusal.matchAll(/"((?:[^"\\]|\\.)*)" fits no (?:row|item|value)\b/g)) names.push(m[1]!);
	if (!names.length) return false;
	const passed: string[] = [];
	const collect = (v: unknown) => {
		if (typeof v === "string") passed.push(v.toLowerCase());
		else if (Array.isArray(v)) v.forEach(collect);
		else if (v && typeof v === "object") Object.values(v).forEach(collect);
	};
	for (const step of earlier) collect((step as { values?: unknown } | null)?.values);
	const text = passed.join("\n");
	const words = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	// A row an earlier step makes may be named by the title the plugin will give it (step 2 adds an
	// Insurance with "Northgate Insurance" and the car, step 3 names "Northgate Insurance insures
	// Gray Subaru Outback"): a longer word counts when the steps pass one that starts like it.
	const passes = (x: string) => text.includes(x) || (x.length >= 6 && text.includes(x.slice(0, 5)));
	return names.some((name) => {
		const all = words(name);
		// The small words of a title ("rents to me") say nothing when it has two that do.
		const telling = all.filter((x) => x.length > 2);
		const w = telling.length >= 2 ? telling : all;
		return w.length > 0 && w.every(passes);
	});
}
/** A search result's size limit in characters: enough for a dozen hits, small enough to read in a second or two. */
export const SEARCH_BUDGET = 6000;
/** How long a change's approval may wait in all while the person inspects its details (ms). */
export const INSPECT_MS = 5 * 60_000;
/** How long after the renderer's last `inspecting` signal the person counts as inspecting (ms). */
const INSPECTING_MS = 15_000;
/** How long a dialog probe (`probeDialog`) waits for each render before giving up. */
const PROBE_MS = 1500;
/** How long a made map is served again. */
const MAP_MS = 30_000;

/** The person's answer to an approval. */
type Answer = { allow: boolean; duration?: GrantDuration; scope?: "once" | "grant" };
/** An agent's event, while its result is awaited and a minute after: what it caused. */
type SentEvent = {
	client: string;
	effect: ActionEffect;
	toasts: { text: string; tone?: string; action?: string }[];
	clipboard: string[];
	navigation: { plugin: string; screen: string; row?: string }[];
	settled: Promise<EventSettled>;
	settle(event: EventSettled): void;
};
/** What a run_action or fill_form entry in the audit log says, filled in as the call goes. */
type ActAudit = Partial<Pick<AuditEntry, "plugin" | "screen" | "action" | "form" | "rows" | "effect" | "approval" | "result" | "error" | "events" | "steps" | "step" | "detail">>;
/**
 * An approval preview to ask for: the agent's event as the plugin would get it, and the action's
 * declared `describe`. `shown`: what the person was shown before answering (prose, or that the
 * plugin couldn't describe it, with its reason).
 */
type Previewing = { surface: string; instance: string; name: string; payload: unknown; actor: { kind: "agent"; client: string; session: string; mode: AgentMode }; describe?: string; shown?: Shown };
/** What the person was shown of an approval preview: its prose and summary, or that the plugin couldn't describe it. */
export type Shown = { text?: string; summary?: PreviewSummary; reason?: string; /** The rows it acts on, to say which of a series each is. */ rows?: ChangeTarget[] };

/** What the person was shown, as agents are told it: each row of a series says which one it is ("#1 Pay rent (Oct 2026)"). */
export function shownForAgents(shown: Shown): Shown {
	const rows = shown.rows ?? [];
	if (!rows.some((r) => r.suffix)) return shown;
	const named = (s: { title: string; ref?: string; new?: boolean }) => (s.new ? undefined : ((s.ref ? rows.find((r) => r.ref === s.ref) : undefined) ?? rows.find((r) => r.title === s.title && (!s.ref || !r.ref))));
	return {
		...shown,
		...(shown.text !== undefined ? { text: withOccurrences(shown.text, rows) } : {}),
		...(shown.summary
			? {
					summary: {
						...shown.summary,
						subjects: shown.summary.subjects.map((s) => (named(s)?.suffix ? { ...s, title: `${s.title} (${named(s)!.suffix!.text})` } : s)),
						changes: shown.summary.changes.map((c) => ({ ...c, ...(c.from !== undefined ? { from: withOccurrences(c.from, rows) } : {}), ...(c.to !== undefined ? { to: withOccurrences(c.to, rows) } : {}) })),
						...(shown.summary.scope ? { scope: withOccurrences(shown.summary.scope, rows) } : {}),
					},
				}
			: {}),
	};
}

/** What the person was shown of an approval preview, as result lines for the agent. */
function previewText(plugin: string, given: Shown): string[] {
	const shown = shownForAgents(given);
	if (shown.text === undefined && shown.summary === undefined) return [`The person was told ${plugin} couldn't describe this change${shown.reason ? ` (${oneLine(shown.reason)})` : ""}.`];
	const lines = [...(shown.summary ? summaryLines(shown.summary) : []), ...(shown.text ?? "").split("\n").filter((l) => l.trim())];
	return [`The person was shown what ${plugin} says this change does:`, ...lines.map((l) => `  ${l}`)];
}
/** The preview a result's JSON carries: what the person was shown, or why not. */
const previewData = (given: Shown | undefined, shown = given && shownForAgents(given)) =>
	shown ? (shown.text !== undefined || shown.summary !== undefined ? { shown: true, ...(shown.text !== undefined ? { text: shown.text } : {}), ...(shown.summary ? { summary: summaryLines(shown.summary) } : {}) } : { shown: false, ...(shown.reason ? { reason: shown.reason } : {}) }) : null;

/**
 * A step of a `run_batch` being prepared: the batch, the step's place, and its lane, the acting
 * instance of its own a step that fills a dialog uses (`agent:<session>:<screen>~<lane>`), so two
 * steps' dialogs don't meet.
 */
type StepContext = { batch: Batch; index: number; lane?: string };
const stepContext = new AsyncLocalStorage<StepContext>();

/** What a batch step asks the person, held until the batch is answered. */
type PlannedStep = { screen: { id: string; title: string }; step: ChangeStep; kept: KeptDetails; preview?: Previewing; grantable: boolean; granted: boolean } & StepOn;
/**
 * What a step acts on, for telling steps of one batch that meet: its rows' ids and, for a fill,
 * the fields it sets (`checked`: held to an old value the agent named). `after`: a step planned
 * from the plugin's declaration because its row offers it only once an earlier step (that index)
 * has changed the row; it is resolved when its turn comes (`laterStep`).
 */
type StepOn = { rows: string[]; sets?: { field: string; label: string; checked: boolean }[]; after?: number };
const rowKey = (screen: string, row: string) => `${screen}\n${row}`;

/**
 * A `run_batch` while it runs: each step is prepared up to the point where it would ask the
 * person (`plan`), and waits there; once the person answered for all of them, each is let go in
 * turn (`go`) or stopped (`stop`).
 */
class Batch {
	planned: (PlannedStep | undefined)[];
	private reachedAt: (() => void)[] = [];
	private reachedP: Promise<void>[] = [];
	private decide: { go: (approval: "once" | "grant") => void; stop: (error: Error) => void }[] = [];
	private decided: Promise<"once" | "grant">[] = [];
	lanes = new Set<string>();
	/**
	 * The `lazyPane` rows the batch's steps asked for, per instance (table id → row ids): each step
	 * asks for them all, so preparing one step's row doesn't drop an earlier step's drawer.
	 */
	panes = new Map<string, Record<string, string[]>>();
	/** Rows a step of this batch has changed (`rowKey`), with the last step that did (its index). */
	touched = new Map<string, number>();
	constructor(readonly size: number) {
		this.planned = Array.from({ length: size }, () => undefined);
		for (let i = 0; i < size; i++) {
			this.reachedP.push(new Promise<void>((resolve) => this.reachedAt.push(resolve)));
			this.decided.push(new Promise<"once" | "grant">((go, stop) => this.decide.push({ go, stop })));
			// A step stopped before it asked never awaits its decision.
			this.decided[i]!.catch(() => {});
		}
	}
	/** A step reached its approval: it waits here for the batch's answer. */
	plan(index: number, step: PlannedStep): Promise<"once" | "grant"> {
		if (this.planned[index]) throw new ActRefusal("This step needs the person's approval more than once, which a batch can't ask for. Nothing was done: send it on its own, without steps.", "batch step asks twice");
		this.planned[index] = step;
		this.reachedAt[index]!();
		return this.decided[index]!;
	}
	reached(index: number) {
		return this.reachedP[index]!;
	}
	go(index: number, approval: "once" | "grant") {
		this.decide[index]!.go(approval);
	}
	stop(index: number, error: Error) {
		this.decide[index]!.stop(error);
	}
}
/** How long the host waits for a plugin's result, in seconds. */
const NO_ANSWER_S = LIMITS.resultMs / 1000;

/**
 * An operation's result. `data` is the same information as structured data: it is returned (as MCP
 * `structuredContent`, and as the text) only when the caller asks for `format: "json"`. `kind`
 * says why a call failed: refused (unknown or hidden), unavailable (the plugin can't be read
 * now) or another error.
 */
export type CallResult = { text: string; data?: unknown; isError?: boolean; kind?: "refused" | "invalid" | "unavailable" | "error" };
/** What a plugin that hasn't said hello declares: nothing. */
const NO_DECLARATIONS: Declarations = { views: {}, actions: {}, forms: {} };

/** An agent tool (its definition is shared with the stdio shim) and what it does. */
export type Operation = AgentTool & {
	run(session: AgentSession, params: Record<string, unknown>, hooks?: CallHooks): Promise<CallResult>;
};

/** The agent asked for something it can't have or that doesn't exist: audited as `denied`. */
export class AgentRefusal extends Error {}
/** A view the screen doesn't offer (an unknown filter, option, column or control): audited as `denied`. */
export class ViewRefusal extends AgentRefusal {}
/** What the agent asked for exists but can't be read now (a crashed plugin, a failed render): audited as `error`. */
export class AgentUnavailable extends Error {}
/**
 * An action or fill that didn't run: `reason` is a fixed phrase for the audit log (never text from
 * the screen or the agent), `approval` how far the approval got.
 */
export class ActRefusal extends AgentRefusal {
	constructor(message: string, readonly reason: string, readonly approval?: ChangeApprovalOutcome) {
		super(message);
	}
}

/** A field change the plugin refused because the field changed meanwhile (`EventSettled.conflict`), in words. */
function conflictText(d: { field: Field }, conflict: { value?: unknown }, now: number) {
	if (!("value" in conflict)) return "it isn't shown anymore, so it wasn't set. Read the row again";
	const shown = oneLine(fieldText({ ...d.field, value: conflict.value } as Field, now)).trim();
	return `it changed since you read it (now ${JSON.stringify(shown)}), so it wasn't set. Read the row again and decide whether your change still makes sense`;
}

/** Close matches for a mistyped id: same letters in another case, a prefix, or one or two edits away. */
export function suggest(wanted: string, candidates: { id: string; title?: string }[]) {
	const w = wanted.toLowerCase();
	const distance = (a: string, b: string) => {
		const d = Array.from({ length: b.length + 1 }, (_, i) => i);
		for (let i = 1; i <= a.length; i++) {
			let prev = d[0];
			d[0] = i;
			for (let j = 1; j <= b.length; j++) {
				const t = d[j];
				d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
				prev = t;
			}
		}
		return d[b.length];
	};
	return candidates
		.filter((c) => {
			const names = [c.id.toLowerCase(), ...(c.title ? [c.title.toLowerCase()] : [])];
			return w.length > 0 && names.some((n) => n.startsWith(w) || w.startsWith(n) || distance(n, w) <= Math.min(2, Math.floor(n.length / 3)));
		})
		.map((c) => c.id);
}
/** How many rows a "no such row" refusal lists as the closest by their words, at most. */
const NEAR_ROWS = 5;
/** A name as names are compared: trimmed, in lower case. */
const norm = (s: string) => s.trim().toLowerCase();
/** How long a lookup waits for screens' own searches, by default (`ownSearchMs`). */
const OWN_SEARCH_MS = 3_000;
/** How many of one plugin's screens search_screens has the plugin search at once. */
const OWN_SEARCHES = 2;
/** How many rows a screen's own search offers in a "no such row" refusal, and search_screens lists, at most. */
const OWN_GUESSES = 3;
const OWN_LISTED = 8;
/** What a screen's own search said: the rows it lists, in its order, or why it didn't answer. */
type OwnSearch = { hits: (SearchHit & { id: string; name: string; title: string; ref?: string })[] } | { failed: string };
const UNAVAILABLE = (id: string, close: string[] = [], available: { id: string; name: string }[] = []) =>
	new AgentRefusal(
		`No plugin "${id}" is available to agents.${close.length ? ` Did you mean ${close.map((c) => `"${c}"`).join(" or ")}?` : ""} ${
			available.length && available.length <= 10 ? `Plugins agents can read: ${available.map((p) => `${p.id} (${p.name})`).join(", ")}.` : available.length ? "read_map lists what is." : "No plugin is available to agents."
		}`,
	);
/** An epoch-milliseconds time as ISO 8601, or null. */
const iso = (at: number | null | undefined) => (at ? new Date(at).toISOString() : null);
/** A plugin's lines (`ui.lines`: what it has for the person now), most pressing first, with each one's urgency now. */
const linesOf = (info: PluginInfo, now: number) =>
	sheetLines([info], { show: "all", plugins: {} }, now).map(({ line, urgency }) => ({
		id: line.id,
		title: line.title,
		reason: line.reason ?? null,
		urgency,
		at: line.at ?? null,
		atIso: iso(line.at),
		tag: line.tag ?? null,
		note: line.detail?.note ?? null,
		facts: line.detail?.facts ?? [],
		screen: line.screen ?? defaultScreen(info.manifest) ?? null,
		buttons: (line.actions ?? []).map((a) => a.label),
	}));
/** A plugin's badge, only while it runs: a stopped plugin's last badge is stale. */
const badgeOf = (info: PluginInfo) => (info.state === "running" && info.badge !== undefined ? info.badge : null);
/** A table node by id, anywhere in a tree. */
function tableOf(tree: unknown, id: string): { rows: Row[] } | undefined {
	if (Array.isArray(tree)) {
		for (const v of tree) {
			const t = tableOf(v, id);
			if (t) return t;
		}
	} else if (tree && typeof tree === "object") {
		const o = tree as Record<string, unknown>;
		if (o.type === "table" && o.id === id && Array.isArray(o.rows)) return o as { rows: Row[] };
		for (const v of Object.values(o)) {
			const t = v && typeof v === "object" ? tableOf(v, id) : undefined;
			if (t) return t;
		}
	}
	return undefined;
}
/** Ids of every table in a tree (also in dialogs and row panes). */
function tableIds(tree: unknown, ids: string[] = []): string[] {
	if (Array.isArray(tree)) for (const v of tree) tableIds(v, ids);
	else if (tree && typeof tree === "object") {
		const o = tree as Record<string, unknown>;
		if (o.type === "table" && typeof o.id === "string" && !ids.includes(o.id)) ids.push(o.id);
		for (const v of Object.values(o)) if (v && typeof v === "object") tableIds(v, ids);
	}
	return ids;
}

/** How long after a grouped connection ends a new one in its group continues its session. */
const GROUP_MS = 10 * 60_000;

/** Why agents can't act on a plugin: the plugin's own limit, or the person's lower choice. */
function actLimit(p: { name: string; ceiling: string; effective: string }) {
	return p.ceiling === "act"
		? `The person lets agents only read ${p.name}: it supports acting, and they can choose "Read and act" for it in ToolBelt's Settings → Agent Access → Plugin access.`
		: `${p.name} lets agents read its screens but not act on them.`;
}

/** A plugin's access as toolbelt_status says it. */
function accessText(p: { name: string; ceiling: string; effective: string }) {
	if (p.effective === "act") return "you can read and act (changes ask the person)";
	return p.ceiling === "act" ? "you can read; it supports acting, but the person allows only reading" : "you can read";
}

/** The agent instance for a view: one per distinct view, shared by sessions asking the same. */
function instanceOf(view: ViewState): string {
	const canonical = (v: unknown): unknown =>
		Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])])) : v;
	const json = JSON.stringify(canonical(view));
	if (json === "{}") return "agent:default";
	return `agent:${new Bun.CryptoHasher("sha256").update(json).digest("hex").slice(0, 16)}`;
}

/** A sort as agents write it: `"due"` ascending, `"-due"` descending. */
const sortText = (s: { key: string; desc: boolean } | null | undefined) => (s ? `${s.desc ? "-" : ""}${s.key}` : null);

/** A page's view controls as agents see them: ids from the declaration, options from a rendered tree. */
export type ViewSchema = {
	search: boolean;
	filters: { id: string; label: string; default: string[]; options: { value: string; label: string }[] | null }[];
	sort: { table: string; default: string | null; keys: string[] | null }[];
	controls: { id: string; label: string; default: string; options: string[] | null }[];
	/** Page sidebars (`ui.page-sidebar`): the item each starts on (null: its first) and its items, from a rendered tree. */
	sidebars?: { id: string; label: string; default: string | null; items: { id: string; title: string }[] | null }[];
};

/** A table node by id, anywhere in a tree. */
function tableNode(tree: unknown, id: string): Extract<Node, { type: "table" }> | undefined {
	return tableOf(tree, id) as Extract<Node, { type: "table" }> | undefined;
}

/** The most rows whose `lazyPane` drawers one agent call reads or acts with. */
export const AGENT_PANES = 10;
/** The most `lazyPane` rows per table a batch keeps asked for (the host's `PANE_ROWS`): the newest. */
const BATCH_PANES = 32;

/** The named rows that have a `lazyPane` drawer, by table id. */
function lazyRows(tree: unknown, ids: readonly string[]): Record<string, string[]> {
	const wanted = new Set(ids);
	const out: Record<string, string[]> = {};
	const rows = (table: string, list: Row[]) => {
		for (const r of list) {
			if (r.lazyPane && wanted.has(r.id)) (out[table] ??= []).push(r.id);
			if (r.children) rows(table, r.children);
		}
	};
	const walk = (v: unknown): void => {
		if (!v || typeof v !== "object") return;
		if (Array.isArray(v)) return v.forEach(walk);
		const o = v as { type?: unknown; id?: unknown; rows?: unknown };
		if (o.type === "table" && typeof o.id === "string" && Array.isArray(o.rows)) rows(o.id, o.rows as Row[]);
		for (const [k, child] of Object.entries(o)) if (k !== "rows" && child && typeof child === "object") walk(child);
	};
	walk(tree);
	return out;
}

/** Row ids of a tree's tables (or the one named, or under one row of it) in order, nested rows after their parent. */
function listedRows(tree: unknown, table?: string, parent?: string): string[] {
	const out: string[] = [];
	const rows = (list: Row[]) => {
		for (const r of list) {
			out.push(r.id);
			if (r.children) rows(r.children);
		}
	};
	const walk = (v: unknown): void => {
		if (!v || typeof v !== "object") return;
		if (Array.isArray(v)) return v.forEach(walk);
		const o = v as { type?: unknown; id?: unknown; rows?: unknown };
		if (o.type === "table" && Array.isArray(o.rows) && (table === undefined || o.id === table)) {
			const under = parent !== undefined ? findRow(o.rows as Row[], parent)?.children : (o.rows as Row[]);
			rows(under ?? []);
			return;
		}
		for (const child of Object.values(o)) if (child && typeof child === "object") walk(child);
	};
	walk(tree);
	return out;
}

/** Whether a tree still lacks the drawer of a row asked for (one that is there, with `lazyPane` but no `pane`). */
function lacksPanes(tree: unknown, wanted: Record<string, string[]>): boolean {
	let lacking = false;
	const rows = (ids: Set<string>, list: Row[]) => {
		for (const r of list) {
			if (ids.has(r.id) && r.lazyPane && !r.pane) lacking = true;
			if (r.children) rows(ids, r.children);
		}
	};
	const walk = (v: unknown): void => {
		if (lacking || !v || typeof v !== "object") return;
		if (Array.isArray(v)) return v.forEach(walk);
		const o = v as { type?: unknown; id?: unknown; rows?: unknown };
		if (o.type === "table" && typeof o.id === "string" && Array.isArray(o.rows) && wanted[o.id]) rows(new Set(wanted[o.id]), o.rows as Row[]);
		for (const [k, child] of Object.entries(o)) if (k !== "rows" && child && typeof child === "object") walk(child);
	};
	walk(tree);
	return lacking;
}

/** Where a row or list item is in a tree: its collection as the renderer names it (`table:<id>`), a label, and whether it has details to open. */
export function locateRow(tree: unknown, id: string, now = Date.now()): { collection: string; table: string; label: string; details: boolean } | null {
	if (Array.isArray(tree)) {
		for (const v of tree) {
			const found = locateRow(v, id, now);
			if (found) return found;
		}
	} else if (tree && typeof tree === "object") {
		const o = tree as Record<string, unknown>;
		if (o.type === "table" && typeof o.id === "string" && Array.isArray(o.rows)) {
			const t = o as Extract<Node, { type: "table" }>;
			const row = findRow(t.rows, id);
			if (row) {
				const first = t.columns[0]?.key;
				// The cell's own text, without its prefix or tags: how the person would name the row.
				const plain = (c: Cell | undefined) => (c && typeof c === "object" ? (isTyped(c) ? plainText(c) : c.at !== undefined ? cellText(c, now, false) : plainText(c.text)) : c === null || c === undefined ? "" : String(c)).replace(/\s+/g, " ").trim();
				const label = (first ? plain(row.cells[first]) : "") || Object.values(row.cells).map(plain).find(Boolean) || id;
				return { collection: `table:${t.id}`, table: t.id, label, details: !!(row.details?.length || row.pane || row.lazyPane) };
			}
		}
		if (o.type === "list" && typeof o.id === "string" && Array.isArray(o.items)) {
			const item = (o as Extract<Node, { type: "list" }>).items.find((i) => i.id === id);
			if (item) return { collection: `list:${o.id}`, table: o.id, label: item.title.replace(/\s+/g, " ").trim() || id, details: false };
		}
		for (const v of Object.values(o)) if (v && typeof v === "object") {
			const found = locateRow(v, id, now);
			if (found) return found;
		}
	}
	return null;
}

/** Every row and list item id in a tree, for close matches to a mistyped one. */
function rowIds(tree: unknown, ids: string[] = []): string[] {
	if (Array.isArray(tree)) for (const v of tree) rowIds(v, ids);
	else if (tree && typeof tree === "object") {
		const o = tree as Record<string, unknown>;
		const rows = (list: Row[]) => list.forEach((r) => (ids.push(r.id), r.children && rows(r.children)));
		if (o.type === "table" && Array.isArray(o.rows)) rows(o.rows as Row[]);
		else if (o.type === "list" && Array.isArray(o.items)) for (const i of o.items as { id: string }[]) ids.push(i.id);
		else for (const v of Object.values(o)) if (v && typeof v === "object") rowIds(v, ids);
	}
	return ids;
}

/** A view state as show_screen's `view` parameter: `"-due"` sorts, ids and values. */
function viewInput(state: ViewState): Exclude<ViewInput, "person"> {
	return {
		...(state.search ? { search: state.search } : {}),
		...(state.filters && Object.keys(state.filters).length ? { filters: state.filters } : {}),
		...(state.sort && Object.keys(state.sort).length ? { sort: Object.fromEntries(Object.entries(state.sort).map(([t, s]) => [t, sortText(s)])) } : {}),
		...(state.controls && Object.keys(state.controls).length ? { controls: state.controls } : {}),
		...(state.sidebar && Object.keys(state.sidebar).length ? { sidebar: state.sidebar } : {}),
	};
}

/** Action ids, their labels and form ids a tree uses (offered now or not). */
function usedIds(tree: unknown, out = { actions: new Set<string>(), forms: new Set<string>(), labels: new Map<string, string>() }) {
	if (Array.isArray(tree)) for (const v of tree) usedIds(v, out);
	else if (tree && typeof tree === "object") {
		const o = tree as Record<string, unknown>;
		if (o.type === "form" && typeof o.id === "string") out.forms.add(o.id);
		if (!("type" in o) && typeof o.id === "string" && typeof o.label === "string" && ("confirm" in o || "primary" in o || "inline" in o || "menu" in o || "disabled" in o || "tone" in o || "input" in o || Object.keys(o).every((k) => ["id", "label", "icon", "key", "group", "focus", "checked", "payload"].includes(k)))) {
			out.actions.add(o.id);
			if (!out.labels.has(o.id)) out.labels.set(o.id, o.label);
		}
		for (const v of Object.values(o)) if (v && typeof v === "object") usedIds(v, out);
	}
	return out;
}

/** A screen's actions and forms for agents, after its list_screens entry. */
function actionsText(actions: { id: string; label?: string; effect: ActionEffect; describe?: string }[], forms: { id: string; effect: "view" | "write"; personOnly?: string[] }[], rendered: boolean) {
	const parts = actions.map((a) => {
		// What each does is said where it's used: a read of a row lists its actions with their
		// descriptions. Here, for a screen that has rendered, the first sentence; for one that hasn't
		// (its actions are the plugin's whole declaration), the ids and effects.
		const does = rendered && a.describe ? oneLine(a.describe).split(/(?<=[.!?])\s/)[0].replace(/\.$/, "").slice(0, 100) : "";
		const note = [effectNote(a.effect, false), does].filter(Boolean).join(": ");
		return `${a.label ? labelled(a.label, a.id) : a.id}${note ? ` (${note})` : ""}`;
	});
	return `${parts.length ? `\n    actions${rendered ? "" : " (declared; read the screen to see which it offers)"}: ${parts.join(", ")}` : ""}${forms.length ? `\n    forms: ${forms.map((f) => `${f.id} (${f.effect === "write" ? "write" : "draft"}${f.personOnly ? `; person only, not fillable: ${f.personOnly.join(", ")}` : ""})`).join(", ")}` : ""}`;
}

/** A screen's view controls on one line, after its list_screens entry. */
function schemaText(v: ViewSchema) {
	const parts = [
		...(v.search ? ["search"] : []),
		...v.filters.map((f) => `filter "${f.id}"${f.options ? ` [${f.options.map((o) => o.value).join(", ")}]` : ""}${f.default.length ? ` (default ${f.default.join(", ")})` : ""}`),
		...v.sort.map((t) => `sort "${t.table}"${t.keys ? ` by ${t.keys.join(", ")}` : ""}${t.default ? ` (default ${t.default})` : ""}`),
		...v.controls.map((c) => `control "${c.id}"${c.options ? ` [${c.options.join(", ")}]` : ""} (default ${c.default})`),
		...(v.sidebars ?? []).map((s) => `sidebar "${s.id}"${s.items ? ` [${s.items.map((i) => i.id).join(", ")}]` : ""} (default ${s.default ?? "its first item"})`),
	];
	return parts.length ? `\n    view: ${parts.join("; ")}` : "";
}

export type ScreenRef = { plugin: string; screen: string; title: string; pluginName: string; default: boolean; /** A settings screen: the person sees it in ToolBelt's Settings. */ settings: boolean; /** The plugin's state: only running plugins can be read. */ state: string };

export class AgentCore {
	private sessions = new Map<string, AgentSession>();
	private audit: AuditLog;
	/** Surfaces the agent holds open: key → release timer (null while a subscription pins it). */
	private holds = new Map<string, { timer: ReturnType<typeof setTimeout> | null; pins: number; ms: number; used: number }>();
	private waiters = new Set<{ plugin: string; surface: string; instance: string; done: () => void }>();
	private treeListeners = new Set<(plugin: string, surface: string, instance: string) => void>();
	private pluginListeners = new Set<() => void>();
	private running = false;
	private error: string | null = null;
	readonly operations: Operation[];
	get version() {
		return this.o.app().version;
	}
	private now() {
		return this.o.now?.() ?? Date.now();
	}

	constructor(private readonly o: AgentCoreOptions) {
		this.audit = new AuditLog(o.auditFile);
		o.host.subscribe({
			plugins: () => {
				this.pluginListeners.forEach((l) => l());
				this.emit();
			},
			tree: (plugin, surface, _tree, instance = PERSON) => {
				for (const w of [...this.waiters]) if (w.plugin === plugin && w.surface === surface && w.instance === instance) w.done();
				this.treeListeners.forEach((l) => l(plugin, surface, instance));
			},
			// What an agent's event caused goes back to the agent (`sent`); index.ts keeps it from the person.
			toast: (_plugin, text, tone, action, event) => {
				const sent = event && this.sent.get(event.id);
				if (sent) sent.toasts.push({ text, ...(tone && tone !== "default" ? { tone } : {}), ...(action ? { action: action.label } : {}) });
			},
			clipboard: (_plugin, text, event) => {
				const sent = event && this.sent.get(event.id);
				if (sent) sent.clipboard.push(text);
			},
			navigate: (plugin, screen, select, event) => {
				const sent = this.sent.get(event.id);
				if (sent) sent.navigation.push({ plugin, screen, ...(select !== undefined ? { row: select } : {}) });
			},
			settled: (event) => this.sent.get(event.id)?.settle(event),
			viewRefused: (plugin, surface, instance, reason) => {
				for (const a of this.acting.values()) if (a.plugin === plugin && a.surface === surface && a.instance === instance) a.refused = reason;
			},
			view: (plugin, surface, view) => this.personViewChanged(plugin, surface, view),
		});
		this.operations = this.defineOperations();
	}

	// ── access ───────────────────────────────────────────────────────────
	private pluginsWithAccess(): (AgentPlugin & { info: PluginInfo; update?: string; blocked?: string })[] {
		const choices = this.o.settings().access;
		const updates = new Map((this.o.installed?.() ?? []).map((p) => [p.id, p]));
		return this.o.host.list().map((info) => {
			const declared = declaredAccess(info.manifest);
			const choice = choices[info.manifest.id];
			const { availableVersion: update, availableBlocked: blocked } = updates.get(info.manifest.id) ?? {};
			return {
				id: info.manifest.id,
				name: info.manifest.name,
				icon: info.manifest.icon,
				ceiling: declared,
				choice,
				effective: effectiveAccess(declared, choice),
				...(update ? { update } : {}),
				...(update && blocked ? { blocked } : {}),
				info,
			};
		});
	}

	/** Plugins agents may see at `needed` or above. */
	visible(needed: AgentAccess = "read") {
		return this.pluginsWithAccess().filter((p) => atLeast(p.effective, needed));
	}

	/** A visible plugin by id (any case) or name; refuses with close matches among visible plugins. */
	private plugin(id: unknown) {
		const visible = this.visible();
		const wanted = typeof id === "string" ? id.trim().toLowerCase() : "";
		const p = visible.find((x) => x.id === id) ?? visible.find((x) => x.id.toLowerCase() === wanted || x.name.toLowerCase() === wanted);
		if (!p) throw UNAVAILABLE(String(id), suggest(wanted, visible.map((x) => ({ id: x.id, title: x.name }))), visible);
		return p;
	}

	screens(): ScreenRef[] {
		return this.visible().flatMap((p) => {
			const first = defaultScreen(p.info.manifest);
			return p.info.manifest.screens.map((s) => ({
				plugin: p.id,
				screen: s.id,
				title: s.title,
				pluginName: p.name,
				default: s.id === first,
				settings: screenRole(s) === "settings",
				state: p.info.state,
			}));
		});
	}

	// ── the agent's view: instances opened on demand, released when idle ─
	private key = (plugin: string, surface: string, instance: string) => `${plugin}\n${surface}\n${instance}`;

	/** Keeps an instance open for `ms` after now (default: a read's hold), opening it with `view` first. */
	private hold(plugin: string, surface: string, instance: string, view: ViewState, pin = false, ms = this.o.holdMs ?? 60_000) {
		const key = this.key(plugin, surface, instance);
		let h = this.holds.get(key);
		if (!h) {
			if (instance !== PERSON) this.makeRoom(plugin);
			h = { timer: null, pins: 0, ms, used: Date.now() };
			this.holds.set(key, h);
			this.o.host.open(plugin, surface, instance, instance === PERSON ? undefined : view);
		}
		h.used = Date.now();
		if (h.timer) clearTimeout(h.timer);
		h.timer = null;
		h.ms = Math.max(h.ms, ms);
		if (pin) h.pins++;
		if (!h.pins) h.timer = setTimeout(() => this.release(key), h.ms);
	}

	/**
	 * Every open instance renders on each of the plugin's invalidations, so agents opening many
	 * views of one plugin multiply its renders. Before another agent instance opens, the plugin's
	 * longest idle unwatched ones close, keeping at most `maxAgentInstances` (an acting one takes
	 * its draft with it).
	 */
	private makeRoom(plugin: string) {
		const max = this.o.maxAgentInstances ?? 6;
		const mine = [...this.holds].filter(([k]) => {
			const [p, , instance] = k.split("\n");
			return p === plugin && instance !== PERSON;
		});
		const idle = mine.filter(([, h]) => !h.pins).sort(([, a], [, b]) => a.used - b.used);
		for (let open = mine.length; open >= max && idle.length; open--) this.release(idle.shift()![0]);
	}

	private release(key: string) {
		const h = this.holds.get(key);
		if (!h || h.pins) return;
		if (h.timer) clearTimeout(h.timer);
		this.holds.delete(key);
		const [plugin, surface, instance] = key.split("\n");
		// An acting instance that closes takes its draft with it.
		for (const [k, a] of this.acting) if (a.plugin === plugin && a.surface === surface && a.instance === instance) this.acting.delete(k);
		this.o.host.close(plugin, surface, instance);
	}

	/**
	 * Keeps a screen's instance open while something watches it (an MCP resource subscription).
	 * Returns the instance it watches, to match tree updates, and how to stop.
	 */
	watch(pluginId: string, screenId: string, view?: ViewInput) {
		const { p, screen } = this.screenOf(pluginId, screenId);
		const surface = `screen:${screen.id}`;
		const { instance, state } = this.viewFor(p.id, surface, view);
		this.hold(p.id, surface, instance, state, true);
		const key = this.key(p.id, surface, instance);
		return {
			plugin: p.id,
			surface,
			instance,
			stop: () => {
				const h = this.holds.get(key);
				if (!h) return;
				h.pins = Math.max(0, h.pins - 1);
				if (!h.pins) h.timer = setTimeout(() => this.release(key), h.ms);
			},
		};
	}

	onTree(listener: (plugin: string, surface: string, instance: string) => void) {
		this.treeListeners.add(listener);
		return () => void this.treeListeners.delete(listener);
	}
	onPlugins(listener: () => void) {
		this.pluginListeners.add(listener);
		return () => void this.pluginListeners.delete(listener);
	}

	/** An instance's current tree, opening it first and waiting briefly if nobody was watching it. */
	async fresh(plugin: string, surface: string, instance: string = PERSON, view: ViewState = {}) {
		const before = this.o.host.snapshot(plugin, surface, instance);
		const watched = (before?.viewers ?? 0) > 0 && !!before?.tree;
		const pending = watched
			? null
			: new Promise<void>((resolve) => {
					const w = { plugin, surface, instance, done: () => (this.waiters.delete(w), resolve()) };
					this.waiters.add(w);
					setTimeout(w.done, this.o.renderWaitMs ?? 4000);
				});
		this.hold(plugin, surface, instance, view);
		await pending;
		return this.o.host.snapshot(plugin, surface, instance);
	}

	/** A visible plugin's screen by id or title; refuses with close matches. */
	private screenOf(pluginId: unknown, screenId: unknown) {
		const p = this.plugin(pluginId);
		const manifest = p.info.manifest as Manifest;
		const wanted = typeof screenId === "string" ? screenId.trim().toLowerCase() : "";
		const screen = screenId === undefined || screenId === null || screenId === ""
			? (manifest.screens.find((s) => s.id === defaultScreen(manifest)) ?? manifest.screens[0])
			: (manifest.screens.find((s) => s.id === screenId) ?? manifest.screens.find((s) => s.id.toLowerCase() === wanted || s.title.toLowerCase() === wanted));
		if (!screen) {
			const close = suggest(wanted, manifest.screens);
			throw new AgentRefusal(`${p.name} has no screen "${String(screenId)}".${close.length ? ` Did you mean ${close.map((c) => `"${c}"`).join(" or ")}?` : ""} Its screens: ${manifest.screens.map((s) => `${s.id} (${s.title})`).join(", ")}.`);
		}
		return { p, screen };
	}

	/**
	 * The screen a change means. Without `screen` it is the default one, unless the action it names
	 * is declared on one other screen alone: then that screen, so "New arrangement" needs no
	 * `screen` to be found (a model that knows the action leaves the screen out).
	 */
	private screenFor(params: Record<string, unknown>) {
		const found = this.screenOf(params.plugin, params.screen);
		const none = params.screen === undefined || params.screen === null || params.screen === "";
		const wanted = typeof params.action === "string" ? params.action.trim() : "";
		if (!none || !wanted) return found;
		const screens = this.screensOffering(found.p.id, wanted);
		if (screens.size !== 1 || screens.has(found.screen.id)) return found;
		const manifest = found.p.info.manifest as Manifest;
		const screen = manifest.screens.find((x) => x.id === [...screens][0]);
		return screen ? { p: found.p, screen } : found;
	}

	/**
	 * A row a call names without a screen, which the default screen doesn't have: the one other
	 * screen among `screens` that has it, with the session's acting copy there. Throws `refusal`
	 * (the default screen's) when a screen was named, it isn't about a missing row, or none or
	 * several of those screens have the row.
	 */
	private async rowElsewhere(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: Manifest["screens"][number], named: unknown, wanted: string, screens: string[], refusal: unknown) {
		const none = named === undefined || named === null || named === "";
		if (!none || !(refusal instanceof ActRefusal) || refusal.reason !== "no such row") throw refusal;
		const manifest = p.info.manifest as Manifest;
		const hits: { screen: Manifest["screens"][number]; r: Awaited<ReturnType<AgentCore["actingRow"]>> }[] = [];
		for (const id of screens) {
			const other = manifest.screens.find((x) => x.id === id);
			if (!other || other.id === screen.id) continue;
			try {
				const there = await this.actingInstance(session, p, other, undefined);
				hits.push({ screen: other, r: await this.actingRow(session, p, other, there, wanted, false) });
			} catch (inner) {
				if (!(inner instanceof AgentRefusal)) throw inner;
			}
		}
		if (hits.length !== 1) throw refusal;
		return hits[0]!;
	}

	/**
	 * A row a call names without a screen, by an id that on the default screen is only an item of a
	 * list in some row's drawer (a thing's arrangements, by the arrangements' ids): the one other
	 * screen with tables where that id is a row of its own, or null.
	 */
	private async rowsOwnScreen(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: Manifest["screens"][number], named: unknown, tree: Node, id: string) {
		const declared = this.o.host.declarations?.(p.id);
		if (!(named === undefined || named === null || named === "") || !isDeclared(declared) || ownRowIds(tree).has(id)) return null;
		const hits: { screen: Manifest["screens"][number]; r: Awaited<ReturnType<AgentCore["actingRow"]>> }[] = [];
		for (const other of (p.info.manifest as Manifest).screens) {
			if (other.id === screen.id || !Object.keys(declared.surfaces[`screen:${other.id}`]?.tables ?? {}).length) continue;
			try {
				const there = await this.actingInstance(session, p, other, undefined);
				if (ownRowIds(there.tree).has(id)) hits.push({ screen: other, r: await this.actingRow(session, p, other, there, id, false) });
			} catch (inner) {
				if (!(inner instanceof AgentRefusal)) throw inner;
			}
		}
		return hits.length === 1 ? hits[0]! : null;
	}

	/** The screens a declared plugin offers an action on (its toolbar, rows, details or list items), by the action's id or label. */
	private screensOffering(plugin: string, wanted: string): Set<string> {
		const screens = new Set<string>();
		const d = this.o.host.declarations?.(plugin);
		if (!isDeclared(d)) return screens;
		const same = (x: string) => x.trim().toLowerCase() === wanted.trim().toLowerCase();
		// Where each table and list is: its screen.
		const home = new Map<string, string>();
		for (const [surface, s] of Object.entries(d.surfaces)) {
			if (!surface.startsWith("screen:")) continue;
			for (const [table, t] of Object.entries(s.tables ?? {})) {
				home.set(`table:${table}`, surface.slice(7));
				for (const list of Object.keys(t.lists ?? {})) home.set(`list:${list}`, surface.slice(7));
			}
		}
		for (const [id, a] of Object.entries(d.actions)) {
			if (a.agent === false || !(same(id) || (a.label !== undefined && same(a.label)))) continue;
			for (const place of a.on ?? []) {
				const at = placeOf(place);
				if (!at) continue;
				const screen = at.kind === "toolbar" || at.kind === "page" ? at.id : at.kind === "items" ? home.get(`list:${at.id}`) : at.kind === "dialog" ? undefined : home.get(`table:${at.id}`);
				if (screen !== undefined) screens.add(screen);
			}
		}
		return screens;
	}

	/** A screen's view controls: ids and defaults from the declaration, options from its latest tree. */
	viewSchema(plugin: string, surface: string): ViewSchema | null {
		const declared = this.o.host.declaredView(plugin, surface);
		if (!declared) return null;
		const tree = this.schemaTree(plugin, surface);
		const page = tree?.type === "page" ? tree : null;
		return {
			search: !!declared.search,
			filters: Object.entries(declared.filters ?? {}).map(([id, def]) => {
				const f = page?.filters?.find((x) => x.id === id);
				return { id, label: f?.label ?? id, default: def, options: f ? f.options.map((o) => ({ value: o.value, label: o.label })) : null };
			}),
			sort: Object.entries(declared.sort ?? {}).map(([table, def]) => {
				const t = tableNode(tree, table);
				return { table, default: sortText(def), keys: t ? t.columns.filter((c) => c.sortable).map((c) => c.key) : null };
			}),
			controls: Object.entries(declared.controls ?? {}).map(([id, def]) => {
				const c = page?.controls?.find((x) => x.id === id);
				return { id, label: c?.label ?? id, default: def, options: c ? c.options.map((o) => o.value) : null };
			}),
			// Only screens with one: other screens' schemas stay as they were.
			...(Object.keys(declared.sidebar ?? {}).length
				? {
						sidebars: Object.entries(declared.sidebar ?? {}).map(([id, def]) => {
							const s = page?.sidebar?.id === id ? page.sidebar : undefined;
							return { id, label: s?.title ?? id, default: def, items: s ? s.items.map((i) => ({ id: i.id, title: i.title })) : null };
						}),
					}
				: {}),
		};
	}

	/**
	 * What agents may do on a screen of a plugin at `act`: the actions its latest tree uses (labels
	 * from the tree) with what each does, or every declared action until it has rendered, and the
	 * forms agents may fill. Actions declared `agent: false` are left out.
	 */
	private screenActions(plugin: string, surface: string) {
		const declared = this.o.host.declarations?.(plugin) ?? NO_DECLARATIONS;
		const tree = this.schemaTree(plugin, surface);
		const used = tree ? usedIds(tree) : null;
		const labels = new Map<string, string>();
		if (tree) for (const [id, label] of used!.labels) labels.set(id, label);
		const actions = Object.entries(declared.actions)
			.filter(([id, d]) => d.agent !== false && (!used || used.actions.has(id)))
			.map(([id, d]) => ({ id, ...(labels.has(id) ? { label: labels.get(id)! } : {}), effect: d.effect, ...(d.describe ? { describe: d.describe } : {}) }));
		const forms = Object.entries(declared.forms)
			.filter(([id, d]) => d.agent !== false && (!used || used.forms.has(id)))
			.map(([id, d]) => {
				const kept = Object.entries(d.fields ?? {}).filter(([, f]) => f.agent === false).map(([field]) => field);
				return { id, effect: d.effect, ...(kept.length ? { personOnly: kept } : {}) };
			});
		return { actions, forms, rendered: !!tree };
	}

	/** The tree view controls are read from: the person's latest, else the default agent instance's. */
	private schemaTree(plugin: string, surface: string) {
		return this.o.host.snapshot(plugin, surface, PERSON)?.tree ?? this.o.host.snapshot(plugin, surface, "agent:default")?.tree ?? null;
	}

	/** What the screen's declared view controls are called, for names in an agent's view. */
	private viewNames(plugin: string, surface: string): ViewNames {
		const declared = this.o.host.declaredView(plugin, surface) ?? {};
		const tree = this.schemaTree(plugin, surface);
		const page = tree?.type === "page" ? tree : null;
		return {
			filters: Object.keys(declared.filters ?? {}).map((id) => {
				const f = page?.filters?.find((x) => x.id === id);
				return { id, label: f?.label ?? id, options: f ? f.options.map((o) => ({ value: o.value, label: o.label })) : null };
			}),
			controls: Object.keys(declared.controls ?? {}).map((id) => {
				const c = page?.controls?.find((x) => x.id === id);
				return { id, label: c?.label ?? id, options: c ? c.options.map((o) => ({ value: o.value, label: o.label })) : null };
			}),
			tables: Object.keys(declared.sort ?? {}).map((id) => {
				const t = tableNode(tree, id);
				return { id, columns: t ? t.columns.filter((c) => c.sortable).map((c) => ({ key: c.key, title: c.title || c.key })) : null };
			}),
			sidebars: Object.keys(declared.sidebar ?? {}).map((id) => {
				const s = page?.sidebar?.id === id ? page.sidebar : undefined;
				return { id, label: s?.title ?? id, options: s ? s.items.map((i) => ({ value: i.id, label: i.title })) : null };
			}),
		};
	}

	/** Renders the screen's default agent instance first when a view may name controls by label and no tree has their labels yet. */
	private async namesReady(plugin: string, surface: string, input: ViewInput | undefined) {
		if (!input || input === "person" || typeof input !== "object" || this.schemaTree(plugin, surface)) return;
		if (![input.filters, input.sort, input.controls, input.sidebar].some((part) => part && typeof part === "object" && Object.keys(part).length)) return;
		await this.fresh(plugin, surface, "agent:default", {});
	}

	/**
	 * The instance and view state for what the agent asked: the person's instance for "person",
	 * else an agent instance for the declared defaults overlaid with the agent's choices. Refuses
	 * view controls the screen doesn't declare, listing the ones it does.
	 */
	private viewFor(plugin: string, surface: string, input: ViewInput | undefined): { instance: string; state: ViewState; notes: string[] } {
		if (input === "person") return { instance: PERSON, state: {}, notes: [] };
		const { state, notes } = this.checkedView(plugin, surface, input);
		return { instance: instanceOf(state), state, notes };
	}

	/** An agent's view input as a view state, checked against the screen's declaration. */
	viewState(plugin: string, surface: string, input: ViewInput | undefined): ViewState {
		return this.checkedView(plugin, surface, input).state;
	}

	/**
	 * An agent's view input as a view state: names resolved to ids and values (`names.ts`), then
	 * checked against the declaration. `notes` say how names were read, for the result.
	 */
	private checkedView(plugin: string, surface: string, raw: ViewInput | undefined): { state: ViewState; notes: string[] } {
		if (raw === undefined || raw === "person") return { state: {}, notes: [] };
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ViewRefusal('view must be "person" or an object with search, filters, sort, controls and sidebar.');
		const names = this.viewNames(plugin, surface);
		let resolved: { view: NamedView; notes: string[] };
		try {
			resolved = resolveNames(raw as NamedView, names);
		} catch (error) {
			if (error instanceof NameRefusal) throw new ViewRefusal(error.message);
			throw error;
		}
		const input = resolved.view as Exclude<ViewInput, "person">;
		const declared = this.o.host.declaredView(plugin, surface) ?? {};
		const schema = this.viewSchema(plugin, surface);
		const has = (o: object | undefined, id: string) => !!o && Object.hasOwn(o, id);
		const list = (ids: string[]) => (ids.length ? ids.join(", ") : "none");
		const unknown = Object.keys(input).filter((k) => !["search", "filters", "sort", "controls", "sidebar"].includes(k));
		if (unknown.length) throw new ViewRefusal(`Unknown view field ${unknown.join(", ")}: use search, filters, sort, controls and sidebar.`);
		if (input.search !== undefined && (typeof input.search !== "string" || !declared.search)) throw new ViewRefusal(declared.search ? "view.search must be text." : "This screen has no search.");
		for (const [id, values] of Object.entries(input.filters ?? {})) {
			if (!has(declared.filters, id)) throw new ViewRefusal(`This screen has no filter "${id}". Its filters: ${list(names.filters.map((f) => labelled(f.label, f.id)))}.`);
			if (!Array.isArray(values) || !values.every((v) => typeof v === "string")) throw new ViewRefusal(`view.filters.${id} must be a list of option values${schema ? ` (${schema.filters.find((f) => f.id === id)?.options?.map((o) => o.value).join(", ") ?? "read the screen for them"})` : ""}; [] means all.`);
		}
		const sort: Record<string, { key: string; desc: boolean } | null> = {};
		for (const [table, value] of Object.entries(input.sort ?? {})) {
			if (!has(declared.sort, table)) throw new ViewRefusal(`This screen has no sortable table "${table}". Sortable tables: ${list(Object.keys(declared.sort ?? {}))}.`);
			// null returns the table to unsorted, whatever sort it starts with.
			if (value === null) {
				sort[table] = null;
				continue;
			}
			if (typeof value !== "string" || !value.replace(/^-/, "")) throw new ViewRefusal(`view.sort.${table} must be a column key, with "-" in front for descending ("-due"), or null for unsorted.`);
			sort[table] = { key: value.replace(/^-/, ""), desc: value.startsWith("-") };
		}
		for (const [id, value] of Object.entries(input.controls ?? {})) {
			if (!has(declared.controls, id)) throw new ViewRefusal(`This screen has no control "${id}". Its controls: ${list(names.controls.map((c) => labelled(c.label, c.id)))}.`);
			if (typeof value !== "string") throw new ViewRefusal(`view.controls.${id} must be one of its option values.`);
		}
		for (const [id, value] of Object.entries(input.sidebar ?? {})) {
			if (!has(declared.sidebar, id)) throw new ViewRefusal(`This screen has no sidebar "${id}"${Object.keys(declared.sidebar ?? {}).length ? `. Its sidebars: ${list(names.sidebars!.map((s) => labelled(s.label, s.id)))}` : ""}.`);
			if (typeof value !== "string" || !value) throw new ViewRefusal(`view.sidebar.${id} must be one of its items, by id or title.`);
		}
		// Values outside the declared options would be dropped by cleanView, reading the defaults
		// instead: refuse them, with the values allowed.
		const problem = viewProblem(declared, { filters: input.filters, controls: input.controls });
		if (problem) {
			const [, kind, id] = problem.match(/^(filter|control) "([^"]*)"/) ?? [];
			const allowed = kind === "filter" ? declared.options?.filters?.[id] : declared.options?.controls?.[id];
			throw new ViewRefusal(`This screen's ${problem}.${allowed ? ` Its options: ${list(allowed)}.` : ""}`);
		}
		return { state: cleanView(declared, { search: input.search, filters: input.filters, sort, controls: input.controls, sidebar: input.sidebar }), notes: resolved.notes };
	}

	/** Refuses option values the rendered instance doesn't offer, with the ones it does. */
	private checkValues(tree: Node, state: ViewState) {
		const page = tree.type === "page" ? tree : null;
		for (const [id, values] of Object.entries(state.filters ?? {})) {
			const f = page?.filters?.find((x) => x.id === id);
			const bad = f ? values.filter((v) => !f.options.some((o) => o.value === v)) : [];
			if (f && bad.length) throw new ViewRefusal(`Filter "${id}" has no option ${bad.map((b) => `"${b}"`).join(", ")}. Its options: ${f.options.map((o) => `${o.value} (${o.label})`).join(", ")}.`);
		}
		for (const [id, value] of Object.entries(state.controls ?? {})) {
			const c = page?.controls?.find((x) => x.id === id);
			if (c && !c.options.some((o) => o.value === value)) throw new ViewRefusal(`Control "${id}" has no option "${value}". Its options: ${c.options.map((o) => o.value).join(", ")}.`);
		}
		for (const [id, item] of Object.entries(state.sidebar ?? {})) {
			const s = page?.sidebar?.id === id ? page.sidebar : undefined;
			if (s && !s.items.some((i) => i.id === item)) throw new ViewRefusal(`Sidebar "${id}" has no item "${item}". Its items: ${s.items.map((i) => labelled(i.title, i.id)).join(", ") || "none"}.`);
		}
		for (const [table, s] of Object.entries(state.sort ?? {})) {
			if (s === null) continue;
			const t = tableNode(tree, table);
			const keys = t?.columns.filter((c) => c.sortable).map((c) => c.key) ?? [];
			if (t && !keys.includes(s.key)) throw new ViewRefusal(`Table "${table}" can't be sorted by "${s.key}". Sortable columns: ${keys.join(", ") || "none"}.`);
		}
	}

	/** A view state as a short phrase: `search "x"; Status: Done; sorted by -due`. */
	describeView(plugin: string, surface: string, state: ViewState) {
		const schema = this.viewSchema(plugin, surface);
		const parts: string[] = [];
		if (state.search) parts.push(`search "${state.search}"`);
		for (const [id, values] of Object.entries(state.filters ?? {})) {
			const f = schema?.filters.find((x) => x.id === id);
			parts.push(`${f?.label ?? id}: ${values.length ? values.map((v) => f?.options?.find((o) => o.value === v)?.label ?? v).join(", ") : "all"}`);
		}
		for (const [table, s] of Object.entries(state.sort ?? {})) parts.push(s ? `${table} sorted by ${sortText(s)}` : `${table} unsorted`);
		for (const [id, value] of Object.entries(state.controls ?? {})) parts.push(`${schema?.controls.find((c) => c.id === id)?.label ?? id}: ${value}`);
		for (const [id, item] of Object.entries(state.sidebar ?? {})) {
			const s = schema?.sidebars?.find((x) => x.id === id);
			parts.push(`${s?.label ?? id}: ${s?.items?.find((i) => i.id === item)?.title ?? item}`);
		}
		return parts.join("; ");
	}

	/** One screen, read for an agent. Throws AgentRefusal when it isn't available, AgentUnavailable when it can't be read now. */
	async readScreen(
		pluginId: unknown,
		screenId: unknown,
		options: { format?: "text" | "json"; maxRows?: number; table?: string; offset?: number; details?: boolean; budget?: number; parent?: string; resource?: string; view?: ViewInput; acting?: AgentSession; row?: string; forSearch?: boolean } = {},
	) {
		const { p, screen } = this.screenOf(pluginId, screenId);
		if (p.info.state !== "running")
			throw new AgentUnavailable(`${p.name} is ${p.info.state}${p.info.error ? `: ${p.info.error.split("\n")[0]}` : ""}. The person can restart it in ToolBelt.`);
		const surface = `screen:${screen.id}`;
		let instance: string, state: ViewState, names: string[];
		let snap: ReturnType<AgentHost["snapshot"]>;
		if (options.acting) {
			// The session's acting copy, dialogs and drafts included, as its last call left it.
			if (p.effective !== "act") throw new AgentRefusal(`${actLimit(p)} So there's no acting copy to read: read it without acting.`);
			const a = await this.actingInstance(options.acting, p, screen, options.view);
			({ instance, notes: names } = a);
			state = a.view;
			snap = this.o.host.snapshot(p.id, surface, instance);
		} else {
			await this.namesReady(p.id, surface, options.view);
			({ instance, state, notes: names } = this.viewFor(p.id, surface, options.view));
			snap = await this.fresh(p.id, surface, instance, state);
		}
		const person = this.o.host.snapshot(p.id, surface, PERSON);
		// Someone besides the agent has the person's view open.
		const personViewing = (person?.viewers ?? 0) - (this.holds.has(this.key(p.id, surface, PERSON)) ? 1 : 0) > 0;
		const ref = { plugin: p.id, screen: screen.id, pluginName: p.name, title: screen.title };
		const viewOf = { view: instance === PERSON ? ("person" as const) : options.acting ? ("acting" as const) : ("agent" as const), viewSummary: instance === PERSON ? "" : this.describeView(p.id, surface, state), names, hidden: [] as Hidden[] };
		if (snap?.error) throw new AgentUnavailable(`${p.name} › ${screen.title} couldn't be shown: ${snap.error}`);
		if (!snap?.tree) return { ref, ...viewOf, tree: null, rendered: false, text: `${p.name} › ${screen.title} hasn't rendered yet. Try again in a moment.`, viewState: [] as string[], at: 0, watched: personViewing };
		if (instance !== PERSON && !options.acting) this.checkValues(snap.tree, state);
		// Paging names a table: refuse one that isn't there; `offset` alone pages the only table.
		const tables = tableIds(snap.tree);
		let table = options.table;
		if (table !== undefined && !tables.includes(table))
			throw new AgentRefusal(`${p.name} › ${screen.title} has no table "${table}". ${tables.length ? `Its tables: ${tables.join(", ")}.` : "It has no tables."}`);
		if (table === undefined && (options.offset !== undefined || options.parent !== undefined)) {
			if (tables.length !== 1) throw new AgentRefusal(`${options.parent !== undefined ? "parent" : "offset"} pages one table: pass table too. ${tables.length ? `Tables on this screen: ${tables.join(", ")}.` : "This screen has no tables."}`);
			table = tables[0];
		}
		if (options.parent !== undefined && !findRow(tableOf(snap.tree, table!)?.rows ?? [], options.parent))
			throw new AgentRefusal(`Table "${table}" has no row "${options.parent}". Row ids are shown as {id: …}.`);
		// Filters the agent chose itself aren't pointed out as hiding rows: it asked for them. Actions
		// declared `agent: false` are left out; at `act`, reads say what can be done.
		// A search reads what the screens say, not how their forms are filled.
		const read = { ...options, table, now: this.now(), chosen: Object.keys(state.filters ?? {}), declared: this.o.host.declarations?.(p.id) ?? undefined, acting: p.effective === "act" && !options.forSearch, mapped: true };
		// One row: its line, details, actions and forms, and nothing else of the screen.
		if (options.row !== undefined) {
			let tree = snap.tree;
			let found = this.rowNamed(tree, options.row);
			let widened = "";
			let at = instance;
			if (!found.id && !found.candidates.length && !options.acting && instance !== PERSON) {
				// Not in this view: looked for with its search and filters cleared.
				const all = this.everything(p.id, surface, tree, state);
				if (all) {
					const wide = await this.fresh(p.id, surface, instanceOf(all), all);
					const again = wide?.tree ? this.rowNamed(wide.tree, options.row) : null;
					if (wide?.tree && again && (again.id || again.candidates.length)) {
						tree = wide.tree;
						found = again;
						at = instanceOf(all);
						widened = "Found with the screen's search and filters cleared (the default view hides it).";
					}
				}
			}
			if (!found.id) throw found.candidates.length ? this.noRow(p, screen, tree, options.row, found.candidates, "Nothing was read.") : await this.noRowSearched(p, screen, tree, options.row, "Nothing was read.");
			// Its drawer, when the plugin sends drawers only when asked (`ui.lazy-panes`).
			tree = (await this.withPanes(p.id, surface, at, [found.id])) ?? tree;
			const one = rowText(tree, found.id, read);
			if (one === null) throw new AgentRefusal(`${p.name} › ${screen.title} has no table row "${options.row}".`);
			const notes = [...(found.note ? [found.note] : []), ...(widened ? [widened] : [])];
			return { ref, ...viewOf, names: [...viewOf.names, ...notes], hidden: [] as Hidden[], tree: null, rendered: true, text: one, viewState: [] as string[], at: snap.at, watched: personViewing, row: found.id };
		}
		// Only the person's view has state someone set; an agent's own view is what it asked for.
		const notes = (tree: Node) => (instance === PERSON ? treeText(tree, { maxRows: 0, details: false }).viewState : []);
		// Every listed row's details: the drawers the plugin sends only when asked, for the first rows read (`ui.lazy-panes`).
		let shown: Node = snap.tree;
		if (options.details && !options.forSearch) {
			const ids = listedRows(shown, table, options.parent).slice(options.offset ?? 0).slice(0, AGENT_PANES);
			shown = (await this.withPanes(p.id, surface, instance, ids)) ?? shown;
		}
		if (options.format === "json") return { ref, ...viewOf, tree: treeJson(shown, read), rendered: true, text: "", viewState: notes(shown), at: snap.at, watched: personViewing };
		// What the screen offers (its actions, the dialogs they open) is the map's to say: read_map.
		const { text, viewState, hidden } = treeText(shown, read);
		return { ref, ...viewOf, hidden, tree: null, rendered: true, text, viewState: instance === PERSON ? viewState : [], at: snap.at, watched: personViewing };
	}

	/**
	 * The row a name means in a tree: its id, else the one row whose title fits (`nameFits`: the
	 * same, starting with or containing the words, in any case, or having each telling word in some
	 * form). Several fits are the candidates to choose from.
	 */
	private rowNamed(tree: Node, wanted: string): { id?: string; note?: string; candidates: { id: string; title: string; ref?: string; suffix?: TargetSuffix }[] } {
		const present = rowIdSet(tree);
		if (present.has(wanted)) return { id: wanted, candidates: [] };
		const rows = rowTitles(tree);
		const w = wanted.trim().toLowerCase().replace(/^#/, "");
		if (/^#/.test(wanted.trim()) && present.has(wanted.trim().slice(1))) return { id: wanted.trim().slice(1), candidates: [] };
		if (!w) return { candidates: [] };
		// "#6" and "6" are how people and screens write a row's number; ids are matched exactly above.
		// Words as people say them: "Daniel's" fits a title that has "Daniel", "passport renewal" one that says "Renew passport".
		for (const fits of nameFits(w)) {
			const found = rows.filter((r) => fits(r.title.trim().toLowerCase()));
			if (found.length === 1) return { id: found[0].id, note: `row {id: ${found[0].id}} "${rowName({ ...found[0], title: oneLine(found[0].title).slice(0, 80) })}" for "${wanted}"`, candidates: [] };
			if (found.length) return { candidates: found.slice(0, 8) };
		}
		return { candidates: [] };
	}

	/** A view with the screen's search and declared filters cleared, or null when nothing is set that could hide a row. */
	private everything(plugin: string, surface: string, tree: Node, base: ViewState): ViewState | null {
		const declared = this.o.host.declaredView(plugin, surface) ?? undefined;
		const page = tree.type === "page" ? tree : null;
		const search = page?.search?.query || base.search || "";
		const filters = (page?.filters ?? []).filter((f) => f.selected.length && Object.hasOwn(declared?.filters ?? {}, f.id));
		if (!search && !filters.length) return null;
		return cleanView(declared, { ...base, search: undefined, filters: { ...base.filters, ...Object.fromEntries(filters.map((f) => [f.id, []])) } });
	}

	private get ownSearchMs() {
		return this.o.ownSearchMs ?? OWN_SEARCH_MS;
	}
	/** Own searches reading each instance now, and whether a search opened it (it then closes after the last). */
	private searching = new Map<string, { n: number; opened: boolean }>();

	/**
	 * What a screen's own search lists for `query`: rows in the plugin's order, found however the
	 * plugin searches (by words its screen doesn't show, by meaning). It is read as read_screen's
	 * view search is, in an agent instance of its own, never the person's view or an acting copy,
	 * and waited for until `until` (default: `ownSearchMs` from now). `everywhere` clears the
	 * screen's declared filters too, so rows anywhere are found. The instance closes once the last
	 * search reading it is done, unless something else had it open first. Null when the screen has no search.
	 */
	private async ownSearch(p: AgentPlugin & { info: PluginInfo }, screen: { id: string }, query: string, o: { everywhere?: boolean; until?: number } = {}): Promise<OwnSearch | null> {
		const surface = `screen:${screen.id}`;
		const declared = this.o.host.declaredView(p.id, surface);
		if (!declared?.search) return null;
		if (p.info.state !== "running") return { failed: `${p.name} is ${p.info.state}` };
		const ms = Math.max(0, (o.until ?? Date.now() + this.ownSearchMs) - Date.now());
		const cleared = o.everywhere ? Object.keys(declared.filters ?? {}) : [];
		let key: string | null = null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const { instance, state } = this.viewFor(p.id, surface, { search: query, ...(cleared.length ? { filters: Object.fromEntries(cleared.map((id) => [id, []])) } : {}) });
			key = this.key(p.id, surface, instance);
			const reading = this.searching.get(key) ?? { n: 0, opened: !this.holds.has(key) };
			reading.n++;
			this.searching.set(key, reading);
			const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), ms)));
			const snap = await Promise.race([this.fresh(p.id, surface, instance, state), late]);
			if (snap !== "late" && snap?.error) return { failed: `it couldn't be shown: ${snap.error}` };
			// The lookup's whole wait: search_screens' searches share one.
			if (snap === "late" || !snap?.tree) return { failed: `it didn't answer within ${Math.round(this.ownSearchMs / 100) / 10} s` };
			const rows = new Map(rowTitles(snap.tree).map((r) => [r.id, { name: oneLine(rowName({ ...r, title: oneLine(r.title).slice(0, 80) })), title: oneLine(r.title), ...(r.ref ? { ref: r.ref } : {}) }]));
			const { text } = treeText(snap.tree, { maxRows: 1000, budget: Number.MAX_SAFE_INTEGER, now: this.now(), chosen: cleared, declared: this.o.host.declarations?.(p.id) ?? undefined, mapped: true });
			return { hits: listedRowHits(text).flatMap((h) => (rows.has(h.id) ? [{ ...h, ...rows.get(h.id)! }] : [])) };
		} catch (error) {
			return { failed: error instanceof Error ? error.message : String(error) };
		} finally {
			clearTimeout(timer);
			const reading = key === null ? undefined : this.searching.get(key);
			if (reading && !--reading.n) {
				this.searching.delete(key!);
				if (reading.opened) this.release(key!);
			}
		}
	}

	/**
	 * The refusal for a row name that fits no row: before refusing, the screen's own search is
	 * asked for those words (`ownSearch`, everywhere), and the rows it lists are offered first.
	 * They are offered, never picked: the plugin may find them by meaning.
	 */
	private async noRowSearched(p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, tree: Node, wanted: string, nothing: string) {
		const telling = tellingWords(wanted).some((x) => x.length > 2 && !FILLER_WORDS.has(x));
		const searched = telling ? await this.ownSearch(p, screen, wanted.trim(), { everywhere: true }) : null;
		return this.noRow(p, screen, tree, wanted, [], nothing, searched);
	}

	/**
	 * search_screens' own searches: every screen that has a search asked for `query` as it starts
	 * (`ownSearch`), at most OWN_SEARCHES of one plugin's at once and all within one wait. Screens of
	 * plugins that aren't running are left to the word search, which reports them. In the screens' order.
	 */
	private async ownSearches(screens: { plugin: string; screen: string }[], query: string) {
		const until = Date.now() + this.ownSearchMs;
		const out: { plugin: string; screen: string; searched: OwnSearch }[] = [];
		const byPlugin = new Map<string, string[]>();
		for (const s of screens) byPlugin.set(s.plugin, [...(byPlugin.get(s.plugin) ?? []), s.screen]);
		await Promise.all(
			[...byPlugin].map(async ([id, list]) => {
				const p = this.visible().find((x) => x.id === id);
				if (!p || p.info.state !== "running") return;
				const queue = list.filter((screen) => this.o.host.declaredView(id, `screen:${screen}`)?.search);
				const next = async () => {
					for (let screen = queue.shift(); screen !== undefined; screen = queue.shift()) {
						const searched = await this.ownSearch(p, { id: screen }, query, { until });
						if (searched) out.push({ plugin: id, screen, searched });
					}
				};
				await Promise.all(Array.from({ length: Math.min(OWN_SEARCHES, queue.length) }, next));
			}),
		);
		const order = (x: { plugin: string; screen: string }) => screens.findIndex((s) => s.plugin === x.plugin && s.screen === x.screen);
		return out.sort((a, b) => order(a) - order(b));
	}

	/** The refusal for a row name that fits none, or several. */
	private noRow(p: { name: string }, screen: { title: string }, tree: Node, wanted: string, candidates: { id: string; title: string; ref?: string; suffix?: TargetSuffix }[], nothing: string, searched: OwnSearch | null = null) {
		if (candidates.length)
			return new ActRefusal(`"${wanted}" fits ${candidates.length >= 8 ? "8 or more" : candidates.length} rows of ${p.name} › ${screen.title}: ${candidates.map((c) => `"${oneLine(rowName({ ...c, title: oneLine(c.title).slice(0, 80) }))}" {id: ${c.id}}`).join(", ")}. Pass the id of the one meant (ask the person if you can't tell). ${nothing}`, "ambiguous row");
		const close = suggest(wanted, rowIds(tree).map((r) => ({ id: r })));
		// The rows with the most of its words ("budget task": the rows that say "budget"), so no read is needed to ask which.
		const words = [...new Set(tellingWords(wanted))].filter((x) => x.length > 2 && !FILLER_WORDS.has(x));
		const scored = rowTitles(tree).map((r) => ({ r, n: words.filter((x) => hasWord(r.title.toLowerCase(), x)).length })).filter((x) => x.n > 0);
		const most = Math.max(0, ...scored.map((x) => x.n));
		// The rows the screen's own search lists for those words come first, in its order; the lists after them leave them out.
		const guesses = searched && "hits" in searched ? searched.hits.filter((h, i, all) => all.findIndex((x) => x.id === h.id) === i).slice(0, OWN_GUESSES) : [];
		const offered = new Set(guesses.map((g) => g.id));
		const near = scored.filter((x) => x.n === most && !offered.has(x.r.id)).map((x) => x.r);
		const typos = close.filter((id) => !offered.has(id)).slice(0, 3);
		const parts = [
			`${p.name} › ${screen.title} has no row "${wanted}", by id or by title, even with its search and filters cleared.`,
			...(guesses.length
				? [`The screen's own search finds, for those words (by meaning, or by words in a row's details): ${guesses.map((g) => `"${g.name}" {id: ${g.id}}${g.section ? ` (${g.section})` : ""}`).join(", ")}.`]
				: []),
			...(typos.length ? [`Did you mean ${typos.map((c) => `"${c}"`).join(" or ")}?`] : []),
			...(near.length && near.length <= NEAR_ROWS ? [`Rows with some of those words: ${near.map((c) => `"${oneLine(c.title).slice(0, 80)}" {id: ${c.id}}`).join(", ")}.`] : []),
		];
		// Offered, never picked: the agent passes the one the person's words mean, and asks only when more than one may be.
		if (guesses.length) parts.push("If the person's words clearly mean one of them, pass its id; ask the person only if more than one could be meant.");
		else if (near.length && near.length <= NEAR_ROWS) parts.push("If one of them is meant, pass its id (ask the person if you can't tell).");
		// Whether reading the screen's search could find it: done already, or worth a read when it didn't answer.
		if (searched && "failed" in searched) parts.push(`The screen's own search wasn't read (${searched.failed}); read_screen with view {"search": "…"} may find rows by other words.`);
		else if (searched && !guesses.length) parts.push("The screen's own search finds no row for those words either.");
		parts.push(nothing);
		return new ActRefusal(parts.join(" "), "no such row");
	}

	/**
	 * The row an acting call names, in the session's acting copy: by id or title. A row the copy's
	 * view hides is looked for with the search and filters cleared, and the copy then shows every row.
	 * A name that fits no row is refused with the rows the screen's own search lists for it
	 * (`noRowSearched`), unless `search` is false (a row id the call already knew).
	 */
	private async actingRow<A extends { surface: string; instance: string; tree: Node; view: ViewState; notes: string[] }>(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, a: A, wanted: string, search = true): Promise<{ a: A; id: string; notes: string[] }> {
		const here = this.rowNamed(a.tree, wanted);
		if (here.id) return { a, id: here.id, notes: here.note ? [here.note] : [] };
		if (here.candidates.length) throw this.noRow(p, screen, a.tree, wanted, here.candidates, "Nothing was done.");
		const all = this.everything(p.id, a.surface, a.tree, a.view);
		let widest = a.tree;
		if (all) {
			const wide = await this.fresh(p.id, a.surface, instanceOf(all), all);
			const there = wide?.tree ? this.rowNamed(wide.tree, wanted) : null;
			if (wide?.tree) widest = wide.tree;
			if (wide?.tree && there?.candidates.length) throw this.noRow(p, screen, wide.tree, wanted, there.candidates, "Nothing was done.");
			if (there?.id) {
				const moved = (await this.actingInstance(session, p, screen, viewInput(all))) as unknown as A;
				if (rowIdSet(moved.tree).has(there.id)) return { a: moved, id: there.id, notes: [...(there.note ? [there.note] : []), "your acting copy now shows every row (its view hid that one)"] };
			}
		}
		throw search ? await this.noRowSearched(p, screen, widest, wanted, "Nothing was done.") : this.noRow(p, screen, widest, wanted, [], "Nothing was done.");
	}

	// ── the person's view: grants, approvals, show and restore ─────────────
	private sessionGrants = new Map<string, ViewGrant & { session: string }>();
	/**
	 * Questions waiting for the person. A change's keeps what each step's targets' drawers and its
	 * dialog showed (`kept`, for View details) and can wait longer while the person inspects them (`inspect`).
	 */
	private approvals = new Map<string, ViewApproval & { session: string; resolve: (answer: Answer | null | "cancelled") => void; kept?: KeptDetails[]; inspect?: () => void }>();
	/** Screens an agent changed: what the person's view was before, and what it was set to. */
	private shown = new Map<string, ShownView & { previous: ViewState; set: ViewState }>();

	/** Grants in force: saved ones not yet ended, and this-session ones of live sessions. */
	private grants(): (ViewGrant & { session?: string })[] {
		const now = Date.now();
		return [...this.o.settings().grants.filter((g) => g.until > now), ...[...this.sessionGrants.values()].filter((g) => this.sessionAlive(g.session))];
	}

	private granted(session: AgentSession) {
		return this.grants().some((g) => g.client === session.client && (g.session === undefined || g.session === session.id));
	}

	/**
	 * Asks every person's screen; resolves with the answer, null when nobody answered in time, or
	 * "cancelled" when the agent withdrew the call (or its session ended) while it waited. While it
	 * waits, `hooks.progress` hears about it every 5 s. A change's question keeps `kept` for View
	 * details, and each `inspecting` signal moves its end to `approvalMs` from then, up to
	 * `inspectMs` after it was asked (`waited` says how long it waited when nobody answered).
	 */
	private ask(session: AgentSession, what: string, change?: ChangeRequest, hooks?: CallHooks, kept?: KeptDetails[], waited?: { ms: number }, opened?: (id: string) => void) {
		const id = crypto.randomUUID();
		const wait = this.o.approvalMs ?? 60_000;
		const most = this.o.inspectMs ?? INSPECT_MS;
		return new Promise<Answer | null | "cancelled">((resolve) => {
			const started = Date.now();
			let inspected = -Infinity;
			// Seconds waited, to a tenth, and always more than the last report (MCP progress must increase).
			let reported = -1;
			const progress = () => {
				if (!hooks?.progress) return;
				reported = Math.max(reported + 0.1, Math.round((Date.now() - started) / 100) / 10);
				hooks.progress(Date.now() - inspected < INSPECTING_MS ? "The person is inspecting the details in ToolBelt" : "Waiting for your approval in ToolBelt", Math.round(reported * 10) / 10, Math.round((entry.expires - started) / 1000));
			};
			let timer = setTimeout(() => finish(null), wait);
			const ticks = hooks?.progress ? setInterval(progress, 5000) : undefined;
			const abort = () => finish("cancelled");
			hooks?.signal?.addEventListener("abort", abort);
			const finish = (answer: Answer | null | "cancelled") => {
				clearTimeout(timer);
				clearInterval(ticks);
				hooks?.signal?.removeEventListener("abort", abort);
				if (answer === null && waited) waited.ms = entry.expires - started;
				if (this.approvals.delete(id)) this.emit();
				resolve(answer);
			};
			const inspect = () => {
				inspected = Date.now();
				const until = Math.min(started + most, Math.max(entry.expires, Date.now() + wait));
				if (until > entry.expires) {
					entry.expires = until;
					clearTimeout(timer);
					timer = setTimeout(() => finish(null), until - Date.now());
					this.emit();
				}
				progress();
			};
			const entry = { id, client: session.client, mode: session.mode, what, at: started, expires: started + wait, ...(change ? { change } : {}), ...(kept ? { latest: started + most } : {}), session: session.id, resolve: finish, ...(kept ? { kept, inspect } : {}) };
			this.approvals.set(id, entry);
			this.emit();
			progress();
			opened?.(id);
			if (hooks?.signal?.aborted) abort();
		});
	}

	private grant(session: AgentSession, duration: GrantDuration) {
		const now = Date.now();
		const until = grantEnd(duration, now);
		if (until === null) {
			this.sessionGrants.set(session.id, { client: session.client, granted: now, until: Number.MAX_SAFE_INTEGER, duration, session: session.id });
			return;
		}
		const settings = this.o.settings();
		this.o.save({ ...settings, grants: [...settings.grants.filter((g) => g.client !== session.client && g.until > now), { client: session.client, granted: now, until, duration }] });
	}

	/** Changes the person's view of a screen and shows it on their open screens, after any approval. */
	private async show(session: AgentSession, params: Record<string, unknown>, hooks?: CallHooks) {
		const person = this.o.person;
		if (!person) throw new AgentUnavailable("This ToolBelt can't show screens to the person.");
		const { p, screen } = this.screenOf(params.plugin, params.screen);
		if (p.info.state !== "running") throw new AgentUnavailable(`${p.name} is ${p.info.state}. The person can restart it in ToolBelt.`);
		const surface = `screen:${screen.id}`;
		const input = params.view as ViewInput | undefined;
		if (input === "person") throw new ViewRefusal('view: "person" is the person\'s current view already; pass the view to show, or omit it to show the screen as it is.');
		const rowId = params.row;
		if (rowId !== undefined && (typeof rowId !== "string" || !rowId)) throw new AgentRefusal("row must be a row id, as read_screen shows it in {id: …}.");
		await this.namesReady(p.id, surface, input);
		const checked = input === undefined ? null : this.checkedView(p.id, surface, input);
		const state = checked?.state ?? null;
		// The view must render with options the plugin offers before it reaches the person.
		if (state) {
			const snap = await this.fresh(p.id, surface, instanceOf(state), state);
			if (snap?.tree) this.checkValues(snap.tree, state);
		}
		// The row must be on the screen as the person will see it, before anyone is asked.
		const row = typeof rowId === "string" ? await this.rowOnView(p, screen, surface, state, rowId) : null;
		const what = `${p.name} › ${screen.title}${state ? (this.describeView(p.id, surface, state) ? `, ${this.describeView(p.id, surface, state)}` : ", as it starts") : ""}${row ? `, with "${row.label}" selected` : ""}`;
		const openWindow = params.open_window === true;
		const devices = () => person.devices();
		const canAsk = () => devices().some((d) => d.showing);
		if (!this.granted(session)) {
			if (!canAsk() && openWindow) person.openWindow();
			if (!canAsk() && !openWindow)
				throw new AgentRefusal(
					`Nobody can approve this: ${this.deviceText(devices())}. Tell the person, and ask whether to open ToolBelt's window on the Mac (call show_screen again with open_window: true) or wait until they open ToolBelt.`,
				);
			// Progress while it waits, as for changes: a voice can say it's waiting for the person.
			const asked = await this.ask(session, what, undefined, hooks);
			const answer = asked === "cancelled" ? null : asked;
			if (!answer) {
				this.record(session, { operation: "view_grant", plugin: p.id, screen: screen.id, outcome: "denied", detail: "no answer in time" });
				throw new AgentRefusal(`The person didn't answer within ${Math.round((this.o.approvalMs ?? 60_000) / 1000)} seconds, so nothing changed. Ask them whether to try again.`);
			}
			if (!answer.allow) {
				this.record(session, { operation: "view_grant", plugin: p.id, screen: screen.id, outcome: "denied", detail: "the person said no" });
				throw new AgentRefusal("The person didn't allow changing their view. Nothing changed. Don't ask again unless they ask you to.");
			}
			const duration = GRANT_DURATIONS.some((d) => d.id === answer.duration) ? answer.duration! : DEFAULT_GRANT;
			this.grant(session, duration);
			this.record(session, { operation: "view_grant", plugin: p.id, screen: screen.id, outcome: "ok", detail: `allowed for ${GRANT_DURATIONS.find((d) => d.id === duration)!.label.toLowerCase()}` });
		}
		const key = `${p.id}\n${surface}`;
		if (state) {
			const previous = this.shown.get(key)?.previous ?? person.view(p.id, surface);
			this.shown.set(key, { plugin: p.id, surface, client: session.client, at: Date.now(), previous, set: state });
			person.setView(p.id, surface, state);
		}
		if (openWindow && !devices().some((d) => d.kind === "mac" && d.showing)) person.openWindow();
		person.navigate(p.id, screen.id, row ? { item: row.id, collection: row.collection, ...(row.details && { details: true }) } : undefined);
		this.emit();
		const now = devices();
		const showing = now.filter((d) => d.showing);
		const missing = now.filter((d) => !d.showing);
		const lines = [
			`Showing ${what} on ${showing.length ? showing.map((d) => d.name).join(", ") : "no screen right now"}.`,
			...(checked?.notes ?? []),
			...(row
				? [
						row.details
							? `"${row.label}" is selected and scrolled into view with its details open (in the drawer beside the table, or a sheet on a phone).`
							: `"${row.label}" is selected and scrolled into view; it has no details to open.`,
					]
				: []),
			...(state ? ["The person's view stays this way until they change it; their screen offers Restore to put back what they had."] : []),
			...(missing.length
				? [`Not showing on ${missing.map((d) => `${d.name} (${d.kind === "mac" ? "window closed" : "ToolBelt not open"})`).join(", ")}. Tell the person and ask what to do${missing.some((d) => d.kind === "mac") ? "; open_window: true opens the window on the Mac" : ""}. A device shows it when it opens ToolBelt.`]
				: []),
		];
		return { text: lines.join("\n"), data: { plugin: p.id, screen: screen.id, view: state, row: row ? { id: row.id, table: row.table, label: row.label, details: row.details } : null, shown: what, showing: showing.map((d) => d.name), notShowing: missing.map((d) => ({ name: d.name, kind: d.kind })) } };
	}

	/**
	 * Finds a row on the screen as the person will see it: with the view being set, else their
	 * current one. Refuses when it isn't there, saying which part of the view hides it and the view
	 * that includes it, or that the screen has no such row.
	 */
	private async rowOnView(p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, surface: string, state: ViewState | null, id: string) {
		const declared = this.o.host.declaredView(p.id, surface) ?? undefined;
		const snap = state ? await this.fresh(p.id, surface, instanceOf(state), state) : await this.fresh(p.id, surface, PERSON);
		if (snap?.error) throw new AgentUnavailable(`${p.name} › ${screen.title} couldn't be shown: ${snap.error}`);
		if (!snap?.tree) throw new AgentUnavailable(`${p.name} › ${screen.title} hasn't rendered yet, so row "${id}" can't be found. Try again in a moment.`);
		const found = locateRow(snap.tree, id, this.now());
		if (found) return { id, ...found };
		throw await this.missingRow(p, screen, surface, snap.tree, state ?? cleanView(declared, this.o.person!.view(p.id, surface)), id, {
			where: `${p.name} › ${screen.title}${state ? " with that view" : " as the person sees it"}`,
			nothing: "Nothing changed.",
			retry: "To show it, call show_screen again with",
		});
	}

	/**
	 * Why a row isn't in a tree rendered with view `base`: the search or filter that hides it (the
	 * smallest change that includes it, found by reading the screen with it cleared) and the view
	 * that shows it, or that the screen has no such row, with close ids.
	 */
	private async missingRow(
		p: AgentPlugin & { info: PluginInfo },
		screen: { id: string; title: string },
		surface: string,
		tree: Node,
		base: ViewState,
		id: string,
		words: { where: string; nothing: string; retry: string },
	): Promise<AgentRefusal> {
		const declared = this.o.host.declaredView(p.id, surface) ?? undefined;
		const treeOf = async (view: ViewState) => {
			const snap = await this.fresh(p.id, surface, instanceOf(view), view);
			if (snap?.error) throw new AgentUnavailable(`${p.name} › ${screen.title} couldn't be shown: ${snap.error}`);
			if (!snap?.tree) throw new AgentUnavailable(`${p.name} › ${screen.title} hasn't rendered yet, so row "${id}" can't be found. Try again in a moment.`);
			return snap.tree;
		};
		const page = tree.type === "page" ? tree : null;
		const search = page?.search?.query || base.search || "";
		const filters = (page?.filters ?? []).filter((f) => f.selected.length && Object.hasOwn(declared?.filters ?? {}, f.id));
		const none = (extra = "") => {
			const close = suggest(id, rowIds(tree).map((r) => ({ id: r })));
			return new ActRefusal(
				`${p.name} › ${screen.title} has no row "${id}"${extra}.${close.length ? ` Did you mean ${close.slice(0, 3).map((c) => `"${c}"`).join(" or ")}?` : ""} read_screen shows each row's id as {id: …}; search_screens finds rows on other screens. ${words.nothing}`,
				"no such row",
			);
		};
		if (!search && !filters.length) return none();
		const clear = (view: ViewState, parts: { search?: boolean; filters?: string[] }): ViewState => ({
			...view,
			...(parts.search && { search: undefined }),
			filters: { ...view.filters, ...Object.fromEntries((parts.filters ?? []).map((f) => [f, []])) },
		});
		const everything = clear(base, { search: !!search, filters: filters.map((f) => f.id) });
		if (!locateRow(await treeOf(everything), id, this.now())) return none(", even with its search and filters cleared");
		// The smallest change that includes it: one filter or the search, else all of them.
		const candidates = [...filters.map((f) => ({ filters: [f.id] })), ...(search ? [{ search: true }] : [])];
		let change: { search?: boolean; filters?: string[] } = { search: !!search, filters: filters.map((f) => f.id) };
		if (candidates.length > 1)
			for (const c of candidates.slice(0, 6))
				if (locateRow(await treeOf(clear(base, c)), id, this.now())) {
					change = c;
					break;
				}
		const hiders = [
			...(change.search ? [`the search "${search}"`] : []),
			...filters.filter((f) => change.filters?.includes(f.id)).map((f) => `filter "${f.label}" (${f.options.filter((o) => f.selected.includes(o.value)).map((o) => o.label).join(", ") || f.selected.join(", ")})`),
		];
		// A filter cleared to "all" stays written out as []: omitting it would mean the screen's default.
		const suggested = viewInput(cleanView(declared, clear(base, change)));
		return new ActRefusal(
			`Row "${id}" isn't on ${words.where}: ${hiders.join(" and ")} hide${hiders.length === 1 ? "s" : ""} it. ${words.nothing} ${words.retry} row "${id}" and view ${JSON.stringify(suggested)}${Object.keys(suggested).length ? "" : " (the screen's defaults)"}.`,
			"row hidden by the view",
		);
	}

	private deviceText(devices: PersonDevice[]) {
		const devicesOff = devices.filter((d) => d.kind === "device");
		return `ToolBelt's window is closed on the Mac${devicesOff.length ? ` and ${devicesOff.map((d) => d.name).join(", ")} ${devicesOff.length === 1 ? "doesn't" : "don't"} have ToolBelt open` : " and no paired device has ToolBelt open"}`;
	}

	/** The person's view changed: a change they made themselves ends the agent's "Shown by" notice. */
	private personViewChanged(plugin: string, surface: string, view: ViewState) {
		const key = `${plugin}\n${surface}`;
		const shown = this.shown.get(key);
		if (!shown) return;
		const declared = this.o.host.declaredView(plugin, surface) ?? undefined;
		if (JSON.stringify(cleanView(declared, view)) === JSON.stringify(cleanView(declared, shown.set))) return;
		this.shown.delete(key);
		this.emit();
	}

	// ── acting: private instances, approvals, write grants, events ─────────
	/** Acting instances by session, plugin and surface: the view each has, and a view the plugin refused. */
	private acting = new Map<string, { session: string; plugin: string; surface: string; instance: string; view: ViewState; refused?: string }>();
	/** Agents' events: what each caused, for its result and for routing (`toastSource`). Kept a minute after they settle. */
	private sent = new Map<string, SentEvent>();
	/** "This session" write grants, by session and plugin. */
	private sessionWriteGrants = new Map<string, WriteGrant & { session: string }>();
	/** Each session's acting calls run one at a time: a second waits behind the first's approval. */
	private actQueue = new Map<string, Promise<void>>();
	/** When each session's recent acting calls started, for `ACTIONS_PER_MINUTE`. */
	private actTimes = new Map<string, number[]>();
	private get actingMs() {
		return this.o.actingHoldMs ?? 10 * 60_000;
	}

	/** Whether a session still counts: connected, or a grouped one a later connection may continue. */
	private sessionAlive(id: string) {
		if (this.sessions.has(id)) return true;
		const now = Date.now();
		for (const g of this.recentGroups.values()) if (g.id === id && now - g.closed < GROUP_MS) return true;
		return false;
	}

	/** Resolves once the instance renders again, or after `ms`; true when it rendered. */
	/**
	 * A tree of an instance with the `lazyPane` drawers of the rows named (at most `AGENT_PANES`):
	 * asked for, then waited for (up to the render wait). Rows without one, or a host that can't
	 * ask, leave the tree as it is; a drawer that doesn't come in time leaves the row without it.
	 */
	private async withPanes(plugin: string, surface: string, instance: string, ids: readonly string[]): Promise<Node | null> {
		const tree = this.o.host.snapshot(plugin, surface, instance)?.tree ?? null;
		if (!tree || !this.o.host.setPanes) return tree;
		const wanted = lazyRows(tree, ids.slice(0, AGENT_PANES));
		if (!Object.keys(wanted).length) return tree;
		const until = Date.now() + (this.o.renderWaitMs ?? 4000);
		let rendered = Promise.resolve(true);
		if (lacksPanes(tree, wanted)) rendered = this.nextRender(plugin, surface, instance);
		// A batch step keeps its earlier steps' drawers: their forms are checked again once the person answers.
		const batch = stepContext.getStore()?.batch;
		let asked = wanted;
		if (batch) {
			const key = this.key(plugin, surface, instance);
			const before = batch.panes.get(key) ?? {};
			asked = { ...before };
			for (const [table, rows] of Object.entries(wanted)) asked[table] = [...(before[table] ?? []).filter((id) => !rows.includes(id)), ...rows].slice(-BATCH_PANES);
			batch.panes.set(key, asked);
		}
		this.o.host.setPanes(plugin, surface, instance, "agent", asked);
		for (;;) {
			const now = this.o.host.snapshot(plugin, surface, instance)?.tree ?? null;
			if (!now || !lacksPanes(now, wanted) || Date.now() >= until || !(await rendered)) return this.o.host.snapshot(plugin, surface, instance)?.tree ?? now;
			rendered = this.nextRender(plugin, surface, instance, Math.max(1, until - Date.now()));
		}
	}

	/** An acting copy with these rows' `lazyPane` drawers in its tree (`withPanes`). */
	private async actingPanes<A extends { surface: string; instance: string; tree: Node }>(plugin: string, a: A, ids: readonly string[]): Promise<A> {
		if (!ids.length) return a;
		const tree = await this.withPanes(plugin, a.surface, a.instance, ids);
		return tree ? { ...a, tree } : a;
	}

	private nextRender(plugin: string, surface: string, instance: string, ms = this.o.renderWaitMs ?? 4000) {
		return new Promise<boolean>((resolve) => {
			const w = { plugin, surface, instance, done: () => (this.waiters.delete(w), clearTimeout(timer), resolve(true)) };
			const timer = setTimeout(() => (this.waiters.delete(w), resolve(false)), ms);
			this.waiters.add(w);
		});
	}

	/** The session's acting instance of a screen; a batch step with a lane has one of its own (`~<lane>`). */
	/** Per acting copy: the dialog an action last opened there without values, and the row it was opened for. */
	private openedFor = new Map<string, { dialog: string; row: string | undefined }>();

	private actingId(session: AgentSession, screen: string) {
		const lane = stepContext.getStore()?.lane;
		return `agent:${session.id}:${screen}${lane ? `~${lane}` : ""}`;
	}

	/**
	 * The session's acting instance of a screen (`agent:<session>:<screen>`), opened on first use and
	 * held for `actingHoldMs` after the session's last call. `view` replaces its view (the screen's
	 * defaults overlaid with it); "person" copies the person's current view into it. Without `view`
	 * it keeps the view it has. Returns its current tree.
	 */
	private async actingInstance(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, input: ViewInput | undefined) {
		const surface = `screen:${screen.id}`;
		const instance = this.actingId(session, screen.id);
		const lane = stepContext.getStore()?.lane;
		const key = `${session.id}\n${p.id}\n${surface}${lane ? `\n${lane}` : ""}`;
		const declared = this.o.host.declaredView(p.id, surface) ?? undefined;
		let wanted: ViewState | null = null;
		let notes: string[] = [];
		if (input === "person") wanted = cleanView(declared, this.o.person?.view(p.id, surface) ?? {});
		else if (input !== undefined) {
			await this.namesReady(p.id, surface, input);
			({ state: wanted, notes } = this.checkedView(p.id, surface, input));
		}
		let a = this.acting.get(key);
		if (!a || !this.holds.has(this.key(p.id, surface, instance))) {
			// A batch step's lane starts from the session's acting view, and stays open until the batch ends.
			const main = lane ? this.acting.get(`${session.id}\n${p.id}\n${surface}`) : undefined;
			a = { session: session.id, plugin: p.id, surface, instance, view: wanted ?? main?.view ?? {} };
			this.acting.set(key, a);
			const rendered = this.nextRender(p.id, surface, instance);
			const ctx = stepContext.getStore();
			if (lane && ctx) ctx.batch.lanes.add(this.key(p.id, surface, instance));
			this.hold(p.id, surface, instance, a.view, !!lane, this.actingMs);
			await rendered;
		} else {
			this.hold(p.id, surface, instance, a.view, false, this.actingMs);
			if (wanted && JSON.stringify(wanted) !== JSON.stringify(a.view)) {
				a.refused = undefined;
				const rendered = this.nextRender(p.id, surface, instance);
				this.o.host.setView?.(p.id, surface, instance, wanted);
				await rendered;
				if (!a.refused) a.view = wanted;
			}
		}
		if (a.refused) {
			const reason = a.refused;
			a.refused = undefined;
			throw new ActRefusal(`${p.name} refused that view: ${reason}. Your acting copy keeps the view it had. Nothing was done.`, "view refused by the plugin");
		}
		const snap = this.o.host.snapshot(p.id, surface, instance);
		if (snap?.error) throw new AgentUnavailable(`${p.name} › ${screen.title} couldn't be shown: ${snap.error}`);
		if (!snap?.tree) throw new AgentUnavailable(`${p.name} › ${screen.title} hasn't rendered yet. Try again in a moment.`);
		if (wanted) this.checkValues(snap.tree, wanted);
		return { instance, surface, tree: snap.tree, view: a.view, notes };
	}

	/** TEMPORARY, with `probeDialog`. What a probe for a map opened: the tree with its dialog, by plugin, surface, table and action. */
	private probed = new Map<string, Node>();
	/** Probes in flight, so concurrent reads share one. */
	/**
	 * TEMPORARY (the generated map's; delete with generated-map.ts once the last plugin declares).
	 * Runs one toolbar action declared `view` in a fresh hidden instance of its own (never the
	 * person's, nor a session's acting copy), reads the dialog it opened, and closes the instance.
	 * A `view` action changes nothing, so it isn't journaled; what it says (a toast) stays with the
	 * probe. Null when it opened no dialog, or not within `PROBE_MS`.
	 */
	private async probeDialog(p: AgentPlugin & { info: PluginInfo }, surface: string, name: string, declared: Declared, of?: { row?: string; table?: string }): Promise<string | null> {
		if (!this.o.host.agentEvent) return null;
		const instance = `agent:probe:${surface.slice("screen:".length)}:${name}${of ? `:map:${of.table ?? ""}` : ""}`;
		const key = this.key(p.id, surface, instance);
		try {
			const opened = this.nextRender(p.id, surface, instance, PROBE_MS);
			this.hold(p.id, surface, instance, {}, true, PROBE_MS);
			await opened;
			const tree = this.o.host.snapshot(p.id, surface, instance)?.tree;
			if (!tree) return null;
			const picked = pickAction(tree, declared, of?.row !== undefined ? { action: name, row: of.row, table: of.table } : { action: name });
			if (!("offering" in picked) || (of?.row === undefined && picked.rows.length)) return null;
			const rendered = this.nextRender(p.id, surface, instance, PROBE_MS);
			const r = this.o.host.agentEvent(p.id, surface, instance, name, picked.payload, { kind: "agent", client: "ToolBelt", session: "probe", mode: "autonomous" }, "none");
			if ("refused" in r) return null;
			const sent = this.track(r.id, "ToolBelt", "view");
			await Promise.race([sent.settled, Bun.sleep(PROBE_MS)]);
			await rendered;
			const after = this.o.host.snapshot(p.id, surface, instance)?.tree;
			// The map lists a dialog's fields with what each takes; a read's toolbar line, their names.
			const fields = after ? dialogFields(after, declared) : null;
			if (of && after && openDialog(after)) this.probed.set(`${p.id}\n${surface}\n${of.table ?? ""}\n${name}`, after);
			// Closed as the person would close it, so the plugin lets go of its draft.
			const dialog = after ? openDialog(after) : null;
			if (dialog) {
				const closed = this.o.host.agentEvent(p.id, surface, instance, "dialog-close", { dialog: dialog.id }, { kind: "agent", client: "ToolBelt", session: "probe", mode: "autonomous" }, "none");
				if (!("refused" in closed)) await Promise.race([this.track(closed.id, "ToolBelt", "view").settled, Bun.sleep(PROBE_MS)]);
			}
			return fields;
		} catch {
			return null;
		} finally {
			const h = this.holds.get(key);
			if (h) h.pins = 0;
			this.release(key);
		}
	}

	/** Maps made lately, by plugin id and version: a map costs a render and a probe per dialog. */
	private maps = new Map<string, { at: number; text: string; stamp: string }>();

	/** The plugins an agent may read, a line each: what `read_map` gives without a plugin, and the instructions carry. */
	pluginList(): string {
		const plugins = this.visible();
		const hidden = this.o.host.list().length - plugins.length;
		return [
			...plugins.map((p) => {
				// A plugin in declared mode says what it is for, for agents; others give their manifest's description.
				const purpose = this.o.host.declarations?.(p.id)?.purpose ?? p.info.manifest.description;
				const about = purpose ? `: ${oneLine(purpose).slice(0, 200)}` : "";
				const first = defaultScreen(p.info.manifest);
				const screens = p.info.manifest.screens.map((s) => `${s.id}${s.id === first ? " (default)" : screenRole(s) === "settings" ? " (settings)" : ""}`).join(", ");
				return `- ${p.id} (${p.name})${about}${about && !/[.!?]$/.test(about) ? "." : about ? "" : "."} ${p.effective === "act" ? "You can read and act" : p.ceiling === "act" ? "Read only (the person allows only reading)" : "Read only"}${p.info.state !== "running" ? `; ${p.info.state} now` : ""}. Screens: ${screens}.`;
			}),
			...(plugins.length ? [] : ["- none"]),
			...(hidden > 0 ? [`${hidden} more plugin${hidden === 1 ? " is" : "s are"} kept from agents.`] : []),
		].join("\n");
	}

	/**
	 * A plugin's interaction map. In declared mode it is computed from the plugin's declaration and
	 * its vocabularies as they are now (`declaredMap` in map.ts): nothing is rendered or probed, so
	 * nothing is cached either. `part: "vocabulary"` gives the vocabulary alone. A plugin that hasn't
	 * declared gets the generated map (`generatedMap`, temporary).
	 */
	async pluginMap(pluginId: unknown, part?: unknown): Promise<{ text: string; stamp: string; plugin: string; vocabulary?: string }> {
		const p = this.plugin(pluginId);
		if (part !== undefined && part !== "vocabulary") throw new AgentRefusal(`read_map's part is "vocabulary" (the person's own words alone) or left out (the whole map), not ${JSON.stringify(part)}.`);
		if (p.info.state !== "running") throw new AgentUnavailable(`${p.name} is ${p.info.state}${p.info.error ? `: ${p.info.error.split("\n")[0]}` : ""}. The person can restart it in ToolBelt.`);
		const declarations = this.o.host.declarations?.(p.id);
		if (isDeclared(declarations)) {
			const map = declaredMap({
				plugin: { id: p.id, name: p.name, version: p.info.manifest.version },
				screens: this.screens().filter((s) => s.plugin === p.id).map((s) => ({ id: s.screen, title: s.title, default: s.default, settings: s.settings })),
				declarations,
				vocabularies: this.o.host.vocabularies?.(p.id) ?? {},
				acting: p.effective === "act",
				change: CHANGE_TOOLS,
			});
			if (part === "vocabulary") {
				if (!map.vocabulary) throw new AgentRefusal(`${p.name} declares no vocabulary: its map has everything. Read it with read_map {plugin: ${JSON.stringify(p.id)}}.`);
				return { text: map.vocabulary.text, stamp: map.stamp, plugin: p.id, vocabulary: map.vocabulary.stamp };
			}
			return { text: map.text, stamp: map.stamp, plugin: p.id, ...(map.vocabulary ? { vocabulary: map.vocabulary.stamp } : {}) };
		}
		if (part === "vocabulary") throw new AgentRefusal(`${p.name} hasn't declared its map, so its words come only with the whole map: read_map {plugin: ${JSON.stringify(p.id)}}.`);
		return this.generatedMap(p);
	}

	/**
	 * TEMPORARY (delete with generated-map.ts once the last plugin declares): the map of a plugin
	 * that hasn't declared, generated from every screen as it starts and with its search and filters
	 * cleared, the dialogs its `view` actions open (each opened once in a hidden instance, as
	 * `probeDialog` does), and one row's drawer per table for its forms. Kept for `MAP_MS`.
	 */
	private async generatedMap(p: AgentPlugin & { info: PluginInfo }): Promise<{ text: string; stamp: string; plugin: string }> {
		const key = `${p.id}@${p.info.manifest.version}@${p.effective}`;
		const kept = this.maps.get(key);
		if (kept && this.now() - kept.at < MAP_MS) return { text: kept.text, stamp: kept.stamp, plugin: p.id };
		const declared: Declared = this.o.host.declarations?.(p.id) ?? NO_DECLARATIONS;
		const acting = p.effective === "act";
		const body: string[] = [];
		const told = new Map<string, string>();
		const screens = this.screens().filter((s) => s.plugin === p.id);
		for (const screen of screens) {
			const surface = `screen:${screen.screen}`;
			const { instance, state } = this.viewFor(p.id, surface, undefined);
			const snap = await this.fresh(p.id, surface, instance, state);
			if (!snap?.tree) {
				body.push("", `## Screen ${JSON.stringify(screen.screen)}: ${screen.title}`, snap?.error ? `Couldn't be shown: ${snap.error}` : "Hasn't rendered yet: read it to see what it offers.");
				continue;
			}
			const tree = snap.tree;
			const all = this.everything(p.id, surface, tree, state);
			let wide = all ? ((await this.fresh(p.id, surface, instanceOf(all), all))?.tree ?? tree) : tree;
			const wideAt = all && wide !== tree ? instanceOf(all) : instance;
			const dialogs = new Map<string, Node>();
			const samples = new Map<string, string>();
			if (acting) {
				// One row per table lends its drawer; the first row offering a `view` action lends itself to open its dialog.
				const probes: Promise<void>[] = [];
				const opens = (a: Action) => !a.disabled && a.confirm === undefined && Object.hasOwn(declared.actions, a.id) && declared.actions[a.id].effect === "view" && forAgents(declared, a.id);
				const probe = (table: string, a: Action, of: { row?: string; table?: string }) =>
					probes.push(
						this.probeDialog(p, surface, a.id, declared, { ...of, table }).then(() => {
							const at = `${p.id}\n${surface}\n${table}\n${a.id}`;
							const opened = this.probed.get(at);
							this.probed.delete(at);
							if (opened) dialogs.set(`${table}\n${a.id}`, redact(opened));
						}),
					);
				if (tree.type === "page") for (const a of tree.actions ?? []) if (opens(a) && !a.menu?.length) probe("", a, {});
				// Actions in the page's cards and sections open dialogs too ("New label").
				for (const a of offerings(tree).actions) if ((a.kind === "card" || a.kind === "section") && !a.rows.length && a.table === undefined && a.dialog === undefined && opens(a.action)) probe("", a.action, {});
				for (const id of tableIds(tree)) {
					const node = tableOf(tree, id) as Extract<Node, { type: "table" }> | undefined;
					if (!node) continue;
					const flat: Row[] = [];
					const walkRows = (rows: Row[]) => rows.forEach((r) => (flat.push(r), r.children && walkRows(r.children)));
					walkRows(node.rows);
					for (const a of node.actions ?? []) {
						if (!opens(a)) continue;
						const row = flat.find((r) => r.context === undefined && (!r.actions || r.actions.includes(a.id)));
						if (row) probe(id, a, { row: row.id, table: id });
					}
				}
				for (const id of tableIds(wide)) {
					const first = tableOf(wide, id)?.rows.find((r) => r.context === undefined);
					if (first) samples.set(id, first.id);
				}
				await Promise.all(probes);
				if (samples.size) wide = (await this.withPanes(p.id, surface, wideAt, [...samples.values()])) ?? wide;
			}
			body.push("", ...screenMap({ screen: { id: screen.screen, title: screen.title, default: screen.default, settings: screen.settings }, tree: redact(tree), wide: redact(wide), declared, acting, dialogs, samples, told }));
		}
		const about = p.info.manifest.description ? ` ${oneLine(p.info.manifest.description)}` : "";
		const rules = mapRules(acting, CHANGE_TOOLS);
		const text = [`# Map of ${p.name} (plugin ${JSON.stringify(p.id)}) ${p.info.manifest.version}.${about}`, ...rules, ...body].join("\n");
		const stamp = new Bun.CryptoHasher("sha1").update(text).digest("hex").slice(0, 8);
		const stamped = text.replace(/^(# Map of [^\n]*)/, `$1\nMap ${stamp}: it stays right until this plugin's labels, settings or version change.`);
		if (this.maps.size >= 50) this.maps.delete(this.maps.keys().next().value!);
		this.maps.set(key, { at: this.now(), text: stamped, stamp });
		return { text: stamped, stamp, plugin: p.id };
	}

	/** Keeps the session's acting instances open for another `actingHoldMs`: each call counts. */
	private touchActing(session: AgentSession) {
		for (const a of this.acting.values()) if (a.session === session.id && this.holds.has(this.key(a.plugin, a.surface, a.instance))) this.hold(a.plugin, a.surface, a.instance, a.view, false, this.actingMs);
	}

	/** Write grants in force: saved ones not yet ended, and this-session ones of live sessions. */
	private writeGrants(): (WriteGrant & { session?: string })[] {
		const now = Date.now();
		return [...(this.o.settings().writeGrants ?? []).filter((g) => g.until > now), ...[...this.sessionWriteGrants.values()].filter((g) => this.sessionAlive(g.session))];
	}

	/** The grant that lets this agent make changes in a plugin without asking, if any. */
	private writeGrant(session: AgentSession, plugin: string) {
		return this.writeGrants().find((g) => g.client === session.client && g.plugin === plugin && (g.session === undefined || g.session === session.id));
	}

	private grantWrites(session: AgentSession, plugin: string, duration: GrantDuration) {
		const now = Date.now();
		const until = grantEnd(duration, now);
		if (until === null) {
			this.sessionWriteGrants.set(`${session.id}\n${plugin}`, { client: session.client, plugin, granted: now, until: Number.MAX_SAFE_INTEGER, duration, session: session.id });
			return;
		}
		const settings = this.o.settings();
		const kept = (settings.writeGrants ?? []).filter((g) => !(g.client === session.client && g.plugin === plugin) && g.until > now);
		this.o.save({ ...settings, writeGrants: [...kept, { client: session.client, plugin, granted: now, until, duration }] });
	}

	/** Refuses acting on a plugin below `act`, saying whose choice that is. */
	private mayAct(p: AgentPlugin & { info: PluginInfo }) {
		if (p.effective === "act") {
			if (p.info.state !== "running") throw new AgentUnavailable(`${p.name} is ${p.info.state}. The person can restart it in ToolBelt.`);
			return;
		}
		throw new ActRefusal(
			`${actLimit(p)} Nothing was done. ${p.ceiling === "act" ? "Tell the person what you would change, so they can do it or allow agents to act." : "Tell the person what to do in ToolBelt instead."}`,
			"plugin doesn't allow acting",
		);
	}

	/** Whether this call runs as a step of a `run_batch`, which asks once for all its steps. */
	private inBatch() {
		return stepContext.getStore() !== undefined;
	}

	/**
	 * Asks the person to allow one step of a change (run_action, fill_form). A step of a batch waits
	 * for the batch's one question instead (`Batch.plan`), even a write a grant covers, so nothing
	 * runs before the person answered for all of them. Resolves with how it was allowed; throws
	 * otherwise.
	 */
	private async approveChange(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, step: ChangeStep, grantable: boolean, op: string, openWindow: boolean, hooks: CallHooks | undefined, audit: ActAudit, kept: KeptDetails, preview?: Previewing, on: StepOn = { rows: [] }): Promise<"once" | "grant"> {
		const ctx = stepContext.getStore();
		if (ctx) return ctx.batch.plan(ctx.index, { screen, step, kept, preview, grantable, granted: grantable && !!this.writeGrant(session, p.id), ...on });
		const request: ChangeRequest = { plugin: p.id, pluginName: p.name, steps: [step], effect: step.effect, grantable };
		await this.askChange(session, p, screen, request, op, openWindow, hooks, audit, [kept], [preview]);
		return "once";
	}

	/**
	 * Asks the person on every open screen to allow a change (one step, or a batch's steps), after
	 * checking someone can answer. Autonomous sessions never ask (wave B2). Records the question as
	 * a `change_approval` entry. Resolves when allowed (with a write grant when the person chose
	 * one); throws otherwise.
	 */
	private async askChange(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, request: ChangeRequest, op: string, openWindow: boolean, hooks: CallHooks | undefined, audit: ActAudit, kept: KeptDetails[], previews: (Previewing | undefined)[]) {
		const first = request.steps[0]!;
		const several = request.steps.length > 1;
		const words = several ? `these ${request.steps.length} changes` : first.kind === "run" ? `"${first.label}"` : `this change to ${first.label}`;
		if (session.mode === "autonomous")
			throw new ActRefusal(
				`${words[0].toUpperCase()}${words.slice(1)} ${several ? "need" : "needs"} the person's approval, and an autonomous session can't ask for it. Nothing was done. Approvals an autonomous agent can wait for come with a later ToolBelt (wave B2); until then an autonomous session runs only what needs no approval${request.grantable ? ` or what a grant for changes in ${p.name} covers` : ""}.`,
				"autonomous: approval needed",
				"denied",
			);
		const person = this.o.person;
		if (!person) throw new AgentUnavailable("This ToolBelt can't ask the person to approve changes.");
		const devices = () => person.devices();
		const canAsk = () => devices().some((d) => d.showing);
		if (!canAsk() && openWindow) person.openWindow();
		if (!canAsk())
			throw new ActRefusal(
				`Nobody can approve this: ${this.deviceText(devices())}. Nothing was done. Tell the person, and ask whether to open ToolBelt's window on the Mac (call ${op} again with open_window: true) or wait until they open ToolBelt.`,
				"nobody to ask",
				"denied",
			);
		const waited = { ms: this.o.approvalMs ?? 60_000 };
		const describing = previews.some((x) => x);
		const answer = await this.ask(session, `${p.name} › ${screen.title}`, request, hooks, kept, waited, describing ? (id) => previews.forEach((x, i) => x && void this.describe(id, i, p, kept[i]!, x)) : undefined);
		const shownAll = previews.filter((x): x is Previewing => !!x?.shown).map((x) => x.shown!);
		const rows = request.steps.reduce((n, s) => n + s.rowCount, 0);
		const asked = (outcome: AuditEntry["outcome"], approval: ChangeApprovalOutcome, detail: string) =>
			this.record(session, {
				operation: "change_approval",
				plugin: p.id,
				screen: screen.id,
				outcome,
				detail,
				...(!several && audit.action ? { action: audit.action } : {}),
				...(!several && audit.form ? { form: audit.form } : {}),
				...(several ? { steps: request.steps.length } : {}),
				rows: several ? rows : (audit.rows ?? 0),
				effect: request.effect,
				approval,
				...(shownAll.length ? { preview: shownAll.some((x) => x.text !== undefined || x.summary !== undefined) ? ("shown" as const) : ("unavailable" as const) } : {}),
			});
		// What the person read before answering, for the agent.
		const told = shownAll.length && !several ? ` ${previewText(p.name, shownAll[0]!).map((l) => l.trim()).join(" ")}` : "";
		if (answer === "cancelled") {
			asked("denied", "cancelled", "withdrawn by the agent");
			throw new ActRefusal("You withdrew the request, so nothing was done.", "cancelled", "cancelled");
		}
		if (!answer) {
			asked("denied", "timed out", "no answer in time");
			throw new ActRefusal(`The person didn't answer within ${Math.round(waited.ms / 1000)} seconds, so nothing was done. Ask them whether to try again.${told}`, "no answer in time", "timed out");
		}
		if (!answer.allow) {
			asked("denied", "denied", "the person said no");
			throw new ActRefusal(`The person didn't allow ${several ? "these changes" : "this"}. Nothing was done. Don't ask again unless they ask you to.${told}`, "the person said no", "denied");
		}
		if (answer.scope === "grant" && request.grantable) {
			const duration = WRITE_GRANT_DURATIONS.includes(answer.duration as GrantDuration) ? answer.duration! : DEFAULT_GRANT;
			this.grantWrites(session, p.id, duration);
			asked("ok", "once", `allowed, and changes in this plugin for ${GRANT_DURATIONS.find((d) => d.id === duration)!.label.toLowerCase()}`);
		} else asked("ok", "once", "allowed once");
	}

	/**
	 * An approval preview while its question is open: asks the plugin to describe a step's change,
	 * then shows its prose and summary (marks placed in what the approval kept) or that it couldn't,
	 * if the question is still open. `preview.shown` records what the person was shown.
	 */
	private async describe(id: string, index: number, p: AgentPlugin & { info: PluginInfo }, kept: KeptDetails, preview: Previewing) {
		let answer: PreviewAnswer;
		try {
			answer = (await this.o.host.preview?.(p.id, preview.surface, preview.instance, preview.name, preview.payload, preview.actor)) ?? { failed: "this ToolBelt can't ask for previews" };
		} catch (error) {
			answer = { failed: error instanceof Error ? error.message : String(error) };
		}
		const entry = this.approvals.get(id);
		const step = entry?.change?.steps[index];
		if (!entry?.change || !step) return;
		let next: ChangePreview;
		let targets = step.targets;
		let dialogMarks: number | undefined;
		const text = !("failed" in answer) && answer.unavailable === undefined && typeof answer.text === "string" && answer.text.trim() ? answer.text : undefined;
		const summary = !("failed" in answer) && answer.unavailable === undefined ? answer.summary : undefined;
		if (!("failed" in answer) && (text !== undefined || summary !== undefined)) {
			const { placed, unmatched } = placeMarks(answer.marks ?? [], kept);
			kept.marks = placed;
			targets = targets.map((t) => ({ ...t, ...(placed.get(t.id)?.length ? { marks: placed.get(t.id)!.length } : {}) }));
			dialogMarks = placed.get(DIALOG_MARKS)?.length;
			next = { state: "ready", ...(text !== undefined ? { text } : {}), ...(summary ? { summary } : {}), unmatched };
			preview.shown = { ...(text !== undefined ? { text } : {}), ...(summary ? { summary } : {}), rows: kept.targets };
		} else {
			const reason = "failed" in answer ? undefined : answer.unavailable?.trim() || undefined;
			next = { state: "unavailable", ...(preview.describe ? { describe: preview.describe } : {}), ...(reason ? { reason } : {}) };
			preview.shown = { ...(reason ? { reason } : {}) };
		}
		const steps = entry.change.steps.map((s, i) => (i === index ? { ...s, preview: next, targets, ...(dialogMarks ? { dialogMarks } : {}) } : s));
		entry.change = { ...entry.change, steps };
		this.emit();
	}

	/** Remembers an agent's event until a minute after it settles: what it caused goes into the result. */
	private track(id: string, client: string, effect: ActionEffect): SentEvent {
		let settle!: (e: EventSettled) => void;
		const settled = new Promise<EventSettled>((resolve) => (settle = resolve));
		const record: SentEvent = {
			client,
			effect,
			toasts: [],
			clipboard: [],
			navigation: [],
			settled,
			settle: (e) => {
				settle(e);
				setTimeout(() => this.sent.delete(id), 60_000);
			},
		};
		this.sent.set(id, record);
		// A bound, should results never come (the host settles every event within its wait).
		if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value!);
		return record;
	}

	/**
	 * Who a toast an agent's event caused is shown to the person as from: the agent, for `write`,
	 * `external` and `destructive` actions (Undo stays the person's); null: the result carries it
	 * only. Toasts of other events (the person's, timers) show as they are (undefined).
	 */
	toastSource(event: string): string | null {
		const sent = this.sent.get(event);
		return sent && sent.effect !== "view" ? sent.client : null;
	}

	/** Sends one agent event on its acting instance and waits for its result. */
	/** `announce`: the action sound plays for an approved change (false for a fill's later fields). */
	private async sendAgentEvent(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, a: { surface: string; instance: string }, name: string, payload: unknown, effect: ActionEffect, approval: "none" | "grant" | "once", expect?: FieldExpect, announce = true) {
		if (!this.o.host.agentEvent) throw new AgentUnavailable("This ToolBelt can't send agents' events.");
		let rendered = 0;
		const off = this.onTree((plugin, surface, instance) => {
			if (plugin === p.id && surface === a.surface && instance === a.instance) rendered++;
		});
		const r = this.o.host.agentEvent(p.id, a.surface, a.instance, name, payload, { kind: "agent", client: session.client, session: session.id, mode: session.mode }, approval, ...(expect ? [expect] : []));
		if ("refused" in r) {
			off();
			if (r.refused.startsWith("conflict: ")) throw new ActRefusal(`It changed since you read it (${r.refused.slice(10)}), so nothing was done. Read the row again and decide whether your change still makes sense.`, "old value differs");
			throw new ActRefusal(`ToolBelt didn't send it: ${r.refused}. Nothing was done.`, "refused by the host");
		}
		if (announce && approval !== "none") this.o.acted?.();
		const record = this.track(r.id, session.client, effect);
		const settled = await record.settled;
		return { id: r.id, record, settled, rendered: () => rendered, off };
	}

	/** The acting instance's tree after the plugin answered: its next render (up to `settleRenderMs`), or now when it rendered already. */
	private async afterRender(p: { id: string }, a: { surface: string; instance: string }, renderedSince: boolean) {
		const rendered = renderedSince ? (await Bun.sleep(30), true) : await this.nextRender(p.id, a.surface, a.instance, this.o.settleRenderMs ?? 2000);
		return { tree: this.o.host.snapshot(p.id, a.surface, a.instance)?.tree ?? null, rendered };
	}

	/** What an event caused, as lines of the result: the plugin's data, toasts, clipboard text and navigation. */
	private sideEffects(p: AgentPlugin & { info: PluginInfo }, sent: SentEvent[], data: unknown[], /** The screen's rows, so a toast's "#1" says which of a series it is. */ rows: ReturnType<typeof rowTitles> = []) {
		const lines: string[] = [];
		for (const d of data) if (d !== undefined) lines.push(`The plugin returned: ${maskSecrets(JSON.stringify(d))}`);
		for (const s of sent) {
			for (const t of s.toasts) lines.push(`Toast: "${oneLine(withOccurrences(t.text, rows))}"${t.action ? ` [${t.action}]` : ""}${s.effect !== "view" ? `: also shown to the person in ToolBelt as from ${s.client}${t.action ? `; its ${t.action} button is theirs to press` : ""}` : ""}.`);
			for (const c of s.clipboard) lines.push(`Clipboard text (returned to you, not copied to the Mac's clipboard): "${maskSecrets(oneLine(c))}"`);
			for (const n of s.navigation) {
				const title = p.info.manifest.screens.find((x) => x.id === n.screen)?.title ?? n.screen;
				lines.push(`The plugin would show ${p.name} › ${title}${n.row !== undefined ? ` with row {id: ${n.row}} selected` : ""}: the person's screens didn't move. Use show_screen to show them.`);
			}
		}
		return lines;
	}

	/** The acting instance's changes as result lines, within the text budget. */
	private changeLines(before: Node, after: { tree: Node | null; rendered: boolean }, focus?: string[]) {
		if (!after.tree) return ["Your acting copy isn't showing anything now."];
		const diff = changes(before, after.tree, this.now(), focus ? new Set(focus) : undefined);
		if (!diff.lines.length) return ["Your acting copy didn't change."];
		return ["Changes in your acting copy:", ...diff.lines.map((l) => `  ${l}`), ...(diff.more ? [`  (${diff.more} more changes: read_screen with acting: true shows the screen)`] : [])];
	}

	/**
	 * A dialog the call opened, as a read shows it (its fields with their choices, its buttons), and
	 * how to finish it in one call. Without it an agent reads the whole screen to see the dialog.
	 */
	private dialogLines(before: Node, after: Node | null, declared: Declared, label: string) {
		const open = after ? openDialog(after) : null;
		if (!after || !open || openDialog(before)?.id === open.id) return [];
		const text = treeText(after, { declared, acting: true, maxRows: 0 }).text;
		const at = text.indexOf("## Dialog open:");
		if (at < 0) return [];
		return [...text.slice(at).split("\n").filter((l) => l.trim()), `To fill and submit it in one call: change again with action ${JSON.stringify(label)} and values {"<field>": value, …} ({} when it asks nothing).`];
	}

	/**
	 * Refuses pressing dialog `dialog`'s button `label` while a field it declares `required` and
	 * shows is empty (`agent.required-fields`): before the person is asked, saying what it takes.
	 */
	private requireFilled(tree: Node, declared: Declared, dialog: string, label: string) {
		const missing = missingRequired(tree, declared, dialog);
		if (!missing.length) return;
		const opener = this.openerOf(declared, dialog);
		throw new ActRefusal(
			`${missing.map(requiredText).join(" and ")} ${missing.length === 1 ? "is" : "are"} required and empty, so ${JSON.stringify(label)} wasn't pressed and the person wasn't asked. ${missing.length === 1 ? "It has" : "They have"} no default: if the person's words say which, pass ${missing.length === 1 ? "it" : "them"} in values${opener ? ` (change again with action ${JSON.stringify(opener)} and values)` : ""}; if they don't, ask them first, naming the choices. Nothing was done.`,
			"required field empty",
		);
	}

	/** The label of an action declared to open dialog `dialog`, for telling an agent how to fill it in one call. */
	private openerOf(declared: Declared, dialog: string): string | undefined {
		const d = declared as Declarations;
		if (!isDeclared(d)) return undefined;
		const found = Object.entries(d.actions).find(([, a]) => a.opens === dialog && a.agent !== false);
		return found ? (found[1].label ?? found[0]) : undefined;
	}

	/** The approval in words, for the result. */
	private approvalText(approval: "none" | "grant" | "once", p: { id: string; name: string }, session: AgentSession, effect: ActionEffect) {
		if (approval === "once") return "The person allowed it in ToolBelt.";
		if (approval === "grant") {
			const g = this.writeGrant(session, p.id);
			return `Allowed by the person's grant for changes in ${p.name}${g ? (g.session ? " (this session)" : ` (until ${when(g.until, Date.now())})`) : ""}.`;
		}
		return effect === "view" ? "No approval needed: it changes only your acting copy." : "No approval needed.";
	}

	/** Runs an acting call: the per-minute limit, one at a time per session, and its one audit entry. */
	private async act(session: AgentSession, op: "run_action" | "fill_form" | "run_batch", params: Record<string, unknown>, body: (audit: ActAudit) => Promise<CallResult>): Promise<CallResult> {
		const audit: ActAudit = { plugin: typeof params.plugin === "string" ? params.plugin : undefined, screen: typeof params.screen === "string" ? params.screen : undefined };
		const record = (outcome: AuditEntry["outcome"], detail?: string) =>
			this.record(session, {
				operation: op,
				outcome,
				...(audit.plugin ? { plugin: audit.plugin.slice(0, 64) } : {}),
				...(audit.screen ? { screen: audit.screen.slice(0, 64) } : {}),
				...(detail ? { detail } : {}),
				...(audit.action ? { action: audit.action.slice(0, 64) } : {}),
				...(audit.form ? { form: audit.form.slice(0, 64) } : {}),
				...(audit.rows !== undefined ? { rows: audit.rows } : {}),
				...(audit.effect ? { effect: audit.effect } : {}),
				...(audit.approval ? { approval: audit.approval } : {}),
				...(audit.result ? { result: audit.result } : {}),
				...(audit.error ? { error: audit.error.slice(0, 300) } : {}),
				...(audit.events?.length ? { events: audit.events } : {}),
				...(audit.steps !== undefined ? { steps: audit.steps } : {}),
			});
		const now = Date.now();
		const times = (this.actTimes.get(session.id) ?? []).filter((t) => now - t < 60_000);
		// A batch counts each of its steps.
		const cost = op === "run_batch" && Array.isArray(params.steps) ? Math.max(1, Math.min(BATCH_STEPS, params.steps.length)) : 1;
		if (times.length + cost > ACTIONS_PER_MINUTE) {
			record("denied", "too many changes in a minute");
			return { text: `This session has asked for ${times.length} changes in the last minute${cost > 1 ? `, and this batch has ${cost}` : ""}; ToolBelt allows ${ACTIONS_PER_MINUTE}. Nothing was done. Wait a minute before trying again.`, isError: true, kind: "refused" };
		}
		for (let i = 0; i < cost; i++) times.push(now);
		this.actTimes.set(session.id, times);
		const previous = this.actQueue.get(session.id) ?? Promise.resolve();
		let done!: () => void;
		const mine = new Promise<void>((resolve) => (done = resolve));
		const chain = previous.then(() => mine);
		this.actQueue.set(session.id, chain);
		await previous;
		// A call refused before the person was asked and before anything ran took none of their
		// attention: it doesn't count, so a corrected call isn't told to wait a minute.
		const refund = () => {
			if (audit.approval !== undefined) return;
			const left = this.actTimes.get(session.id) ?? [];
			for (let i = 0; i < cost; i++) {
				const at = left.lastIndexOf(now);
				if (at >= 0) left.splice(at, 1);
			}
		};
		try {
			const result = await body(audit);
			if (result.isError) refund();
			record(result.isError ? "error" : "ok", result.isError ? (audit.detail ?? (audit.result === "not-handled" ? "the plugin didn't handle it" : audit.result === "no-answer" ? "no answer from the plugin" : "the plugin failed")) : undefined);
			return result;
		} catch (error) {
			refund();
			const kind = error instanceof ViewRefusal ? "invalid" : error instanceof AgentRefusal ? "refused" : error instanceof AgentUnavailable ? "unavailable" : "error";
			if (error instanceof ActRefusal && error.approval) audit.approval = error.approval;
			const detail = error instanceof ActRefusal ? error.reason : error instanceof ViewRefusal ? "view refused" : error instanceof AgentRefusal ? "refused" : error instanceof AgentUnavailable ? "unavailable" : "error";
			record(kind === "refused" || kind === "invalid" ? "denied" : "error", detail);
			return { text: error instanceof Error ? error.message : String(error), isError: true, kind };
		} finally {
			done();
			if (this.actQueue.get(session.id) === chain) this.actQueue.delete(session.id);
		}
	}

	/** A picked action or form, or the refusal: a missing row is explained against the acting view. */
	private async picked<T>(p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, a: { surface: string; tree: Node; view: ViewState }, pick: T | Refusal | MissingRow, op: string): Promise<T> {
		if (pick && typeof pick === "object" && "missingRow" in pick)
			throw await this.missingRow(p, screen, a.surface, a.tree, a.view, pick.missingRow, { where: `${p.name} › ${screen.title} in your acting copy`, nothing: "Nothing was done.", retry: `To act on it, call ${op} again with` });
		if (pick && typeof pick === "object" && "refused" in pick) throw pick.missing?.length ? await this.noValueSearched(p, screen, a.tree, pick.missing, pick) : new ActRefusal(pick.refused, pick.reason);
		return pick as T;
	}

	/**
	 * The refusal for relation values no value fits by its words (`MissingValue`): a tag key whose
	 * values are the screen's rows (some value names a row of `tree`, as "#24 Book a dentist
	 * appointment" names row 24). Before refusing, the screen's own search is asked for each value's
	 * words, everywhere, as for a row (`noRowSearched`), the acting screen first and then the
	 * plugin's other screens with a search until one finds rows the key takes; all within one wait,
	 * at most OWN_SEARCHES at once. The rows it lists that the key takes are offered, in its order,
	 * by the value to pass: never picked. A key that isn't a relation is refused as `coerce` says.
	 */
	private async noValueSearched(p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, tree: Node, missing: MissingValue[], plain: Refusal): Promise<ActRefusal> {
		const rows = rowTitles(tree);
		const named = new Set(rows.flatMap((r) => [norm(r.title), ...(r.ref ? [norm(`${r.ref} ${r.title}`)] : [])]));
		const relation = (m: MissingValue) => m.key.values.some((v) => named.has(norm(v)));
		const screens = [screen.id, ...this.screens().filter((s) => s.plugin === p.id && s.screen !== screen.id).map((s) => s.screen)].filter((id) => this.o.host.declaredView(p.id, `screen:${id}`)?.search);
		const asked = missing.filter((m) => relation(m) && tellingWords(m.value).some((x) => x.length > 2 && !FILLER_WORDS.has(x)));
		if (!asked.length || !screens.length) return new ActRefusal(plain.refused, plain.reason);
		const until = Date.now() + this.ownSearchMs;
		// The value of the key a row is: its number and title ("#24 Book…"), or its title alone.
		const valueOf = (m: MissingValue, h: { title: string; ref?: string }) => m.key.values.find((v) => (h.ref && norm(v) === norm(`${h.ref} ${h.title}`)) || norm(v) === norm(h.title));
		const found = new Map<MissingValue, { guesses: { value: string; section: string }[] } | { failed: string } | { none: true }>();
		const queue = [...asked];
		const next = async () => {
			for (let m = queue.shift(); m !== undefined; m = queue.shift()) {
				let failed: string | null = null;
				for (const id of screens) {
					const searched = await this.ownSearch(p, { id }, m.value.trim(), { everywhere: true, until });
					if (!searched) continue;
					if ("failed" in searched) {
						failed ??= searched.failed;
						continue;
					}
					const guesses = searched.hits.flatMap((h) => {
						const value = valueOf(m!, h);
						return value === undefined ? [] : [{ value, section: h.section }];
					});
					const once = guesses.filter((g, i) => guesses.findIndex((x) => x.value === g.value) === i).slice(0, OWN_GUESSES);
					if (once.length) {
						found.set(m, { guesses: once });
						break;
					}
				}
				if (!found.has(m)) found.set(m, failed !== null ? { failed } : { none: true });
			}
		};
		await Promise.all(Array.from({ length: Math.min(OWN_SEARCHES, queue.length) }, next));
		const name = (m: MissingValue) => `Tag ${labelled(m.key.label, m.key.key)} of ${m.field}`;
		const all = (m: MissingValue) => `Its values: ${choices(m.key.values)}.`;
		let offered = 0;
		const parts = missing.map((m) => {
			const said = found.get(m);
			if (!said) return `${name(m)} has no value ${JSON.stringify(m.value)}. ${all(m)}`;
			const head = `${name(m)} has no value ${JSON.stringify(m.value)} by its words.`;
			if ("guesses" in said) {
				offered++;
				const why = (v: string) => (m.key.unavailable?.[v] ? `; it can't be taken now: ${oneLine(m.key.unavailable[v])}` : "");
				return `${head} The screen's own search finds, for those words (by meaning, or by words in a row's details): ${said.guesses.map((g) => `${JSON.stringify(g.value)}${g.section || why(g.value) ? ` (${[g.section, why(g.value).slice(2)].filter(Boolean).join("; ")})` : ""}`).join(", ")}.`;
			}
			if ("failed" in said) return `${head} The screen's own search wasn't read (${said.failed}); read_screen with view {"search": "…"} may find rows by other words. ${all(m)}`;
			return `${head} The screen's own search finds no row it takes for those words either. ${all(m)}`;
		});
		// Offered, never picked: the agent passes the one the person's words mean, and asks only when more than one may be.
		if (offered)
			parts.push(
				offered > 1
					? "For each, if the person's words clearly mean one of the rows offered for it, pass that value as written; ask the person only if more than one could be meant."
					: "If the person's words clearly mean one of them, pass that value as written; ask the person only if more than one could be meant.",
			);
		parts.push("Nothing was done.");
		return new ActRefusal(parts.join(" "), plain.reason);
	}

	/**
	 * In a batch: the earlier step that changed one of these rows, in words ("step 1 of this batch
	 * ("Settle")"), so a step it stops can say so; null when none did.
	 */
	private earlierStep(screen: string, rows: string[]): string | null {
		const ctx = stepContext.getStore();
		if (!ctx) return null;
		let at = -1;
		for (const r of rows) at = Math.max(at, ctx.batch.touched.get(rowKey(screen, r)) ?? -1);
		if (at < 0) return null;
		const s = ctx.batch.planned[at]?.step;
		return `step ${at + 1} of this batch${s ? ` (${s.kind === "run" ? `"${s.label}"` : "a field change"})` : ""}`;
	}

	/**
	 * A batch step's row is gone from the acting copy after an earlier step of the batch changed it:
	 * says which step, and the search or filter that hides the row now with the view that shows it.
	 */
	private async movedAway(p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, a: { surface: string; view: ViewState }, tree: Node, id: string, mine: string, op: string): Promise<ActRefusal> {
		const why = await this.missingRow(p, screen, a.surface, tree, a.view, id, {
			where: `${p.name} › ${screen.title} in your acting copy any more, since ${mine} changed it`,
			nothing: "This step wasn't done; the steps before it stay done.",
			retry: `To do it now, call ${op} with`,
		});
		if (why instanceof ActRefusal && why.reason === "row hidden by the view") return new ActRefusal(why.message, "moved by an earlier step", "changed");
		return new ActRefusal(`Row "${id}" isn't in ${p.name} › ${screen.title} any more, since ${mine} changed it (it may have removed it). This step wasn't done; the steps before it stay done. search_screens finds the row if it is on another screen.`, "moved by an earlier step", "changed");
	}

	/**
	 * A batch step's rows that an earlier step of the batch moved out of the acting copy's view (a
	 * settled task under a filter for open ones): the person approved the change to that row, so the
	 * copy is widened to show every row, as naming a hidden row does (`actingRow`), and the step
	 * runs. A row that is gone altogether is refused (`movedAway`).
	 */
	private async followRows<A extends { surface: string; instance: string; tree: Node; view: ViewState; notes: string[] }>(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, a: A, now: Node, ids: string[], mine: string, op: string): Promise<A> {
		let at: A = { ...a, tree: now };
		for (const id of ids) {
			if (rowIdSet(at.tree).has(id)) continue;
			let found: { a: A; id: string } | null = null;
			try {
				found = await this.actingRow(session, p, screen, at, id, false);
			} catch (error) {
				if (!(error instanceof ActRefusal)) throw error;
			}
			if (!found || found.id !== id) throw await this.movedAway(p, screen, at, at.tree, id, mine, op);
			at = { ...found.a, notes: [...found.a.notes, `${mine[0]!.toUpperCase()}${mine.slice(1)} moved row "${id}" out of your acting copy's view; this step ran on it all the same, and your acting copy now shows every row.`] };
		}
		return at;
	}

	/**
	 * In a batch: a step whose row doesn't offer its action now, where an earlier step of the batch
	 * changes that row first (Back to To do, then Start working on it). The plugin's declaration
	 * (declared mode) says the action is one of the row's table's that the row's facts don't call
	 * for yet, so it is planned as that action on that row, `after` the latest earlier step on the
	 * row, and resolved when its turn comes (`runAction`): it runs only as the action the person
	 * allowed, on that row, and is refused then if the row still doesn't offer it. Only a plain row
	 * action is planned so: one row, no dialog, no confirmation of its own (its question isn't known
	 * yet), not a `view`. Null otherwise, and the step is refused as before.
	 */
	private laterStep(screen: { id: string; title: string }, tree: Node, declared: Declared, input: { action: string; row?: string; rows?: string[]; item?: string; table?: string; dialog?: string; target?: string; text?: string }, values: unknown): { picked: Picked; after: number } | null {
		const ctx = stepContext.getStore();
		if (!ctx || input.row === undefined || input.rows || input.item !== undefined || input.dialog !== undefined || input.target !== undefined || values !== undefined) return null;
		const found = ruledOutRowAction(tree, declared, input.action, input.row);
		if (!found || (input.table !== undefined && input.table !== found.table)) return null;
		const { name, action } = found;
		if (action.effect === "view" || action.confirm || action.opens !== undefined || !action.label || action.label.includes("{")) return null;
		if (!!action.text !== (typeof input.text === "string" && input.text.trim() !== "")) return null;
		let after = -1;
		for (let j = ctx.index - 1; j >= 0 && after < 0; j--) {
			const x = ctx.batch.planned[j];
			if (x && x.screen.id === screen.id && x.rows.includes(input.row)) after = j;
		}
		if (after < 0) return null;
		const rows = [{ id: input.row, title: found.title }];
		const offering: Offering = { name, kind: "row", action: { id: name, label: action.label }, place: `rows:${found.table}`, payload: {}, rows, targets: [], text: !!action.text, table: found.table };
		return { picked: { offering, payload: {}, rows, notes: [] }, after };
	}

	/**
	 * Steps of a batch that are sure to stop each other, found before the person is asked: a step on
	 * a row an earlier step deletes, a delete of a row an earlier step changes (it runs only on a row
	 * as the person looked at it), and a field set twice where the later step names its old value.
	 * Other meetings can't be told ahead and are explained when they happen (`earlierStep`).
	 */
	private batchClash(planned: (PlannedStep & { index: number })[]): string | null {
		const said = (x: PlannedStep) => (x.step.kind === "run" ? `"${x.step.label}"` : "a field change");
		const nothing = "Nothing was asked and nothing ran.";
		for (let j = 1; j < planned.length; j++)
			for (let i = 0; i < j; i++) {
				const a = planned[i]!;
				const b = planned[j]!;
				if (a.screen.id !== b.screen.id) continue;
				const id = b.rows.find((r) => a.rows.includes(r));
				if (id === undefined) continue;
				const t = b.step.targets.find((x) => x.id === id) ?? a.step.targets.find((x) => x.id === id);
				const row = `"${t ? rowName(t) : id}" {id: ${id}}`;
				const [n, m] = [a.index + 1, b.index + 1];
				if (a.step.effect === "destructive")
					return `Steps ${n} and ${m} get in each other's way: step ${n} (${said(a)}) deletes ${row} or changes it for good, so step ${m} (${said(b)}) would have nothing to act on. ${nothing} Leave step ${m} out, put it before step ${n}, or run it in a call of its own afterwards if the row is still there.`;
				if (b.step.effect === "destructive")
					return `Steps ${n} and ${m} get in each other's way: step ${m} (${said(b)}) deletes ${row} or changes it for good, and that runs only on a row exactly as the person looked at it, which it no longer is once step ${n} (${said(a)}) changed it. ${nothing} Leave step ${n} out if the row goes anyway, or send the batch without step ${m} and run that in a call of its own afterwards.`;
				const twice = a.sets && b.sets?.find((f) => f.checked && a.sets!.some((g) => g.field === f.field));
				if (twice)
					return `Steps ${n} and ${m} get in each other's way: both set ${twice.label} on ${row}, and step ${m}'s old_values for it can't hold once step ${n} ran. ${nothing} Set ${twice.label} once, in one step.`;
			}
		return null;
	}

	/** run_action: one action in the session's acting instance, approved where it matters. */
	private async runAction(session: AgentSession, params: Record<string, unknown>, hooks: CallHooks | undefined, audit: ActAudit, approved?: "once" | "grant"): Promise<CallResult> {
		const found = this.screenFor(params);
		const p = found.p;
		let screen = found.screen;
		audit.plugin = p.id;
		audit.screen = screen.id;
		this.mayAct(p);
		const text = (k: string) => {
			const v = params[k];
			if (v === undefined) return undefined;
			if (typeof v !== "string" || (k !== "text" && !v)) throw new ActRefusal(`${k} must be ${k === "row" ? "a row id, as read_screen shows it in {id: …}" : "text"}.`, "malformed call");
			return v;
		};
		const action = text("action");
		if (!action) throw new ActRefusal("action is required: the action's id or label, as read_screen lists them.", "malformed call");
		audit.action = action;
		const rows = params.rows;
		if (rows !== undefined && (!Array.isArray(rows) || !rows.length || !rows.every((r) => typeof r === "string" && r))) throw new ActRefusal("rows must be a list of row ids.", "malformed call");
		if (Array.isArray(rows) && rows.length > BULK_ROWS) throw new ActRefusal(`A bulk action takes at most ${BULK_ROWS} rows; split them into calls of ${BULK_ROWS} or fewer. Nothing was done.`, "too many rows");
		if (rows !== undefined && params.row !== undefined) throw new ActRefusal("Pass row for one row or rows for several, not both.", "malformed call");
		const values = params.values;
		// `{}` presses the dialog's button with nothing filled (a dialog that asks nothing, or nothing more).
		if (values !== undefined && (!values || typeof values !== "object" || Array.isArray(values))) throw new ActRefusal('values must be an object: {"<field id or label>": value, …}, or {} for a dialog that asks nothing.', "malformed call");
		// Steps written inside one change's values (a model nests what comes next): they go beside it.
		if (values && Array.isArray((values as Record<string, unknown>).steps)) throw new ActRefusal('steps isn\'t a field: several changes go as {"plugin": …, "steps": [{"action": …, "values": {…}}, …]}, each step a change of its own, none inside another\'s values. Nothing was done.', "malformed call");
		const input = { action, row: text("row"), rows: rows as string[] | undefined, item: text("item"), table: text("table"), dialog: text("dialog"), target: text("target"), text: text("text") };
		if (input.item !== undefined && input.rows) throw new ActRefusal("item names one item of one row's list: pass row, not rows.", "malformed call");
		let a = await this.actingInstance(session, p, screen, params.view as ViewInput | undefined);
		// Rows can be named by id or by title.
		const rowNotes: string[] = [];
		if (input.row !== undefined) {
			let r: Awaited<ReturnType<typeof this.actingRow<typeof a>>> | undefined;
			try {
				r = await this.actingRow(session, p, screen, a, input.row);
			} catch (e) {
				// No screen was named and the row isn't on the default one: the action is offered on
				// other screens too (a row's Edit), and the row is on one of those alone. Then that is
				// the screen meant; the refusal stands when none or several have it.
				try {
					const there = await this.rowElsewhere(session, p, screen, params.screen, input.row, [...this.screensOffering(p.id, action)], e);
					({ screen, r } = there);
					audit.screen = screen.id;
					rowNotes.push(`the row is on ${p.name} › ${screen.title}: it ran there`);
				} catch (missing) {
					// The row is what the action is about to make (New, with the new thing's name as row and
					// again among its values), and the action is the screen's own: it takes no row.
					const named = norm(input.row);
					const made = Object.values((values as Record<string, unknown> | undefined) ?? {}).some((v) => typeof v === "string" && norm(v) === named);
					const free = made ? pickAction(a.tree, this.o.host.declarations?.(p.id) ?? NO_DECLARATIONS, { ...input, row: undefined }) : null;
					if (!free || !("offering" in free) || free.rows.length) throw missing;
					rowNotes.push(`"${action}" makes "${input.row}" and takes no row: row was left out`);
					input.row = undefined;
				}
			}
			if (r) {
				// The id is only an item of a list in some row's drawer here, and a row of its own on one other screen: that row is meant.
				const own = await this.rowsOwnScreen(session, p, screen, params.screen, r.a.tree, r.id);
				if (own) {
					({ screen, r } = own);
					audit.screen = screen.id;
					rowNotes.push(`the row is on ${p.name} › ${screen.title}: it ran there`);
				}
				({ a } = r);
				input.row = r.id;
				rowNotes.push(...r.notes);
			}
		}
		if (input.rows) {
			const ids: string[] = [];
			for (const wanted of input.rows) {
				const r = await this.actingRow(session, p, screen, a, wanted);
				({ a } = r);
				ids.push(r.id);
				rowNotes.push(...r.notes);
			}
			input.rows = [...new Set(ids)];
		}
		// The rows' drawers, when the plugin sends them only when asked (`ui.lazy-panes`): what the action may be in, and what the approval shows.
		a = await this.actingPanes(p.id, a, input.row !== undefined ? [input.row] : (input.rows ?? []));
		const declared = this.o.host.declarations?.(p.id) ?? NO_DECLARATIONS;
		const pick = pickAction(a.tree, declared, input);
		// Several rows and an action that takes one: it runs on each row in turn, stopping at the first that fails.
		if (input.rows && input.rows.length > 1 && "refused" in pick && pick.reason === "not a bulk action") {
			const lines: string[] = [];
			// The person is asked once for all of them, where each alone would ask and none of them is
			// one that asks every time (deleting, reaching outside, an action with its own confirmation).
			// A batch asks once for everything anyway, so there every effect is asked for together.
			const batch = this.inBatch();
			const each = input.rows.map((id) => pickAction(a.tree, declared, { ...input, rows: undefined, row: id }));
			const all = each.every((e) => "offering" in e) ? (each as Picked[]) : null;
			const one0 = all?.[0];
			let together: "once" | "grant" | undefined;
			if (all && one0 && all.every((e) => e.offering.name === one0.offering.name && (batch || e.offering.action.confirm === undefined)) && (batch || input.text === undefined)) {
				const effect: ActionEffect = actionEffect(declared, one0.offering.name);
				if (batch ? effect !== "view" : effect === "write" && !this.writeGrant(session, p.id)) {
					const rows = all.flatMap((e) => e.rows);
					const table = one0.offering.table ?? one0.offering.list;
					const kept = keepDetails(a.tree, rows, this.now(), { table });
					const confirm = one0.offering.action.confirm;
					const grantable = effect === "write" && confirm === undefined;
					audit.action = one0.offering.name;
					audit.rows = rows.length;
					audit.effect = effect;
					together = await this.approveChange(session, p, screen, { kind: "run", screen: screen.title, label: one0.offering.action.label, effect, targets: kept.targets, rowCount: rows.length, ...(confirm !== undefined ? { confirm } : {}) }, grantable, "run_action", params.open_window === true, hooks, audit, kept, undefined, { rows: rows.map((r) => r.id) });
					// What can't be undone runs only on what the person could look at.
					if (effect === "destructive") {
						const now = this.o.host.snapshot(p.id, a.surface, a.instance)?.tree;
						const find = now ? targetFinder(now) : null;
						for (const t of kept.targets) {
							const was = kept.rows.get(t.id);
							if (was && (!find || detailsDigest(find(t.id, table)) !== was.digest))
								throw new ActRefusal(`"${rowName(t)}" changed since the person looked${this.earlierStep(screen.id, [t.id]) ? ` (${this.earlierStep(screen.id, [t.id])} changed it)` : ""}; nothing was done. Read it again (read_screen with acting: true) and ask again if it still makes sense.`, "details changed after approval", "changed");
						}
					}
				}
			}
			for (const [i, id] of input.rows.entries()) {
				let one: CallResult;
				try {
					one = await this.runAction(session, { ...params, rows: undefined, row: id }, hooks, audit, together);
				} catch (error) {
					if (!(error instanceof AgentRefusal) || !i) throw error;
					return { text: [...lines, `Stopped at row {id: ${id}}, with ${input.rows.length - i} of ${input.rows.length} rows left: ${error.message}`].join("\n"), isError: true, kind: "refused" };
				}
				lines.push(...one.text.split("\n").filter((l) => !lines.includes(l)));
				if (one.isError) return { text: [...lines, ...(i + 1 < input.rows.length ? [`Stopped there: ${input.rows.length - i - 1} of ${input.rows.length} rows left.`] : [])].join("\n"), isError: true, kind: "error" };
			}
			audit.rows = input.rows.length;
			return { text: [...(rowNotes.length ? [`Names read as: ${rowNotes.join("; ")}.`] : []), ...lines].join("\n") };
		}
		// The open dialog's own button, sent as the action with the row the dialog was opened for (a
		// model reads "Dialog actions: Delete task" and sends that, with the row again): it is pressed.
		if ("refused" in pick && values === undefined && input.row !== undefined) {
			const open = openDialog(a.tree);
			const was = open ? this.openedFor.get(a.instance) : undefined;
			const press = open && was?.dialog === open.id && was.row === input.row ? pickAction(a.tree, declared, { ...input, row: undefined, dialog: open.id }) : null;
			if (open && press && "offering" in press && press.offering.dialog === open.id && !press.rows.length) {
				const ran = await this.runAction(session, { plugin: params.plugin, screen: screen.id, ...(params.open_window === true ? { open_window: true } : {}), action: press.offering.name, dialog: open.id }, hooks, audit);
				return { ...ran, text: [...ran.text.split("\n"), `Names read as: ${JSON.stringify(input.action)} is the button of dialog ${JSON.stringify(open.title)}, which was open for that row: it was pressed.`].join("\n") };
			}
		}
		// In a batch: an action this row offers only once an earlier step has changed the row (Back to
		// To do, then Start working on it) is planned from the declaration and resolved in its turn.
		const later = "refused" in pick && pick.reason === "not offered for that row" ? this.laterStep(screen, a.tree, declared, input, values) : null;
		let picked = later ? later.picked : await this.picked<Picked>(p, screen, a, pick, "run_action");
		const name = picked.offering.name;
		const effect: ActionEffect = actionEffect(declared, name);
		const confirm = picked.offering.action.confirm;
		// Values are for an action that opens a dialog: one that changes things at once has nothing to fill.
		if (values !== undefined && effect !== "view")
			throw new ActRefusal(`${labelled(picked.offering.action.label, name)} runs at once and takes no values${picked.offering.text ? " (it takes text)" : ""}. To set a row's fields, pass row and values without action. Nothing was done.`, "takes no values");
		audit.action = name;
		audit.rows = picked.rows.length;
		audit.effect = effect;
		const checked = later ? null : checkEvent(a.tree, name, picked.payload, this.o.host.declaredView(p.id, a.surface) ?? undefined);
		if (checked && isRefused(checked)) throw new ActRefusal(`That can't run here: ${checked.refused}. Nothing was done.`, "refused by the resolver");
		// A dialog's button with a required field still empty (`agent.required-fields`): refused before the person is asked.
		if (picked.offering.dialog !== undefined && effect !== "view") this.requireFilled(a.tree, declared, picked.offering.dialog, picked.offering.action.label);
		const dialogOf = (tree: Node) => (picked.offering.dialog !== undefined && effect !== "view" ? dialogValues(tree, picked.offering.dialog, this.now()) : null);
		const dialog = dialogOf(a.tree);
		const asksAlways = effect === "external" || effect === "destructive" || confirm !== undefined;
		let approval: "none" | "grant" | "once" = "none";
		let before = a.tree;
		let previewing: Previewing | undefined;
		if (effect !== "view") {
			// A batch's step waits for the batch's answer, even under a grant.
			if (!asksAlways && this.writeGrant(session, p.id) && !this.inBatch()) approval = "grant";
			// Asked already, with the other rows of the call (several rows, an action that takes one;
			// in a batch, any effect).
			else if (approved && (this.inBatch() || (effect === "write" && !asksAlways))) approval = approved;
			else {
				// What each target's drawer, and the dialog, show now: the person can look before answering.
				const kept = keepDetails(a.tree, picked.rows, this.now(), { table: picked.offering.table ?? picked.offering.list, dialog: dialog ? picked.offering.dialog : undefined });
				// The plugin describes the change while the person is asked (an action declared `preview: true`).
				// A step planned for after an earlier one has nothing the plugin could describe yet.
				previewing =
					!later && declared.actions[name]?.preview === true && this.o.host.preview
						? { surface: a.surface, instance: a.instance, name, payload: picked.payload, actor: { kind: "agent", client: session.client, session: session.id, mode: session.mode }, ...(declared.actions[name].describe ? { describe: declared.actions[name].describe } : {}) }
						: undefined;
				const step: ChangeStep = {
					kind: "run",
					screen: screen.title,
					label: picked.offering.action.label,
					effect,
					targets: kept.targets,
					rowCount: picked.rows.length,
					...(confirm !== undefined ? { confirm } : {}),
					...(dialog ? { fields: { title: dialog.title, values: dialog.values } } : {}),
					...(kept.dialog ? { dialogDetails: true } : {}),
					...(previewing ? { preview: { state: "describing" as const } } : {}),
				};
				approval = await this.approveChange(session, p, screen, step, !asksAlways, "run_action", params.open_window === true, hooks, audit, kept, previewing, { rows: picked.rows.map((r) => r.id), ...(later ? { after: later.after } : {}) });
				// Only what the person saw runs: resolved again against the acting copy as it is now.
				let now = this.o.host.snapshot(p.id, a.surface, a.instance)?.tree ?? null;
				// A row an earlier step of this batch changed: it may read differently, or have left the view.
				const mine = this.earlierStep(screen.id, picked.rows.map((r) => r.id));
				if (mine && now) {
					a = await this.followRows(session, p, screen, a, now, picked.rows.map((r) => r.id), mine, "run_action");
					now = a.tree;
				}
				const again = now ? pickAction(now, declared, later ? { ...input, action: name } : input) : null;
				if (mine && now && again && "missingRow" in again) throw await this.movedAway(p, screen, a, now, again.missingRow, mine, "run_action");
				const sameRows = (rows: typeof picked.rows) => rows.length === picked.rows.length && rows.every((r, i) => r.id === picked.rows[i]!.id && (r.title === picked.rows[i]!.title || !!this.earlierStep(screen.id, [r.id])));
				const changed = !now || !again || !("offering" in again)
					? "the action isn't offered there any more"
					: again.offering.name !== name
						? "it now names another action"
						: !later && JSON.stringify(again.payload) !== JSON.stringify(picked.payload)
							? "what it acts on changed"
							: !sameRows(again.rows)
								? "its rows changed"
								: again.offering.action.confirm !== confirm
									? "its confirmation changed"
									: JSON.stringify(dialogOf(now)) !== JSON.stringify(dialog)
										? "the dialog's values changed"
										: null;
				if (later && changed) {
					const why = now && again && "refused" in again ? ruleRefusal(now, declared, name, input.row!) : "";
					const earlier = mine ?? `step ${later.after + 1} of this batch`;
					throw new ActRefusal(`${labelled(picked.offering.action.label, name)} waited for ${earlier} to change row "${input.row}", and ${changed === "the action isn't offered there any more" ? "it still isn't offered there" : changed}.${why} This step wasn't done; the steps before it stay done. Read the row again (read_screen with acting: true) and run what it offers now if it still makes sense.`, "not offered after an earlier step", "changed");
				}
				if (later) {
					// Resolved now, on the row as the earlier steps left it: what runs is the action the person allowed, on that row.
					picked = again as Picked;
					const ok = checkEvent(now!, name, picked.payload, this.o.host.declaredView(p.id, a.surface) ?? undefined);
					if (isRefused(ok)) throw new ActRefusal(`That can't run here: ${ok.refused}. This step wasn't done; the steps before it stay done.`, "refused by the resolver", "changed");
				}
				if (changed && mine) throw new ActRefusal(`After ${mine} changed its row, ${changed}, so this step wasn't done; the steps before it stay done. Read the screen again (read_screen with acting: true) and run it on its own if it still makes sense.`, "changed by an earlier step", "changed");
				if (changed) throw new ActRefusal(`The screen changed while the person was deciding (${changed}), so nothing was done. Read it again (read_screen with acting: true) and ask again if it still makes sense.`, "changed after approval", "changed");
				// What can't be undone runs only on what the person could look at: each target's drawer
				// must show what it showed when they were asked. Other changes don't compare drawers, so
				// rows that update by themselves (a timer, a status) don't refuse them.
				if (effect === "destructive") {
					const find = targetFinder(now!);
					for (const t of kept.targets) {
						const was = kept.rows.get(t.id);
						if (was && detailsDigest(find(t.id, picked.offering.table ?? picked.offering.list)) !== was.digest)
							throw new ActRefusal(`"${rowName(t)}" changed since the person looked${this.earlierStep(screen.id, [t.id]) ? ` (${this.earlierStep(screen.id, [t.id])} changed it)` : ""}; nothing was done. Read it again (read_screen with acting: true) and ask again if it still makes sense.`, "details changed after approval", "changed");
					}
				}
				before = now!;
			}
		}
		audit.approval = approval;
		const sent = await this.sendAgentEvent(session, p, a, name, picked.payload, effect, approval);
		audit.events = [sent.id];
		audit.result = sent.settled.outcome;
		if (sent.settled.error && sent.settled.outcome !== "ok") audit.error = sent.settled.error;
		const after = await this.afterRender(p, a, sent.rendered() > 0);
		sent.off();
		const label = picked.offering.action.label;
		// Rows as the screen named them before and after: their numbers, and which of a series each is.
		const named = [...rowTitles(after.tree ?? before), ...rowTitles(before)];
		const titles = new Map([...named].reverse().map((r) => [r.id, r]));
		const on = picked.item
			? ` on the item "${oneLine(picked.item.text).slice(0, 120)}" of ${picked.item.list}, row {id: ${input.row}}`
			: picked.rows.length === 1 ? ` on "${rowName({ ...picked.rows[0], ...titles.get(picked.rows[0].id) })}" {id: ${picked.rows[0].id}}` : picked.rows.length > 1 ? ` on ${picked.rows.length} rows` : dialog ? ` in dialog "${dialog.title}"` : "";
		const where = `${p.name} › ${screen.title}`;
		const s = sent.settled;
		// Understood, and so already: not done, not a failure.
		const unchanged = s.outcome === "ok" && s.unchanged === true && effect !== "view";
		if (unchanged) audit.result = "unchanged";
		// An action that only opens a dialog, called without values: it changed nothing, and it says so.
		const opened = values === undefined && s.outcome === "ok" && effect === "view" && after.tree ? openDialog(after.tree) : null;
		const opens = declared.actions[name]?.opens;
		const onlyOpened = opened && (opens !== undefined ? opens === opened.id : openDialog(before)?.id !== opened.id) ? opened : null;
		// Which row the dialog is about, for a later call that names its button with that row.
		if (onlyOpened) this.openedFor.set(a.instance, { dialog: onlyOpened.id, row: input.row });
		const head =
			unchanged
				? `Already so: "${label}"${on} had nothing to change in ${where}. Nothing changed.`
				: onlyOpened
				? `Not done yet: "${label}"${on} only opened dialog ${JSON.stringify(onlyOpened.title)} in your acting copy; nothing was changed. To fill it and press its button in one call, change again with action ${JSON.stringify(label)} and values ({} when it asks nothing).`
				: s.outcome === "ok"
				? `Done: ran "${label}"${on} in ${where}.`
				: s.outcome === "not-handled"
					? `Not done: ${p.name} didn't handle "${label}"${on}${s.error ? ` (${s.error})` : ""}.`
					: s.outcome === "error"
						? `Failed: ${p.name} reported an error running "${label}"${on}: ${s.error ?? "no details"}.`
						: `No answer: ${p.name} didn't answer about "${label}" within ${NO_ANSWER_S} seconds; it may still act. Read the screen (read_screen with acting: true) before trying again.`;
		const read = [...rowNotes, ...picked.notes];
		const names = [...a.notes, ...(read.length ? [`Names read as: ${read.join("; ")}.`] : [])];
		const shown = previewing?.shown;
		// An action that opened a dialog, with the values for it: fill the dialog and run its one button.
		if (values !== undefined && s.outcome === "ok") return this.fillAndRun(session, p, screen, params, values as Record<string, unknown>, hooks, audit, { id: name, label, names });
		const focus = picked.item && input.row !== undefined ? [input.row] : picked.rows.map((r) => r.id);
		const lines = [head, this.approvalText(approval, p, session, effect), ...(shown && !unchanged ? previewText(p.name, shown) : []), ...names, ...this.sideEffects(p, [sent.record], [s.data], named), ...(unchanged ? [] : this.changeLines(before, after, focus)), ...this.dialogLines(before, after.tree, declared, picked.offering.action.label)];
		const diff = after.tree ? changes(before, after.tree, this.now()) : { lines: [], more: 0 };
		const at = Date.now();
		return {
			text: lines.join("\n"),
			...(s.outcome !== "ok" ? { isError: true, kind: "error" as const } : {}),
			data: {
				outcome: unchanged ? "unchanged" : s.outcome === "ok" ? "done" : s.outcome,
				...(s.error ? { error: s.error } : {}),
				...(picked.item ? { item: picked.item } : {}),
				plugin: p.id,
				screen: screen.id,
				action: { id: name, label, effect },
				rows: picked.rows,
				approval,
				preview: previewData(shown),
				namesRead: names,
				data: s.data ?? null,
				toasts: sent.record.toasts.map((t) => ({ ...t, shownToPerson: effect !== "view" })),
				clipboard: sent.record.clipboard.map((c) => maskSecrets(c)),
				navigation: sent.record.navigation.map((n) => ({ screen: n.screen, row: n.row ?? null })),
				changes: diff,
				event: sent.id,
				at,
				atIso: new Date(at).toISOString(),
			},
		};
	}

	/**
	 * The second half of run_action with `values`: the action opened a dialog; fill its form with
	 * the values and run the dialog's one button that changes something, which asks the person as
	 * any change does. Values that don't fit leave the dialog open and say what its fields take.
	 */
	private async fillAndRun(session: AgentSession, p: AgentPlugin & { info: PluginInfo }, screen: { id: string; title: string }, params: Record<string, unknown>, values: Record<string, unknown>, hooks: CallHooks | undefined, audit: ActAudit, opened: { id: string; label: string; names: string[] }): Promise<CallResult> {
		const surface = `screen:${screen.id}`;
		const instance = this.actingId(session, screen.id);
		const tree = this.o.host.snapshot(p.id, surface, instance)?.tree ?? null;
		const dialog = tree ? openDialog(tree) : null;
		if (!tree || !dialog) return { text: `"${opened.label}" ran, but it opened no dialog to fill with values, so nothing was changed. Read the screen (read_screen with acting: true) to see what it did.`, isError: true, kind: "error" };
		const base = { plugin: p.id, screen: screen.id, ...(params.open_window === true ? { open_window: true } : {}) };
		// Declared mode: the action says which dialog it opens. Another one means the plugin and its
		// declaration disagree where no render check can see it, so nothing is filled.
		const says = this.o.host.declarations?.(p.id);
		const declaredDialog = isDeclared(says) && Object.hasOwn(says.actions, opened.id) ? says.actions[opened.id].opens : undefined;
		if (isDeclared(says) && declaredDialog !== dialog.id)
			return {
				text: `"${opened.label}" opened dialog "${dialog.title}", which ${p.name} ${declaredDialog === undefined ? "doesn't declare it opens" : `declares as another one (${JSON.stringify(declaredDialog)})`}: the map is wrong about this action, so nothing was filled or changed. Tell the person; the dialog is open in your acting copy.`,
				isError: true,
				kind: "error",
			};
		// A dialog that asks nothing now has only its button to press: values that name what it asks
		// in another case, or that only say "go ahead", press it, and the answer says they were left out.
		const moot = pressesOnly(tree, says ?? NO_DECLARATIONS, dialog.id, values, [opened.id, opened.label, ...offerings(tree).actions.filter((o) => o.dialog === dialog.id).flatMap((o) => [o.name, o.action.label])]);
		if (moot) {
			values = {};
			opened = { ...opened, names: [...opened.names, `Values read as: ${moot.join("; ")}.`] };
		}
		// A declared dialog's field may show only once another is set (its `when` over the dialog's
		// facts), so the values go in rounds: those whose fields are shown now, then the rest against
		// the dialog as it is then. A round that finds none of its fields fills all that is left, for
		// the refusal that names what the dialog takes.
		// A dialog may hold several forms, and the map lists their fields as the dialog's: each
		// value goes to the form that shows its field.
		let left = Object.entries(values);
		const sets: string[] = [];
		let filled: CallResult = { text: "" };
		const stillOpen = (error: AgentRefusal) =>
			new ActRefusal(`${error.message} Dialog "${dialog.title}" is open in your acting copy${sets.length ? ` with ${sets.length === 1 ? "its first values" : "some values"} set` : ""} and nothing was changed: call change again with the same action and corrected values.`, error instanceof ActRefusal ? error.reason : "refused");
		if (isDeclared(says)) {
			// The values are given in any order, and setting one field can change which others show
			// (a term's Type decides which "Amount" is asked): so each value goes to the field shown
			// for it when its turn comes, one at a time. A value that doesn't fit yet waits for the
			// others, and one whose field went away as another was set is set again on the field
			// that has its name now. Only what is still wrong when nothing moves anymore is refused.
			const shownFor = (key: string) => {
				const t = this.o.host.snapshot(p.id, surface, instance)?.tree;
				const k = key.trim().toLowerCase();
				const fields = t ? offerings(t).fields.filter((f) => f.dialog !== undefined) : [];
				const f = fields.find((x) => x.field.id.toLowerCase() === k || (x.field.label ?? "").trim().toLowerCase() === k);
				return f ? { id: f.field.id, form: f.form, forms: new Set(fields.map((x) => x.form)).size } : undefined;
			};
			type Waiting = { entry: [string, unknown]; error?: AgentRefusal; again: number };
			let waiting: Waiting[] = left.map((entry) => ({ entry, again: 0 }));
			const went = new Map<Waiting, string>();
			for (;;) {
				let moved = false;
				for (const item of [...waiting]) {
					const at = shownFor(item.entry[0]);
					if (!at) continue;
					try {
						filled = await this.fillForm(session, { ...base, ...(at.forms > 1 ? { form: at.form } : {}), values: { [item.entry[0]]: item.entry[1] } }, hooks, audit);
					} catch (error) {
						if (!(error instanceof AgentRefusal)) throw error;
						item.error = error;
						continue;
					}
					if (filled.isError) return filled;
					sets.push(filled.text.split("\n")[0]);
					waiting = waiting.filter((x) => x !== item);
					delete item.error;
					went.set(item, at.id);
					moved = true;
				}
				for (const [item, id] of went) {
					const at = shownFor(item.entry[0]);
					if (at?.id === id || item.again >= 2) continue;
					item.again++;
					went.delete(item);
					waiting.push(item);
					if (at) moved = true;
				}
				// What names no shown field by its exact name (a name a letter off, a tag by its own
				// name) is read as a single call reads it, once nothing else moves.
				if (!moved)
					for (const item of [...waiting]) {
						if (shownFor(item.entry[0])) continue;
						let one: CallResult;
						try {
							one = await this.fillForm(session, { ...base, values: { [item.entry[0]]: item.entry[1] } }, hooks, audit);
						} catch (error) {
							if (!(error instanceof AgentRefusal)) throw error;
							continue;
						}
						if (one.isError) continue;
						filled = one;
						sets.push(one.text.split("\n")[0]);
						waiting = waiting.filter((x) => x !== item);
						moved = true;
					}
				if (!waiting.length || !moved) break;
			}
			const refused = waiting.find((x) => x.error)?.error;
			if (refused) throw stillOpen(refused);
			left = waiting.map((x) => x.entry);
		}
		// What is left (in a plugin that declares nothing: everything) is filled together: values no
		// field of the dialog takes now get the refusal that names what it does take.
		if (left.length) {
			try {
				filled = await this.fillForm(session, { ...base, values: Object.fromEntries(left) }, hooks, audit);
			} catch (error) {
				if (!(error instanceof AgentRefusal)) throw error;
				throw stillOpen(error);
			}
			if (filled.isError) return filled;
			sets.push(filled.text.split("\n")[0]);
		}
		const declared = this.o.host.declarations?.(p.id) ?? NO_DECLARATIONS;
		const now = this.o.host.snapshot(p.id, surface, instance)?.tree ?? tree;
		const open = openDialog(now);
		// A required field still empty: said before looking for the button, which the plugin may keep disabled until it's filled.
		if (open) {
			try {
				const submit = isDeclared(declared as Declarations) ? (declared as Declarations).dialogs?.[open.id]?.submit?.[0] : undefined;
				const press = submit !== undefined ? offerings(now).actions.find((o) => o.dialog === open.id && o.name === submit)?.action.label : undefined;
				this.requireFilled(now, declared, open.id, press ?? opened.label);
			} catch (error) {
				if (!(error instanceof ActRefusal)) throw error;
				throw new ActRefusal(`${error.message.replace(/ Nothing was done\.$/, "")} Dialog "${dialog.title}" is open in your acting copy${sets.length ? " with the other values set" : ""}, and nothing was changed.`, error.reason);
			}
		}
		const buttons = open ? offerings(now).actions.filter((o) => o.dialog === open.id && !o.rows.length && o.kind !== "bulk" && forAgents(declared, o.name) && !o.action.disabled) : [];
		// Declared mode: the dialog's declared submit (the one its facts call for now); otherwise its one button that changes something.
		const submit = isDeclared(declared) && open && Object.hasOwn(declared.dialogs ?? {}, open.id) ? declared.dialogs![open.id].submit : undefined;
		const changing = [...new Map(buttons.filter((o) => (submit?.length ? submit.includes(o.name) : (declared.actions[o.name]?.effect ?? "view") !== "view")).map((o) => [o.name, o])).values()];
		// One line for all of them: "Done: set 3 fields of "New" in World › Things: Name = …; Kind = …."
		const parts = sets.map((line) => /^Done: set \d+ fields? of (.+?): (.*?)\.?$/.exec(line));
		const whole = parts.every((m) => m && m[1] === parts[0]![1]);
		const set = whole && parts.length > 1 ? `Done: set ${parts.length} fields of ${parts[0]![1]}: ${parts.map((m) => m![2]).join("; ")}.` : sets.map((line, i) => (i ? line.replace(/^Done: set/, "Then") : line)).join(" ");
		if (!open || changing.length !== 1)
			return {
				text: [`${set}`, `Dialog "${dialog.title}" is filled but not submitted: ${changing.length ? `it has ${changing.length} buttons that change something (${changing.map((o) => labelled(o.action.label, o.name)).join(", ")}); run the one meant by its label` : "it has no button that changes something"}.`, ...opened.names].join("\n"),
				...(changing.length ? {} : { isError: true, kind: "error" as const }),
			};
		const ran = await this.runAction(session, { ...base, action: changing[0].name, dialog: open.id }, hooks, audit);
		return { ...ran, text: [ran.text.split("\n")[0].replace(/^Done: ran /, `Done: "${opened.label}" filled and ran `), set.replace(/^Done: set/, "Set"), ...ran.text.split("\n").slice(1), ...opened.names].join("\n") };
	}

	/**
	 * run_batch: several actions and form fills in one plugin, with one question for all of them.
	 * Each step is prepared in turn (rows and names resolved, a dialog opened and filled in a lane
	 * of its own) up to where it would ask, and waits there; a step that needs no approval (it
	 * changes only the acting copy) runs as it comes. Once every step is prepared the person is
	 * asked once (no question when a grant covers every step), and the steps run in order, each
	 * checked again against the screen as it is then. A step that fails stops the rest; what ran
	 * stays done. A refusal or no answer runs none.
	 */
	/**
	 * A batch whose step `at` (0-based) names something an earlier step makes (the row it adds, a
	 * name it puts in a list): it runs in parts, each a batch of its own made of the steps that can
	 * be prepared together, the next part once the one before it ran. The person is asked once per
	 * part unless a grant covers it. What ran stays, and the answer says so, so the agent sends only
	 * what is left.
	 */
	private async runStaged(session: AgentSession, params: Record<string, unknown>, raw: unknown[], at: number, hooks: CallHooks | undefined, audit: ActAudit): Promise<CallResult> {
		const total = raw.length;
		const name = this.plugin(params.plugin).name;
		const done: string[] = [];
		let approval = "";
		let data: CallResult["data"];
		let from = 0;
		let upto = at;
		// The one row each step that ran added, and where: what a later step may mean by a name no row has.
		const made = new Map<number, { screen: string; id: string }>();
		const read = new Set<string>();
		raw = [...raw];
		while (from < total) {
			const renumber = (text: string) => text.replace(/\b([Ss])tep (\d+) of \d+/g, (_, c: string, n: string) => `${c}tep ${Number(n) + from} of ${total}`).replace(/^(\s*)Step (\d+):/gm, (_, pad: string, n: string) => `${pad}Step ${Number(n) + from}:`);
			let r: CallResult;
			try {
				r = await this.runBatch(session, { ...params, steps: raw.slice(from, upto) }, hooks, from === 0 ? audit : {}, true);
			} catch (error) {
				const kind = error instanceof ViewRefusal ? "invalid" : error instanceof AgentRefusal ? "refused" : error instanceof AgentUnavailable ? "unavailable" : "error";
				r = { text: error instanceof Error ? error.message : String(error), isError: true, kind };
			}
			// This part has a step that builds on an earlier one of it: the part ends before that step.
			const split = (r.data as { splitAt?: number } | undefined)?.splitAt;
			if (r.isError && split !== undefined) {
				upto = from + split;
				continue;
			}
			// A later step names a row no screen has, by words one earlier step passed when it added a
			// row (the title the model expects its new policy to get): that row is the one meant.
			const missing = r.isError && from ? /\bhas no row ("(?:[^"\\]|\\.)*")/.exec(r.text) : null;
			if (missing && !read.has(missing[1]!)) {
				read.add(missing[1]!);
				const said = JSON.parse(missing[1]!) as string;
				const named = (row: unknown) => typeof row === "string" && (row === said || (said.endsWith("…") && row.startsWith(said.slice(0, -1))));
				const makers = [...made.keys()].filter((k) => namesWhatEarlierStepsMake(`has no row ${missing[1]}`, [raw[k]]));
				const by = makers.length === 1 ? made.get(makers[0]!)! : null;
				if (by && raw.slice(from).some((step) => named((step as { row?: unknown } | null)?.row))) {
					raw = raw.map((step, j) => (j >= from && named((step as { row?: unknown } | null)?.row) ? { ...(step as object), row: by.id, screen: (step as { screen?: unknown }).screen ?? by.screen } : step));
					done.push(`Names read as: row ${missing[1]} is the row step ${makers[0]! + 1} added, {id: ${by.id}}.`);
					continue;
				}
			}
			if (r.isError) {
				audit.result = "error";
				audit.detail = from ? "a later part of the batch didn't go through" : "a step couldn't be prepared";
				const ran = from ? `Step${from === 1 ? " 1 ran and stays" : `s 1 to ${from} ran and stay`} done (the person can revert ${from === 1 ? "it" : "them"} in ToolBelt's History): don't send ${from === 1 ? "it" : "them"} again, only step${from + 1 === total ? ` ${total}` : `s ${from + 1} to ${total}`}, corrected. ` : "";
				// Of a later part, "nothing ran" holds for that part alone: the steps before it did.
				const why = from ? renumber(r.text).replace(", so nothing was asked and no step that changes your data ran:", `, so ${from + 1 === upto ? `step ${upto}` : `steps ${from + 1} to ${upto}`} didn't run:`) : renumber(r.text);
				return { text: [`${ran}${why}`, ...done].join("\n"), isError: true, kind: r.kind ?? "error" };
			}
			const [head = "", ...lines] = renumber(r.text).split("\n");
			// Each part was allowed (or granted) on its own: said once, for all of them.
			approval ||= head.replace(/^.*?\. /, "").replace(/allowed (?:the change|both changes|all \d+ changes) in ToolBelt, at once/, "allowed them in ToolBelt");
			done.push(...lines);
			data = r.data;
			((r.data as { steps?: { screen?: unknown; changes?: { lines?: unknown } }[] } | undefined)?.steps ?? []).forEach((step, i) => {
				const lines = Array.isArray(step.changes?.lines) ? (step.changes.lines as unknown[]) : [];
				const added = lines.flatMap((l) => (typeof l === "string" ? [/^\s*\+ added: .*\{id: ([^}]+)\}/.exec(l)?.[1]] : [])).filter((id): id is string => !!id);
				if (added.length === 1 && typeof step.screen === "string") made.set(from + i, { screen: step.screen, id: added[0]! });
			});
			from = upto;
			upto = total;
		}
		audit.result = "ok";
		return { text: [`Done: all ${total} steps ran in ${name}, the later ones once those they build on were made. ${approval}`.trim(), ...done].join("\n"), ...(data !== undefined ? { data } : {}) };
	}

	private async runBatch(session: AgentSession, params: Record<string, unknown>, hooks: CallHooks | undefined, audit: ActAudit, part = false): Promise<CallResult> {
		const p = this.plugin(params.plugin);
		audit.plugin = p.id;
		this.mayAct(p);
		const raw = params.steps;
		if (!Array.isArray(raw) || !raw.length) throw new ActRefusal("steps must be a list of changes: each an action (with row, values or text) or, without action, values for a row.", "malformed call");
		if (raw.length > BATCH_STEPS) throw new ActRefusal(`A batch takes at most ${BATCH_STEPS} steps. Nothing was done: split it into batches of ${BATCH_STEPS} or fewer.`, "too many steps");
		const RUN = ["screen", "action", "row", "rows", "item", "values", "text", "table", "dialog", "target", "view"];
		const FILL = ["screen", "form", "row", "values", "old_values", "view"];
		const steps = raw.map((step, i) => {
			if (!step || typeof step !== "object" || Array.isArray(step)) throw new ActRefusal(`Step ${i + 1} must be an object: an action (with row, values or text) or, without action, values for a row.`, "malformed call");
			const s = step as Record<string, unknown>;
			const run = s.action !== undefined;
			const extra = Object.keys(s).filter((k) => !(run ? RUN : FILL).includes(k));
			if (extra.length) throw new ActRefusal(`Step ${i + 1} ${run ? "runs an action" : "fills a form (it has no action)"} and can't take ${extra.join(", ")}. Nothing was done.`, "malformed call");
			if (!run && s.values === undefined) throw new ActRefusal(`Step ${i + 1} needs action (to run an action) or values (to fill a form). Nothing was done.`, "malformed call");
			return { run, params: { ...s, plugin: p.id, ...(params.open_window === true ? { open_window: true } : {}) } as Record<string, unknown> };
		});
		audit.steps = steps.length;
		const batch = new Batch(steps.length);
		const tag = crypto.randomUUID().slice(0, 6);
		type Ran = { result: CallResult; audit: ActAudit; error?: unknown };
		const runs: Promise<Ran>[] = [];
		const results: (Ran | undefined)[] = [];
		const label = (i: number) => `Step ${i + 1} of ${steps.length}`;
		// One audit entry per step, as run_action or fill_form, saying it was one of a batch.
		const recordStep = (i: number, r: Ran, detail?: string) => {
			const a = r.audit;
			this.record(session, {
				operation: steps[i]!.run ? "run_action" : "fill_form",
				outcome: r.error ? (r.result.kind === "refused" || r.result.kind === "invalid" ? "denied" : "error") : r.result.isError ? "error" : "ok",
				step: i + 1,
				steps: steps.length,
				...(a.plugin ? { plugin: a.plugin.slice(0, 64) } : {}),
				...(a.screen ? { screen: a.screen.slice(0, 64) } : {}),
				...(detail ? { detail } : r.error instanceof ActRefusal ? { detail: r.error.reason } : {}),
				...(a.action ? { action: a.action.slice(0, 64) } : {}),
				...(a.form ? { form: a.form.slice(0, 64) } : {}),
				...(a.rows !== undefined ? { rows: a.rows } : {}),
				...(a.effect ? { effect: a.effect } : {}),
				...(a.approval ? { approval: a.approval } : {}),
				...(a.result ? { result: a.result } : {}),
				...(a.error ? { error: a.error.slice(0, 300) } : {}),
				...(a.events?.length ? { events: a.events } : {}),
			});
		};
		const start = (i: number) => {
			const step = steps[i]!;
			const stepAudit: ActAudit = { plugin: p.id, ...(typeof step.params.screen === "string" ? { screen: step.params.screen } : {}) };
			// A step that fills a dialog gets a lane: its own acting instance, so two dialogs don't meet.
			const lane = step.run && step.params.values !== undefined ? `${tag}-${i + 1}` : undefined;
			const body = () => (step.run ? this.runAction(session, step.params, hooks, stepAudit) : this.fillForm(session, step.params, hooks, stepAudit));
			return stepContext.run({ batch, index: i, ...(lane ? { lane } : {}) }, body).then(
				(result): Ran => ({ result, audit: stepAudit }),
				(error): Ran => {
					if (error instanceof ActRefusal && error.approval) stepAudit.approval = error.approval;
					const kind = error instanceof ViewRefusal ? "invalid" : error instanceof AgentRefusal ? "refused" : error instanceof AgentUnavailable ? "unavailable" : "error";
					return { result: { text: error instanceof Error ? error.message : String(error), isError: true, kind }, audit: stepAudit, error };
				},
			);
		};
		const release = () => {
			for (const key of batch.lanes) {
				const h = this.holds.get(key);
				if (h) h.pins = 0;
				this.release(key);
			}
		};
		/** Stops every prepared step that hasn't run, and waits for them to end. */
		const stopRest = async (from: number, error: Error) => {
			for (let i = from; i < steps.length; i++) if (batch.planned[i] && !results[i]) batch.stop(i, error);
			for (let i = from; i < runs.length; i++) if (!results[i]) results[i] = await runs[i]!;
		};
		try {
			// Prepare each step up to its question, in order.
			for (let i = 0; i < steps.length; i++) {
				runs[i] = start(i);
				const first = await Promise.race([batch.reached(i).then(() => null), runs[i]!]);
				if (first === null) continue;
				results[i] = first;
				recordStep(i, first);
				if (first.result.isError) {
					await stopRest(0, new ActRefusal(`Not run: ${label(i).toLowerCase()} couldn't be prepared.`, "an earlier step failed"));
					// A step that names what an earlier one makes (the row it adds, a name it puts in a list)
					// can't be prepared before that one ran: the steps before it run first, then the rest.
					if (i > 0 && first.error instanceof AgentRefusal && namesWhatEarlierStepsMake(first.result.text, raw.slice(0, i))) return part ? { text: first.result.text, isError: true, kind: "refused", data: { splitAt: i } } : await this.runStaged(session, params, raw, i, hooks, audit);
					for (let j = 0; j < steps.length; j++) if (j !== i && results[j]?.error) recordStep(j, results[j]!, "not run: another step couldn't be prepared");
					audit.result = "error";
					audit.detail = "a step couldn't be prepared";
					return { text: [`${label(i)} couldn't be prepared, so nothing was asked and no step that changes your data ran: ${first.result.text}`, ...this.batchDone(results, i), ...(steps.length > 1 ? [`Send all ${steps.length} steps again, with step ${i + 1} corrected as its message says.`] : [])].join("\n"), isError: true, kind: first.result.kind ?? "error" };
				}
			}
			const planned = batch.planned.map((x, i) => (x ? { ...x, index: i } : null)).filter((x): x is PlannedStep & { index: number } => !!x);
			// Steps sure to stop each other are refused before anyone is asked.
			const clash = this.batchClash(planned);
			if (clash) {
				await stopRest(0, new ActRefusal("Not run: steps of the batch get in each other's way.", "steps collide"));
				for (const x of planned) recordStep(x.index, results[x.index]!, "not run: steps collide");
				audit.result = "error";
				audit.detail = "steps collide";
				return { text: clash, isError: true, kind: "refused" };
			}
			// Ask once, unless a grant covers every step.
			const asking = planned.some((x) => !x.granted);
			if (planned.length && asking) {
				const request: ChangeRequest = {
					plugin: p.id,
					pluginName: p.name,
					steps: planned.map((x) => ({ ...x.step, ...(x.granted ? { granted: true } : {}), ...(x.after !== undefined ? { after: planned.findIndex((y) => y.index === x.after) + 1 } : {}) })),
					effect: worstEffect(planned.map((x) => x.step.effect)),
					grantable: planned.every((x) => x.grantable),
				};
				audit.effect = request.effect;
				audit.rows = request.steps.reduce((n, x) => n + x.rowCount, 0);
				try {
					await this.askChange(session, p, planned[0]!.screen, request, "run_batch", params.open_window === true, hooks, audit, planned.map((x) => x.kept), planned.map((x) => x.preview));
				} catch (error) {
					if (error instanceof ActRefusal && error.approval) audit.approval = error.approval;
					await stopRest(0, error instanceof Error ? error : new Error(String(error)));
					for (const x of planned) recordStep(x.index, results[x.index]!);
					throw error;
				}
			}
			audit.approval = !planned.length ? "none" : asking ? "once" : "grant";
			// Run the prepared steps in order; the first that fails stops the rest.
			for (const x of planned) {
				batch.go(x.index, asking ? "once" : "grant");
				const r = (results[x.index] = await runs[x.index]!);
				recordStep(x.index, r);
				// Even a step that failed may have changed its rows (a form's first fields).
				for (const row of x.rows) batch.touched.set(rowKey(x.screen.id, row), x.index);
				if (r.result.isError) {
					await stopRest(x.index + 1, new ActRefusal(`Not run: ${label(x.index).toLowerCase()} didn't go through.`, "an earlier step failed"));
					for (const y of planned) if (y.index > x.index) recordStep(y.index, results[y.index]!, "not run: an earlier step failed");
					audit.result = "error";
					audit.detail = "a step didn't go through";
					const done = results.filter((d, j) => d && !d.result.isError && j !== x.index).length;
					return { text: [`${label(x.index)} didn't go through, so the batch stopped there (${done} step${done === 1 ? "" : "s"} done before it stay done; the person can revert them in ToolBelt's History): ${r.result.text}`, ...this.batchDone(results, x.index)].join("\n"), isError: true, kind: r.result.kind ?? "error" };
				}
			}
			audit.result = "ok";
			const approval = !planned.length ? "No approval needed: every step changes only your acting copy." : asking ? `The person allowed ${planned.length === 1 ? "the change" : planned.length === 2 ? "both changes" : `all ${planned.length} changes`} in ToolBelt, at once.` : this.approvalText("grant", p, session, "write");
			// A step that was so already ran, and changed nothing: said, and never as done.
			const so = results.filter((r) => (r?.result.data as { outcome?: string } | undefined)?.outcome === "unchanged").length;
			const head = so === steps.length ? `Already so: none of the ${steps.length} steps had anything to change in ${p.name}. Nothing changed.` : `Done: all ${steps.length} steps ran in ${p.name}${so ? ` (${so} had nothing to change: already so)` : ""}.`;
			return { text: [`${head} ${approval}`, ...this.batchDone(results)].join("\n"), data: { ...this.batchData(results), ...(so === steps.length ? { outcome: "unchanged" } : {}) } };
		} finally {
			release();
		}
	}

	/** Each step's result, indented under "Step n:", leaving out one already said (`skip`). */
	private batchDone(results: ({ result: CallResult } | undefined)[], skip?: number) {
		const lines: string[] = [];
		results.forEach((r, i) => {
			if (!r || i === skip) return;
			const [head, ...rest] = r.result.text.split("\n");
			lines.push(`Step ${i + 1}: ${r.result.isError ? `not done: ${head}` : head}`, ...(r.result.isError ? [] : rest.map((l) => `  ${l}`)));
		});
		return lines;
	}

	/** A finished batch's JSON: each step's own result data, in order. */
	private batchData(results: ({ result: CallResult } | undefined)[]) {
		const at = Date.now();
		return {
			outcome: "done",
			steps: results.map((r, i) => ({ step: i + 1, ...(r?.result.data && typeof r.result.data === "object" ? r.result.data : { outcome: "done" }) })),
			at,
			atIso: new Date(at).toISOString(),
		};
	}

	/** fill_form: field events in the session's acting instance, one per value, in order. */
	private async fillForm(session: AgentSession, params: Record<string, unknown>, hooks: CallHooks | undefined, audit: ActAudit): Promise<CallResult> {
		const found = this.screenOf(params.plugin, params.screen);
		const p = found.p;
		let screen = found.screen;
		audit.plugin = p.id;
		audit.screen = screen.id;
		this.mayAct(p);
		if (params.form !== undefined && (typeof params.form !== "string" || !params.form)) throw new ActRefusal("form must be a form's id or title, as read_screen shows it (or leave it out: the form with those fields is used).", "malformed call");
		if (typeof params.form === "string") audit.form = params.form;
		const values = params.values;
		if (!values || typeof values !== "object" || Array.isArray(values)) throw new ActRefusal('values must be an object: {"<field id or label>": value, …}.', "malformed call");
		if (params.row !== undefined && (typeof params.row !== "string" || !params.row)) throw new ActRefusal("row must be a row id, as read_screen shows it in {id: …}.", "malformed call");
		const old = params.old_values;
		if (old !== undefined && (!old || typeof old !== "object" || Array.isArray(old))) throw new ActRefusal('old_values must be an object: {"<field or tag>": its value as you read it, …}.', "malformed call");
		const input = { form: params.form as string | undefined, row: params.row as string | undefined, values: values as Record<string, unknown>, ...(old ? { old: old as Record<string, unknown> } : {}) };
		let a = await this.actingInstance(session, p, screen, params.view as ViewInput | undefined);
		const rowNotes: string[] = [];
		if (input.row !== undefined) {
			let r: Awaited<ReturnType<AgentCore["actingRow"]>>;
			try {
				r = await this.actingRow(session, p, screen, a, input.row);
			} catch (e) {
				// No screen was named and the row is on one other screen alone: its fields are set there.
				const declared = this.o.host.declarations?.(p.id);
				const others = isDeclared(declared) ? (p.info.manifest as Manifest).screens.filter((x) => Object.keys(declared.surfaces[`screen:${x.id}`]?.tables ?? {}).length > 0).map((x) => x.id) : [];
				const there = await this.rowElsewhere(session, p, screen, params.screen, input.row, others, e);
				({ screen, r } = there);
				audit.screen = screen.id;
				rowNotes.push(`the row is on ${p.name} › ${screen.title}: its fields were set there`);
			}
			const own = rowNotes.length ? null : await this.rowsOwnScreen(session, p, screen, params.screen, r.a.tree, r.id);
			if (own) {
				({ screen, r } = own);
				audit.screen = screen.id;
				rowNotes.push(`the row is on ${p.name} › ${screen.title}: its fields were set there`);
			}
			a = r.a as typeof a;
			input.row = r.id;
			rowNotes.push(...r.notes);
			a = await this.actingPanes(p.id, a, [r.id]);
		}
		const declared = this.o.host.declarations?.(p.id) ?? NO_DECLARATIONS;
		let form = pickForm(a.tree, declared, input, this.now());
		// No screen was named, and what goes by that id here has no such fields (an arrangement's id
		// is also an item of a thing's list of them): the one other screen whose row of that name
		// has a form with them all is the one meant.
		if ("refused" in form && form.reason === "unknown form" && input.row !== undefined && (params.screen === undefined || params.screen === null || params.screen === "") && isDeclared(declared)) {
			const manifest = p.info.manifest as Manifest;
			const hits: { screen: Manifest["screens"][number]; a: typeof a; id: string; notes: string[]; form: PickedForm }[] = [];
			for (const other of manifest.screens) {
				if (other.id === screen.id || !Object.keys(declared.surfaces[`screen:${other.id}`]?.tables ?? {}).length) continue;
				try {
					const r = await this.actingRow(session, p, other, await this.actingInstance(session, p, other, undefined), params.row as string, false);
					const there = (await this.actingPanes(p.id, r.a as typeof a, [r.id])) as typeof a;
					const f = pickForm(there.tree, declared, { ...input, row: r.id }, this.now());
					if ("form" in f) hits.push({ screen: other, a: there, id: r.id, notes: r.notes, form: f });
				} catch (inner) {
					if (!(inner instanceof AgentRefusal)) throw inner;
				}
			}
			if (hits.length === 1) {
				const hit = hits[0]!;
				({ screen, a, form } = hit);
				input.row = hit.id;
				audit.screen = screen.id;
				rowNotes.length = 0;
				rowNotes.push(`the row is on ${p.name} › ${screen.title}: its fields were set there`, ...hit.notes);
			}
		}
		const picked = await this.picked<PickedForm>(p, screen, a, form, "fill_form");
		const effect: ActionEffect = declared.forms[picked.form]?.effect === "write" ? "write" : "view";
		audit.form = picked.form;
		audit.rows = picked.row ? 1 : 0;
		audit.effect = effect;
		let approval: "none" | "grant" | "once" = "none";
		let before = a.tree;
		const read0 = [...rowNotes, ...picked.notes];
		const rowNamed = picked.row ? rowTitles(a.tree).find((r) => r.id === picked.row!.id) : undefined;
		const forRow = picked.row ? ` for "${rowName({ ...picked.row, ...rowNamed })}" {id: ${picked.row.id}}` : "";
		// Already so: a saved field that holds the value now isn't asked for or sent. (A field that adds to a
		// list holds nothing: the plugin says what is there. A batch's step is sent as it is: an earlier
		// step may have changed the field by the time it runs.)
		const same = effect === "write" && !this.inBatch() ? picked.entries.filter((e) => e.adds === undefined && sameFieldValue(e.field, e.value, e.field.value)) : [];
		const sameText = same.map((e) => `${e.label} [${e.field.id}] is ${JSON.stringify(e.shown)}`);
		const sending = { ...picked, entries: picked.entries.filter((e) => !same.includes(e)) };
		if (same.length && !sending.entries.length) {
			audit.approval = "none";
			audit.result = "unchanged";
			const at = Date.now();
			return {
				text: [`Already so${forRow}: ${sameText.join("; ")}. Nothing changed.`, ...a.notes, ...(read0.length ? [`Names read as: ${read0.join("; ")}.`] : [])].join("\n"),
				data: { outcome: "unchanged", plugin: p.id, screen: screen.id, form: { id: picked.form, title: picked.title, effect }, row: picked.row ?? null, fields: same.map((e) => ({ id: e.field.id, label: e.label, value: e.shown, outcome: "unchanged" })), approval: "none", events: [], at, atIso: new Date(at).toISOString() },
			};
		}
		if (effect === "write") {
			if (this.writeGrant(session, p.id) && !this.inBatch()) approval = "grant";
			else {
				const kept = keepDetails(a.tree, picked.row ? [picked.row] : [], this.now());
				// ToolBelt marks each field it sets in View details: from what it shows now to the new value.
				const { placed } = placeMarks(fillMarks(sending, this.now()), kept);
				kept.marks = placed;
				const step: ChangeStep = {
					kind: "fill",
					screen: screen.title,
					label: picked.title,
					effect,
					targets: kept.targets.map((t) => ({ ...t, ...(placed.get(t.id)?.length ? { marks: placed.get(t.id)!.length } : {}) })),
					rowCount: picked.row ? 1 : 0,
					fields: { title: picked.title, values: sending.entries.map((e) => ({ label: e.label, value: e.shown })) },
				};
				approval = await this.approveChange(session, p, screen, step, true, "fill_form", params.open_window === true, hooks, audit, kept, undefined, {
					rows: picked.row ? [picked.row.id] : [],
					sets: sending.entries.map((e) => ({ field: e.field.id, label: e.label, checked: !!e.expect && !e.expect.keys })),
				});
				let now = this.o.host.snapshot(p.id, a.surface, a.instance)?.tree ?? null;
				// A row an earlier step of this batch changed: it may read differently, or have left the view.
				const mine = picked.row ? this.earlierStep(screen.id, [picked.row.id]) : null;
				if (mine && now && picked.row && !rowIdSet(now).has(picked.row.id)) {
					a = await this.followRows(session, p, screen, a, now, [picked.row.id], mine, "fill_form");
					a = await this.actingPanes(p.id, a, [picked.row.id]);
					now = a.tree;
				}
				const again = now ? pickForm(now, declared, input, this.now()) : null;
				if (mine && now && again && "missingRow" in again) throw await this.movedAway(p, screen, a, now, again.missingRow, mine, "fill_form");
				// A field old_values names changed while the person was deciding: say which.
				if (again && "refused" in again && again.reason === "old value differs") throw new ActRefusal(mine ? `${again.refused} (${mine[0]!.toUpperCase()}${mine.slice(1)} changed this row first; the steps before this one stay done.)` : again.refused, again.reason, "changed");
				// A row an earlier step of this batch changed may read differently, and a tags field may hold a
				// tag that step set: the fill is the same when it changes each field the same way, and it is
				// sent as picked now, keeping that tag. Otherwise what it sends must be just what was asked.
				const same =
					!!again &&
					"entries" in again &&
					(mine ? sameFill(again, picked) : again.form === picked.form && again.row?.id === picked.row?.id && again.row?.title === picked.row?.title && JSON.stringify(again.entries.map((e) => e.payload)) === JSON.stringify(picked.entries.map((e) => e.payload)));
				if (same && mine && again && "entries" in again) sending.entries = sending.entries.map((e) => again.entries[picked.entries.indexOf(e)]!);
				if (!same && mine) throw new ActRefusal(`After ${mine} changed its row, the form isn't the same, so this step wasn't done; the steps before it stay done. Read the screen again (read_screen with acting: true) and fill it on its own if it still makes sense.`, "changed by an earlier step", "changed");
				if (!same) throw new ActRefusal("The screen changed while the person was deciding (the form or its row isn't the same), so nothing was done. Read it again (read_screen with acting: true) and ask again if it still makes sense.", "changed after approval", "changed");
				before = now!;
			}
		}
		audit.approval = approval;
		const done: { label: string; id: string; shown: string; field: Field; settled: Pick<EventSettled, "outcome" | "error" | "data" | "conflict" | "unchanged">; adds?: string }[] = [];
		const records: SentEvent[] = [];
		let failure: string | null = null;
		const sents: { off: () => void; rendered: () => number }[] = [];
		// One fill is one change: its first field sent plays the action sound.
		let announced = false;
		for (const e of sending.entries) {
			let sent: Awaited<ReturnType<AgentCore["sendAgentEvent"]>>;
			try {
				sent = await this.sendAgentEvent(session, p, a, "field", e.payload, effect, approval, e.expect, !announced);
				announced = true;
			} catch (error) {
				// One item of several to add: it failed alone, and the others still go.
				if (e.adds !== undefined && error instanceof AgentRefusal) {
					done.push({ label: e.label, id: e.field.id, shown: e.shown, field: e.field, settled: { outcome: "not-handled", error: error.message }, adds: e.adds });
					continue;
				}
				if (!done.length) throw error;
				failure = `${e.label} wasn't sent: ${error instanceof Error ? error.message : String(error)}`;
				break;
			}
			sents.push(sent);
			records.push(sent.record);
			done.push({ label: e.label, id: e.field.id, shown: e.shown, field: e.field, settled: sent.settled, ...(e.adds !== undefined ? { adds: e.adds } : {}) });
			(audit.events ??= []).push(sent.id);
			// Fields are set in order and stop at the first that fails; items added to a list don't depend on each other.
			if (sent.settled.outcome !== "ok" && e.adds === undefined) break;
		}
		const worst = done.find((d) => d.settled.outcome !== "ok")?.settled;
		const changed = done.filter((d) => d.settled.outcome === "ok" && !d.settled.unchanged);
		const already = done.filter((d) => d.settled.outcome === "ok" && d.settled.unchanged);
		audit.result = worst?.outcome ?? (failure ? "error" : changed.length ? "ok" : "unchanged");
		if (worst?.error) audit.error = worst.error;
		const after = await this.afterRender(p, a, sents.some((x) => x.rendered() > 0));
		sents.forEach((x) => x.off());
		const where = `${p.name} › ${screen.title}`;
		const why = (s: (typeof done)[number]["settled"]) => (s.outcome === "no-answer" ? `no answer within ${NO_ANSWER_S} seconds; it may still be added` : oneLine(s.error ?? `${p.name} didn't take it`).replace(/[.\s]+$/, ""));
		const set = changed.map((d) => `${d.label} [${d.id}] = ${JSON.stringify(d.shown)}`);
		const left = sending.entries.length - done.length;
		const adding = sending.entries.length > 0 && sending.entries.every((e) => e.adds !== undefined);
		const failed = done.filter((d) => d.settled.outcome !== "ok");
		const soText = [...sameText, ...already.map((d) => `${d.label} [${d.id}] is ${JSON.stringify(d.shown)}`)];
		const head = adding
			? !failed.length && !already.length
				? `Done: added to ${sending.entries[0]!.adds}${forRow} in ${where}: ${changed.map((d) => d.shown).join("; ")}.`
				: !failed.length && !changed.length
					? `Already there${forRow}: ${already.map((d) => d.shown).join("; ")}. Nothing changed.`
					: [
							`${sending.entries[0]!.adds}${forRow} in ${where}:`,
							...(changed.length ? [`Added: ${changed.map((d) => d.shown).join("; ")}.`] : []),
							...(already.length ? [`Already there: ${already.map((d) => d.shown).join("; ")}.`] : []),
							...failed.map((d) => `Failed: ${d.shown} (${why(d.settled)}).`),
							...(failed.length ? [`${changed.length ? "The rest stays as said" : "Nothing changed"}. Tell the person what failed and why: don't remove or change anything else to make it fit unless they asked for that. Sending the same items again is harmless: one that is there is reported as already there.`] : []),
						].join("\n")
			: !worst && !failure
				? set.length
					? `Done: set ${set.length} field${set.length === 1 ? "" : "s"} of "${picked.title}"${forRow} in ${where}: ${set.join("; ")}.${soText.length ? ` Already so: ${soText.join("; ")}.` : ""}`
					: `Already so${forRow}: ${soText.join("; ")}. Nothing changed.`
				: [
						set.length ? `Set ${set.join("; ")}.` : "No field was set.",
						worst ? `${done.find((d) => d.settled === worst)!.label}: ${worst.conflict ? conflictText(done.find((d) => d.settled === worst)!, worst.conflict, this.now()) : worst.outcome === "not-handled" ? `${p.name} didn't handle it${worst.error ? ` (${oneLine(worst.error)})` : ""}` : worst.outcome === "error" ? `${p.name} reported an error: ${worst.error ?? "no details"}` : `no answer within ${NO_ANSWER_S} seconds (it may still act)`}.` : failure!,
						...(left > 0 ? [`The other ${left} field${left === 1 ? " wasn't" : "s weren't"} sent.`] : []),
					].join(" ");
		const names = [...a.notes, ...(read0.length ? [`Names read as: ${read0.join("; ")}.`] : [])];
		const lines = [head, effect === "view" ? "No approval needed: the form is a draft in your acting copy; its action makes the change." : this.approvalText(approval, p, session, effect), ...names, ...this.sideEffects(p, records, done.map((d) => d.settled.data), [...(after.tree ? rowTitles(after.tree) : []), ...rowTitles(before)]), ...(changed.length || worst || failure ? this.changeLines(before, after, picked.row ? [picked.row.id] : []) : [])];
		const at = Date.now();
		return {
			text: lines.join("\n"),
			...(worst || failure ? { isError: true, kind: "error" as const } : {}),
			data: {
				outcome: worst || failure ? "partial" : changed.length ? "done" : "unchanged",
				plugin: p.id,
				screen: screen.id,
				form: { id: picked.form, title: picked.title, effect },
				row: picked.row ?? null,
				fields: done.map((d) => ({ id: d.id, label: d.label, value: d.shown, outcome: d.settled.conflict ? "conflict" : d.settled.unchanged ? "unchanged" : d.settled.outcome, ...(d.settled.error ? { error: d.settled.error } : {}), ...(d.settled.conflict ? { now: d.settled.conflict.value === undefined ? null : oneLine(fieldText({ ...d.field, value: d.settled.conflict.value } as Field, this.now())).trim() } : {}) })),
				approval,
				namesRead: names,
				changes: after.tree ? changes(before, after.tree, this.now()) : { lines: [], more: 0 },
				events: audit.events ?? [],
				at,
				atIso: new Date(at).toISOString(),
			},
		};
	}

	// ── sessions and audit ────────────────────────────────────────────────
	/**
	 * A connection's session. Connections that name the same `group` (the CLI sends
	 * TOOLBELT_SESSION or its nearest stable ancestor process, so one script or shell's calls
	 * group) within GROUP_MS of the last one ending
	 * continue its session id, so the audit log shows them as one session. Concurrent connections
	 * get their own ids.
	 */
	openSession(client: string, mode: AgentMode, group?: string): AgentSession {
		const name = client.slice(0, 64) || "agent";
		const key = group ? `${name}\n${mode}\n${group.slice(0, 128)}` : null;
		const recent = key ? this.recentGroups.get(key) : undefined;
		const id = recent && Date.now() - recent.closed < GROUP_MS && !this.sessions.has(recent.id) ? recent.id : crypto.randomUUID();
		const session = { id, client: name, mode, since: Date.now() };
		this.sessions.set(session.id, session);
		if (key) this.groupOf.set(session, key);
		this.emit();
		return session;
	}
	private recentGroups = new Map<string, { id: string; closed: number }>();
	private groupOf = new WeakMap<AgentSession, string>();
	renameSession(session: AgentSession, client: string) {
		session.client = client.slice(0, 64) || session.client;
		this.emit();
	}
	closeSession(session: AgentSession) {
		const key = this.groupOf.get(session);
		if (key) {
			this.recentGroups.set(key, { id: session.id, closed: Date.now() });
			for (const [k, v] of this.recentGroups) if (Date.now() - v.closed > GROUP_MS) this.recentGroups.delete(k);
		}
		if (this.sessions.get(session.id) === session && this.sessions.delete(session.id)) {
			// "This session" grants end with it; a question it was waiting on goes away.
			// A grouped session (the CLI's) keeps them while a later connection may continue it.
			if (!key) {
				this.sessionGrants.delete(session.id);
				for (const k of [...this.sessionWriteGrants.keys()]) if (k.startsWith(`${session.id}\n`)) this.sessionWriteGrants.delete(k);
			}
			for (const a of [...this.approvals.values()]) if (a.session === session.id) a.resolve(a.change ? "cancelled" : null);
			this.emit();
		}
	}

	private record(session: AgentSession, entry: Omit<AuditEntry, "at" | "session" | "client" | "mode">) {
		this.audit.append({ at: Date.now(), session: session.id, client: session.client, mode: session.mode, ...entry });
	}

	/** Runs an operation for a session: the one entry point every transport uses. */
	async call(session: AgentSession, name: string, params: Record<string, unknown> = {}, hooks?: CallHooks): Promise<CallResult> {
		const op = this.operations.find((o) => o.name === name);
		const plugin = typeof params.plugin === "string" ? params.plugin : undefined;
		const screen = typeof params.screen === "string" ? params.screen : undefined;
		if (!op) {
			this.record(session, { operation: name.slice(0, 64), outcome: "denied", detail: "unknown operation" });
			return { text: `Unknown tool ${name}.`, isError: true };
		}
		if (op.audits) {
			const result = await op.run(session, params, hooks);
			this.touchActing(session);
			this.emit();
			if (result.isError) return { text: result.text, isError: true, kind: result.kind ?? "error" };
			if (params.format === "json" && result.data !== undefined) return { text: JSON.stringify(result.data), data: result.data };
			return { text: result.text };
		}
		try {
			const result = await op.run(session, params, hooks);
			this.touchActing(session);
			this.record(session, { operation: name, plugin, screen, outcome: result.isError ? "error" : "ok" });
			this.emit();
			// Text and structured data carry the same information: the text unless JSON was asked for.
			if (result.isError) return { text: result.text, isError: true, kind: result.kind ?? "error" };
			if (params.format === "json" && result.data !== undefined) return { text: JSON.stringify(result.data), data: result.data };
			return { text: result.text };
		} catch (error) {
			const kind = error instanceof ViewRefusal ? "invalid" : error instanceof AgentRefusal ? "refused" : error instanceof AgentUnavailable ? "unavailable" : "error";
			const message = error instanceof Error ? error.message : String(error);
			this.touchActing(session);
			this.record(session, { operation: name, plugin, screen, outcome: kind === "refused" || kind === "invalid" ? "denied" : "error", detail: message.slice(0, 300) });
			this.emit();
			return { text: message, isError: true, kind };
		}
	}

	// ── history ───────────────────────────────────────────────────────────
	/** `read_history`: a plugin's journal entries with their records, for a plugin agents may read. */
	private async readHistory(session: AgentSession, params: Record<string, unknown>): Promise<CallResult> {
		const p = this.plugin(params.plugin);
		if (!this.o.history) throw new AgentUnavailable("This ToolBelt keeps no history.");
		if (params.row !== undefined && (typeof params.row !== "string" || !params.row)) throw new AgentRefusal("row must be a row id, as read_screen shows it in {id: …}.");
		const by = params.by ?? "anyone";
		if (!HISTORY_BY.includes(by as never)) throw new AgentRefusal(`by must be one of ${HISTORY_BY.join(", ")}.`);
		if (params.limit !== undefined && (typeof params.limit !== "number" || !Number.isInteger(params.limit) || params.limit < 1)) throw new AgentRefusal("limit must be a whole number from 1 to 100.");
		const now = this.now();
		const since = parseSince(params.since, now);
		const row = params.row as string | undefined;
		const keep = (actor: HistoryEntry["actor"]) =>
			by === "me" ? actor.kind === "agent" && actor.client === session.client : by === "person" ? actor.kind === "person" : by === "agents" ? actor.kind === "agent" : true;
		const read = this.o.history.agentEntries(p.id, { ...(row !== undefined ? { row } : {}), ...(since !== undefined ? { since } : {}), by: keep, limit: Math.min(100, (params.limit as number | undefined) ?? 20) });
		const mine = (actor: HistoryEntry["actor"]) => actor.kind === "agent" && actor.client === session.client;
		// The rows as the plugin's screens show them now, their search and filters cleared: their numbers, and which of a series each is.
		const shownRows = new Map<string, ReturnType<typeof rowTitles>[number]>();
		const wanted = new Set(read.entries.flatMap((e) => e.rows ?? []));
		for (const s of this.screens().filter((x) => x.plugin === p.id)) {
			if (![...wanted].some((id) => !shownRows.has(id))) break;
			const surface = `screen:${s.screen}`;
			const { instance, state } = this.viewFor(p.id, surface, undefined);
			const tree = (await this.fresh(p.id, surface, instance, state))?.tree;
			if (!tree) continue;
			const all = this.everything(p.id, surface, tree, state);
			const wide = all ? ((await this.fresh(p.id, surface, instanceOf(all), all))?.tree ?? tree) : tree;
			for (const r of [...rowTitles(wide), ...rowTitles(tree)]) if (!shownRows.has(r.id)) shownRows.set(r.id, r);
		}
		const named = (e: { rows?: string[]; titles?: Record<string, string> }) => {
			const out = Object.fromEntries((e.rows ?? []).flatMap((id) => {
				const on = shownRows.get(id);
				const title = e.titles?.[id] ?? on?.title;
				return title ? [[id, rowName({ title: oneLine(title), ...(on?.ref ? { ref: on.ref } : {}), ...(on?.suffix ? { suffix: on.suffix } : {}) })]] : [];
			}));
			return Object.keys(out).length ? out : undefined;
		};
		const entries = redact(
			read.entries.map((e) => ({
				seq: e.seq,
				at: e.at,
				atIso: iso(e.at),
				by: e.actor.kind === "agent" ? { kind: "agent" as const, client: e.actor.client, mode: e.actor.mode } : { kind: "person" as const, via: e.actor.via, ...(e.actor.device ? { device: e.actor.device } : {}) },
				...(mine(e.actor) ? { you: true } : {}),
				name: e.name,
				...(e.label ? { label: e.label } : {}),
				...(e.field ? { field: e.field } : {}),
				surface: e.surface,
				effect: e.effect,
				rows: e.rows ?? [],
				...(named(e) ? { titles: named(e) } : {}),
				...(e.approval ? { approval: e.approval } : {}),
				outcome: e.outcome,
				...(e.error ? { error: e.error } : {}),
				...(e.snapshot ? { snapshot: e.snapshot } : {}),
				...(e.reverted ? { reverted: e.reverted } : {}),
				changes: e.changes.map((r) => ({ row: r.row, kind: r.kind, ...(r.field !== undefined ? { field: r.field } : {}), ...(r.from !== undefined ? { from: r.from } : {}), ...(r.to !== undefined ? { to: r.to } : {}), sensitive: r.sensitive, revertible: r.revertible })),
			})),
		);
		const filters = [row !== undefined ? `row ${row}` : "", since !== undefined ? `since ${when(since, now)}` : "", by !== "anyone" ? `by ${by === "me" ? "you" : by === "person" ? "the person" : "agents"}` : ""].filter(Boolean);
		const historyRow = (e: (typeof entries)[number], id: string) => (e.titles?.[id] ? `${JSON.stringify(oneLine(e.titles[id]))} {id: ${id}}` : `{id: ${id}}`);
		const whatText = (e: { name: string; label?: string; field?: string; reverted?: { seq: number; name: string; label?: string; field?: string } }): string =>
			e.name === "toolbelt:restore"
				? "Restored a snapshot"
				: e.name === "toolbelt:revert"
					? `Reverted change ${e.reverted?.seq ?? "?"}${e.reverted?.name ? ` (${whatText(e.reverted)})` : ""}`
					: e.label
						? `${e.label} [${e.name}]`
						: e.field
							? `Edited ${e.field} [${e.name}]`
							: e.name;
		const outcomeText = (e: (typeof entries)[number]) => (e.outcome === "ok" ? "done" : e.outcome === "error" ? `failed${e.error ? `: ${oneLine(e.error)}` : ""}` : e.outcome === "no-answer" ? "no answer from the plugin" : "not handled");
		const lines = [
			`# ${p.name} history (plugin "${p.id}")${filters.length ? `: ${filters.join(", ")}` : ""}`,
			entries.length ? `${entries.length} change${entries.length === 1 ? "" : "s"}, newest first${read.more ? `; older ones aren't listed: pass a higher limit (at most 100), or narrow it with row or by` : ""}. Changes the plugin made on its own aren't recorded.` : `No changes${filters.length ? " match" : " recorded yet"}. Changes the plugin made on its own aren't recorded.`,
			...entries.flatMap((e) => [
				"",
				`- ${when(e.at, now)} · ${recordWho(e.by)}${e.you ? " (you)" : ""} · ${whatText(e)}${e.effect !== "write" ? ` (${e.effect})` : ""}${e.rows.length ? ` · ${e.rows.length > 5 ? `${e.rows.slice(0, 5).map((id) => historyRow(e, id)).join(", ")} and ${e.rows.length - 5} more` : e.rows.map((id) => historyRow(e, id)).join(", ")}` : ""} · ${outcomeText(e)}  {change: ${e.seq}}`,
				// A change to one row names it once, on the change's line.
				...e.changes.map((r) => `    ${r.row && !(e.rows.length === 1 && e.rows[0] === r.row) ? `${historyRow(e, r.row)} ` : ""}${oneLine(changeText(r))}`),
			]),
		];
		return {
			text: lines.join("\n"),
			data: { plugin: p.id, pluginName: p.name, ...(row !== undefined ? { row } : {}), ...(since !== undefined ? { since, sinceIso: iso(since) } : {}), by, entries, more: read.more },
		};
	}

	// ── the registry of agent operations ──────────────────────────────────
	private defineOperations(): Operation[] {
		const access = this;
		const tool = (name: string) => {
			const t = AGENT_TOOLS.find((d) => d.name === name);
			if (!t) throw new Error(`No agent tool ${name}`);
			return t;
		};
		return [
			{
				...tool("toolbelt_status"),
				run: async () => {
					const app = this.o.app();
					const update = this.o.appUpdate?.();
					const plugins = this.visible();
					const hidden = this.o.host.list().length - plugins.length;
					const waiting = plugins.flatMap((p) => linesOf(p.info, this.now()).map((line) => ({ plugin: p, line })));
					const lines = [
						`${app.name} ${app.version} (${app.channel}${app.developmentProfile ? `, plugin development profile ${app.developmentProfile}` : ""}${app.sandbox ? ", sandbox mode: plugins use fakes, not real software or services" : ""})${app.location ? `, answering from ${app.location} (process ${process.pid})` : ""}`,
						update?.available ? `App update available: ${update.available}` : `No app update available${update?.lastChecked ? ` (checked ${when(update.lastChecked, this.now())})` : ""}`,
						"",
						"Plugins (read_map lists what each is for, and maps one):",
						...plugins.map((p) => `- ${p.name} (${p.id}) ${p.info.manifest.version}: ${p.info.state}${p.info.state !== "running" ? " (can't be read until the person restarts it)" : badgeOf(p.info) !== null ? `, badge ${badgeOf(p.info)}` : ""}${p.update ? `; update available: ${p.update}${p.blocked ? ` (${p.blocked})` : ""}` : ""}. Access: ${accessText(p)}`),
						...(plugins.length ? [] : ["- none"]),
						...(waiting.length ? ["", "Lines (what these plugins say needs the person now: each plugin's own short list, not everything it has. Read its screen to list or count things, and to act):", ...waiting.map(({ plugin, line }) => `- [${line.urgency}] ${plugin.name}: ${line.title}${line.reason ? ` (${line.reason})` : ""}; row ${JSON.stringify(line.id)} on screen ${line.screen}`)] : []),
						...(hidden > 0 ? ["", `${hidden} more plugin${hidden === 1 ? " is" : "s are"} not available to agents (the plugin doesn't allow it, or the person hasn't).`] : []),
					];
					return {
						text: lines.join("\n"),
						data: {
							app: { ...app, location: app.location ?? null, pid: process.pid },
							update: update ? { ...update, lastCheckedIso: iso(update.lastChecked) } : null,
							plugins: plugins.map((p) => ({ id: p.id, name: p.name, version: p.info.manifest.version, state: p.info.state, badge: badgeOf(p.info), lines: linesOf(p.info, this.now()), access: p.effective, ceiling: p.ceiling, availableVersion: p.update ?? null, ...(p.blocked ? { availableBlocked: p.blocked } : {}), screens: p.info.manifest.screens.map((s) => ({ id: s.id, title: s.title })) })),
							hiddenPlugins: Math.max(0, hidden),
						},
					};
				},
			},
			{
				...tool("read_map"),
				run: async (_s, params) => {
					if (params.plugin === undefined) return { text: `Plugins:\n${this.pluginList()}\nread_map with a plugin gives its map: its screens, filters, actions, dialogs and fields.`, data: { plugins: this.visible().map((p) => ({ id: p.id, name: p.name, access: p.effective })) } };
					const map = await this.pluginMap(params.plugin, params.part);
					return { text: map.text, data: map };
				},
			},
			{
				...tool("list_screens"),
				run: async (_s, params) => {
					const only = params.plugin !== undefined ? access.plugin(params.plugin).id : undefined;
					const acting = new Set(this.visible("act").map((p) => p.id));
					const screens = this.screens()
						.filter((s) => only === undefined || s.plugin === only)
						.map((s) => ({ ...s, view: this.viewSchema(s.plugin, `screen:${s.screen}`), ...(acting.has(s.plugin) ? this.screenActions(s.plugin, `screen:${s.screen}`) : {}) }));
					return {
						text: screens.length
							? screens
									.map(
										(s) =>
											`- ${s.pluginName} › ${s.title}: plugin "${s.plugin}", screen "${s.screen}"${s.default ? " (default)" : ""}${s.state !== "running" ? ` (unavailable: ${s.pluginName} is ${s.state})` : ""}${s.view ? schemaText(s.view) : ""}${"actions" in s && s.actions ? actionsText(s.actions, s.forms!, s.rendered!) : ""}`,
									)
									.join("\n")
							: "No screens are available to agents.",
						data: { screens },
					};
				},
			},
			{
				...tool("read_screen"),
				run: async (session, params) => {
					const r = await this.readScreen(params.plugin, params.screen, {
						acting: params.acting === true ? session : undefined,
						view: params.view as ViewInput | undefined,
						format: params.format === "json" ? "json" : "text",
						maxRows: typeof params.max_rows === "number" ? Math.max(0, Math.min(1000, Math.floor(params.max_rows))) : undefined,
						table: typeof params.table === "string" ? params.table : undefined,
						offset: typeof params.offset === "number" ? Math.max(0, Math.floor(params.offset)) : undefined,
						details: typeof params.details === "boolean" ? params.details : undefined,
						parent: typeof params.parent === "string" ? params.parent : undefined,
						row: typeof params.row === "string" && params.row ? params.row : undefined,
						// Set by the MCP adapter for resource reads, so paging hints name the URI to read.
						resource: typeof params._resource === "string" ? params._resource : undefined,
					});
					// One row: a one-line header (the screen, and how its name was read).
					if ("row" in r && r.row !== undefined && params.format !== "json")
						return { text: [`# ${r.ref.pluginName} › ${r.ref.title} (plugin "${r.ref.plugin}", screen "${r.ref.screen}"), row {id: ${r.row}}${r.view === "acting" ? " in your acting copy" : ""}`, ...(r.names.length ? [`Names read as: ${r.names.join("; ")}.`] : []), r.text].join("\n"), data: { ...r.ref, row: r.row, text: r.text } };
					const age = r.at ? `rendered ${when(r.at, this.now()).replace(/^.*\((.*)\)$/, "$1")}` : "";
					const viewLine = r.view === "person"
						? `The person's view${r.viewState.length ? `, currently showing ${r.viewState.join("; ")}. Rows outside it are not listed.` : " (nothing set beyond the defaults)."}`
						: r.view === "acting"
							? `Your acting copy (changes act here; the person's screens are separate): ${r.viewSummary || "as the screen starts (default search, filters and sort)"}.`
							: [`Your view: ${r.viewSummary || "as the screen starts (default search, filters and sort)"}.`, ...r.names].join("\n");
					const header = [`# ${r.ref.pluginName} › ${r.ref.title} (plugin "${r.ref.plugin}", screen "${r.ref.screen}")`, [age, r.watched ? "a person has it open" : ""].filter(Boolean).join("; "), viewLine].filter(Boolean).join("\n");
					const meta = { ...r.ref, rendered: r.rendered, renderedAt: r.at || null, renderedAtIso: iso(r.at), personViewing: r.watched, view: r.view, viewSummary: r.viewSummary, viewState: r.viewState, namesRead: r.names };
					// JSON: the tree with the same metadata. Text: the screen as text (also as `text` in the data).
					return { text: `${header}\n\n${r.text}`, data: { ...meta, tree: r.tree } };
				},
			},
			{
				...tool("search_screens"),
				run: async (_s, params) => {
					const query = String(params.query ?? "").trim();
					const words = query.toLowerCase().split(/\s+/).filter(Boolean);
					if (!words.length) throw new AgentRefusal("Give a query.");
					const only = params.plugin !== undefined ? access.plugin(params.plugin).id : undefined;
					const screens = this.screens().filter((s) => only === undefined || s.plugin === only);
					// Each screen's own search too, beside the words: it may find rows by meaning or by words its screen doesn't show.
					const own = this.ownSearches(screens, query);
					// A screen that can't be read is reported, never counted as searched.
					const failed: { plugin: string; screen: string; reason: string }[] = [];
					const reads = await Promise.all(
						screens.map(async (s) => {
							try {
								// The whole screen: search isn't bound by a read's size limit.
								const r = await this.readScreen(s.plugin, s.screen, { maxRows: 5000, budget: Number.MAX_SAFE_INTEGER, details: true, forSearch: true });
								if (r.rendered) return r;
								failed.push({ plugin: s.plugin, screen: s.screen, reason: "it hasn't rendered yet" });
							} catch (error) {
								failed.push({ plugin: s.plugin, screen: s.screen, reason: error instanceof Error ? error.message : String(error) });
							}
							return null;
						}),
					);
					const searched = reads.filter((r) => r !== null).length;
					const hits: (SearchHit & { plugin: string; screen: string })[] = [];
					const find = (forms: string[], need: number) => {
						for (const r of reads) if (r) for (const hit of searchText(r.text, forms, need)) hits.push({ plugin: r.ref.plugin, screen: r.ref.screen, ...hit, matched: hit.matched.slice(0, 5) });
					};
					find(words, words.length);
					// Nothing has every word: the lines with the most of them, word endings ignored.
					let closest: number | null = null;
					for (let need = words.length; !hits.length && need >= 1; need--) {
						find(words.map(stem), need);
						if (hits.length) closest = need;
					}
					// The rows the screens' own searches list that no word hit has, once each per plugin, in the screens' order.
					const rowOf = (plugin: string, line: string) => `${plugin}\n${/\{id: ([^}]*)\}/.exec(line)?.[1] ?? ""}`;
					const seen = new Set(hits.filter((h) => /\{id: [^}]*\}/.test(h.line)).map((h) => rowOf(h.plugin, h.line)));
					const owned = await own;
					const ownHits: (SearchHit & { plugin: string; screen: string; id: string })[] = [];
					for (const o of owned)
						if ("hits" in o.searched)
							for (const h of o.searched.hits) {
								const key = rowOf(o.plugin, `{id: ${h.id}}`);
								if (seen.has(key)) continue;
								seen.add(key);
								ownHits.push({ plugin: o.plugin, screen: o.screen, id: h.id, section: h.section, line: h.line, matched: [] });
							}
					const ownFailed = owned.flatMap((o) => ("failed" in o.searched ? [{ plugin: o.plugin, screen: o.screen, reason: o.searched.failed }] : []));
					const ownSearched = owned.length - ownFailed.length;
					if (closest !== null) hits.splice(15);
					// Shown until the text's size limit, at most 20 hits of 2 matched lines each.
					const shown: typeof hits = [];
					let size = 0;
					for (const h of hits.slice(0, 20)) {
						size += h.line.length + h.matched.slice(0, 2).reduce((n, m) => n + m.length + 8, 0) + 80;
						if (size > SEARCH_BUDGET && shown.length) break;
						shown.push(h);
					}
					const names = new Map(screens.map((s) => [`${s.plugin}/${s.screen}`, `${s.pluginName} › ${s.title}`]));
					const plural = (n: number) => `${n} screen${n === 1 ? "" : "s"}`;
					// Several rows fit the words: said first and last, since this is where an agent picks one and changes it.
					const rowsMatched = shown.filter((h) => /\{id: [^}]*\}/.test(h.line)).length;
					const wordLines = shown.length
						? [
								...(rowsMatched > 1 && closest === null ? [`${rowsMatched} rows mention "${words.join(" ")}":`] : []),
								...(closest !== null
									? [`No line mentions every word of "${words.join(" ")}". Closest lines (${closest === words.length ? "every word, ignoring word endings" : `${closest} of the ${words.length} words, ignoring word endings`}):`]
									: []),
								...shown.flatMap((h) => [
									`- ${names.get(`${h.plugin}/${h.screen}`)}${h.section ? ` › ${h.section}` : ""}: ${h.line}`,
									...h.matched.slice(0, 2).map((m) => `    ↳ ${m}`),
									...(h.matched.length > 2 ? [`    ↳ (${h.matched.length - 2} more matching lines; read_screen with row shows them)`] : []),
								]),
								...(hits.length > shown.length ? [`(${hits.length - shown.length} more matches; narrow the query or pass plugin)`] : []),
							]
						: [searched ? `Nothing on ${plural(searched)} mentions "${words.join(" ")}".` : "No screen could be searched."];
					// Found by a plugin's own search, not by the words: said as such, since it may be by meaning.
					const ownShown = ownHits.slice(0, OWN_LISTED);
					const ownLines = ownShown.length
						? [
								`Found by the screen's own search, not by these words (it may find rows by meaning, or by words the screen doesn't show; make sure a row is the one meant):`,
								...ownShown.map((h) => `- ${names.get(`${h.plugin}/${h.screen}`)}${h.section ? ` › ${h.section}` : ""}: ${h.line}`),
								...(ownHits.length > ownShown.length ? [`(${ownHits.length - ownShown.length} more found by the screens' own search; pass plugin, or read_screen with view {"search": "${query}"})`] : []),
							]
						: [];
					// When no line has every word, what a screen's own search found comes before the closest lines.
					const lines = closest === null ? [...wordLines, ...ownLines] : [...ownLines, ...wordLines];
					// Several rows fit the words: the point where an agent picks one and changes it. Rows that have
					// every word are the ones that fit; without any, the closest and the search's own rows are.
					const rowsListed = rowsMatched + (closest === null && rowsMatched ? 0 : ownShown.length);
					if (rowsListed > 1) lines.push(`(If the person means one of these ${rowsListed} rows and their words fit more than one, ask which before changing anything.)`);
					// Rows the screens' default filters hide weren't searched: say which, and how to read them.
					const hidden = reads.flatMap((r) => (r && r.hidden.length ? [{ plugin: r.ref.plugin, screen: r.ref.screen, filters: r.hidden }] : []));
					if (hidden.length)
						lines.push(
							`Not searched, hidden by default filters: ${hidden
								.map((h) => `${names.get(`${h.plugin}/${h.screen}`)} (${h.filters.map((f) => `${f.label}: ${f.options.slice(0, 6).map((o) => `${o.label}${o.count !== undefined ? ` ${o.count}` : ""}`).join(", ")}${f.options.length > 6 ? ", …" : ""}`).join("; ")})`)
								.join("; ")}. read_screen with view {"filters": {"<filter>": []}} includes them.`,
						);
					if (failed.length)
						lines.push(`${plural(failed.length)} couldn't be searched, so matches there are unknown:`, ...failed.map((f) => `- ${names.get(`${f.plugin}/${f.screen}`)}: ${f.reason}`));
					if (ownFailed.length)
						lines.push(`The own search of ${plural(ownFailed.length)} couldn't be read, so rows only it would find are unknown:`, ...ownFailed.map((f) => `- ${names.get(`${f.plugin}/${f.screen}`)}: ${f.reason}`));
					return {
						text: lines.join("\n"),
						data: {
							matches: hits.slice(0, 100),
							matchCount: hits.length,
							closest: closest === null ? null : { words: closest, of: words.length },
							screensSearched: searched,
							hidden,
							failed,
							ownSearch: { matches: ownHits.slice(0, 100), matchCount: ownHits.length, screensSearched: ownSearched, failed: ownFailed },
						},
					};
				},
			},
			{
				...tool("show_screen"),
				run: async (session, params, hooks) => this.show(session, params, hooks),
			},
			{
				...tool("list_plugins"),
				run: async () => {
					const choices = this.o.settings().access;
					// The same words as toolbelt_status: `state` is the runtime state while enabled.
					const running = new Map(this.o.host.list().map((i) => [i.manifest.id, i.state]));
					const installed = (this.o.installed?.() ?? [])
						.map((p) => ({ ...p, access: effectiveAccess(p.declared, choices[p.id]) }))
						.filter((p) => p.access !== "none")
						.map((p) => ({
							id: p.id,
							name: p.name,
							version: p.version,
							state: p.enabled ? (running.get(p.id) ?? p.phase ?? "enabled") : "disabled",
							enabled: p.enabled,
							access: p.access,
							availableVersion: p.availableVersion ?? null,
							...(p.availableVersion && p.availableBlocked ? { availableBlocked: p.availableBlocked } : {}),
							repo: p.repo ?? null,
							channel: p.channel ?? null,
						}));
					return {
						text: installed.length
							? installed.map((p) => `- ${p.name} (${p.id}) ${p.version}${p.repo ? ` from ${p.repo}` : ""}: ${p.state}${p.availableVersion ? `; update available: ${p.availableVersion}${p.availableBlocked ? ` (${p.availableBlocked})` : ""}` : ""}${p.channel === "prerelease" ? " (prerelease channel)" : ""}`).join("\n")
							: "No plugins are available to agents.",
						data: { plugins: installed },
					};
				},
			},
			{
				...tool("read_history"),
				run: async (session, params) => this.readHistory(session, params),
			},
			{
				// One tool for every change: steps make it a batch, an action runs, values alone set fields.
				...tool("change"),
				run: async (session, params, hooks) => {
					const one = ["screen", "action", "row", "rows", "item", "values", "text", "old_values", "table", "dialog", "target", "form", "view"].filter((k) => params[k] !== undefined);
					if (params.steps !== undefined) {
						// A screen beside the steps is the screen of every step that names none.
						if (one.length === 1 && one[0] === "screen" && Array.isArray(params.steps)) {
							const { screen, ...rest } = params;
							params = { ...rest, steps: params.steps.map((step) => (step && typeof step === "object" && !Array.isArray(step) && (step as Record<string, unknown>).screen === undefined ? { ...step, screen } : step)) };
						} else if (one.length) throw new AgentRefusal(`Pass steps, or one change (${one.join(", ")}), not both: put it in steps as one more step. Nothing was done.`);
						return this.act(session, "run_batch", params, (audit) => this.runBatch(session, params, hooks, audit));
					}
					if (params.action !== undefined) {
						const not = ["old_values", "form"].filter((k) => params[k] !== undefined);
						if (not.length) throw new AgentRefusal(`${not.join(" and ")} ${not.length > 1 ? "go" : "goes"} with values and no action (setting a row's fields). Nothing was done.`);
						return this.act(session, "run_action", params, (audit) => this.runAction(session, params, hooks, audit));
					}
					if (params.values === undefined) throw new AgentRefusal("A change is an action (with row, values or text), values with row to set a row's fields, or steps for several. Nothing was done.");
					const not = ["rows", "item", "text", "table", "dialog", "target"].filter((k) => params[k] !== undefined);
					if (not.length) throw new AgentRefusal(`${not.join(", ")} ${not.length > 1 ? "go" : "goes"} with an action. Without action, values set the fields of row. Nothing was done.`);
					return this.act(session, "fill_form", params, (audit) => this.fillForm(session, params, hooks, audit));
				},
			},
			{
				...tool("run_action"),
				run: async (session, params, hooks) => this.act(session, "run_action", params, (audit) => this.runAction(session, params, hooks, audit)),
			},
			{
				...tool("fill_form"),
				run: async (session, params, hooks) => this.act(session, "fill_form", params, (audit) => this.fillForm(session, params, hooks, audit)),
			},
			{
				...tool("run_batch"),
				run: async (session, params, hooks) => this.act(session, "run_batch", params, (audit) => this.runBatch(session, params, hooks, audit)),
			},
		];
	}

	// ── Settings → Agent Access ─────────────────────────────────────────────────
	setRunning(running: boolean, error: string | null) {
		this.running = running;
		this.error = error;
		if (!running) for (const s of [...this.sessions.values()]) this.sessions.delete(s.id);
		this.emit();
	}

	state(auditLimit = 50): AgentsState {
		const s = this.o.settings();
		return {
			enabled: s.enabled,
			running: this.running,
			error: this.error,
			socket: this.o.socket,
			command: this.o.command,
			commandWarning: this.o.commandWarning ?? null,
			plugins: this.pluginsWithAccess().map(({ info: _info, ...p }) => p),
			sessions: [...this.sessions.values()],
			audit: this.audit.query({ limit: auditLimit }).entries,
			grants: this.grants().map((g) => ({ client: g.client, granted: g.granted, until: g.until, duration: g.duration, ...(g.session ? { session: g.session } : {}) })),
			writeGrants: this.writeGrants().map((g) => ({
				client: g.client,
				plugin: g.plugin,
				pluginName: this.o.host.list().find((i) => i.manifest.id === g.plugin)?.manifest.name ?? g.plugin,
				granted: g.granted,
				until: g.until,
				duration: g.duration,
				...(g.session ? { session: g.session } : {}),
			})),
			approvals: [...this.approvals.values()].map(({ resolve: _r, session: _s, kept: _k, inspect: _i, ...a }) => a),
			shown: [...this.shown.values()].map(({ previous: _p, set: _v, ...s }) => s),
			chime: this.o.settings().chime,
			actionSound: this.o.settings().actionSound,
			notify: { ...this.o.settings().notify, ...(this.o.notifyDevices?.() ?? { remote: false, subscribed: [] }) },
		};
	}

	/** Something outside the core that Settings → Agent Access shows changed (a device's notifications). */
	refresh() {
		this.emit();
	}

	private emitTimer: ReturnType<typeof setTimeout> | undefined;
	private emit() {
		// Bursts (a search reads every screen) become one update.
		clearTimeout(this.emitTimer);
		this.emitTimer = setTimeout(() => this.o.changed(this.state()), 50);
	}

	/** Settings → Agent Access requests. `enable` starts or stops the transport. */
	handle(request: AgentsRequest, enable: (on: boolean) => void): AgentsState | AuditPage | ApprovalDetails | null {
		const settings = this.o.settings();
		switch (request.operation) {
			case "read":
				return this.state();
			case "setEnabled":
				this.o.save({ ...settings, enabled: request.enabled === true });
				enable(request.enabled === true);
				return this.state();
			case "setActionSound": {
				const actionSound = agentSettings({ actionSound: { ...settings.actionSound, ...(typeof request.enabled === "boolean" ? { enabled: request.enabled } : {}), ...(request.sound !== undefined ? { sound: request.sound } : {}) } }).actionSound;
				if (request.sound !== undefined && actionSound.sound !== request.sound) throw new Error("Unknown sound");
				this.o.save({ ...settings, actionSound });
				this.emit();
				return this.state();
			}
			case "setNotify": {
				const notify = agentSettings({ notify: { ...settings.notify, ...(typeof request.mac === "boolean" ? { mac: request.mac } : {}), ...(typeof request.devices === "boolean" ? { devices: request.devices } : {}) } }).notify;
				this.o.save({ ...settings, notify });
				this.emit();
				return this.state();
			}
			case "setChime": {
				const chime = agentSettings({ chime: { ...settings.chime, ...(typeof request.enabled === "boolean" ? { enabled: request.enabled } : {}), ...(request.sound !== undefined ? { sound: request.sound } : {}) } }).chime;
				if (request.sound !== undefined && chime.sound !== request.sound) throw new Error("Unknown sound");
				this.o.save({ ...settings, chime });
				this.emit();
				return this.state();
			}
			case "setAccess": {
				const access = { ...settings.access };
				if (request.access === null) delete access[request.plugin];
				else if (["none", "read", "act"].includes(request.access)) access[request.plugin] = request.access;
				else throw new Error("Invalid access");
				this.o.save({ ...settings, access });
				// Lowering access releases what the agent held of that plugin; below `act`, its acting copies and drafts go.
				const acting = new Set([...this.acting.values()].filter((a) => a.plugin === request.plugin).map((a) => this.key(a.plugin, a.surface, a.instance)));
				for (const key of [...this.holds.keys()])
					if (key.startsWith(`${request.plugin}\n`) && (!this.visible().some((p) => p.id === request.plugin) || (acting.has(key) && !this.visible("act").some((p) => p.id === request.plugin)))) {
						const h = this.holds.get(key)!;
						h.pins = 0;
						this.release(key);
					}
				this.pluginListeners.forEach((l) => l());
				return this.state();
			}
			case "audit":
				return this.audit.query({ limit: Math.max(1, Math.min(500, request.limit ?? 50)), before: request.before, after: request.after, filter: request.filter });
			case "answer":
				this.approvals.get(request.id)?.resolve({ allow: request.allow === true, duration: request.duration, scope: request.scope === "grant" ? "grant" : "once" });
				return this.state();
			case "approvalDetails": {
				// Only while the approval waits: its details go with it.
				const kept = this.approvals.get(request.id)?.kept?.[typeof request.step === "number" ? request.step : 0];
				if (!kept) return null;
				const details = typeof request.target === "string" ? (kept.rows.get(request.target)?.details ?? null) : (kept.dialog ?? null);
				const marks = kept.marks?.get(typeof request.target === "string" ? request.target : DIALOG_MARKS);
				return details && marks?.length ? { ...details, marks } : details;
			}
			case "inspecting":
				this.approvals.get(request.id)?.inspect?.();
				return this.state();
			case "revokeWriteGrant": {
				this.o.save({ ...settings, writeGrants: (settings.writeGrants ?? []).filter((g) => !(g.client === request.client && g.plugin === request.plugin)) });
				for (const [k, g] of this.sessionWriteGrants) if (g.client === request.client && g.plugin === request.plugin) this.sessionWriteGrants.delete(k);
				this.emit();
				return this.state();
			}
			case "revokeGrant": {
				this.o.save({ ...settings, grants: settings.grants.filter((g) => g.client !== request.client) });
				for (const [id, g] of this.sessionGrants) if (g.client === request.client) this.sessionGrants.delete(id);
				this.emit();
				return this.state();
			}
			case "restoreView": {
				const key = `${request.plugin}\n${request.surface}`;
				const shown = this.shown.get(key);
				if (shown) {
					this.shown.delete(key);
					this.o.person?.setView(request.plugin, request.surface, shown.previous);
				}
				this.emit();
				return this.state();
			}
			case "dismissShown":
				this.shown.delete(`${request.plugin}\n${request.surface}`);
				this.emit();
				return this.state();
		}
	}

	/** Releases every surface the agent holds, and stops waiting for answers. */
	stop() {
		for (const a of [...this.approvals.values()]) a.resolve(a.change ? "cancelled" : null);
		for (const key of [...this.holds.keys()]) {
			const h = this.holds.get(key)!;
			h.pins = 0;
			this.release(key);
		}
	}
}
