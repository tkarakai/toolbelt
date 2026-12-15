// Settings → Agent Access (docs/agent-interface.md), in sub-tabs: Access (the switch, a status summary
// and per-plugin access), Connect (the setup commands) and Activity (active sessions and the log).
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Activity, Bot, Check, ChevronRight, Bell, Copy, FastForward, Laptop, Lock, Play, Plug, Smartphone, Zap, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { Switch } from "./components/ui/switch";
import { Button } from "./components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "./components/ui/select";
import { SettingsGroup } from "./components/settings-layout";
import { PluginTile } from "./lib/plugin-icon";
import { cn } from "./lib/utils";
import { pillClass, textClass } from "./renderer/colors";
import { agentAudit, agentsRequest, thisDevice, useAgents } from "./lib/store";
import { disablePush, enablePush, pushSupport } from "./lib/push";
import { remoteClient } from "./lib/device";
import { usePersisted } from "./lib/uistate";
import { CHIMES, playChime } from "./lib/chime";
import { playAction, ROBOTS } from "./lib/action-sound";
import { connectCommands, type CommandTab } from "./lib/agent-commands";
import { AgentActivity } from "./AgentActivity";
import { useActivityLink } from "./lib/activity-link";
import { OPERATION_LABELS, type AgentAccess, type AgentPlugin, type AgentsState, type ActionSound, type ActionSoundId, type ApprovalChime, type ChimeSound } from "../shared/agents";

const ACCESS_LABEL: Record<AgentAccess, string> = { none: "No access", read: "Read only", act: "Read and act" };

const TABS = [
	{ id: "access", label: "Access", icon: ShieldCheck },
	{ id: "connect", label: "Connect", icon: Plug },
	{ id: "activity", label: "Activity", icon: Activity },
] as const;

async function run(request: Parameters<typeof agentsRequest>[0]) {
	try {
		const state = await agentsRequest(request);
		if (state.error) toast.error(state.error);
	} catch (error) {
		toast.error(error instanceof Error ? error.message : String(error));
	}
}

export function AgentsSettings() {
	const state = useAgents();
	const [remembered, remember] = usePersisted<string>("toolbelt.agents-tab", "access");
	// The History screen's link to an agent change opens Activity on it.
	const link = useActivityLink();
	useEffect(() => {
		if (link && remembered !== "activity") remember("activity");
	}, [link, remembered, remember]);
	const tab = link ? "activity" : TABS.some((t) => t.id === remembered) ? remembered : "access"; // also an older "general" or "plugins"
	if (!state) return <p className="px-1 text-sm text-muted-foreground">Reading agent settings…</p>;
	return (
		<Tabs value={tab} onValueChange={remember} className="gap-6">
			{/* Sized to its tabs, scrolling sideways when the window is narrower. */}
			<div className="flex min-w-0">
			<TabsList aria-label="Agent settings">
				{TABS.map((t) => (
					<TabsTrigger key={t.id} value={t.id} className="flex-none gap-1.5 px-3 data-[state=active]:text-selected-foreground! data-[state=active]:hover:text-selected-foreground!">
						<t.icon />
						{t.label}
						{t.id === "activity" && state.sessions.length > 0 && (
							<span className="ml-0.5 rounded-full bg-emerald-500/15 px-1.5 text-[11px] leading-4 text-emerald-800 tabular-nums dark:text-emerald-300" aria-label={`${state.sessions.length} active`}>
								{state.sessions.length}
							</span>
						)}
					</TabsTrigger>
				))}
			</TabsList>
			</div>
			<TabsContent value="access" className="space-y-8">
				<StatusGroup state={state} go={remember} />
				<SoundsGroup chime={state.chime} action={state.actionSound} />
				<NotificationsGroup notify={state.notify} />
				<PluginAccessGroup plugins={state.plugins} />
				<ViewGrantsGroup state={state} />
				<WriteGrantsGroup state={state} />
			</TabsContent>
			<TabsContent value="connect" className="space-y-8">
				{state.command ? (
					<ConnectGroup command={state.command} enabled={state.enabled} warning={state.commandWarning} />
				) : (
					<SettingsGroup title="Setup commands">
						<p className="px-5 py-4 text-sm text-muted-foreground">This build of ToolBelt doesn’t include the toolbelt command, so there’s nothing to set agents up with.</p>
					</SettingsGroup>
				)}
			</TabsContent>
			<TabsContent value="activity" className="space-y-8">
				<SessionsGroup state={state} />
				<AgentActivity plugins={state.plugins} newest={state.audit[0]?.id} />
			</TabsContent>
		</Tabs>
	);
}

