// The agent interface (docs/agent-interface.md): what AI agents may reach in ToolBelt, and what
// Settings → Agent Access shows about them. Shared by the main process, the renderer and the CLI.
import type { Dialog, PreviewMark, PreviewSummary, Row } from "./protocol";

/** How far agents may go with a plugin: hidden, read its screens, or also run its actions and fill its forms. */
export const AGENT_ACCESS = ["none", "read", "act"] as const;
export type AgentAccess = (typeof AGENT_ACCESS)[number];
const RANK: Record<AgentAccess, number> = { none: 0, read: 1, act: 2 };

/**
 * The manifest's `agent.access`: both the default and the most the person may allow. Manifests
 * must declare it; a record without one (an installation from before protocol 2) gets `none`.
 */
export function declaredAccess(manifest: { agent?: { access?: unknown } }): AgentAccess {
	const access = manifest.agent?.access;
	return AGENT_ACCESS.includes(access as AgentAccess) ? (access as AgentAccess) : "none";
}

/** What applies: the person's choice (else what the plugin declares), never above the declaration. */
export function effectiveAccess(declared: AgentAccess, choice?: AgentAccess): AgentAccess {
	const wanted = choice ?? declared;
	return RANK[wanted] < RANK[declared] ? wanted : declared;
}

export const atLeast = (access: AgentAccess, needed: AgentAccess) => RANK[access] >= RANK[needed];

/**
 * How long the person lets an agent change what their screens show (`show_screen`), or make
 * changes in a plugin (write grants). There is no "forever": every grant ends.
 */
export const GRANT_DURATIONS = [
	{ id: "session", label: "This session" },
	{ id: "hour", label: "1 hour" },
	{ id: "today", label: "Today" },
	{ id: "week", label: "7 days" },
	{ id: "month", label: "30 days" },
] as const;
export type GrantDuration = (typeof GRANT_DURATIONS)[number]["id"];
export const DEFAULT_GRANT: GrantDuration = "today";
/** How long a change approval's Allow menu lets an agent make changes without asking: the shorter durations only. */
export const WRITE_GRANT_DURATIONS: readonly GrantDuration[] = ["session", "hour", "today"];

/** When a grant given at `at` for `duration` ends (epoch ms); null for "this session". */
export function grantEnd(duration: GrantDuration, at: number): number | null {
	switch (duration) {
		case "session":
			return null;
		case "hour":
			return at + 3_600_000;
		case "today": {
			const end = new Date(at);
			end.setHours(24, 0, 0, 0);
			return end.getTime();
		}
		case "week":
			return at + 7 * 86_400_000;
		case "month":
			return at + 30 * 86_400_000;
	}
}

/**
 * The person lets an agent (by client name) change what their screens show, until `until`.
 * Saved grants always end; "this session" grants live only in memory, tied to the session.
 */
export type ViewGrant = { client: string; granted: number; until: number; duration: GrantDuration };

/**
 * The person lets an agent (by client name) run actions declared `write` (without `confirm`) and
 * fill `write` forms in one plugin without asking each time, until `until`. Never covers actions
 * that ask every time: `external`, `destructive` or with `confirm`.
 */
export type WriteGrant = ViewGrant & { plugin: string };

/** What running an action does, as the plugin declares it (protocol `Effect`). */
export type ActionEffect = "view" | "write" | "external" | "destructive";

/** Saved in settings.json under `agents`. */
export type AgentSettings = {
	/** The agent interface listens only while this is on. Off by default. */
	enabled: boolean;
	/** The person's choice per plugin id; a missing entry means what the plugin declares. */
	access: Record<string, AgentAccess>;
	/** Agents allowed to change the person's view, until each grant ends. */
	grants: ViewGrant[];
	/** Agents allowed to make changes in a plugin without asking each time, until each grant ends. */
	writeGrants: WriteGrant[];
	/** The chime every connected screen plays as an approval appears (`src/ui/lib/chime.ts`). */
	chime: ApprovalChime;
	/** The sound every connected screen plays as an approved change runs (`src/ui/lib/action-sound.ts`). */
	actionSound: ActionSound;
	/** Notifications as an approval appears, for when no ToolBelt screen is in front of the person (`src/bun/approval-notify.ts`). */
	notify: ApprovalNotify;
};

