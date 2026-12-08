// Settings → For You: how the lines plugins have for the person (`ui.lines`) show in the menu
// bar popover and under "For you" on a paired device (docs/architecture.md, "Lines").
import { POPOVER_DEFAULTS, type LineShow, type PopoverSettings } from "../shared/lines";
import type { PackageManifest } from "../shared/package";
import { remoteClient } from "@/lib/device";
import { PluginGlyph } from "@/lib/plugin-icon";
import { rpc, usePlugins, useSettings } from "@/lib/store";
import { SettingsGroup, SettingsRow } from "@/components/settings-layout";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Minus, Plus } from "lucide-react";

const SHOW: { value: LineShow; label: string }[] = [
	{ value: "all", label: "Everything" },
	{ value: "soon", label: "Waiting, late and coming up" },
	{ value: "needs", label: "Only waiting or late" },
];

function Choice<T extends string>({ label, value, options, onChange, className = "w-56" }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; className?: string }) {
	return (
		<Select value={value} onValueChange={(v) => onChange(v as T)}>
			<SelectTrigger size="sm" aria-label={label} className={className}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
			</SelectContent>
		</Select>
	);
}

export function PopoverSettingsTab() {
	const [settings, reload] = useSettings();
	const plugins = usePlugins();
	const popover = settings?.popover ?? POPOVER_DEFAULTS;
	const change = (changes: Partial<PopoverSettings>) => void rpc.request.setPopover(changes).then(reload);
	// Plugins that can have lines: they declare `ui.lines`, have some now, or were set aside here before.
	const lined = plugins.filter((p) => {
		const capabilities = (p.manifest as Partial<PackageManifest>).capabilities;
		return [...(capabilities?.required ?? []), ...(capabilities?.optional ?? [])].includes("ui.lines") || !!p.lines?.length || Object.hasOwn(popover.plugins, p.manifest.id);
	});
	const where = remoteClient ? "under For you" : "in the menu bar popover";
	return (
		<>
			<SettingsGroup title="Layout" description={`Lines are what your tools have for you right now. They show ${where}${remoteClient ? "" : ", and under For you on paired devices"}.`}>
				<SettingsRow title="Group lines by" description={remoteClient ? undefined : "⌘G in the popover regroups them for the moment."}>
					<Choice label="Group lines by" value={popover.group} onChange={(group) => change({ group })} className="w-40"
						options={[{ value: "urgency", label: "Urgency" }, { value: "tool", label: "Tool" }, { value: "none", label: "One list" }]} />
				</SettingsRow>
				<SettingsRow title="Lines per group" description="The rest sit behind “+N more”.">
					<div className="flex items-center gap-2">
						<Button variant="outline" size="icon-sm" aria-label="Fewer lines per group" disabled={popover.perGroup <= 1} onClick={() => change({ perGroup: popover.perGroup - 1 })}><Minus /></Button>
						<span className="w-6 text-center text-sm font-medium tabular-nums" aria-live="polite">{popover.perGroup}</span>
						<Button variant="outline" size="icon-sm" aria-label="More lines per group" disabled={popover.perGroup >= 10} onClick={() => change({ perGroup: popover.perGroup + 1 })}><Plus /></Button>
					</div>
				</SettingsRow>
				{!remoteClient && (
					<SettingsRow title="Row of tools" description="Icons along the bottom of the popover that open each tool.">
						<Switch checked={popover.tools} onCheckedChange={(tools) => change({ tools })} aria-label="Row of tools" />
					</SettingsRow>
				)}
			</SettingsGroup>
			<SettingsGroup title="What gets in" description="Waiting on you and late lines always show unless a tool is set to nothing.">
				<SettingsRow title="Show">
					<Choice label="Show" value={popover.show} options={SHOW} onChange={(show) => change({ show })} />
				</SettingsRow>
				{lined.map((p) => (
					<div key={p.manifest.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-5">
						<div className="flex min-w-0 flex-1 items-center gap-2.5 text-sm font-medium">
							<PluginGlyph plugin={p.manifest.id} icon={p.manifest.icon} className="size-4 shrink-0" />
							<span className="truncate">{p.manifest.name}</span>
						</div>
						<Choice label={`Lines from ${p.manifest.name}`} value={Object.hasOwn(popover.plugins, p.manifest.id) ? popover.plugins[p.manifest.id] : "all"}
							options={[...SHOW, { value: "none", label: "Nothing" }]}
							onChange={(level) => change({ plugins: { ...popover.plugins, [p.manifest.id]: level } })} />
					</div>
				))}
				{!lined.length && <div className="px-5 py-4 text-sm text-muted-foreground">No installed tool has lines yet.</div>}
			</SettingsGroup>
			{!remoteClient && (
				<SettingsGroup title="Menu bar">
					<SettingsRow title="Open the first line" description="When the popover opens, its most pressing line is already open.">
						<Switch checked={popover.openFirst} onCheckedChange={(openFirst) => change({ openFirst })} aria-label="Open the first line" />
					</SettingsRow>
					<SettingsRow title="Number on the menu bar icon">
						<Choice label="Number on the menu bar icon" value={popover.count} onChange={(count) => change({ count })}
							options={[{ value: "waiting", label: "Waiting on you" }, { value: "needs", label: "Waiting or late" }, { value: "off", label: "None" }]} />
					</SettingsRow>
				</SettingsGroup>
			)}
		</>
	);
}