/** Today's activity, counted by the host (up to 1,000 entries), refreshed as the log grows. */
function useToday(newest: number | undefined) {
	const [today, setToday] = useState<{ total: number; refused: number; failed: number; more: boolean } | null>(null);
	useEffect(() => {
		let cancelled = false;
		const t = setTimeout(() => {
			agentAudit({ limit: 1000, filter: { since: new Date(new Date().toDateString()).getTime() } })
				.then((page) => {
					if (cancelled) return;
					const count = (o: string) => page.entries.filter((e) => e.outcome === o).length;
					setToday({ total: page.entries.length, refused: count("denied"), failed: count("error"), more: page.next !== null });
				})
				.catch(() => {});
		}, today ? 400 : 0);
		return () => {
			cancelled = true;
			clearTimeout(t);
		};
	}, [newest]);
	return today;
}

const ago = (at: number) => {
	const m = Math.round((Date.now() - at) / 60_000);
	if (m < 1) return "just now";
	if (m < 60) return `${m}m ago`;
	if (m < 24 * 60) return `${Math.floor(m / 60)}h ago`;
	return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
};

function readableHint(plugins: AgentPlugin[]) {
	const hidden = plugins.filter((p) => p.effective === "none");
	if (!hidden.length) return "All plugins";
	return `${hidden.length} kept from agents`;
}

/** The switch, whether it's working, and the numbers worth a glance; tiles lead to their tab. */
function StatusGroup({ state, go }: { state: AgentsState; go: (tab: string) => void }) {
	const today = useToday(state.audit[0]?.id);
	const readable = state.plugins.filter((p) => p.effective !== "none").length;
	const last = state.audit[0];
	const status = state.error
		? { label: "Error", tone: "danger" as const }
		: state.running
			? { label: "On", tone: "success" as const }
			: state.enabled
				? { label: "Starting", tone: "warning" as const }
				: { label: "Off", tone: "default" as const };
	return (
		<section aria-label="Agent access" className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
			<div className="flex flex-wrap items-start gap-4 p-5">
				<div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
					<Bot className="size-5" />
				</div>
				<div className="min-w-0 flex-1 space-y-1">
					<div className="flex flex-wrap items-center gap-2">
						<h2 className="text-base font-semibold">Let agents use ToolBelt</h2>
						<span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium", pillClass(status.tone))}>
							<span className={cn("size-1.5 rounded-full bg-current", state.running && "tb-pulse")} aria-hidden />
							{status.label}
						</span>
					</div>
					<p className="text-sm text-muted-foreground">
						AI agents on this Mac, such as Claude Code or Codex, can read the plugin screens you allow below, through ToolBelt’s MCP server or the toolbelt command. Where a plugin and you allow it, they can also make changes, asking you first on your ToolBelt screens.
					</p>
					{state.error ? (
						<p className="text-sm text-destructive">{state.error}</p>
					) : (
						state.running && (
							<p className="text-xs text-muted-foreground">
								Only this Mac’s user can connect, at <span className="font-mono break-all">{state.socket}</span>
							</p>
						)
					)}
				</div>
				<Switch className="mt-1" checked={state.enabled} onCheckedChange={(enabled) => void run({ operation: "setEnabled", enabled })} aria-label="Let agents use ToolBelt" />
			</div>
			<div className="grid grid-cols-2 gap-px border-t bg-border sm:grid-cols-4">
				<StatTile label="Active sessions" value={String(state.sessions.length)} hint={state.sessions.length ? [...new Set(state.sessions.map((s) => s.client))].join(", ") : state.running ? "No agent connected" : "Agents are off"} onClick={() => go("activity")} />
				<StatTile label="Readable plugins" value={`${readable} of ${state.plugins.length}`} hint={readableHint(state.plugins)} />
				<StatTile
					label="Requests today"
					value={today ? `${today.total}${today.more ? "+" : ""}` : "–"}
					hint={today ? (today.refused || today.failed ? [today.refused && `${today.refused} refused`, today.failed && `${today.failed} failed`].filter(Boolean).join(" · ") : "None refused or failed") : "Counting…"}
					tone={today && (today.failed ? "danger" : today.refused ? "warning" : undefined)}
					onClick={() => go("activity")}
				/>
				<StatTile label="Last activity" value={last ? ago(last.at) : "Never"} hint={last ? `${OPERATION_LABELS[last.operation] ?? last.operation} · ${last.client}` : "No agent has used ToolBelt"} onClick={() => go("activity")} />
			</div>
		</section>
	);
}

