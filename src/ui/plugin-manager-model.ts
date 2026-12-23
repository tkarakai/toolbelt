import type { GitHubFailure } from "../shared/github";
import type { Installed } from "../bun/packages";
import { updateReady } from "../shared/plugin-inspection";
import type { ManifestServices, ServiceGrant, ServiceState } from "../shared/services";
export type Phase =
  | "not installed"
  | "downloading"
  | "verifying"
  | "installed"
  | "disabled"
  | "starting"
  | "migrating"
  | "ready"
  | "stopping"
  | "updating"
  | "failed"
  | "quarantined"
  | "removing";
export type RecoveryChoice = {
  id: string;
  version: string;
  schemaCompatible: boolean;
  snapshotAt?: number;
};
export type ManagedPlugin = Installed & {
  phase?: Phase;
  error?: string;
  logs?: string[];
  detail?: string;
  operation?: {
    id: string;
    cancellable: boolean;
    received?: number;
    total?: number;
  };
  cleanup?: boolean;
  recovery?: RecoveryChoice[];
  availableVersion?: string;
  /** Why this ToolBelt can't run the available version ("Needs ToolBelt 0.55.0 or newer"). */
  availableBlocked?: string;
  /** The ToolBelt range the available version needs, when that is what blocks it. */
  availableToolBelt?: string;
  inspection?: import("../shared/plugin-inspection").PluginInspection;
  /** Whether it can use each service its manifest uses now (capability `services`). */
  serviceStates?: Record<string, ServiceState>;
};
export type Candidate = {
  token: string;
  id: string;
  name: string;
  version: string;
  repo: string;
  hash: string;
  channel?: "stable" | "prerelease";
  compatibility?: {
    compatible: boolean;
    summary: string;
    /** The ToolBelt range it needs, beside this one's version. */
    host?: { requires: string; version: string; ok: boolean };
  };
  notes?: string;
  /** Every release since the installed version, newest first, when it reviews an update. */
  releaseHistory?: import("../shared/release-history").ReleaseHistory;
  release?: string;
  /** The services it provides and uses: the person allows each use in Settings → Plugins. */
  services?: ManifestServices;
};
export type ManagerState = {
  githubHistory?: import("../shared/github-history").GitHubCall[];
  plugins: ManagedPlugin[];
  /** Which plugin may use which plugin's services, as the person allowed. */
  services?: { grants: ServiceGrant[] };
  schedule?: {
    intervalHours: number;
    retryAt?: number;
    failure?: GitHubFailure;
    lastChecked?: number;
    nextCheck?: number;
    error?: string;
  };
  operations?: {
    id: string;
    phase: Phase;
    detail?: string;
    cancellable: boolean;
  }[];
};
/** Host supplies persisted state; subscribe must publish after every lifecycle transition. */
export interface PluginManagerAdapter {
  read(): Promise<ManagerState>;
  subscribe?(listener: (state: ManagerState) => void): () => void;
  resolve(input: {
    repo: string;
    release?: string;
    prerelease: boolean;
  }): Promise<Candidate>;
  install(token: string): Promise<void>;
  enable(id: string, enabled: boolean): Promise<void>;
  remove(id: string, deleteData: boolean): Promise<void>;
  cancel?(operationId: string): Promise<void>;
  discard?(token: string): Promise<void>;
  restart?(id: string): Promise<void>;
  checkUpdates?(): Promise<void>;
  /** Checks one released plugin; the schedule's last full check is unchanged. */
  checkUpdate?(id: string): Promise<void>;
  setChannel?(id: string, channel: "stable" | "prerelease"): Promise<void>;
  cleanup?(id: string): Promise<void>;
  recover?(id: string, choiceId: string): Promise<void>;
  /**
   * Lets `id` use `service` from `provider`, or (null) stops it; `deleteData` asks the provider it
   * used to delete what it keeps for it.
   */
  allowService?(id: string, service: string, provider: string | null, deleteData?: boolean): Promise<void>;
}
export function canRecover(choice: RecoveryChoice) {
  return choice.schemaCompatible || choice.snapshotAt !== undefined;
}
export function canInstall(candidate: Candidate) {
  return candidate.compatibility?.compatible === true;
}
export function isActivePhase(phase?: Phase) {
  return (
    !!phase &&
    [
      "downloading",
      "verifying",
      "starting",
      "migrating",
      "stopping",
      "updating",
      "removing",
    ].includes(phase)
  );
}
let registered: PluginManagerAdapter | undefined;
export function registerPluginManagerAdapter(adapter: PluginManagerAdapter) {
  registered = adapter;
}
export function getPluginManagerAdapter() {
  return registered;
}

