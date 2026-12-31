// What the person sees of the standby microphone (docs/architecture.md): ToolBelt says itself that
// it listens, whatever the plugin shows. The menu bar popover's strip with Pause, the question the
// first time a plugin asks to listen, and Settings → Listening. The ear beside a composer's
// microphone, on the Mac and on a paired device: src/ui/StandbyHere.tsx.
import { useEffect, useState } from "react";
import { ChevronDown, Ear, EarOff, Play } from "lucide-react";
import { formatDateTime } from "../shared/formats";
import { standbyWords, tomorrow, type StandbyView } from "../shared/standby";
import { openUrl, standbyRequest, usePlugins, useStandby } from "@/lib/store";
import { remoteClient } from "@/lib/device";
import { preferences } from "@/lib/preferences";
import { timeOfDay } from "@/lib/time";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { SettingsGroup, SettingsRow } from "./components/settings-layout";

const HOUR = 3_600_000;
export const MICROPHONE_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";

/** The state as two short lines: what it does, and for what or why. */
export function words(v: StandbyView): { title: string; detail?: string } {
	const w = standbyWords(v);
	if (v.state === "listening") return { title: `${v.away ? `Listening on ${v.device}` : "Listening"} for ${v.plugins.filter((p) => p.allowed || v.away).map((p) => `“${p.label}”`).join(", ")}`, detail: v.away ? undefined : w.detail };
	if (v.state === "paused") return { title: w.title, detail: v.until ? `Until ${v.until - Date.now() < 12 * HOUR ? timeOfDay(v.until) : formatDateTime(v.until, preferences())}` : "Until you resume it" };
	return w;
}

const pause = (until: number | null) => void standbyRequest({ operation: "pause", until });
/** Pausing, in a menu; while a paired device listens, also bringing it back to the Mac. */
export function PauseItems() {
	const away = useStandby()?.away;
	return (
		<>
			{away && <DropdownMenuItem onSelect={() => void standbyRequest({ operation: "resume" })}>Listen on this Mac instead</DropdownMenuItem>}
			<DropdownMenuItem onSelect={() => pause(Date.now() + HOUR)}>Pause for an hour</DropdownMenuItem>
			<DropdownMenuItem onSelect={() => pause(tomorrow(Date.now()))}>Pause until tomorrow</DropdownMenuItem>
			<DropdownMenuItem onSelect={() => pause(null)}>Pause until I resume it</DropdownMenuItem>
		</>
	);
}

function PauseMenu({ onOverlay }: { onOverlay?: (open: boolean) => void }) {
	return (
		<DropdownMenu onOpenChange={onOverlay}>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="xs" className="shrink-0 gap-1">
					Pause
					<ChevronDown className="size-3" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-auto min-w-44">
				<PauseItems />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

const Resume = () => (
	<Button variant="secondary" size="xs" className="shrink-0 gap-1" onClick={() => void standbyRequest({ operation: "resume" })}>
		<Play className="size-3" />
		Resume
	</Button>
);

/** In the menu bar popover, while a plugin may listen: whether it does, and Pause. */
export function StandbyStrip({ onOverlay }: { onOverlay: (open: boolean) => void }) {
	const v = useStandby();
	if (!v?.plugins.some((p) => p.allowed)) return null;
	const on = v.state === "listening";
	const w = words(v);
	const Icon = on || v.state === "talking" ? Ear : EarOff;
	return (
		<div role="status" className="mx-3 mb-1.5 flex shrink-0 items-center gap-2 rounded-lg bg-muted/60 py-1 pr-1 pl-2 text-xs">
			<Icon className={cn("size-3.5 shrink-0", on ? "text-violet-600 dark:text-violet-300" : "text-muted-foreground")} aria-hidden="true" />
			<span className="min-w-0 flex-1 truncate" title={[w.title, w.detail].filter(Boolean).join(" · ")}>
				<span className="font-medium">{w.title}</span>
				{w.detail && !on && <span className="text-muted-foreground"> · {w.detail}</span>}
			</span>
			{v.state === "paused" ? <Resume /> : <PauseMenu onOverlay={onOverlay} />}
		</div>
	);
}

/** The first time a plugin asks to listen for its call word: the person decides, once per plugin. */
export function StandbyDialog() {
	const v = useStandby();
	const plugins = usePlugins();
	const asking = remoteClient ? undefined : v?.plugins.find((p) => !p.allowed);
	// Kept while it closes, so its words don't change on the way out.
	const [last, setLast] = useState(asking);
	useEffect(() => {
		if (asking) setLast(asking);
	}, [asking]);
	const name = plugins.find((p) => p.manifest.id === last?.id)?.manifest.name ?? "This plugin";
	const answer = (on: boolean) => last && void standbyRequest({ operation: "allow", plugin: last.id, on });
	return (
		<Dialog open={!!asking} onOpenChange={(open) => !open && answer(false)}>
			<DialogContent showCloseButton={false} className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle icon={<Ear className="size-5" />}>Let {name} listen for “{last?.label}”?</DialogTitle>
					<DialogDescription>
						ToolBelt keeps the Mac’s microphone open and passes what it hears to {name}, so you can call it without touching anything. macOS shows its orange microphone dot meanwhile, and ToolBelt an ear beside its menu bar icon.
					</DialogDescription>
				</DialogHeader>
				<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
					<li>Only while the Mac is unlocked and plugged in. You can add battery in Settings → Listening.</li>
					<li>Not while another app uses a microphone, such as in a call.</li>
					<li>Pause it from the menu bar at any time.</li>
				</ul>
				<DialogFooter className="flex-row justify-end">
					<Button variant="outline" onClick={() => answer(false)}>
						Not now
					</Button>
					<Button autoFocus onClick={() => answer(true)}>
						<Ear />
						Allow
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** Settings → Listening: there once a plugin asks to stand by. */
export function StandbySettings() {
	const v = useStandby();
	const plugins = usePlugins();
	if (!v) return null;
	const w = words(v);
	return (
		<SettingsGroup title="Listening" description="Plugins you allow can hear the Mac’s microphone while no conversation is on, to know when you call them. ToolBelt opens it, shows it in the menu bar and can pause it.">
			<SettingsRow title={w.title} description={w.detail}>
				{v.state === "not-allowed" ? (
					<Button variant="outline" size="sm" onClick={() => openUrl(MICROPHONE_SETTINGS)}>Open Privacy settings</Button>
				) : v.state === "paused" ? (
					<Resume />
				) : (
					v.plugins.some((p) => p.allowed) && <PauseMenu />
				)}
			</SettingsRow>
			<SettingsRow title="Listen on battery too" description="An open microphone uses some battery. Off: only while plugged in.">
				<Switch checked={v.battery} onCheckedChange={(on) => void standbyRequest({ operation: "setBattery", on })} aria-label="Listen on battery too" />
			</SettingsRow>
			{v.plugins.map((p) => {
				const name = plugins.find((x) => x.manifest.id === p.id)?.manifest.name ?? p.id;
				return (
					<SettingsRow key={p.id} title={name} description={`Listens for “${p.label}”`}>
						<Switch checked={p.allowed} onCheckedChange={(on) => void standbyRequest({ operation: "allow", plugin: p.id, on })} aria-label={`${name} may listen`} />
					</SettingsRow>
				);
			})}
		</SettingsGroup>
	);
}