function StatTile({ label, value, hint, tone, onClick }: { label: string; value: string; hint: string; tone?: "warning" | "danger" | null; onClick?: () => void }) {
	const body = (
		<>
			<span className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
				{label}
				{onClick && <ChevronRight className="size-3.5 opacity-0 transition-opacity duration-200 group-hover:opacity-60" aria-hidden />}
			</span>
			<span className="mt-1 block text-xl font-semibold tracking-tight tabular-nums">{value}</span>
			<span className={cn("mt-0.5 block truncate text-xs text-muted-foreground", tone && textClass(tone))} title={hint}>
				{hint}
			</span>
		</>
	);
	const className = "group min-w-0 bg-card px-5 py-4 text-left";
	return onClick ? (
		<button type="button" onClick={onClick} className={cn(className, "transition-colors duration-200 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset")}>
			{body}
		</button>
	) : (
		<div className={className}>{body}</div>
	);
}

/** A terminal command to paste, in tabs (add / remove), with a copy button. */
function CommandBox({ title, tabs, initial }: { title: string; tabs: CommandTab[]; initial: string }) {
	const [tab, setTab] = useState(tabs.some((t) => t.id === initial) ? initial : tabs[0].id);
	const [copied, setCopied] = useState(false);
	const current = tabs.find((t) => t.id === tab) ?? tabs[0];
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(current.text);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch {
			toast.error("Couldn’t copy");
		}
	};
	return (
		<div className="space-y-2.5 px-5 py-4">
			<h3 className="text-sm font-medium">{title}</h3>
			<Tabs value={tab} onValueChange={(v) => (setTab(v), setCopied(false))} className="gap-0 overflow-hidden rounded-lg border">
				<div className="flex items-center justify-between gap-2 border-b bg-muted/40 py-1 pr-1.5 pl-1">
					<TabsList variant="line" className="h-7" aria-label={`${title} commands`}>
						{tabs.map((t) => (
							<TabsTrigger key={t.id} value={t.id} className="px-2.5 text-xs">
								{t.label}
							</TabsTrigger>
						))}
					</TabsList>
					<Button variant="ghost" size="xs" onClick={() => void copy()} aria-label={`Copy the ${current.label.toLowerCase()} command for ${title}`}>
						{copied ? <Check className={textClass("success")} /> : <Copy />}
						{copied ? "Copied" : "Copy"}
					</Button>
				</div>
				{tabs.map((t) => (
					<TabsContent key={t.id} value={t.id} className="bg-background">
						<pre className="overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all select-text">
							{!t.text.includes("\n") && <span aria-hidden className="mr-2 text-muted-foreground select-none">$</span>}
							{t.text}
						</pre>
					</TabsContent>
				))}
			</Tabs>
			<p className="text-xs text-muted-foreground">{current.note}</p>
		</div>
	);
}