/** Runtime activity may follow a check; only a subsequent check changes its outcome. */
export function updateCheckFailed(plugin: Pick<ManagedPlugin, "logs" | "checkActivities">): boolean {
  const outcome = [...(plugin.logs ?? plugin.checkActivities ?? [])].reverse()
    .find(line => /· Update (?:check (?:failed|succeeded):|available:)/.test(line));
  return outcome?.includes("· Update check failed:") ?? false;
}

/** What a manual "Check for updates" found, for its toast. Failures also stay in the recovery notice. */
export function pluginCheckResult(plugins: Pick<ManagedPlugin, "manifest" | "removed" | "availableVersion" | "availableBlocked" | "updateFailure">[]): { kind: "current" | "updates" | "blocked" | "failed" | "none"; title: string; description?: string } {
  const live = plugins.filter(p => !p.removed);
  if (!live.length) return { kind: "none", title: "No plugins to check" };
  const updates = live.filter(updateReady);
  const blocked = live.filter(p => p.availableVersion && p.availableBlocked);
  const failed = live.filter(p => p.updateFailure);
  const names = (list: typeof live, version = false) => list.map(p => version ? `${p.manifest.name} ${p.availableVersion}` : p.manifest.name).join(" · ");
  const waiting = blocked.map(p => `${p.manifest.name} ${p.availableVersion}: ${p.availableBlocked!.replace(/^N/, "n")}`).join(" · ");
  if (updates.length) return {
    kind: "updates",
    title: updates.length === 1 ? `Update available for ${updates[0]!.manifest.name}` : `${updates.length} plugin updates available`,
    description: names(updates, true) + (waiting ? ` · ${waiting}` : "") + (failed.length ? ` · Couldn’t check ${names(failed)}` : ""),
  };
  if (failed.length) return { kind: "failed", title: failed.length === live.length && live.length > 1 ? "Couldn’t check plugin updates" : `Couldn’t check ${names(failed)}`, description: waiting || (failed.length < live.length ? "The other plugins are up to date." : undefined) };
  if (blocked.length) return { kind: "blocked", title: blocked.length === 1 ? `${blocked[0]!.manifest.name} ${blocked[0]!.availableVersion} can’t be installed yet` : `${blocked.length} plugin updates can’t be installed yet`, description: blocked.length === 1 ? blocked[0]!.availableBlocked : waiting };
  return { kind: "current", title: live.length === 1 ? `${live[0]!.manifest.name} is up to date` : "All plugins are up to date", description: names(live) };
}

/** The filters above the installed list. */
export type PluginFilter = "all" | "updates" | "issues" | "disabled" | "local";
type Filterable = Pick<ManagedPlugin, "enabled" | "local" | "availableVersion" | "updateFailure" | "phase" | "inspection">;

/** Enabled but built for another protocol: ToolBelt doesn't start it until it's updated. */
export function needsUpdate(plugin: Pick<ManagedPlugin, "enabled" | "inspection">) {
  return plugin.enabled && plugin.inspection?.protocol.ok === false;
}
/** Something to look at: a failed update check, a version this ToolBelt won't start, or a plugin that failed. */
export function hasIssue(plugin: Filterable) {
  return !!plugin.updateFailure || needsUpdate(plugin) || plugin.phase === "failed" || plugin.phase === "quarantined";
}
export function matchesFilter(plugin: Filterable, filter: PluginFilter) {
  if (filter === "updates") return !!plugin.availableVersion;
  if (filter === "issues") return hasIssue(plugin);
  if (filter === "disabled") return !plugin.enabled;
  if (filter === "local") return !!plugin.local;
  return true;
}
/** Case-insensitive match on the plugin's name, ID or repository. */
export function matchesSearch(plugin: Pick<ManagedPlugin, "id" | "repo" | "manifest">, query: string) {
  const q = query.trim().toLowerCase();
  return !q || [plugin.manifest.name, plugin.id, plugin.repo].some(text => text.toLowerCase().includes(q));
}

/** "Dec 2, 2026, 7:26 PM · Runtime failure upkeep (owner/repo): Error: …" → "Runtime failure". */
export function activitySummary(line: string, id: string) {
  const message = line.split(" · ").slice(1).join(" · ") || line;
  const head = message.split(":")[0]!.replace(new RegExp(`\\s+${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b.*$`), "").trim();
  return head.length > 60 ? `${head.slice(0, 59)}…` : head;
}
