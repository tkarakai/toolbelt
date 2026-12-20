// A plugin's services in Settings → Plugins (capability `services`; docs/plugins.md, "Services"), in
// two directions the person reads as such: what it gets from other plugins (for each service it uses,
// which installed plugin it may use it from, and whether it can now) and what it shares with them
// (for each service it provides, the installed plugins that use it, each allowed or not by a switch).
// Both sides set the same permission. Stopping a use, or moving it to another provider, asks whether
// the provider it leaves should also delete what it keeps for that plugin.
import { useState } from "react";
import { ArrowDownLeft, ArrowRightLeft, ArrowUpRight, Ban, CircleCheck, CircleDashed, Unplug, type LucideIcon } from "lucide-react";
import { apiServes, type ServiceGrant, type ServiceState } from "../../shared/services";
import type { ManagedPlugin } from "../plugin-manager-model";
import { AboutSection } from "./about-section";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Label } from "./ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Switch } from "./ui/switch";
import { cn } from "../lib/utils";

const NONE = "\u0000none";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const named = (plugins: ManagedPlugin[], id: string) => plugins.find((p) => p.id === id)?.manifest.name ?? id;

/** What the person reads about a service: its provider's title when one is installed, else its id as words ("tasks" → "Tasks"). */
export function titleOf(plugins: ManagedPlugin[], service: string) {
  for (const p of plugins) {
    const offered = p.manifest.services?.provides?.find((s) => s.id === service);
    if (offered) return offered.title;
  }
  const words = service.replace(/[-_.]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : service;
}

/** A service's id and API version: for plugin authors, so it stays small and after what the person reads. */
const Technical = ({ id, api }: { id: string; api: string }) => <p className="font-mono text-[11px] text-muted-foreground">{id} {api}</p>;

/** Names a direction: what the plugin gets from other plugins, or shares with them. */
function Direction({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <h4 className="flex items-center gap-1.5 text-sm font-semibold">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {children}
    </h4>
  );
}

function StateLine({ status }: { status?: ServiceState }) {
  if (!status) return null;
  const [Icon, tone, text] =
    status.state === "available"
      ? [CircleCheck, "text-emerald-700 dark:text-emerald-400", `Uses ${status.provider.name} ${status.provider.version}`]
      : status.state === "unauthorized"
        ? [CircleDashed, "text-muted-foreground", "Not allowed yet"]
        : [Ban, "text-amber-700 dark:text-amber-400", status.reason];
  return (
    <p className={cn("flex min-w-0 items-start gap-1.5 text-xs", tone)}>
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{text}</span>
    </p>
  );
}

/** A use the person is stopping (`to` null) or moving from provider `from` to `to`, waiting for their word. */
type Change = { consumer: ManagedPlugin; service: string; from: string; to: string | null };

export function PluginServices({
  plugin,
  plugins,
  grants,
  busy,
  allow,
}: {
  plugin: ManagedPlugin;
  /** Every installed plugin (not removed). */
  plugins: ManagedPlugin[];
  grants: ServiceGrant[];
  busy: boolean;
  /** Lets `consumer` use `service` from `provider`, or (null) stops it. */
  allow?: (consumer: string, service: string, provider: string | null, deleteData: boolean) => Promise<void>;
}) {
  // The last change stays while the dialog fades out, so its text doesn't empty first.
  const [change, setChange] = useState<Change>();
  const [asking, setAsking] = useState(false);
  const [deleteData, setDeleteData] = useState(false);
  const uses = plugin.manifest.services?.uses ?? [];
  const provides = plugin.manifest.services?.provides ?? [];
  if (!uses.length && !provides.length) return null;
  const grantOf = (consumer: ManagedPlugin, service: string) =>
    grants.find((g) => g.service === service && g.consumer.id === consumer.id && same(g.consumer.repo, consumer.repo));
  const ask = (c: Change) => {
    setDeleteData(false);
    setChange(c);
    setAsking(true);
  };
  return (
    <AboutSection title="Services">
      {uses.length > 0 && (
        <div className="space-y-2">
        <Direction icon={ArrowDownLeft}>Gets from other plugins</Direction>
        <ul aria-label="Gets from other plugins" className="space-y-3 pl-5.5">
          {uses.map((use) => {
            const own = provides.some((p) => p.id === use.id);
            const grant = grantOf(plugin, use.id);
            const allowed = grant ? plugins.find((p) => p.id === grant.provider.id && same(p.repo, grant.provider.repo)) : undefined;
            const offering = plugins.filter((p) => p.id !== plugin.id && apiServes(p.manifest.services?.provides?.find((s) => s.id === use.id)?.api ?? "", use.api));
            const title = titleOf(plugins, use.id);
            return (
              <li key={use.id} className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
                <div className="min-w-[min(14rem,100%)] flex-1 space-y-1">
                  <p className="text-sm font-medium">{title}</p>
                  <p className="text-sm text-muted-foreground">{use.purpose}</p>
                  <StateLine status={plugin.serviceStates?.[use.id]} />
                  <Technical id={use.id} api={use.api} />
                </div>
                {own ? (
                  <p className="text-sm text-muted-foreground">Provided by itself</p>
                ) : (
                  <Select
                    value={allowed ? allowed.id : NONE}
                    disabled={busy || !allow || (!offering.length && !allowed)}
                    onValueChange={(value) => {
                      const to = value === NONE ? null : value;
                      // A use the person allowed is stopped or moved only once they've said what the provider it leaves should keep.
                      if (grant) {
                        if (to !== grant.provider.id) ask({ consumer: plugin, service: use.id, from: grant.provider.id, to });
                      } else if (to) void allow?.(plugin.id, use.id, to, false);
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={`Where ${plugin.manifest.name} gets ${title}`} className="w-fit max-w-full min-w-[10rem]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="end">
                      <SelectItem value={NONE}>{offering.length || allowed ? "Not allowed" : "No plugin provides it"}</SelectItem>
                      {offering.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.manifest.name}
                        </SelectItem>
                      ))}
                      {allowed && !offering.includes(allowed) && <SelectItem value={allowed.id}>{allowed.manifest.name}</SelectItem>}
                    </SelectContent>
                  </Select>
                )}
              </li>
            );
          })}
        </ul>
        </div>
      )}
      {provides.length > 0 && (
        <div className={cn("space-y-2", uses.length > 0 && "border-t pt-3")}>
          <Direction icon={ArrowUpRight}>Shares with other plugins</Direction>
          <ul aria-label="Shares with other plugins" className="space-y-3 pl-5.5">
            {provides.map((offered) => {
              // Every installed plugin that uses it at an API it serves, and any other plugin allowed to (no longer installed, say).
              const wanting = plugins.filter((p) => p.id !== plugin.id && p.manifest.services?.uses?.some((u) => u.id === offered.id && apiServes(offered.api, u.api)));
              const granted = grants.filter((g) => g.service === offered.id && g.provider.id === plugin.id && same(g.provider.repo, plugin.repo));
              const gone = granted.filter((g) => !wanting.some((p) => p.id === g.consumer.id && same(p.repo, g.consumer.repo)));
              return (
                <li key={offered.id} className="min-w-0 space-y-1.5">
                  <p className="text-sm font-medium">{offered.title}</p>
                  {offered.description && <p className="text-sm text-muted-foreground">{offered.description}</p>}
                  {wanting.length || gone.length ? (
                    <ul aria-label={`Plugins that use ${offered.title}`} className="space-y-1.5">
                      {wanting.map((consumer) => {
                        const grant = grantOf(consumer, offered.id);
                        const mine = !!grant && grant.provider.id === plugin.id && same(grant.provider.repo, plugin.repo);
                        const purpose = consumer.manifest.services?.uses?.find((u) => u.id === offered.id)?.purpose;
                        return (
                          <li key={`${consumer.id}:${consumer.repo}`} className="flex min-w-0 items-start justify-between gap-3 rounded-md border px-3 py-2">
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-medium">{consumer.manifest.name}</p>
                              {purpose && <p className="text-xs text-muted-foreground">{purpose}</p>}
                              {grant && !mine && <p className="text-xs text-muted-foreground">Gets it from {named(plugins, grant.provider.id)} now.</p>}
                            </div>
                            <Switch
                              className="mt-0.5"
                              checked={mine}
                              disabled={busy || !allow}
                              aria-label={`Let ${consumer.manifest.name} use ${offered.title}`}
                              onCheckedChange={(on) => {
                                // Stopping, or moving it here from another provider, asks what the provider it leaves keeps.
                                if (!on) ask({ consumer, service: offered.id, from: plugin.id, to: null });
                                else if (grant) ask({ consumer, service: offered.id, from: grant.provider.id, to: plugin.id });
                                else void allow?.(consumer.id, offered.id, plugin.id, false);
                              }}
                            />
                          </li>
                        );
                      })}
                      {gone.map((g) => (
                        <li key={`${g.consumer.id}:${g.consumer.repo}`} className="flex min-w-0 items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                          <span className="min-w-0 truncate">{g.consumer.id}</span>
                          <span className="text-xs text-muted-foreground">Allowed · not installed</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">No installed plugin uses it yet. Plugins that do appear here, to allow.</p>
                  )}
                  <Technical id={offered.id} api={offered.api} />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <ChangeDialog open={asking} change={change} plugins={plugins} busy={busy} allow={allow} deleteData={deleteData} setDeleteData={setDeleteData} close={() => setAsking(false)} />
    </AboutSection>
  );
}

/** Confirms stopping a use or moving it to another provider, and whether the provider it leaves deletes what it keeps. */
function ChangeDialog({
  open,
  change,
  plugins,
  busy,
  allow,
  deleteData,
  setDeleteData,
  close,
}: {
  open: boolean;
  change?: Change;
  plugins: ManagedPlugin[];
  busy: boolean;
  allow?: (consumer: string, service: string, provider: string | null, deleteData: boolean) => Promise<void>;
  deleteData: boolean;
  setDeleteData: (value: boolean) => void;
  close: () => void;
}) {
  const consumer = change?.consumer.manifest.name ?? "";
  const from = change ? named(plugins, change.from) : "";
  const to = change?.to ? named(plugins, change.to) : null;
  const title = change ? titleOf(plugins, change.service) : "";
  return (
    <Dialog open={open && !!change} onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle icon={to ? <ArrowRightLeft className="size-5" /> : <Unplug className="size-5" />}>
            {to ? `Use ${title} from ${to}?` : `Stop ${consumer} using ${title}?`}
          </DialogTitle>
          <DialogDescription>
            {to ? `${consumer} calls ${to} instead of ${from} from now on. You can switch back later.` : `${consumer} can’t call ${from} from now on. You can allow it again later.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-2">
          <Checkbox id="service-delete-data" checked={deleteData} onCheckedChange={(v) => setDeleteData(v === true)} className="mt-0.5" />
          <Label htmlFor="service-delete-data" className="text-sm font-normal leading-5">
            Also ask {from} to delete what it keeps for {consumer}
          </Label>
        </div>
        <DialogFooter>
          <Button variant="outline" autoFocus disabled={busy} onClick={close}>
            Keep using {from}
          </Button>
          <Button
            variant={to && !deleteData ? "default" : "destructive"}
            disabled={busy || !allow}
            onClick={() => void allow?.(change!.consumer.id, change!.service, change!.to, deleteData).then(close, close)}
          >
            {to ? (deleteData ? "Switch and delete" : "Switch") : deleteData ? "Stop and delete" : "Stop"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What a plugin under review provides and uses, for the install dialog: information only. */
export function ReviewServices({ services }: { services?: ManagedPlugin["manifest"]["services"] }) {
  const uses = services?.uses ?? [];
  const provides = services?.provides ?? [];
  if (!uses.length && !provides.length) return null;
  return (
    <section aria-label="Services" className="min-w-0 space-y-2 border-t pt-4 text-sm">
      <h4 className="font-semibold">Services</h4>
      {provides.map((s) => (
        <p key={`p:${s.id}`} className="min-w-0 break-words">
          <span className="text-muted-foreground">Shares with other plugins:</span> {s.title} <span className="font-mono text-xs text-muted-foreground">{s.id} {s.api}</span>
          {s.description && <span className="block text-muted-foreground">{s.description}</span>}
        </p>
      ))}
      {uses.map((s) => (
        <p key={`u:${s.id}`} className="min-w-0 break-words">
          <span className="text-muted-foreground">Gets from other plugins:</span> {titleOf([], s.id)} <span className="font-mono text-xs text-muted-foreground">{s.id} {s.api}</span>
          <span className="block text-muted-foreground">{s.purpose}</span>
        </p>
      ))}
      {uses.length > 0 && <p className="text-xs text-muted-foreground">It can use another plugin’s service only once you allow it in Settings → Plugins.</p>}
    </section>
  );
}