/** The approval sounds, by id, in the order Settings lists them (`CHIMES` in `src/ui/lib/chime.ts` plays them). */
export const CHIME_SOUNDS = ["kalimba", "whistle", "steel-drum", "music-box", "droplets", "cuckoo", "harp", "vibes", "glass", "bell", "ding-dong", "arpeggio", "marimba", "bloom", "ping"] as const;
export type ChimeSound = (typeof CHIME_SOUNDS)[number];
export type ApprovalChime = { enabled: boolean; sound: ChimeSound };
export const CHIME_DEFAULTS: ApprovalChime = { enabled: true, sound: "whistle" };
/** The sounds of an approved change running, by id, in the order Settings lists them (`ROBOTS` in `src/ui/lib/action-sound.ts` plays them). */
export const ACTION_SOUNDS = ["blip", "beep-boop", "chirp", "bloop", "pixel", "servo", "trill"] as const;
export type ActionSoundId = (typeof ACTION_SOUNDS)[number];
export type ActionSound = { enabled: boolean; sound: ActionSoundId };
export const ACTION_SOUND_DEFAULTS: ActionSound = { enabled: true, sound: "servo" };
/** Where an approval also notifies: a macOS notification on the Mac, a push notification on paired devices that turned them on. */
export type ApprovalNotify = { mac: boolean; devices: boolean };
export const NOTIFY_DEFAULTS: ApprovalNotify = { mac: false, devices: false };
export const AGENT_DEFAULTS: AgentSettings = { enabled: false, access: {}, grants: [], writeGrants: [], chime: CHIME_DEFAULTS, actionSound: ACTION_SOUND_DEFAULTS, notify: NOTIFY_DEFAULTS };

/** Saved agent settings, each field checked; anything malformed takes its default. */
export function agentSettings(saved: unknown): AgentSettings {
	const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
	const access: Record<string, AgentAccess> = {};
	if (s.access && typeof s.access === "object")
		for (const [id, value] of Object.entries(s.access as Record<string, unknown>))
			if (AGENT_ACCESS.includes(value as AgentAccess)) access[id] = value as AgentAccess;
	const valid = (g: Record<string, unknown>) =>
		!!g && typeof g.client === "string" && typeof g.granted === "number" && typeof g.until === "number" && GRANT_DURATIONS.some((d) => d.id === g.duration && d.id !== "session");
	const grants: ViewGrant[] = [];
	if (Array.isArray(s.grants))
		for (const g of s.grants as Record<string, unknown>[])
			if (valid(g)) grants.push({ client: (g.client as string).slice(0, 64), granted: g.granted as number, until: g.until as number, duration: g.duration as GrantDuration });
	const writeGrants: WriteGrant[] = [];
	if (Array.isArray(s.writeGrants))
		for (const g of s.writeGrants as Record<string, unknown>[])
			if (valid(g) && typeof g.plugin === "string" && g.plugin)
				writeGrants.push({ client: (g.client as string).slice(0, 64), plugin: g.plugin.slice(0, 64), granted: g.granted as number, until: g.until as number, duration: g.duration as GrantDuration });
	const c = s.chime && typeof s.chime === "object" ? (s.chime as Record<string, unknown>) : {};
	const chime: ApprovalChime = { enabled: c.enabled !== false, sound: CHIME_SOUNDS.includes(c.sound as ChimeSound) ? (c.sound as ChimeSound) : CHIME_DEFAULTS.sound };
	const a = s.actionSound && typeof s.actionSound === "object" ? (s.actionSound as Record<string, unknown>) : {};
	const actionSound: ActionSound = { enabled: a.enabled !== false, sound: ACTION_SOUNDS.includes(a.sound as ActionSoundId) ? (a.sound as ActionSoundId) : ACTION_SOUND_DEFAULTS.sound };
	const n = s.notify && typeof s.notify === "object" ? (s.notify as Record<string, unknown>) : {};
	const notify: ApprovalNotify = { mac: n.mac === true, devices: n.devices === true };
	return { enabled: s.enabled === true, access, grants, writeGrants, chime, actionSound, notify };
}

