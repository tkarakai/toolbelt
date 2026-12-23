import { GitHubButton } from "./components/github-button";
import { ReleaseNotes } from "./components/release-notes";
import { GitHubError, type GitHubFailure } from "../shared/github";
import { UpdateRecovery, useRecoveryClock } from "./components/update-recovery";
import { Download as DialogDownload, Trash2 as DialogTrash, History as DialogHistory } from "lucide-react";
import { ManualUpdate } from "./components/manual-update";
import { RepositoryLink } from "./components/repository-link";
import { PluginInspectionDetails } from "./components/plugin-inspection";
import { PluginServices, ReviewServices } from "./components/plugin-services";
import { toast } from "sonner";
import { Activity, CircleArrowUp, TriangleAlert, CircleCheck, CircleX, Check, ChevronRight, Search, Plus, History as HistoryIcon } from "lucide-react";
import { AboutSection, When } from "./components/about-section";
import { DiagnosticDisclosure } from "./components/diagnostic-disclosure";
import { ENTERING, enterStyle } from "./renderer/row-motion";
import { elapsedTime, moment } from "./lib/time";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "./components/ui/select";
import { ResizableDialogContent } from "./components/ui/resizable-dialog-content";
import { MoreHorizontal, Power, RotateCw, Trash2, Download, Loader2, GitBranch, Eraser } from "lucide-react";
import { PluginColorPicker, PluginTile } from "./lib/plugin-icon";
import { cn } from "./lib/utils";
import { pillClass } from "./renderer/colors";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "./components/ui/dropdown-menu";
import { useEffect, useRef, useState } from "react";
import { rpc } from "./lib/store";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";
import { Checkbox } from "./components/ui/checkbox";
import { LocalSourceControl, ResetDataDialog } from "./Development";
import { useDevelopment } from "./lib/store";
import { settingsScreens } from "../shared/protocol";
import { hostRangeText, reachesMinimum } from "../shared/plugin-inspection";
import { useUpdateAvailable } from "./Updates";
import { pluginSettingsSection } from "./lib/plugin-settings";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./components/ui/dialog";
import {
  updateCheckFailed,
  canInstall,
  canRecover,
  getPluginManagerAdapter,
  isActivePhase,
  type Candidate,
  type ManagedPlugin,
  type ManagerState,
  type PluginManagerAdapter,
  type RecoveryChoice,
  pluginCheckResult,
  matchesFilter,
  matchesSearch,
  needsUpdate,
  activitySummary,
  type PluginFilter,
} from "./plugin-manager-model";
export type { PluginManagerAdapter } from "./plugin-manager-model";
const date = (at?: number) =>
  at ? moment(at) : "Not yet checked";
/** Compatibility fallback uses only endpoints present in shared/rpc.ts. */
const legacy: PluginManagerAdapter = {
  async restart(id) { await rpc.request.restartPlugin({plugin: id}); },
  async checkUpdates() {
    const response = await rpc.request.pluginManager({operation: "checkUpdates"});
    if (response.error) throw new Error(response.error);
  },
  async checkUpdate(id) {
    const response = await rpc.request.pluginManager({operation: "checkUpdate", id});
    if (response.error) throw new Error(response.error);
  },
  async read() {
    const r = await rpc.request.pluginManager({ operation: "list" });
    if (r.error) throw Error(r.error);
    return (r.state as ManagerState | undefined) ?? { plugins: r.installed ?? [] };
  },
  async resolve(input) {
    const r = await rpc.request.pluginManager({
      operation: "resolve",
      ...input,
    });
    if (r.failure) throw new GitHubError(r.failure);
    if (r.error) throw Error(r.error);
    if (!r.candidate) throw Error("No release was returned.");
    return r.candidate;
  },
  async install(token) {
    const r = await rpc.request.pluginManager({ operation: "install", token });
    if (r.error) throw Error(r.error);
  },
  async enable(id, enabled) {
    const r = await rpc.request.pluginManager({
      operation: "enable",
      id,
      enabled,
    });
    if (r.error) throw Error(r.error);
  },
  async remove(id, deleteData) {
    const r = await rpc.request.pluginManager({
      operation: "remove",
      id,
      deleteData,
    });
    if (r.error) throw Error(r.error);
  },
};
const FILTERS: { id: PluginFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "updates", label: "Updates" },
  { id: "issues", label: "Issues" },
  { id: "disabled", label: "Disabled" },
  { id: "local", label: "Local" },
];
/** While another action runs, these buttons stay focusable (so a keyboard user's place isn't lost)
 *  but look disabled; their actions go through `run`, which ignores them until it's free. */
