// What the web views (main window, menu bar popover) and the Bun main process say to each other.
import type { RPCSchema } from "electrobun/view";
import type { Node } from "./protocol";
import type { UpdateState } from "../bun/updater";

export type { Phase as UpdatePhase, Release, UpdateState } from "../bun/updater";

import type { PluginInfo } from "./plugin-state";
export type { PluginInfo, PluginState } from "./plugin-state";

export type Surface = { plugin: string; surface: string };

/**
 * Voice messages to views (`ui.voice`). The view holding a session gets its audio to play,
 * ducking, flushing and its end; every view gets `held` when a plugin's microphone is taken or
 * released, to show where the conversation is (`session` null: released).
 */
export type VoiceToView =
	| { op: "audio"; session: string; clip: string; pcm: string; rate: number; last?: boolean }
	| { op: "duck"; session: string; on: boolean }
	| { op: "flush"; session: string }
	/** `why`: the host ended it (it moved to another device, or its microphone went quiet), for the person. */
	| { op: "end"; session: string; why?: string }
	| { op: "held"; plugin: string; surface: string; composer: string; session: string | null; device: string | null };

export type ToolbeltRPC = {
	bun: RPCSchema<{
		requests: {
			pluginManager:{params:import("../bun/plugin-manager-service").ManagerRequest;response:Awaited<ReturnType<import("../bun/plugin-manager-service").PluginManagerService["handle"]>>};
			pluginAsset: { params: { reference:string }; response: string|null };
			plugins: { params: {}; response: PluginInfo[] };
            initialNavigation: { params: {}; response: import("./navigation").WindowNavigation | null };
            popoverLayout: { params: { height: number }; response: import("./popover").PopoverLayout };
			/** Start watching a surface; the current tree (if any) comes back right away. */
			open: { params: Surface; response: Node | null };
			close: { params: Surface; response: true };
			/**
			 * Capability `ui.lazy-panes`: the rows (table id → row ids) of an open surface whose
			 * `lazyPane` drawers this view may show, replacing what it said before. The plugin sends
			 * those rows with their `pane`.
			 */
			panes: { params: Surface & { rows: Record<string, string[]> }; response: true };
			event: { params: Surface & { name: string; payload?: unknown }; response: true };
			/**
			 * The person pressed a line's button (`ui.lines`): the plugin gets the event `action` with
			 * surface "lines" and the line's id. `event` is its id, as the toast answering it carries it;
			 * null when no line offers that button any more.
			 */
			lineAction: { params: { plugin: string; line: string; action: string }; response: { event: string | null } };
			/**
			 * The person tapped a composer's microphone (`ui.voice`): this view holds the session until
			 * it sends `voiceStop` or gets `voice` `end`. Its audio goes as `voiceAudio`.
			 */
			voiceStart: { params: Surface & { composer: string }; response: { session: string; rate: number } | { refused: string } };
			/** The standby microphone (`ui.voice-standby`): what it does, and the person's switches. A paired device only reads. */
			standby: { params: import("./standby").StandbyRequest; response: import("./standby").StandbyView };
			/**
			 * A paired device listens for these plugins' call words in the Mac's place, from the person's
			 * tap on (and again once it's connected again): its audio goes as `standbyAudio` until it sends `standbyStop` or gets `standbyEnded`.
			 */
			standbyListen: { params: { plugins: string[] }; response: { ok: true } | { refused: string } };
			/** The call panel's content is this tall. */
			callLayout: { params: { height: number }; response: true };
			restartPlugin: { params: { plugin: string }; response: true };
			settings: { params: {}; response: { shortcut: string; shortcutLabel: string; shortcutError: string | null; theme: string; mode: "system" | "light" | "dark"; keepAwake: boolean; badgePlugins: string[]; popover: import("./lines").PopoverSettings; pluginColors: Record<string, import("./protocol").Hue>; preferences: import("./preferences").PreferencesState } };
			/**
			 * Settings → Language & region: picks preferences (null: follow the Mac again) and returns
			 * the new state; every view hears `settingsChanged`. `{}` only reads the Mac again.
			 */
			setPreferences: { params: import("./preferences").PreferenceChange; response: import("./preferences").PreferencesState };
			/** The color of a plugin's icon wherever it shows (null: the plain icon). Every person's screen. */
			setPluginColor: { params: { plugin: string; color: import("./protocol").Hue | null }; response: true };
			/** Settings → Popover: changes how lines show (the fields given; the rest stay). */
			setPopover: { params: Partial<import("./lines").PopoverSettings>; response: true };
			/** Remote access (docs/remote-access.md); changes arrive as `remoteAccessState`. */
			remoteAccess: { params: import("./remote").RemoteAccessRequest; response: import("./remote").RemoteAccessState };
			/** Settings → Agent Access (docs/agent-interface.md); changes arrive as `agentsState`. */
			agents: { params: import("./agents").AgentsRequest; response: import("./agents").AgentsState | import("./agents").AuditPage | import("./agents").ApprovalDetails | null };
			/** The History screen and Settings' history controls (docs/architecture.md, "History"); every person's screen, the Mac's and paired devices'. Changes arrive as `historyChanged`. */
			history: { params: import("./history").HistoryRequest; response: import("./history").HistoryResponse };
			/** Older records of a row a `history` node shows on that surface ("Show more"), newest first, only `actors`' when given; every person's screen. */
			rowHistory: { params: Surface & { row: string; before?: number; actors?: import("./history").HistoryActorFilter[] }; response: import("./history").RowHistoryPage };
			/**
			 * A picker over a catalog with `search` (capability `ui.tag-search`): the person paused on
			 * `query`. The plugin's ranked values of the catalog, with its heading and note, or null
			 * (it can't be asked, didn't answer in time or had nothing to add). Every person's screen.
			 */
			tagSearch: { params: Surface & { catalog: string; query: string }; response: import("./protocol").TagSearchAnswer | null };
			/**
			 * This paired device's push notifications (docs/remote-access.md, "Push notifications"):
			 * `key` reads the Mac's VAPID key, `subscribe` keeps where to send them, `unsubscribe` stops
			 * them. Paired devices only; it fails elsewhere.
			 */
			push: { params: { operation: "key" } | { operation: "subscribe"; subscription: unknown } | { operation: "unsubscribe" }; response: { key: string; subscribed: boolean } };
			/** The UI build the server is serving (remote connections), null inside the app. */
			buildId: { params: {}; response: string | null };
			/** Whether the Mac is kept from sleeping while ToolBelt runs (src/bun/keep-awake.ts). Every person's screen. */
			setKeepAwake: { params: { on: boolean }; response: true };
			setAppearance: { params: { theme?: string; mode?: string }; response: true };
			/** Open a link in the default browser (http, https, mailto). */
			openUrl: { params: { url: string }; response: boolean };
			setShortcut: { params: { accelerator: string }; response: { ok: boolean; error?: string; label?: string } };
			pauseShortcut: { params: { paused: boolean }; response: true };
			/** The icon macOS shows for a file or app bundle, as a PNG data URL (null: no such file). */
			fileIcon: { params: { path: string }; response: string | null };
			/** Plugin development mode (docs/plugin-development.md); changes arrive as `developmentState`. */
			development: { params: import("./development").DevelopmentRequest; response: import("./development").DevelopmentResponse };
			/** Updates (src/bun/updater.ts): where they stand; changes arrive as `updateState`. */
			updateState: { params: {}; response: UpdateState };
			checkForUpdates: { params: {}; response: true };
			installUpdate: { params: {}; response: true };
			/** Stop the download. */
			cancelUpdate: { params: {}; response: true };
			/** Close a failed update (back to idle). */
			dismissUpdate: { params: {}; response: true };
			/** The window announced the upgrade (`updatedFrom`); clear it for this launch. */
			acknowledgeUpdated: { params: {}; response: true };
		};
		messages: {
			/** From the popover: show the main window on this plugin (and screen). */
			showWindow: { plugin?: string; screen?: string; selection?: import("./navigation").NavigationSelection };
			hidePopover: {};
			/**
			 * Main window: the page was hidden (the window covered or minimized, the screen locked or
			 * asleep) or shown again. While hidden it gets no trees; shown, it opens its surfaces again.
			 */
			viewHidden: { hidden: boolean };
			/**
			 * The main window or a paired device: the plugin screen its main area shows now, or neither
			 * key when it shows none (Settings, History, no plugins). Plugins that declare `in-view` hear
			 * the one of the screen used last (src/bun/in-view.ts).
			 */
			inView: { plugin?: string; screen?: string };
            selectionChanged: { plugin: string; selection: import("./navigation").NavigationSelection | null; at?: number };
			closeWindow: {};
			zoomWindow: {};
			/** The main window's title bar is this tall (px; it follows the app's zoom): center the window buttons in it. */
			titleBarHeight: { height: number };
			/** Debug channel: the value of a script the main process evaluated in this view. */
			debugReport: { id: number; value: unknown };
			quit: {};
			/** Microphone audio of the session this view holds: base64 PCM16 at the session's rate. */
			voiceAudio: { session: string; pcm: string };
			/** A clip finished or was cut short. Times are this view's clock; `at` is when it sent this. */
			voicePlayed: { session: string; clip: string; outcome: "played" | "stopped"; startedAt?: number; endedAt: number; at: number };
			/** The person muted this view's microphone, or unmuted it. */
			voiceMute: { session: string; on: boolean };
			/** Microphone audio of the paired device that stands by: base64 PCM16 at 16 kHz. */
			standbyAudio: { pcm: string };
			/** This device doesn't stand by any more. */
			standbyStop: {};
			/** The person ended the session (End, Esc), or this view lost the microphone. */
			voiceStop: { session: string; reason: import("./protocol").VoiceStopReason };
			/** The call panel is done: hide it. */
			hideCall: {};
			/** The call panel's page is there to take a call. */
			callReady: {};
		};
	}>;
	webview: RPCSchema<{
		requests: {};
		messages: {
			plugins: PluginInfo[];
            selectionChanged: { plugin: string; selection: import("./navigation").NavigationSelection | null; at?: number };
            pluginManagerState:ReturnType<import("../bun/plugin-manager-service").PluginManagerService["read"]>;
			tree: Surface & { tree: Node };
			/**
			 * `source`: the agent whose change the toast answers ("Claude Code"); its button is still the
			 * person's. `event`: the event it answers, so the view that pressed a line's button can show
			 * the answer on that line. `at`: when the main process sent it (its clock), so a toast that
			 * reaches a page only after it was hidden for a while doesn't show past its time.
			 */
			toast: { plugin: string; text: string; tone?: "default" | "success" | "error"; action?: import("./protocol").ToastAction; source?: string; event?: string; at?: number };
			/** Ask before quitting (⌘Q, Quit buttons): this view shows the confirmation. */
			confirmQuit: {};
			/** Main window: switch to this plugin/screen. */
			navigate: import("./navigation").WindowNavigation;
			/** The person is done with this row (`moveOn`): a table where it's selected moves on. */
			moveOn: { plugin: string; row: string };
			/** Popover: it was just shown (reset to the list, focus search). */
			popoverShown: {};
			/** Popover: it's about to be hidden — play the closing animation. */
			popoverHiding: {};
			settingsChanged: {};
			updateState: UpdateState;
			developmentState: import("./development").DevelopmentState;
			remoteAccessState: import("./remote").RemoteAccessState;
			agentsState: import("./agents").AgentsState;
			/** An approval just appeared: play this sound (once per device; `src/bun/approval-chime.ts`). */
			chime: { id: string; sound: import("./agents").ChimeSound };
			/** An agent's approved change just ran: play this sound (stacked when several come quickly). */
			acted: { sound: import("./agents").ActionSoundId };
			/** A restore, a deleted history or the history cap changed: the History screen reloads. */
			historyChanged: {};
			/** From the app menu: a command for the window (toggleSidebar…). */
			command: { name: string };
			/** Voice (`ui.voice`): for the view holding a session, or (`held`) for every view. */
			voice: VoiceToView;
			/** A plugin's call word was heard (`ui.voice-standby`): open its conversation here. */
			openCall: Surface & { composer: string };
			/** The standby microphone's state changed. */
			standbyState: import("./standby").StandbyView;
			/** How loud the Mac's standby microphone is (0–1), when that changes; only to the Mac's own screens. */
			standbyLevel: number;
			/** This device doesn't stand by any more, and why. */
			standbyEnded: { why: string };
		};
	}>;
};