function ConnectGroup({ command, enabled, warning }: { command: string[]; enabled: boolean; warning: string | null }) {
	return (
		<SettingsGroup
			title={enabled ? "Setup commands" : "Remove ToolBelt from agents"}
			description={
				enabled
					? "Add ToolBelt to an agent by pasting its command into a terminal. Each has a Remove tab to undo it. ToolBelt doesn’t change your shell or your agents’ settings itself."
					: "Agents are off, so the ones you connected can’t reach ToolBelt. To remove ToolBelt from them, paste a command into a terminal."
			}
		>
			{warning && (
				<p role="note" className="mx-5 mt-4 flex gap-2 rounded-lg bg-amber-500/15 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
					<TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
					<span>{warning}</span>
				</p>
			)}
			{connectCommands(command).map((c) => (
				// Remounts when the switch changes, so each box opens on the tab that fits.
				<CommandBox key={`${c.title}-${enabled}`} title={c.title} tabs={c.tabs} initial={enabled ? "add" : "remove"} />
			))}
		</SettingsGroup>
	);
}

/** What the plugin itself says about agents. */
const PLUGIN_TEXT = (p: AgentPlugin) => (p.ceiling === "none" ? "Kept from agents by the plugin" : `Allows ${ACCESS_LABEL[p.ceiling].toLowerCase()}`);

function PluginAccessGroup({ plugins }: { plugins: AgentPlugin[] }) {
	const changed = plugins.filter((p) => p.choice !== undefined && p.effective !== p.ceiling).length;
	return (
		<SettingsGroup
			title="Plugin access"
			description={`What agents may do with each plugin. A plugin says how far it allows agents to go, and you can lower that.${changed ? ` You’ve changed ${changed}.` : ""}`}
		>
			{plugins.length === 0 && <p className="px-5 py-4 text-sm text-muted-foreground">No plugins are installed.</p>}
			{plugins.length > 0 && (
				<div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,16rem)_9rem] gap-4 px-5 py-2 text-xs font-medium text-muted-foreground sm:grid">
					<span>Plugin</span>
					<span>The plugin says</span>
					<span>Agents may</span>
				</div>
			)}
			{plugins.map((p) => (
				<div key={p.id} className="px-5 py-3">
					<div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_9rem]">
						<div className="flex min-w-0 items-center gap-3">
							<PluginTile plugin={p.id} icon={p.icon} plain="bg-muted/40" className="size-8 rounded-lg" iconClassName="size-4" />
							<div className="min-w-0">
								<h3 className="truncate text-sm font-medium">{p.name}</h3>
								<p className="truncate text-xs text-muted-foreground sm:hidden">{PLUGIN_TEXT(p)}</p>
							</div>
						</div>
						<span className="hidden truncate text-sm text-muted-foreground sm:block" title={PLUGIN_TEXT(p)}>
							{PLUGIN_TEXT(p)}
						</span>
						{p.ceiling === "none" ? (
							<span className={cn("justify-self-start rounded-full px-2 py-0.5 text-xs font-medium", pillClass("default"))}>No access</span>
						) : (
							<Select value={p.effective} onValueChange={(access) => void run({ operation: "setAccess", plugin: p.id, access: access === p.ceiling ? null : (access as AgentAccess) })}>
								<SelectTrigger size="sm" aria-label={`Agent access for ${p.name}`} className={cn("w-36", p.effective === "none" && "text-muted-foreground")}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent position="popper" align="end">
									{p.ceiling === "act" && <SelectItem value="act">{ACCESS_LABEL.act}</SelectItem>}
									<SelectItem value="read">{ACCESS_LABEL.read}</SelectItem>
									<SelectItem value="none">{ACCESS_LABEL.none}</SelectItem>
								</SelectContent>
							</Select>
						)}
					</div>
				</div>
			))}
		</SettingsGroup>
	);
}