const BUSY = "aria-disabled:cursor-default aria-disabled:opacity-50";
/** The way to an update that needs a newer ToolBelt: ToolBelt's own update, on About. */
function ToolBeltFirst({ range, onLeave }: { range: string; onLeave?: () => void }) {
  const app = useUpdateAvailable();
  const ready = !!app && reachesMinimum(app.version, range);
  return <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <p className="min-w-[min(14rem,100%)] flex-1 text-sm text-muted-foreground">{ready ? `ToolBelt ${app.version} is available. Update ToolBelt first; this update is then ready to install here.` : "Once ToolBelt is updated to that version, this update is ready to install here."}</p>
    <Button variant={ready ? "default" : "outline"} size="sm" onClick={() => { onLeave?.(); location.hash = "#/toolbelt/updates"; }}>{ready ? "Update ToolBelt…" : "Check ToolBelt updates"}</Button>
  </div>;
}
const FAILURE_LOG = /· (?:failed|quarantined|Update check failed|Runtime failure)\b/i;
/** The Installed tab of Settings → Plugins: the plugin list, its checks and the Add plugin dialog. */
export function PluginManager({
  adapter = getPluginManagerAdapter() ?? legacy,
  focus,
}: {
  adapter?: PluginManagerAdapter;
  /** A plugin to show: its row is expanded and scrolled into view once the list loads. */
  focus?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [state, setState] = useState<ManagerState>({ plugins: [] });
  const [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const notifiedCheck = useRef<string | undefined>(undefined);
  const initializedCheck = useRef(false);
  useEffect(() => {
    if (!loaded) return;
    const key = state.schedule?.error ? `${state.schedule.lastChecked}:${state.schedule.error}` : undefined;
    if (initializedCheck.current && key && key !== notifiedCheck.current) {
      toast.error("Couldn’t check some plugin updates.", {description: "You can check releases in your browser from each plugin’s card."});
    }
    initializedCheck.current = true;
    notifiedCheck.current = key;
  }, [loaded, state.schedule?.error, state.schedule?.lastChecked]);
  const [repo, setRepo] = useState(""),
    [release, setRelease] = useState(""),
    [prerelease, setPrerelease] = useState(false);
  const [lookupFailure, setLookupFailure] = useState<GitHubFailure>();
  const now = useRecoveryClock();
  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingIds, setCheckingIds] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PluginFilter>("all");
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // ↑/↓ (Home/End) move between plugins, → expands and ← collapses, as in a tree.
  const toggles = () => [...(root.current?.querySelectorAll<HTMLButtonElement>("[data-plugin-toggle]") ?? [])];
  const rowKeys = (e: React.KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const all = toggles(), at = all.indexOf(e.currentTarget);
    const go = (i: number) => { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i))]?.focus(); };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") { if (at === 0) { e.preventDefault(); search.current?.focus(); } else go(at - 1); }
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "ArrowRight" && !expanded.has(id)) { e.preventDefault(); toggle(id); }
    else if (e.key === "ArrowLeft" && expanded.has(id)) { e.preventDefault(); toggle(id); }
  };
  // "/" jumps to the search field, as in the plugin screens' lists.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !search.current) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']") || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      search.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [restartingId, setRestartingId] = useState<string>();
  const [candidate, setCandidate] = useState<Candidate>();
  const development = useDevelopment();
  const [resetPlugin, setResetPlugin] = useState<ManagedPlugin>();
  const [remove, setRemove] = useState<ManagedPlugin>(),
    [deleteData, setDeleteData] = useState(false);
  const [recovery, setRecovery] = useState<{
    plugin: ManagedPlugin;
    choice: RecoveryChoice;
  }>();
  const [ack, setAck] = useState(false);
  const mounted = useRef(true),
    locked = useRef(false),
    revision = useRef(0);
  useEffect(() => {
    mounted.current = true;
    let stopped = false,
      reading = false;
    const refresh = async () => {
      if (reading) return;
      reading = true;
      const before = revision.current;
      try {
        const s = await adapter.read();
        if (!stopped && before === revision.current) {
          setState(s);
          setLoaded(true);
        }
      } catch (e) {
        if (!stopped) setError(String(e));
      } finally {
        reading = false;
      }
    };
    const unsubscribe = adapter.subscribe?.((s) => {
      revision.current++;
      setState(s);
      setLoaded(true);
    });
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      stopped = true;
      mounted.current = false;
      clearInterval(timer);
      unsubscribe?.();
    };
  }, [adapter]);
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    // Where the keyboard was: put it back if the action's re-render dropped it.
    const before = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setBusy(true);
    setError("");
    setLookupFailure(undefined);
    try {
      await action();
      const s = await adapter.read();
      if (mounted.current) {
        revision.current++;
        setState(s);
        setLoaded(true);
      }
    } catch (e) {
      if (mounted.current) {
        if (e instanceof GitHubError) setLookupFailure(e.failure);
        else toast.error(String(e));
      }
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (!before?.isConnected || document.querySelector('[role="dialog"]')) return;
        if (!now || now === document.body || !root.current?.contains(now)) before.focus({ preventScroll: true });
      });
    }
  }
  const dismissCandidate = () => {
    if (candidate && adapter.discard)
      void adapter
        .discard(candidate.token)
        .catch((error) => toast.error(String(error)));
    setCandidate(undefined);
  };
  const review = (source: string, tag?: string, pre = prerelease) => {
    if (locked.current) return;
    dismissCandidate();
    void run(async () => {
      const c = await adapter.resolve({
        repo: source.trim(),
        release: tag?.trim() || undefined,
        prerelease: pre,
      });
      if (mounted.current) setCandidate(c);
    });
  };
  const checkFailures = [state.schedule?.failure, adding ? undefined : lookupFailure, ...state.plugins.map(p => p.updateFailure)].filter((failure): failure is GitHubFailure => !!failure);
  const replacing = candidate && state.plugins.find(plugin => !plugin.removed && plugin.id === candidate.id);
  const updating = !!replacing;
  const retryAt = state.schedule?.retryAt ?? 0;
  const live = state.plugins.filter(p => !p.removed);
  const counts = Object.fromEntries(FILTERS.map(f => [f.id, live.filter(p => matchesFilter(p, f.id)).length])) as Record<PluginFilter, number>;
  const shown = live.filter(p => matchesFilter(p, filter) && matchesSearch(p, query));
  // Rows that appear after the first paint (an install) fade in; the first paint doesn't animate.
  const known = useRef<Set<string> | undefined>(undefined);
  const fresh = loaded && known.current ? new Set(live.filter(p => !known.current!.has(p.id)).map(p => p.id)) : new Set<string>();
  useEffect(() => { if (loaded) known.current = new Set([...(known.current ?? []), ...live.map(p => p.id)]); });
  const focused = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focus || focused.current === focus || !live.some(p => p.id === focus)) return;
    focused.current = focus;
    setQuery(""); setFilter("all");
    setExpanded(open => new Set(open).add(focus));
    requestAnimationFrame(() => document.querySelector(`[aria-controls="plugin-details-${CSS.escape(focus)}"]`)?.closest("article")
      ?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  });
  const toggle = (id: string) => setExpanded(open => { const next = new Set(open); if (!next.delete(id)) next.add(id); return next; });
  const checkOne = (p: ManagedPlugin) => void run(async () => {
    setCheckingIds(ids => new Set(ids).add(p.id));
    try {
      await adapter.checkUpdate!(p.id);
      const after = (await adapter.read()).plugins.find(q => q.id === p.id);
      const result = pluginCheckResult(after ? [after] : []);
      if (result.kind === "current") toast.success(result.title);
      else if (result.kind === "updates" || result.kind === "blocked") toast.info(result.title, {description: result.description});
      else if (result.kind === "failed") toast.error(result.title, {description: "You can check its releases in your browser from its details."});
    } finally { if (mounted.current) setCheckingIds(ids => { const next = new Set(ids); next.delete(p.id); return next; }); }
  });
  const checkAll = () => void run(async () => {
    setCheckingAll(true);
    try {
      await adapter.checkUpdates!();
      const result = pluginCheckResult((await adapter.read()).plugins);
      if (result.kind === "current") toast.success(result.title, {description: result.description});
      else if (result.kind === "updates" || result.kind === "blocked") toast.info(result.title, {description: result.description});
      else if (result.kind === "failed") toast.error(result.title, {description: result.description});
      else toast(result.title);
    } catch { toast.error("Couldn’t check plugin updates.", {description: "You can check each plugin’s releases in your browser from its details."}); } finally { if (mounted.current) setCheckingAll(false); }
  });
  const renderPlugin = (p: ManagedPlugin, index: number) => {
    const outdated = needsUpdate(p);
    const open = expanded.has(p.id);
    const prevOpen = index > 0 && expanded.has(shown[index - 1]!.id);
    const nextOpen = index < shown.length - 1 && expanded.has(shown[index + 1]!.id);
    // An expanded plugin is its own block, set apart from the rows around it.
    const starts = index === 0 || open || prevOpen, ends = index === shown.length - 1 || open || nextOpen;
    const active = isActivePhase(p.phase);
    const checking = checkingAll && !p.local || checkingIds.has(p.id);
    const failedCheck = !!p.updateFailure;
    const status = active ? { icon: <Loader2 className="size-3.5 animate-spin"/>, text: (p.phase ?? "").replace(/^./, c => c.toUpperCase()) + "…", tone: "text-muted-foreground" }
      : checking ? { icon: <Loader2 className="size-3.5 animate-spin"/>, text: "Checking…", tone: "text-muted-foreground" }
      : p.local ? { icon: null, text: "Local archive", tone: "text-muted-foreground" }
      : failedCheck ? { icon: <TriangleAlert className="size-3.5"/>, text: "Couldn’t check", tone: "text-amber-700 dark:text-amber-400" }
      : p.availableVersion && p.availableBlocked ? { icon: <CircleArrowUp className="size-3.5"/>, text: p.availableBlocked, tone: "text-muted-foreground" }
      : p.availableVersion ? { icon: <Download className="size-3.5"/>, text: `${p.availableVersion} available`, tone: "text-sky-700 dark:text-sky-400" }
      : p.updateCheckedAt ? { icon: null, text: "Up to date", tone: "text-muted-foreground" }
      : { icon: null, text: "Not checked yet", tone: "text-muted-foreground" };
    const pill = !p.enabled ? ["Disabled", "muted"] as const : outdated ? ["Needs update", "warning"] as const : p.phase === "ready" ? ["Running", "success"] as const : p.phase === "failed" || p.phase === "quarantined" ? [p.phase === "failed" ? "Failed" : "Quarantined", "danger"] as const : [(p.phase ?? "Installed").replace(/^./, c => c.toUpperCase()), "warning"] as const;
    const statePill = (size: "sm" | "md") => <span role={size === "md" ? "status" : undefined} className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full", size === "sm" ? "px-1.5 py-px text-[11px]" : "px-2 py-0.5 text-xs", pillClass(pill[1]))}><span className="size-1.5 rounded-full bg-current" aria-hidden="true"/>{pill[0]}</span>;
    const updateStatus = checking ? { icon: <Loader2 className="size-4 animate-spin text-muted-foreground"/>, text: "Checking for updates…", tone: "" }
      : failedCheck ? { icon: <TriangleAlert className="size-4"/>, text: "Couldn’t check for updates", tone: "text-amber-700 dark:text-amber-400" }
      : p.availableVersion && p.availableBlocked ? { icon: <CircleArrowUp className="size-4 text-muted-foreground"/>, text: `Version ${p.availableVersion} ${p.availableBlocked.replace(/^N/, "n")}`, tone: "" }
      : p.availableVersion ? { icon: <Download className="size-4"/>, text: `Version ${p.availableVersion} is available`, tone: "text-sky-700 dark:text-sky-400" }
      : p.updateCheckedAt ? { icon: <Check className="size-4 text-emerald-600 dark:text-emerald-400"/>, text: `${p.manifest.name} is up to date`, tone: "" }
      : { icon: <RotateCw className="size-4 text-muted-foreground"/>, text: "Not checked yet", tone: "" };
    const lastLog = p.logs?.at(-1);
    const versionText = <span className="font-mono">{p.version}{p.availableVersion && !checking && <><span className="mx-1 text-muted-foreground" aria-label="updates to">→</span><span className={p.availableBlocked ? "text-muted-foreground" : "text-sky-700 dark:text-sky-400"}>{p.availableVersion}</span></>}</span>;
    return (
      <article key={p.id} aria-label={p.manifest.name} style={fresh.has(p.id) ? enterStyle : undefined}
        className={cn("min-w-0 overflow-hidden border-x border-b bg-card transition-[margin,border-radius] duration-200 ease-out motion-reduce:transition-none", starts && "rounded-t-xl border-t", ends && "rounded-b-xl", starts && index > 0 && "mt-2", (open || ends) && "shadow-sm", fresh.has(p.id) && ENTERING)}>
        <div className={cn("flex min-w-0 items-center gap-1 py-1.5 pl-2 pr-2 transition-colors duration-200 sm:pl-3 hover:bg-accent/50", open && "bg-accent/30")}>
          <button type="button" data-plugin-toggle aria-expanded={open} aria-controls={`plugin-details-${p.id}`} onClick={() => toggle(p.id)} onKeyDown={e => rowKeys(e, p.id)}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-1 pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none", open && "rotate-90")} aria-hidden="true"/>
            <PluginTile plugin={p.id} icon={p.manifest.icon} plain="bg-muted/40" className="size-8 rounded-lg" iconClassName="size-4"/>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2"><span className="min-w-[3rem] truncate text-sm font-medium">{p.manifest.name}</span>{pill[0] !== "Running" && <span className="hidden @lg:contents">{statePill("sm")}</span>}</span>
              <span className="hidden truncate text-xs text-muted-foreground @xl:block">{p.local ? "Local archive" : p.repo}</span>
              {/* In a narrow list the version and status replace the repository line. */}
              <span className="block truncate text-xs text-muted-foreground @xl:hidden">{versionText}{!(p.availableVersion && !p.availableBlocked && !checking && !active && !failedCheck) && <span className={status.tone}> · {status.text}</span>}</span>
            </span>
            <span className="hidden shrink-0 flex-col items-end gap-0.5 text-right @xl:flex">
              <span className="font-mono text-xs">{versionText}</span>
              <span className={cn("inline-flex items-center gap-1 text-xs", status.tone)}>{status.icon}{status.text}{!active && !checking && !p.local && p.updateCheckedAt && <span className="text-muted-foreground"> · {elapsedTime(Math.max(0, now - p.updateCheckedAt))}</span>}</span>
            </span>
          </button>
          {p.availableVersion && !checking && <GitHubButton retryAt={state.schedule?.retryAt} size="sm" variant={p.availableBlocked ? "outline" : "default"} className={`${BUSY} h-7 px-2 text-xs @xl:px-2.5`} aria-label={p.availableBlocked ? `Review ${p.manifest.name} ${p.availableVersion}` : `Update ${p.manifest.name}`} aria-disabled={busy || undefined} disabled={active || retryAt > now} onClick={() => review(p.repo, undefined, p.channel === "prerelease")}>{p.availableBlocked ? "Review" : <><Download/><span className="hidden @xl:inline">Update</span></>}</GitHubButton>}
          {p.local ? <span className="size-8 shrink-0" aria-hidden="true"/> : <GitHubButton retryAt={state.schedule?.retryAt} hint="Check for updates" variant="ghost" size="icon-sm" className={`${BUSY} text-muted-foreground`} aria-label={`Check ${p.manifest.name} for updates`} aria-disabled={busy || undefined} disabled={checking || active || !adapter.checkUpdate || retryAt > now} onClick={() => checkOne(p)}>{checking ? <Loader2 className="animate-spin"/> : <RotateCw/>}</GitHubButton>}
          <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" className={`${BUSY} text-muted-foreground`} aria-label={`Actions for ${p.manifest.name}`} title="Plugin actions" aria-disabled={busy || undefined} disabled={active} onPointerDown={e => { if (busy) e.preventDefault(); }} onKeyDown={e => { if (busy && ["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) e.preventDefault(); }}><MoreHorizontal/></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onSelect={() => void run(() => adapter.enable(p.id, !p.enabled))}><Power/>{p.enabled ? "Disable" : "Enable"}</DropdownMenuItem>
              {development?.sources.some(s => s.id === p.id) && <DropdownMenuItem onSelect={() => setResetPlugin(p)}><Eraser/>Reset data…</DropdownMenuItem>}
              <DropdownMenuSeparator/>
              <DropdownMenuItem variant="destructive" onSelect={() => {setDeleteData(false); setRemove(p);}}><Trash2/>Remove plugin…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {p.operation?.total && <progress className="block h-1 w-full" aria-label={`${p.manifest.name} download progress`} value={p.operation.received ?? 0} max={p.operation.total}/>}
        <div className={cn("grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
          <div id={`plugin-details-${p.id}`} inert={!open} className="min-h-0 overflow-hidden">
            <div className="divide-y border-t">
              <AboutSection title="Color">
                <p className="text-sm text-muted-foreground">Its icon takes this color everywhere it shows, so it’s easy to pick out in the popover and the sidebar.</p>
                <PluginColorPicker plugin={p.id} icon={p.manifest.icon} name={p.manifest.name}/>
              </AboutSection>
              <AboutSection title="Installed">
                <dl className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-6 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Status</dt>
                  <dd className="flex flex-wrap items-center gap-2">{statePill("md")}
                    <Button variant="ghost" size="sm" className={`${BUSY} h-6 px-2 text-xs`} aria-label={`Reload ${p.manifest.name}`} title="Reload plugin" aria-disabled={busy || undefined} disabled={!p.enabled || outdated || !adapter.restart || active} onClick={() => void run(async () => {
                      setRestartingId(p.id);
                      try { await adapter.restart!(p.id); } finally { if (mounted.current) setRestartingId(undefined); }
                    })}>{restartingId === p.id && <Loader2 className="animate-spin"/>}Reload</Button>
                  </dd>
                  {p.enabled && settingsScreens(p.manifest).length > 0 && <><dt className="text-muted-foreground">Settings</dt>
                  <dd><Button variant="link" size="sm" className="h-auto p-0 text-sm" onClick={() => { location.hash = `#/toolbelt/${pluginSettingsSection(p.id)}`; }}>Open {p.manifest.name} settings</Button></dd></>}
                  <dt className="text-muted-foreground">Version</dt>
                  <dd className="min-w-0 break-words"><span className="font-mono">{p.version}</span>{p.commit && <span className="font-mono text-muted-foreground"> ({p.commit.slice(0, 7)})</span>}</dd>
                  <dt className="text-muted-foreground">{p.local ? "Source archive" : "Repository"}</dt>
                  <dd className="min-w-0">{p.local ? <LocalSourceControl id={p.id}/> : <RepositoryLink repo={p.repo} className="mt-0 text-sm leading-5"/>}</dd>
                  {!p.local && <><dt className="text-muted-foreground">Channel</dt>
                  <dd className="flex min-w-0 flex-wrap items-center gap-2"><span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs", pillClass(p.installedChannel === "prerelease" ? "warning" : "muted"))}>{p.installedChannel === "prerelease" ? "Prerelease" : p.installedChannel === "stable" ? "Stable" : "Unknown channel"}</span>{p.requestedRelease && <span className="break-all font-mono text-xs text-muted-foreground">{p.requestedRelease}</span>}</dd></>}
                  {p.publishedAt && <><dt className="text-muted-foreground">Released</dt><dd><When at={p.publishedAt} now={now} dateOnly/></dd></>}
                </dl>
              </AboutSection>
              <AboutSection title="Updates">
                {p.local ? <p className="text-sm text-muted-foreground">Local archives aren’t checked for updates. Replace the archive above to try a newer build.</p> : <>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-[min(14rem,100%)] flex-1">
                    <p className={cn("flex items-center gap-2 text-sm font-medium", updateStatus.tone)}>{updateStatus.icon}{updateStatus.text}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{p.updateCheckedAt ? <>Last checked <When at={p.updateCheckedAt} now={now}/></> : "ToolBelt checks GitHub for new releases every 6 hours."}</p>
                  </div>
                  <GitHubButton retryAt={state.schedule?.retryAt} variant="outline" size="sm" className={BUSY} aria-disabled={busy || undefined} disabled={checking || active || !adapter.checkUpdate || retryAt > now} onClick={() => checkOne(p)}>{checking ? <Loader2 className="animate-spin"/> : <RotateCw/>}{checking ? "Checking…" : "Check for updates"}</GitHubButton>
                </div>
                {p.availableVersion && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-500/20 bg-sky-500/5 p-3">
                  <div className="min-w-[min(12rem,100%)] flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{updateCheckFailed(p) ? "Previously found update" : p.manifest.name} <span className="font-mono">{p.availableVersion}</span>{p.availableCommit && <span className="font-mono font-normal text-muted-foreground">({p.availableCommit.slice(0, 7)})</span>}<span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-normal", pillClass(p.availableChannel === "prerelease" ? "warning" : p.availableChannel === "stable" ? "info" : "muted"))}>{p.availableChannel === "prerelease" ? "Prerelease" : p.availableChannel === "stable" ? "Stable" : "Channel not recorded"}</span></div>
                    {p.availablePublishedAt && <p className="text-xs text-muted-foreground">Released <When at={p.availablePublishedAt} now={now} dateOnly/></p>}
                  </div>
                  <GitHubButton retryAt={state.schedule?.retryAt} size="sm" className={BUSY} aria-disabled={busy || undefined} disabled={active || retryAt > now} onClick={() => review(p.repo, undefined, p.channel === "prerelease")}>{p.availableBlocked ? "Review" : <><Download/>Review and Update</>}</GitHubButton>
                  {p.availableToolBelt && <div className="w-full border-t border-sky-500/20 pt-3"><ToolBeltFirst range={p.availableToolBelt}/></div>}
                </div>}
                {outdated && <p className="text-sm text-muted-foreground">This version was made for an earlier ToolBelt, so ToolBelt doesn’t start it. Update it to use it; its data is kept.</p>}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label htmlFor={`channel-${p.id}`} className="text-sm text-muted-foreground">Update channel</label>
                  <Select value={p.channel} disabled={busy || !adapter.setChannel || active} onValueChange={channel => void run(() => adapter.setChannel!(p.id, channel as "stable" | "prerelease"))}>
                    <SelectTrigger id={`channel-${p.id}`} aria-label={`Update channel for ${p.manifest.name}`} size="sm" className="min-w-0 w-fit justify-start border-transparent px-2 text-sm shadow-none hover:bg-accent data-[state=open]:bg-accent dark:bg-transparent dark:data-[state=open]:bg-accent"><GitBranch className="size-3.5 text-muted-foreground"/><SelectValue/></SelectTrigger>
                    <SelectContent position="popper" align="start" className="p-1"><SelectItem value="stable">Stable</SelectItem><SelectItem value="prerelease">Prerelease</SelectItem></SelectContent>
                  </Select>
                  <span className="text-xs text-muted-foreground">{p.channel === "prerelease" ? "Checks include stable and prerelease releases." : "Checks look for stable releases."}</span>
                </div>
                <ManualUpdate name={p.manifest.name} version={p.version} commit={p.commit} repo={p.repo} prerelease={p.channel === "prerelease"} busy={busy || active} review={tag => review(p.repo, tag, p.channel === "prerelease")} failure={p.updateFailure} retryAt={state.schedule?.retryAt}/>
                </>}
                {p.operation?.cancellable && adapter.cancel && <div className="flex justify-end"><Button size="sm" variant="outline" onClick={() => void adapter.cancel!(p.operation!.id).catch(e => setError(String(e)))}>Cancel download</Button></div>}
              </AboutSection>
              <PluginServices plugin={p} plugins={live} grants={state.services?.grants ?? []} busy={busy || active} allow={adapter.allowService && ((consumer, service, provider, deleteData) => run(() => adapter.allowService!(consumer, service, provider, deleteData)))}/>
              <AboutSection title="Details" className="space-y-2">
                {p.detail && <p className="text-sm text-muted-foreground">{p.detail}</p>}
                <PluginInspectionDetails plugin={p}/>
                <DiagnosticDisclosure title="Recent activity" icon={lastLog && FAILURE_LOG.test(lastLog) ? <TriangleAlert className="size-4 text-amber-500"/> : <Activity className="size-4"/>} metadata={lastLog ? activitySummary(lastLog, p.id) : "No activity recorded yet"} className="bg-transparent">
                  {p.logs?.length ? <div className="space-y-2">{p.logs.slice(-3).reverse().map((line, i) => <div key={i} className="flex items-start gap-2 text-xs">
                    {FAILURE_LOG.test(line) ? <CircleX className="mt-0.5 size-3.5 shrink-0 text-destructive"/> : <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-green-600"/>}
                    <span className="min-w-0 whitespace-pre-wrap break-words">{line}</span>
                  </div>)}</div> : <p className="text-xs text-muted-foreground">No activity recorded yet.</p>}
                </DiagnosticDisclosure>
                {!!p.recovery?.length && <DiagnosticDisclosure title="Previous versions and recovery" icon={<HistoryIcon className="size-4"/>} metadata={`${p.recovery.length} ${p.recovery.length === 1 ? "version" : "versions"}`} className="bg-transparent">
                  <div className="space-y-2">{p.recovery.map(c => <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>{c.version} · {c.schemaCompatible ? "Supports current data" : c.snapshotAt ? `Restore data from ${date(c.snapshotAt)}` : "Incompatible with current data; no snapshot"}</span>
                    <Button size="sm" variant="outline" disabled={busy || !adapter.recover || !canRecover(c) || active} onClick={() => { setAck(false); setRecovery({ plugin: p, choice: c }); }}>Review recovery…</Button>
                  </div>)}</div>
                </DiagnosticDisclosure>}
              </AboutSection>
            </div>
          </div>
        </div>
      </article>
    );
  };
  return (
    <div ref={root} className="min-w-0 space-y-3">
        <ResetDataDialog plugin={resetPlugin} onClose={() => setResetPlugin(undefined)} />
        <section aria-label="Installed plugins" className="@container min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
            <p className="min-w-[min(16rem,100%)] flex-1 text-sm text-muted-foreground">Each plugin is its own program. ToolBelt starts it and draws its screens. ToolBelt has no control over plugins.</p>
            <div className="flex flex-wrap items-center gap-2">
              {state.schedule?.lastChecked && <span className="hidden text-xs text-muted-foreground @md:inline">Last checked {elapsedTime(Math.max(0, now - state.schedule.lastChecked))}</span>}
              <GitHubButton retryAt={state.schedule?.retryAt} hint={`Last checked: ${date(state.schedule?.lastChecked)}`} variant="outline" size="sm" className={`${BUSY} h-7 text-xs`} aria-disabled={busy || undefined} disabled={!adapter.checkUpdates || !live.length || retryAt > now} onClick={checkAll}>{checkingAll ? <Loader2 className="animate-spin"/> : <RotateCw/>}{checkingAll ? "Checking…" : "Check all"}</GitHubButton>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setAdding(true)}><Plus/>Add plugin</Button>
            </div>
          </div>
          {checkFailures.length > 0 && <UpdateRecovery failure={checkFailures[0]!} failures={checkFailures.slice(1)} history={state.githubHistory}/>}
          {!loaded ? <p role="status" className="px-1 py-4 text-sm text-muted-foreground">Loading plugins…</p>
            : !live.length ? <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground shadow-sm">No plugins installed. Use Add plugin to install one from GitHub.</div>
            : <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-60">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true"/>
                  <Input ref={search} type="search" data-view-control value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
                    // Esc clears the search, then leaves it, so the next Esc closes Settings; ↓ goes to the list.
                    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (query) setQuery(""); else e.currentTarget.closest<HTMLElement>("[data-focus-region]")?.focus({ preventScroll: true }); }
                    else if (e.key === "ArrowDown" && toggles().length) { e.preventDefault(); toggles()[0]!.focus(); }
                  }}
                    placeholder="Search plugins" aria-label="Search plugins" aria-keyshortcuts="/" className="h-8 pl-8 pr-8 text-sm [&::-webkit-search-cancel-button]:hidden"/>
                  {!query && <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border px-1 font-mono text-[10px] text-muted-foreground" aria-hidden="true">/</kbd>}
                </div>
                <div role="group" aria-label="Show plugins" className="flex flex-wrap gap-1">
                  {FILTERS.filter(f => f.id === "all" || f.id === filter || counts[f.id] > 0).map(f => <button key={f.id} type="button" data-view-control aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}
                    className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring", filter === f.id ? "border-transparent bg-selected text-selected-foreground" : "bg-background hover:bg-accent")}>
                    {f.label}<span className="tabular-nums opacity-70">{counts[f.id]}</span>
                  </button>)}
                </div>
              </div>
              {shown.length ? <div className="@container min-w-0">{shown.map(renderPlugin)}</div>
                : <div className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
                    {query ? `No plugins match “${query.trim()}”.` : "No plugins here."}
                    <Button variant="ghost" size="sm" className="ml-1" onClick={() => { setQuery(""); setFilter("all"); }}>{query && filter === "all" ? "Clear search" : "Show all plugins"}</Button>
                  </div>}
            </>}
        </section>
        <Dialog open={adding} onOpenChange={open => { if (!open && !busy) setAdding(false); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle icon={<Plus className="size-5"/>}>Add plugin</DialogTitle>
              <DialogDescription>Public GitHub repositories only. You’ll review the publisher before any plugin code runs.</DialogDescription>
            </DialogHeader>
            <form id="add-plugin" className="space-y-4" onSubmit={(e) => {
              e.preventDefault();
              if (!repo.trim() || (state.schedule?.retryAt ?? lookupFailure?.retryAt ?? 0) > now) return;
              dismissCandidate();
              void run(async () => {
                const c = await adapter.resolve({ repo: repo.trim(), release: release.trim() || undefined, prerelease });
                if (!mounted.current) return;
                setCandidate(c);
                setRepo(""); setRelease(""); setPrerelease(false);
                setAdding(false);
              });
            }}>
              <div className="space-y-2">
                <Label htmlFor="add-plugin-repo">Repository</Label>
                <Input id="add-plugin-repo" autoFocus value={repo} placeholder="owner/repository or GitHub URL" onChange={(e) => setRepo(e.target.value)}/>
              </div>
              <div className="space-y-2">
                <Label htmlFor="add-plugin-release">Release tag <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="add-plugin-release" value={release} placeholder="Latest release" onChange={(e) => setRelease(e.target.value)}/>
              </div>
              <Label className="font-normal">
                <Checkbox checked={prerelease} onCheckedChange={(on) => setPrerelease(on === true)}/>
                Include prereleases for this search
              </Label>
              {lookupFailure && <UpdateRecovery failure={lookupFailure} history={state.githubHistory}/>}
            </form>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setAdding(false)}>Cancel</Button>
              <GitHubButton form="add-plugin" type="submit" retryAt={state.schedule?.retryAt ?? lookupFailure?.retryAt} disabled={busy || !repo.trim() || (state.schedule?.retryAt ?? lookupFailure?.retryAt ?? 0) > now}>{busy && <Loader2 className="animate-spin"/>}Review release</GitHubButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {busy && (
          <p role="status" className="text-sm text-muted-foreground">
            Waiting for ToolBelt…
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="break-words rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}
        {state.operations?.map((op) => (
          <div
            key={op.id}
            role="status"
            className="rounded-lg border p-3 text-sm"
          >
            <p className="capitalize">{op.phase}</p>
            <p>{op.detail}</p>
            {op.cancellable && adapter.cancel && (
              <Button
                variant="outline"
                onClick={() => {
                  void adapter.cancel!(op.id).catch((e) => setError(String(e)));
                }}
              >
                Cancel download
              </Button>
            )}
          </div>
        ))}

        <Dialog
          open={!!candidate}
          onOpenChange={(open) => !open && !busy && dismissCandidate()}
        >
          <ResizableDialogContent key={candidate?.token} className="gap-4">
            <DialogHeader>
              <DialogTitle icon={<DialogDownload className="size-5"/>} className="pr-7">{updating ? "Review update for" : "Review"} {candidate?.name}</DialogTitle>
              <DialogDescription>
                {candidate?.compatibility?.compatible === false ? "See what’s in this version. This ToolBelt can’t install it yet." : "Approve this publisher before any plugin or migration code runs."}
              </DialogDescription>
            </DialogHeader>
            {candidate && (
              <>
                <div className="min-h-0 flex-1 space-y-4 overflow-auto pr-1">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                  <dt>Publisher</dt>
                  <dd className="min-w-0"><RepositoryLink repo={candidate.repo} release={candidate.release} className="mt-0 text-sm leading-5"/></dd>
                  <dt>Plugin ID</dt>
                  <dd className="break-all">{candidate.id}</dd>
                  <dt>Version</dt>
                  <dd>{candidate.version}</dd>
                  <dt>Channel</dt>
                  <dd>{candidate.channel ?? "Not reported"}</dd>
                  {candidate.compatibility?.host && <><dt>Requires</dt>
                  <dd>ToolBelt {hostRangeText(candidate.compatibility.host.requires)}{!candidate.compatibility.host.ok && <span className="font-medium"> · you have {candidate.compatibility.host.version}</span>}</dd></>}
                  <dt>Compatibility</dt>
                  <dd>
                    {candidate.compatibility?.host?.ok === false ? "Not compatible with this ToolBelt" : candidate.compatibility?.summary ??
                      "Compatibility review is not available in this build. Installation is blocked."}
                  </dd>
                  <dt>SHA-256</dt>
                  <dd className="break-all font-mono text-xs">
                    {candidate.hash}
                  </dd>
                </dl>
                <p className="rounded-lg border bg-muted/40 p-3 text-sm">
                  This publisher’s plugin and migrations run with your user
                  privileges, including access to files, processes and the
                  network. Checksums verify bytes; they do not establish
                  publisher trust.
                </p>
                <ReviewServices services={candidate.services}/>
                <section aria-label="Release notes" className="min-w-0 space-y-3 border-t pt-4 [overflow-wrap:anywhere]">
                  <h4 className="text-sm font-semibold">Release notes</h4>
                  <ReleaseNotes notes={candidate.notes} history={candidate.releaseHistory} since={replacing ? replacing.version : undefined} empty="The publisher didn’t include notes for this release."/>
                </section>
                </div>
                {candidate.compatibility?.compatible === false && <div role="note" className="shrink-0 space-y-2 rounded-lg border border-sky-500/20 bg-sky-500/5 p-3">
                  <p id="review-blocked" className="text-sm font-medium">{candidate.name} {candidate.version} {candidate.compatibility.summary.replace(/^N/, "n")}{replacing && !needsUpdate(replacing) ? `. You can keep using ${replacing.version}.` : "."}</p>
                  {candidate.compatibility.host?.ok === false && <ToolBeltFirst range={candidate.compatibility.host.requires} onLeave={dismissCandidate}/>}
                </div>}
                <DialogFooter className="shrink-0 pr-8">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={dismissCandidate}
                  >
                    Cancel
                  </Button>
                  <Button
                    disabled={busy || !canInstall(candidate)}
                    aria-describedby={candidate.compatibility?.compatible === false ? "review-blocked" : undefined}
                    onClick={() =>
                      void run(async () => {
                        await adapter.install(candidate.token);
                        setCandidate(undefined);
                      })
                    }
                  >
                    {updating ? "Update" : "Install"}
                  </Button>
                </DialogFooter>
              </>
            )}
          </ResizableDialogContent>
        </Dialog>
        <Dialog
          open={!!remove}
          onOpenChange={(open) => !open && !busy && setRemove(undefined)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle icon={<DialogTrash className="size-5"/>}>Remove {remove?.manifest.name}?</DialogTitle>
              <DialogDescription>
                Removing uninstalls the plugin. Keep its data to use again
                later.
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm">
              Separately installed commands and shell hooks may remain. Clean
              them up through the plugin while its code is still available.
            </p>
            {remove?.cleanup && adapter.cleanup && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void run(() => adapter.cleanup!(remove.id))}
              >
                Review command and shell hook cleanup…
              </Button>
            )}
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={deleteData}
                onChange={(e) => setDeleteData(e.target.checked)}
              />
              Also permanently delete this plugin’s managed data
            </label>
            {deleteData && (
              <p role="alert" className="text-sm text-destructive">
                Your saved plugin data will be deleted. This cannot be undone.
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                autoFocus
                aria-keyshortcuts="Escape"
                disabled={busy}
                onClick={() => setRemove(undefined)}
              >
                Keep plugin
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await adapter.remove(remove!.id, deleteData);
                    setRemove(undefined);
                  })
                }
              >
                {deleteData ? "Remove and delete data" : "Remove and keep data"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog
          open={!!recovery}
          onOpenChange={(open) => !open && !busy && setRecovery(undefined)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle icon={<DialogHistory className="size-5"/>}>Use version {recovery?.choice.version}?</DialogTitle>
              <DialogDescription>
                {recovery?.choice.schemaCompatible
                  ? "This version supports your current managed data."
                  : `Restore managed data from ${date(recovery?.choice.snapshotAt)}. Changes saved since that snapshot will be lost.`}
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm">
              Recovery covers only data managed by ToolBelt. External files,
              databases, services and machine changes require the plugin’s own
              recovery steps.
            </p>
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />
              I understand the recovery limits
              {!recovery?.choice.schemaCompatible && " and loss of newer data"}.
            </label>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setRecovery(undefined)}
              >
                Cancel
              </Button>
              <Button
                disabled={busy || !ack || !adapter.recover}
                onClick={() =>
                  void run(async () => {
                    await adapter.recover!(
                      recovery!.plugin.id,
                      recovery!.choice.id,
                    );
                    setRecovery(undefined);
                  })
                }
              >
                Confirm recovery
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    </div>
  );
}