/** `interactive`: a person is talking to the agent. `autonomous`: nobody is assumed present. */
export type AgentMode = "interactive" | "autonomous";

/** One connection from an agent (an MCP client through the shim, or one CLI command). */
export type AgentSession = {
	id: string;
	/** The MCP client's name ("claude-code"), or "toolbelt-cli". */
	client: string;
	mode: AgentMode;
	since: number;
};

/** One line of `agent-audit.jsonl`. Kept forever. */
export type AuditEntry = {
	at: number;
	session: string;
	client: string;
	mode: AgentMode;
	/** `connect`, `disconnect`, or the operation (`read_screen`, …). */
	operation: string;
	plugin?: string;
	screen?: string;
	outcome: "ok" | "denied" | "error";
	detail?: string;
	// run_action and fill_form (and change_approval) entries: what was asked for, never text,
	// field values, row titles or the plugin's data.
	/** The action id (run_action). */
	action?: string;
	/** The form id (fill_form). */
	form?: string;
	/** How many rows it acts on. */
	rows?: number;
	effect?: ActionEffect;
	/** How it was allowed, or why not. */
	approval?: ChangeApprovalOutcome;
	/** The plugin's answer: handled, not handled, failed, or no answer in time. */
	/** `unchanged`: handled, and it was so already: nothing changed. */
	result?: "ok" | "unchanged" | "not-handled" | "error" | "no-answer";
	/** The plugin's error. */
	error?: string;
	/** The event ids sent, as the change journal records them. */
	events?: string[];
	/**
	 * change_approval: the plugin's description of the change (an approval preview) was shown
	 * (`shown`), or the person was told it couldn't describe it (`unavailable`). Never its text.
	 */
	preview?: "shown" | "unavailable";
	/** run_batch and its change_approval: how many steps; a step's run_action or fill_form: which one (1-based). */
	steps?: number;
	step?: number;
};

/**
 * How an agent's change was allowed: `none` (nothing needed asking), `grant` (a write grant), `once`
 * (the person allowed it), or why it wasn't: `denied`, `timed out` (no answer in time), `cancelled`
 * (the agent withdrew it), `changed` (the screen changed before it could run).
 */
export type ChangeApprovalOutcome = "none" | "grant" | "once" | "denied" | "timed out" | "cancelled" | "changed";

/** An audit entry as read back: `id` is its position in the log, the cursor for paging. */
export type AuditRecord = AuditEntry & { id: number };

/** What the person filters Settings → Agent Access → Activity by. Every part given must match; a
 *  list matches any of its values. */
export type AuditFilter = {
	/** Words that must all appear in the entry: operation (or its label), plugin, screen, agent, detail. */
	query?: string;
	plugins?: string[];
	outcomes?: AuditEntry["outcome"][];
	modes?: AgentMode[];
	/** Entries at or after this time (epoch ms). */
	since?: number;
	/** Entries at or before this time (epoch ms). */
	until?: number;
	/** Entries that sent this event (an agent's change, as the change journal names it). */
	event?: string;
};

/** A page of the audit log, newest first. `next` continues it with `before`; null at the start. */
export type AuditPage = { entries: AuditRecord[]; next: number | null };

/** How operations read to people. */
export const OPERATION_LABELS: Record<string, string> = {
	toolbelt_status: "Read status",
	list_screens: "Listed screens",
	read_map: "Read a plugin's map",
	read_screen: "Read a screen",
	search_screens: "Searched screens",
	list_plugins: "Listed plugins",
	read_history: "Read history",
	show_screen: "Showed you a screen",
	view_grant: "Asked to change your view",
	run_action: "Ran an action",
	fill_form: "Filled in a form",
	run_batch: "Made several changes",
	change_approval: "Asked to make a change",
};

