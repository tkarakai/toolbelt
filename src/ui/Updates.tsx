import { GitHubButton } from "./components/github-button";
import { UpdateRecovery, useRecoveryClock } from "./components/update-recovery";
import { visibleGitHubFailure } from "../shared/github";
import { ManualUpdate } from "./components/manual-update";
import { RepositoryLink } from "./components/repository-link";
import { buildInfo } from "./build-info";
import { toast } from "sonner";
// Updates, in the UI: the card on ToolBelt's page (version, channel, last check, what's new),
// the dialog that walks through an update (download → verify → install → restart), the red dot
// for the sidebar and the popover's "Update available" row. The work happens in the main
// process (src/bun/updater.ts); this shows its state, pushed as `updateState`.
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Download,
  Loader2,
  RotateCw,
} from "lucide-react";
import type { UpdateState } from "../shared/rpc";
import { openUrl, rpc, updateListeners } from "@/lib/store";
import { cn } from "@/lib/utils";
import { ReleaseNotes } from "@/components/release-notes";
import { Button } from "@/components/ui/button";
import { SettingsGroup } from "./components/settings-layout";
import { AboutSection, When } from "./components/about-section";
import { pillClass } from "./renderer/colors";
import appIcon from "../../icon.iconset/icon_128x128.png";
import devAppIcon from "../../dev-icon.iconset/icon_128x128.png";
import { KeyHint } from "@/components/key-hint";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getPluginManagerAdapter } from "./plugin-manager-model";
import { Progress } from "@/components/ui/progress";
import { dateOf } from "@/lib/time";