const until = (g: AgentsState["grants"][number]) =>
	g.session ? "Until it disconnects" : `Until ${new Date(g.until).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;

/** One moment that makes a sound, as a card: what it is, its switch, its sound and play buttons. */
function SoundCard({
	icon: Icon,
	title,
	hint,
	enabled,
	onEnabled,
	value,
	groups,
	play,
	burst,
	onChoose,
}: {
	icon: typeof Bell;
	title: string;
	hint: string;
	enabled: boolean;
	onEnabled: (on: boolean) => void;
	value: string;
	/** The menu's sounds, under a heading when there are several groups. */
	groups: { label?: string; options: { id: string; label: string }[] }[];
	play: (id: string) => void;
	/** Plays it three times quickly, as several changes in a row. */
	burst?: (id: string) => void;
	onChoose: (id: string) => void;
}) {
	return (
		<div className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 shadow-sm">
			<div className="flex items-start gap-3">
				<div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
					<Icon className="size-4" aria-hidden />
				</div>
				<div className="min-w-0 flex-1">
					<h3 className="truncate text-sm font-medium">{title}</h3>
					<p className="truncate text-xs text-muted-foreground">{hint}</p>
				</div>
				<Switch checked={enabled} onCheckedChange={onEnabled} aria-label={`Sound when ${title.toLowerCase()}`} />
			</div>
			<div className="flex items-center gap-1.5">
				<Select
					value={value}
					disabled={!enabled}
					onValueChange={(id) => {
						play(id);
						onChoose(id);
					}}
				>
					<SelectTrigger size="sm" aria-label={`Sound when ${title.toLowerCase()}`} className="min-w-0 flex-1">
						<SelectValue />
					</SelectTrigger>
					<SelectContent position="popper" align="start">
						{groups.map((g) => (
							<SelectGroup key={g.label ?? "all"}>
								{g.label && <SelectLabel>{g.label}</SelectLabel>}
								{g.options.map((o) => (
									<SelectItem key={o.id} value={o.id}>
										{o.label}
									</SelectItem>
								))}
							</SelectGroup>
						))}
					</SelectContent>
				</Select>
				<Button size="icon-sm" variant="outline" disabled={!enabled} aria-label="Play the sound" title="Play" onClick={() => play(value)}>
					<Play />
				</Button>
				{burst && (
					<Button size="icon-sm" variant="outline" disabled={!enabled} aria-label="Play it three times in a row, as several changes" title="Three in a row" onClick={() => burst(value)}>
						<FastForward />
					</Button>
				)}
			</div>
		</div>
	);
}

const CHIME_GROUPS = [
	{ label: "With character", options: CHIMES.filter((c) => c.group === "character") },
	{ label: "Classic", options: CHIMES.filter((c) => c.group === "classic") },
];

/** The sounds every connected screen plays, a card per moment: an agent asks (lib/chime.ts), an approved change runs (lib/action-sound.ts). */
function SoundsGroup({ chime, action }: { chime: ApprovalChime; action: ActionSound }) {
	return (
		<SettingsGroup title="Sounds" description="Played on this Mac and your paired devices." separated>
			<div className="@container">
				<div className="grid gap-3 @lg:grid-cols-2">
					<SoundCard
						icon={Bell}
						title="An agent asks"
						hint="As an approval appears"
						enabled={chime.enabled}
						onEnabled={(enabled) => void run({ operation: "setChime", enabled })}
						value={chime.sound}
						groups={CHIME_GROUPS}
						play={playChime}
						onChoose={(id) => void run({ operation: "setChime", sound: id as ChimeSound })}
					/>
					<SoundCard
						icon={Zap}
						title="A change runs"
						hint="Each change you approved"
						enabled={action.enabled}
						onEnabled={(enabled) => void run({ operation: "setActionSound", enabled })}
						value={action.sound}
						groups={[{ options: ROBOTS }]}
						play={playAction}
						burst={(id) => [0, 1, 2].forEach((i) => setTimeout(() => playAction(id), i * 40))}
						onChoose={(id) => void run({ operation: "setActionSound", sound: id as ActionSoundId })}
					/>
				</div>
			</div>
		</SettingsGroup>
	);
}

/** A place an approval notifies, as a card like the sounds': what it is and its switch, then what to know. */
function NoticeCard({ icon: Icon, title, hint, enabled, onEnabled, children }: { icon: typeof Bell; title: string; hint: string; enabled: boolean; onEnabled: (on: boolean) => void; children: React.ReactNode }) {
	return (
		<div className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
			<div className="flex items-start gap-3">
				<div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
					<Icon className="size-4" aria-hidden />
				</div>
				<div className="min-w-0 flex-1">
					<h3 className="truncate text-sm font-medium">{title}</h3>
					<p className="truncate text-xs text-muted-foreground">{hint}</p>
				</div>
				<Switch checked={enabled} onCheckedChange={onEnabled} aria-label={`Notify ${title.toLowerCase()}`} />
			</div>
			<div className="space-y-2 text-xs text-muted-foreground">{children}</div>
		</div>
	);
}

/** This paired device's own push notifications: on or off here, or why it can't have them. */
function ThisDevicePush({ on }: { on: boolean }) {
	const [busy, setBusy] = useState(false);
	const support = pushSupport();
	const toggle = () => {
		setBusy(true);
		void (on ? disablePush() : enablePush())
			.catch((error) => toast.error(error instanceof Error ? error.message : String(error)))
			.finally(() => setBusy(false));
	};
	if (on || support === "ready")
		return (
			<Button size="sm" variant="outline" disabled={busy} onClick={toggle}>
				{on ? "Turn off on this device" : "Turn on for this device"}
			</Button>
		);
	return (
		<p className="text-foreground">
			{support === "install"
				? "To get them on this device, open ToolBelt from its Home Screen: iOS sends notifications only to the Home Screen app."
				: support === "denied"
					? "Notifications are blocked for ToolBelt on this device. Allow them in its settings to turn them on here."
					: "This browser can’t receive push notifications."}
		</p>
	);
}

/** Notifications as an agent asks (src/bun/approval-notify.ts): off until the person turns them on. */
function NotificationsGroup({ notify }: { notify: AgentsState["notify"] }) {
	const mine = thisDevice()?.id;
	return (
		<SettingsGroup title="Notifications" description="For when no ToolBelt screen is in front of you. Off until you turn them on." separated>
			<div className="@container">
				<div className="grid gap-3 @lg:grid-cols-2">
					<NoticeCard icon={Laptop} title="On this Mac" hint="A macOS notification as an agent asks" enabled={notify.mac} onEnabled={(mac) => void run({ operation: "setNotify", mac })}>
						<p>macOS doesn’t show it while ToolBelt is the app in front. If none appear, allow ToolBelt in System Settings → Notifications.</p>
						<p className="flex gap-1.5">
							<Lock className="mt-px size-3.5 shrink-0" aria-hidden />
							<span>Stays on this Mac: macOS shows it without any server.</span>
						</p>
					</NoticeCard>
					<NoticeCard icon={Smartphone} title="On your devices" hint="A push notification as an agent asks" enabled={notify.devices} onEnabled={(devices) => void run({ operation: "setNotify", devices })}>
						{notify.subscribed.length ? (
							<ul className="space-y-1">
								{notify.subscribed.map((d) => (
									<li key={d.id} className="min-w-0">
										<span className="text-foreground">{d.name}</span>
										{d.id === mine && " (this device)"}
										{d.error && <span className={cn("block", textClass("danger"))}>{d.error}</span>}
									</li>
								))}
							</ul>
						) : (
							<p>No device has turned them on yet. Turn them on in this tab on each paired phone or tablet.</p>
						)}
						{!notify.remote && <p className={textClass("warning")}>Remote access is off, so devices get none.</p>}
						<p>A device that has ToolBelt open chimes instead.</p>
						<div className={cn("flex gap-1.5 rounded-lg border px-2.5 py-2", pillClass("warning"))}>
							<ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden />
							<span>
								Goes over the internet, through the device’s push service: Apple’s for an iPhone or iPad, Google’s for Chrome. Each notification is encrypted on this Mac, so they can’t read it, but they see when one is sent to the device. What it says can show on the device’s lock screen.
							</span>
						</div>
						{remoteClient && <ThisDevicePush on={!!mine && notify.subscribed.some((d) => d.id === mine)} />}
					</NoticeCard>
				</div>
			</div>
		</SettingsGroup>
	);
}

/** Agents the person let change what their screens show, and for how long. */
function ViewGrantsGroup({ state }: { state: AgentsState }) {
	return (
		<SettingsGroup
			title="Changing your view"
			description="Agents you let show you screens: they switch every ToolBelt screen you have open, on this Mac and paired devices, and set its search, filters and sort. Each time an agent asks first, you choose for how long; nothing is allowed forever."
		>
			{state.grants.length === 0 && <p className="px-5 py-4 text-sm text-muted-foreground">No agent may change your view right now.</p>}
			{state.grants.map((g) => (
				<div key={`${g.client}-${g.session ?? ""}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
					<div className="min-w-0">
						<span className="block truncate text-sm font-medium">{g.client}</span>
						<span className="block truncate text-xs text-muted-foreground">{until(g)}</span>
					</div>
					<Button size="sm" variant="outline" onClick={() => void run({ operation: "revokeGrant", client: g.client })}>
						Revoke
					</Button>
				</div>
			))}
		</SettingsGroup>
	);
}