/** Whether an entry matches a filter. */
export function auditMatches(e: AuditEntry, f: AuditFilter = {}): boolean {
	if (f.plugins?.length && !f.plugins.includes(e.plugin ?? "")) return false;
	if (f.outcomes?.length && !f.outcomes.includes(e.outcome)) return false;
	if (f.modes?.length && !f.modes.includes(e.mode)) return false;
	if (f.since !== undefined && e.at < f.since) return false;
	if (f.until !== undefined && e.at > f.until) return false;
	if (f.event !== undefined && !e.events?.includes(f.event)) return false;
	const words = (f.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return true;
	const text = [e.operation, OPERATION_LABELS[e.operation], e.plugin, e.screen, e.client, e.detail, e.action, e.form, e.effect, e.approval, e.error].filter(Boolean).join(" ").toLowerCase();
	return words.every((w) => text.includes(w));
}

export type AgentPlugin = {
	id: string;
	name: string;
	icon: string;
	/** What the plugin declares: the default and the most the person may allow. */
	ceiling: AgentAccess;
	/** What the person chose, if anything. */
	choice?: AgentAccess;
	effective: AgentAccess;
};

/**
 * What an agent wants to change, as the host resolved it (never the agent's own words): shown in
 * the approval dialog on every person's screen. One request is one answer: a single run_action or
 * fill_form is one step; `run_batch` asks once for all its steps, which then run in order.
 */
export type ChangeRequest = {
	plugin: string;
	/** The plugin's name. */
	pluginName: string;
	/** What runs, in order (at most `BATCH_STEPS`). */
	steps: ChangeStep[];
	/** The most serious effect among the steps: destructive, then external, then write. */
	effect: ActionEffect;
	/** Whether "Allow changes in <plugin>" is offered: every step is a write that doesn't ask every time. */
	grantable: boolean;
};

/** The most steps one `run_batch` takes. */
export const BATCH_STEPS = 20;

/** One action or form fill of a change request, as ToolBelt resolved it. */
export type ChangeStep = {
	/** `run`: an action; `fill`: fields of a form that saves as it changes. */
	kind: "run" | "fill";
	/** The screen's title. */
	screen: string;
	/** The action's label, or the form's title. */
	label: string;
	effect: ActionEffect;
	/** The rows it acts on (every one, at most `BULK_ROWS`). */
	targets: ChangeTarget[];
	rowCount: number;
	/** The plugin's own question (`confirm`). */
	confirm?: string;
	/** For an action in a dialog: the dialog's title and its fields' current values. For a fill: the values it sets. */
	fields?: { title?: string; values: { label: string; value: string }[] };
	/** For an action in a dialog: whether the dialog's content was kept for View details. */
	dialogDetails?: boolean;
	/** How many marks point into the dialog's kept content. */
	dialogMarks?: number;
	/** The plugin's description of the change, for an action declared `preview: true`. */
	preview?: ChangePreview;
	/** A write the agent's grant for changes in the plugin already covers: it runs with the others. */
	granted?: boolean;
	/**
	 * A batch's step its row offers only once an earlier step has changed that row: the earlier
	 * step's number among the request's steps (1-based). It runs on the row as that step leaves it,
	 * and if the row doesn't offer it then, it and the steps after it don't run.
	 */
	after?: number;
};

/** The order of effects by how much they ask of the person: the request's `effect` is the highest. */
const EFFECT_RANK: Record<ActionEffect, number> = { view: 0, write: 1, external: 2, destructive: 3 };
export const worstEffect = (effects: ActionEffect[]): ActionEffect => effects.reduce<ActionEffect>((a, b) => (EFFECT_RANK[b] > EFFECT_RANK[a] ? b : a), "view");

/**
 * An approval preview, as the dialog shows it: the plugin is `describing` (at most 2 s), its
 * light Markdown prose and structured summary (the dialog's headline when there is one) with the
 * marks that matched nothing on screen but say something (`unmatched`), or `unavailable`: it
 * couldn't describe this change (no answer in time, an error, no handler, or it declined), with
 * the action's declared `describe` and the plugin's `reason` where there are.
 */
export type ChangePreview =
	| { state: "describing" }
	| { state: "ready"; text?: string; summary?: PreviewSummary; unmatched: PreviewMark[] }
	| { state: "unavailable"; describe?: string; reason?: string };

/**
 * A row an agent's change acts on, as the approval shows it: its id, title, number, and whether what its
 * details drawer showed when the agent asked was kept (View details, `approvalDetails`).
 */
/** The pill a row shows right after its title (its title cell's `suffix`): which of a series it is, "Dec 2026". */
export type TargetSuffix = { text: string; icon?: string; tooltip?: string };
export type ChangeTarget = { id: string; title: string; /** Its own number, as its row shows it before the title (a cell's `prefix`: "#12"). */ ref?: string; /** The pill after its title, drawn with its number. */ suffix?: TargetSuffix; details: boolean; /** How many marks point at it or into its details. */ marks?: number };

/**
 * Where a mark sits in kept details (`ApprovalDetails`): a form field, a timeline entry, a list
 * item, a row of a table in the details (`column`: one of its cells), a details item by its label,
 * or the whole target (`label`: the column it named, when its details have no item for it).
 */
export type MarkPlace =
	| { form: string; field: string }
	| { timeline: string; entry: string }
	| { list: string; item: string }
	| { row: string; column?: string }
	| { detail: string }
	| { whole: true; label?: string };

/** A mark matched in kept details, as View details draws it. */
export type PlacedMark = { kind: PreviewMark["kind"]; from?: string; to?: string; note?: string; at: MarkPlace };

/**
 * What a row's details drawer, or a dialog, showed when the agent asked, kept for the life of its
 * approval and fetched on demand (`approvalDetails`). A row keeps its `pane`, else its `details`
 * and `stats`, else details built from its cells under their column titles; its cells give the
 * drawer's header. `cut`: it was longer than ToolBelt keeps (`DETAILS_VALUES`), and the rest isn't shown.
 */
export type ApprovalDetails = ({ kind: "row"; row: Row; cut: boolean } | { kind: "dialog"; dialog: Dialog; cut: boolean }) & {
	/** What the change does there: the plugin's preview marks, or ToolBelt's for a form fill. */
	marks?: PlacedMark[];
};

/** An agent asking the person: to change what their screens show, or to make a change (`change`). */
export type ViewApproval = {
	id: string;
	client: string;
	mode: AgentMode;
	/** What it wants to show: "Desk › Tasks, filtered by Status: Done". For a change, where it acts. */
	what: string;
	at: number;
	/** When the agent stops waiting (epoch ms). */
	expires: number;
	/** A change: the latest it waits while the person keeps inspecting its details (epoch ms). */
	latest?: number;
	/** Set when the agent wants to run an action or fill a form. */
	change?: ChangeRequest;
};

/** A screen an agent changed for the person, with how to put it back. */
export type ShownView = {
	plugin: string;
	/** The surface (`screen:<id>`). */
	surface: string;
	client: string;
	at: number;
};

export type AgentsState = {
	enabled: boolean;
	/** Whether the socket listens, and why not. */
	running: boolean;
	error: string | null;
	socket: string;
	/** How to connect: the shim and CLI as argv (bundled Bun + script), null when not available. */
	command: string[] | null;
	/** Why `command` may not keep working (it points into a development build), or null. */
	commandWarning: string | null;
	plugins: AgentPlugin[];
	sessions: AgentSession[];
	/** The newest audit entries, newest first. */
	/** The newest entries, unfiltered: Settings → Agent Access refreshes its activity when they change. */
	audit: AuditRecord[];
	/** Agents allowed to change the person's view, saved ones and this-session ones. */
	grants: (ViewGrant & { session?: string })[];
	/** Agents allowed to make changes in a plugin, saved ones and this-session ones. */
	writeGrants: (WriteGrant & { pluginName: string; session?: string })[];
	/** Agents waiting for the person to answer, oldest first: every person's screen asks. */
	approvals: ViewApproval[];
	/** Screens an agent changed, each page showing "Shown by …" with Restore. */
	shown: ShownView[];
	/** Whether, and with which sound, every connected screen chimes as an approval appears. */
	chime: ApprovalChime;
	/** Whether, and with which sound, every connected screen sounds as an approved change runs. */
	actionSound: ActionSound;
	/**
	 * Where approvals notify, with whether remote access is on (devices are notified only then) and
	 * the paired devices that turned push notifications on, each with its last delivery error.
	 */
	notify: ApprovalNotify & { remote: boolean; subscribed: NotifyDevice[] };
};

/** A paired device that turned push notifications on. */
export type NotifyDevice = { id: string; name: string; error: string | null };

export type AgentsRequest =
	| { operation: "read" }
	| { operation: "setEnabled"; enabled: boolean }
	| { operation: "setAccess"; plugin: string; access: AgentAccess | null }
	/** The approval chime, for every device: on or off, and its sound. */
	| { operation: "setChime"; enabled?: boolean; sound?: ChimeSound }
	/** The sound of an agent's approved change running, for every device: on or off, and its sound. */
	| { operation: "setActionSound"; enabled?: boolean; sound?: ActionSoundId }
	/** Where approvals notify, for every device: on this Mac, on paired devices. */
	| { operation: "setNotify"; mac?: boolean; devices?: boolean }
	/**
	 * The person's answer to a request. For a change, `scope` says how: `once` (default) or `grant`
	 * (allow changes in that plugin for `duration`, offered only when the request is grantable).
	 */
	| { operation: "answer"; id: string; allow: boolean; duration?: GrantDuration; scope?: "once" | "grant" }
	/**
	 * View details: what a change step's (`step`, default the first) target row (`target`, its id),
	 * or without one its dialog, showed when the agent asked. Answers null once the approval isn't
	 * pending, or for what wasn't kept.
	 */
	| { operation: "approvalDetails"; id: string; step?: number; target?: string }
	/** The person has a change's details open: the agent waits longer for the answer (`INSPECT_MS` at most). */
	| { operation: "inspecting"; id: string }
	| { operation: "revokeGrant"; client: string }
	| { operation: "revokeWriteGrant"; client: string; plugin: string }
	/** Put back the person's view from before an agent changed it, or keep it and drop the notice. */
	| { operation: "restoreView"; plugin: string; surface: string }
	| { operation: "dismissShown"; plugin: string; surface: string }
	/** A page of activity: older than the cursor `before`, or newer than `after` (an entry id). */
	| { operation: "audit"; before?: number; after?: number; limit?: number; filter?: AuditFilter };

/** The socket's first line from a client, before MCP JSON-RPC. */
/**
 * A connection's first line. `group` (at most 64 characters) groups short connections into one
 * session in the audit log: the CLI sends its parent process id, so one script's calls group.
 */
/**
 * A connection's first line. `name` (from `toolbelt mcp --client`) names the session for grants and
 * the audit log and keeps MCP `clientInfo` from renaming it, for plugins that start an agent
 * themselves ("Agent · Claude Code").
 */
export type AgentHello = { toolbelt: 1; client?: string; name?: string; mode?: AgentMode; group?: string };

/** Where the socket lives: `TOOLBELT_AGENT_SOCKET`, else `agent.sock` in ToolBelt's folder. */
export const agentSocketPath = (configRoot: string, env: Record<string, string | undefined> = process.env) =>
	env.TOOLBELT_AGENT_SOCKET || `${configRoot.replace(/\/$/, "")}/agent.sock`;