// One copy of the state for every component in this view.
let current: UpdateState | null = null;
const local = new Set<() => void>();
let asked = false;
let simulated: UpdateState | null = null;
let simulatedKind = "off";
function simulate(kind: string) {
  if (current?.channel !== "dev") return;
  simulatedKind = kind;
  if (kind === "off") simulated = null;
  else {
    const release = {version:"99.0.0",notes:"## Preview release\n\nSample improvements for reviewing the update experience.",page:"https://github.com/tkarakai/toolbelt/releases",dmg:"",size:48*1048576,sha256:null,commit:"3f9c2d1e8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e",published:Date.now()};
    // A few releases since the installed one, to review the update's notes across versions.
    const day = 86400_000, page = (v: string) => `https://github.com/tkarakai/toolbelt/releases/tag/v${v}`;
    const history = {entries:[
      {version:"99.0.0",notes:release.notes,page:page("99.0.0"),published:Date.now()},
      {version:"98.1.0",notes:"- **Calmer reviews.** Sample notes of an earlier release.\n- A second change with `code`.",page:page("98.1.0"),published:Date.now()-2*day},
      {version:"98.0.0",notes:"### Fixes\n\n- Sample fix in an older release.",page:page("98.0.0"),published:Date.now()-5*day},
    ], incomplete:true, releases:"https://github.com/tkarakai/toolbelt/releases"};
    const checkFailed = kind === "check-failed" || kind === "check-failed-cached";
    simulated = {...current, enabled:true, available:kind === "check-failed" || kind === "up-to-date" ? null : release, history:kind === "check-failed" || kind === "up-to-date" ? null : history, latest:kind === "check-failed" || kind === "up-to-date" ? null : release, checking:false, lastError:checkFailed ? "GitHub’s request quota is exhausted." : null,
      failure:checkFailed ? {at:Date.now(),kind:"quota", message:"GitHub’s request quota is exhausted.", status:403, detail:"API rate limit exceeded", retryAt:Date.now()+12*60000} : undefined,
      retryAt:checkFailed ? Date.now()+12*60000 : undefined,
      phase: kind === "downloading" ? {kind,received:24*1048576,total:48*1048576,speed:2*1048576} : kind === "failed" ? {kind,message:"Simulated update failure. Your app has not been changed."} : {kind:checkFailed || kind === "up-to-date" ? "idle" : kind as "idle"|"verifying"|"installing"|"relaunching"}};
  }
  local.forEach(l => l());
}
function updateAction(action: "installUpdate"|"cancelUpdate"|"dismissUpdate"|"checkForUpdates"|"acknowledgeUpdated") {
  if (simulated) { simulate(action === "checkForUpdates" ? simulatedKind : action === "installUpdate" ? "downloading" : "idle"); return; }
  void rpc.request[action]({});
}
function DevUpdatePreview() {
  if (current?.channel !== "dev") return null;
  return <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Development preview (no installation)
    <select aria-label="Simulated app update state" className="rounded border bg-background p-1 text-foreground" value={simulated ? simulatedKind : "off"} onChange={e => simulate(e.target.value)}>
      {[["off","Off"],["up-to-date","No update / manual link"],["check-failed","Check failed / manual guide"],["check-failed-cached","Check failed / cached update"],["idle","Available / confirmation"],["downloading","Downloading"],["verifying","Verifying"],["installing","Installing"],["relaunching","Restarting"],["failed","Installation failed"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>;
}
updateListeners.add((s) => {
  current = s;
  local.forEach((l) => l());
});

/** Where updates stand (null until the main process answers). */
export function useUpdateState(): UpdateState | null {
  const [, rerender] = useState(0);
  useEffect(() => {
    const l = () => rerender((n) => n + 1);
    local.add(l);
    if (!asked) {
      asked = true;
      void rpc.request.updateState({}).then((s) => {
        current ??= s;
        local.forEach((f) => f());
      });
    }
    return () => void local.delete(l);
  }, []);
  return simulated ?? current;
}

/** The first window after an upgrade says which version is now running, once per launch. */
export function UpdatedToast() {
  const s = useUpdateState();
  const from = s?.updatedFrom;
  useEffect(() => {
    if (!s || !from) return;
    const notes = s.latest?.version === s.version ? s.latest.page : null;
    toast.success(`ToolBelt was updated to ${s.version}`, {
      description: `Previously version ${from}.`,
      action: notes ? { label: "What’s new", onClick: () => openUrl(notes) } : undefined,
    });
    updateAction("acknowledgeUpdated");
  }, [from]);
  return null;
}

/** The newer version, if there is one. */
export const useUpdateAvailable = () => useUpdateState()?.available ?? null;

const mb = (b: number) => `${(b / 1_048_576).toFixed(1)} MB`;
const date = (ms: number) => dateOf(ms);

/** Shared exclamation badge for update navigation. */
export function UpdateIndicator({ className }: { className?: string }) {
  return (
    <span
      aria-label="Update available"
      className={cn(
        "inline-flex size-3 shrink-0 items-center justify-center rounded-full bg-foreground text-background text-[9px] font-bold leading-none ring-2 ring-sidebar",
        className,
      )}
    >!</span>
  );
}

// ── the card on ToolBelt's page ──────────────────────────────────────────
let openDialog: () => void = () => {};

export function UpdatesCard() {
  const s = useUpdateState();
  const now = useRecoveryClock();
  // A check the person asked for says what it found, including "nothing new".
  const manual = useRef<{ at: number; lastChecked: number | null; sawChecking: boolean } | null>(null);
  useEffect(() => {
    const m = manual.current;
    if (!m || !s) return;
    if (s.checking) { m.sawChecking = true; return; }
    const failed = (s.failure?.at ?? 0) >= m.at;
    if (!m.sawChecking && s.lastChecked === m.lastChecked && !failed) return;
    manual.current = null;
    if (failed) toast.error("Couldn’t check for ToolBelt updates", { description: s.failure?.message });
    else if (s.available) toast.info(`ToolBelt ${s.available.version} is available`, { description: s.enabled ? "Review and update below." : undefined });
    else toast.success("ToolBelt is up to date", { description: `Version ${s.version} is the latest ${s.channel === "dev" ? "release" : `${s.channel} release`}.` });
  }, [s?.checking, s?.lastChecked, s?.failure?.at, s?.available?.version]);
  const check = () => {
    manual.current = { at: Date.now(), lastChecked: s?.lastChecked ?? null, sawChecking: false };
    updateAction("checkForUpdates");
  };
  useEffect(() => {
    if (s && location.hash === "#/toolbelt/updates") document.getElementById("updates")?.scrollIntoView({ block: "start" });
  }, [!!s]);
  if (!s) return null;
  const r = s.available;
  const failed = !!s.lastError || (!!s.failure && visibleGitHubFailure(s.failure, now));
  const status = s.checking ? {icon: <Loader2 className="size-4 animate-spin text-muted-foreground"/>, text: "Checking for updates…", tone: ""}
    : failed ? {icon: <AlertTriangle className="size-4"/>, text: "Couldn’t check for updates", tone: "text-amber-700 dark:text-amber-400"}
    : r ? {icon: <Download className="size-4"/>, text: `Version ${r.version} is available`, tone: "text-sky-700 dark:text-sky-400"}
    : s.lastChecked ? {icon: <Check className="size-4 text-emerald-600 dark:text-emerald-400"/>, text: "ToolBelt is up to date", tone: ""}
    : {icon: <RotateCw className="size-4 text-muted-foreground"/>, text: "Not checked yet", tone: ""};
  return (
    <div id="updates"><SettingsGroup title="App">
      <article aria-label="ToolBelt" className="flex min-w-0 flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
        <img src={s.channel === "dev" ? devAppIcon : appIcon} alt="ToolBelt app icon" className="size-11 shrink-0 object-contain"/>
        <div className="min-w-0 flex-1"><h3 className="text-[15px] font-semibold">ToolBelt</h3><RepositoryLink repo="tkarakai/toolbelt"/></div>
      </article>
      <AboutSection title="Installed">
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Version</dt><dd className="min-w-0 break-words"><span className="font-mono">{s.version}</span> <span className="font-mono text-muted-foreground">({buildInfo.commit})</span></dd>
          <dt className="text-muted-foreground">Channel</dt><dd><span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs",pillClass("muted"))}>{channelName(s.channel)}</span></dd>
          {buildInfo.builtAt && <><dt className="text-muted-foreground">Built</dt><dd><When at={buildInfo.builtAt} now={now}/></dd></>}
        </dl>
      </AboutSection>
      <AboutSection title="Updates">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[min(14rem,100%)] flex-1">
            <p className={cn("flex items-center gap-1.5 text-sm font-medium", status.tone)} role="status">{status.icon}{status.text}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{s.lastChecked ? <>Last checked <When at={s.lastChecked} now={now}/></> : "ToolBelt checks GitHub for new releases."}</p>
          </div>
          <GitHubButton retryAt={s.retryAt} variant="outline" size="sm" disabled={s.checking || s.phase.kind !== "idle" || (s.retryAt ?? 0) > now} onClick={check}><RotateCw className={cn(s.checking && "animate-spin")}/>{s.checking ? "Checking…" : "Check for updates"}</GitHubButton>
        </div>
        {(s.failure || s.lastError) && <UpdateRecovery failure={s.failure ?? {kind:"invalid", message:s.lastError!}} checkedAt={s.lastChecked} history={s.githubHistory}/>}
        {r && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-500/20 bg-sky-500/5 p-3">
          <div className="min-w-[min(12rem,100%)] flex-1 space-y-1"><div className="flex flex-wrap items-center gap-2 text-sm font-medium">{s.lastError ? "Previously found update" : "ToolBelt"} <span className="font-mono">{r.version}</span><span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-normal",pillClass("info"))}>Stable</span></div><p className="text-xs text-muted-foreground">{r.published ? <>Released <When at={r.published} now={now} dateOnly/> · </> : ""}{mb(r.size)}</p></div>
          {s.enabled && <GitHubButton retryAt={s.retryAt} size="sm" disabled={s.phase.kind !== "idle"} onClick={() => openDialog()}><Download/>Review and update</GitHubButton>}
        </div>}
        {!s.enabled && <p className="text-xs text-muted-foreground">This build can’t install app updates; install newer releases manually.</p>}
        <ManualUpdate name="ToolBelt" version={s.version} commit={buildInfo.commit} repo="tkarakai/toolbelt" failure={s.failure} retryAt={s.retryAt}/>
        <DevUpdatePreview/>
      </AboutSection>
      <UpdateDialog s={s}/>
    </SettingsGroup></div>
  );
}

const channelName = (channel: string) => channel === "stable" ? "Stable" : channel === "dev" ? "Development" : channel;

// ── the update, start to finish ──────────────────────────────────────────
const STEPS = [
  "downloading",
  "verifying",
  "installing",
  "relaunching",
] as const;

export function UpdateDialog({ s }: { s: UpdateState }) {
  const [confirming, setConfirming] = useState(false);
  openDialog = () => setConfirming(true);
  const kind = s.phase.kind;
  const busy =
    kind === "downloading" ||
    kind === "verifying" ||
    kind === "installing" ||
    kind === "relaunching";
  useEffect(() => {
    if (kind !== "idle") setConfirming(false);
  }, [kind]);
  const open = confirming || kind !== "idle";
  const r = s.available ?? s.latest;
  const close = () => {
    if (busy) return;
    setConfirming(false);
    if (kind === "failed") updateAction("dismissUpdate");
  };
  const step = STEPS.indexOf(kind as (typeof STEPS)[number]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent
        className="grid-cols-[minmax(0,1fr)] gap-0 p-0 sm:max-w-lg"
        showCloseButton={!busy}
        onEscapeKeyDown={(e) => {
          if (!busy) return;
          e.preventDefault();
          if (kind === "downloading") updateAction("cancelUpdate"); // the Cancel button's esc
        }}
        onInteractOutside={(e) => busy && e.preventDefault()}
      >
        <DialogHeader className="flex-row items-center gap-4 border-b p-5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted/40 text-primary">
            <Download className="size-5" />
          </div>
          <div className="min-w-0 space-y-1.5">
            <DialogTitle icon={null} className="text-base">
              {kind === "idle"
                ? "A new version of ToolBelt"
                : kind === "failed"
                  ? "The update didn't finish"
                  : kind === "relaunching"
                    ? "Restarting…"
                    : "Updating ToolBelt"}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Pill>v{s.version} ({buildInfo.commit})</Pill>
                <ArrowRight className="size-3.5 shrink-0" role="img" aria-label="updates to" />
                <Pill current>v{r?.version ?? "?"}{r?.commit ? ` (${r.commit.slice(0, 7)})` : ""}</Pill>
              </div>
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="min-h-64">
          {kind === "idle" && (
            <div className="animate-in fade-in-0 duration-200">
              <div className="max-h-[min(28rem,55vh)] overflow-auto px-5 py-4">
                <ReleaseNotes notes={r?.notes} history={s.history} since={s.version} empty="No release notes." />
              </div>
              <div className="mx-5 mb-5 flex gap-3 rounded-lg bg-amber-500/10 p-3">
                <RotateCw className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="text-sm">
                  <div className="font-medium">
                    ToolBelt will quit and reopen
                  </div>
                  <div className="text-muted-foreground">
                    Its tools restart with it; processes you started in your
                    terminals keep running. It takes a few seconds.
                  </div>
                </div>
              </div>
            </div>
          )}
          {step >= 0 && (
            <ol className="animate-in space-y-5 p-6 fade-in-0 duration-200">
              <Step
                index={0}
                current={step}
                title="Download"
                detail={downloadDetail(s)}
              >
                {s.phase.kind === "downloading" && (
                  <Progress
                    value={
                      (100 * s.phase.received) / Math.max(1, s.phase.total)
                    }
                    className="mt-2 h-1.5 [&>*]:duration-200"
                  />
                )}
              </Step>
              <Step
                index={1}
                current={step}
                title="Verify"
                detail="Checksum from GitHub, bundle id, version, code signature"
              />
              <Step
                index={2}
                current={step}
                title="Install"
                detail={s.appPath ?? "Toolbelt.app"}
              />
              <Step
                index={3}
                current={step}
                title="Restart"
                detail={`ToolBelt reopens with v${r?.version ?? ""}`}
              />
            </ol>
          )}
          {s.phase.kind === "failed" && (
            <div className="flex animate-in flex-col items-center gap-3 px-8 py-10 text-center fade-in-0 duration-200">
              <AlertTriangle className="size-10 text-amber-500" />
              <p className="text-sm">{s.phase.message}</p>
              <p className="text-sm text-muted-foreground">
                Nothing was changed — this version keeps working.
              </p>
            </div>
          )}
        </div>

        {simulated && <DevUpdatePreview/>}
        <DialogFooter className="m-0 items-center rounded-b-xl">
          {r && (
            <Button
              variant="ghost"
              size="sm"
              className="mr-auto text-muted-foreground"
              onClick={() => openUrl(r.page)}
            >
              <ArrowUpRight />
              Release on GitHub
            </Button>
          )}
          {kind === "idle" && (
            <>
              <Button variant="outline" aria-keyshortcuts="Escape" onClick={close}>
                Later
                <KeyHint keys="esc" />
              </Button>
              <GitHubButton retryAt={s.retryAt}
                autoFocus
                aria-keyshortcuts="Enter"
                onClick={() => updateAction("installUpdate")}
              >
                Update &amp; Restart
                <KeyHint keys="↵" />
              </GitHubButton>
            </>
          )}
          {kind === "downloading" && (
            <Button
              variant="outline"
              aria-keyshortcuts="Escape"
              onClick={() => updateAction("cancelUpdate")}
            >
              Cancel
              <KeyHint keys="esc" />
            </Button>
          )}
          {(kind === "verifying" ||
            kind === "installing" ||
            kind === "relaunching") && (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          )}
          {kind === "failed" && (
            <>
              <Button variant="outline" aria-keyshortcuts="Escape" onClick={close}>
                Close
                <KeyHint keys="esc" />
              </Button>
              <GitHubButton retryAt={s.retryAt}
                autoFocus
                aria-keyshortcuts="Enter"
                onClick={() => updateAction("installUpdate")}
              >
                Try Again
                <KeyHint keys="↵" />
              </GitHubButton>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function downloadDetail(s: UpdateState): string {
  const p = s.phase;
  if (p.kind !== "downloading")
    return s.available ? `Disk image · ${mb(s.available.size)}` : "Disk image";
  let t = `${mb(p.received)} of ${mb(p.total)}`;
  if (p.speed > 1) {
    t += ` · ${mb(p.speed)}/s`;
    const left = (p.total - p.received) / p.speed;
    if (left >= 1) t += ` · ${Math.round(left)} s left`;
  }
  return t;
}

function Pill({
  children,
  current,
}: {
  children: ReactNode;
  current?: boolean;
}) {
  return (
    <span
      className={cn(
        "max-w-full truncate whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-xs font-medium",
        current
          ? "bg-primary/15 text-primary"
          : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** One line of the checklist: a numbered circle that turns into a spinner, then a check. */
function Step({
  index,
  current,
  title,
  detail,
  children,
}: {
  index: number;
  current: number;
  title: string;
  detail: string;
  children?: ReactNode;
}) {
  const done = index < current,
    now = index === current;
  return (
    <li className="flex items-start gap-3.5">
      <div
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-colors duration-200",
          done &&
            "border-transparent bg-emerald-600 text-white dark:bg-emerald-500",
          now && "border-transparent bg-primary/15 text-primary",
          !done && !now && "text-muted-foreground",
        )}
      >
        {done ? (
          <Check className="size-3.5 animate-in zoom-in-50 duration-200" />
        ) : now ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          index + 1
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "text-sm font-medium transition-colors duration-200",
            !done && !now && "text-muted-foreground",
          )}
        >
          {title}
        </div>
        <div
          className="truncate text-sm text-muted-foreground tabular-nums"
          title={detail}
        >
          {detail}
        </div>
        {now && children}
      </div>
    </li>
  );
}

// Header summary is intentionally pointer-only; keyboard activation opens Settings.
/** The popover's update notice, with what's available on hover. `compact`: the icon alone. */
export function PopoverUpdateRow({ onPanelChange, compact = false }: { onPanelChange?: (open: boolean) => void; compact?: boolean }) {
  const app = useUpdateAvailable();
  const manager = useUpdateManager();
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { onPanelChange?.(open); }, [open, onPanelChange]);
  const plugins = manager.plugins.filter(p => !p.removed && p.availableVersion);
  useEffect(() => { if (!app && !plugins.length) setOpen(false); }, [!!app, plugins.length]);
  if (!app && !plugins.length) return null;
  const show = () => rpc.send.showWindow({ plugin: "toolbelt", screen: "updates" });
  // Compact (the popover's header), the panel hangs from the header's right edge instead of the
  // button's, so it stays inside the popover however many controls follow the button.
  return <div className={cn("shrink-0", !compact && "relative ml-auto")} onPointerEnter={() => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(true), 200); }}
    // A moment's grace on the way out: the pointer crosses a strip of header between button and panel.
    onPointerLeave={() => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(false), 150); }}>
    <Button data-update-notice variant="ghost" size={compact ? "icon-sm" : "sm"} className={cn("text-muted-foreground", !compact && "h-7 gap-1.5 px-2 text-xs")} onClick={show}
      onFocus={() => { clearTimeout(timer.current); setOpen(false); }} onKeyDown={() => { clearTimeout(timer.current); setOpen(false); }} aria-label="Updates available — open Settings">
      <Download className="size-3.5" />{!compact && " Updates"}
    </Button>
    {open && <div role="region" aria-label="Available updates" className={cn("absolute top-full z-50 w-72 max-w-[calc(100vw-2rem)] pt-2", compact ? "right-3" : "right-0")}>
      <div className="rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg animate-in fade-in-0 duration-200 motion-reduce:animate-none">
        <div className="mb-2 text-sm font-semibold">Available updates</div>
        <div className="max-h-36 overflow-auto divide-y">
          {app && <div className="py-2 text-xs"><div className="font-medium">ToolBelt <span className="float-right">{app.version}</span></div><div className="mt-1 text-muted-foreground">{app.published ? `Released ${date(app.published)}` : "Release date unavailable"}</div></div>}
          {plugins.map(p => <div key={p.id} className="py-2 text-xs"><div className="flex justify-between gap-2"><span className="min-w-0 break-words font-medium">{p.manifest.name}</span><span>{p.version} → {p.availableVersion}</span></div><div className="mt-1 text-muted-foreground">{p.availableSince ? `Available since ${date(p.availableSince)}` : "Available now"}</div></div>)}
        </div>
        <Button size="sm" variant="outline" className="mt-3 w-full" onClick={show}>Review updates <ArrowRight /></Button>
      </div>
    </div>}
  </div>;
}

function useUpdateManager() {
  const [manager, setManager] = useState<import("./plugin-manager-model").ManagerState>({ plugins: [] });
  useEffect(() => {
    const adapter = getPluginManagerAdapter();
    let live = true;
    void adapter?.read().then(state => { if (live) setManager(state); });
    const unsubscribe = adapter?.subscribe?.(setManager);
    return () => { live = false; unsubscribe?.(); };
  }, []);
  return manager;
}

export function usePluginUpdateCount() {
  return useUpdateManager().plugins.filter(p => !p.removed && !!p.availableVersion).length;
}

export function usePluginUpdateAvailable() {
  return useUpdateManager().plugins.some(p => !p.removed && !!p.availableVersion);
}

export function useAnyUpdateAvailable() {
  const app = useUpdateAvailable();
  const manager = useUpdateManager();
  return !!app || manager.plugins.some(p => !p.removed && !!p.availableVersion);
}