/** Agents the person let make changes in a plugin without asking each time, and until when. */
function WriteGrantsGroup({ state }: { state: AgentsState }) {
	return (
		<SettingsGroup
			title="Making changes"
			description="Agents you let make changes in a plugin without asking each time. A grant never covers changes that ask every time: deleting, anything that can’t be undone or reaches outside ToolBelt, and actions the plugin asks you to confirm. Nothing is allowed forever."
		>
			{state.writeGrants.length === 0 && <p className="px-5 py-4 text-sm text-muted-foreground">No agent may make changes without asking right now.</p>}
			{state.writeGrants.map((g) => (
				<div key={`${g.client}-${g.plugin}-${g.session ?? ""}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
					<div className="min-w-0">
						<span className="block truncate text-sm font-medium">
							{g.client} <span className="font-normal text-muted-foreground">in</span> {g.pluginName}
						</span>
						<span className="block truncate text-xs text-muted-foreground">{until(g)}</span>
					</div>
					<Button size="sm" variant="outline" onClick={() => void run({ operation: "revokeWriteGrant", client: g.client, plugin: g.plugin })} aria-label={`Revoke ${g.client}’s changes in ${g.pluginName}`}>
						Revoke
					</Button>
				</div>
			))}
		</SettingsGroup>
	);
}

function SessionsGroup({ state }: { state: AgentsState }) {
	return (
		<SettingsGroup title="Active sessions" description="Agents connected to ToolBelt right now. Each MCP server an agent starts is one session, as is each toolbelt command while it runs.">
			{state.sessions.length === 0 && <p className="px-5 py-4 text-sm text-muted-foreground">{state.running ? "No agent is connected right now." : "None: agents are off (see Access)."}</p>}
			{state.sessions.map((s) => (
				<div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
					<div className="flex min-w-0 items-center gap-3">
						<span className="tb-pulse size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
						<span className="truncate text-sm font-medium">{s.client}</span>
						{s.mode === "autonomous" && <span className={cn("shrink-0 rounded px-1.5 text-[11px] leading-4", pillClass("info"))}>Autonomous</span>}
					</div>
					<span className="text-xs text-muted-foreground tabular-nums">Connected {ago(s.since)}</span>
				</div>
			))}
		</SettingsGroup>
	);
}
