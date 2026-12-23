import { githubMetadata, GitHubError } from "./github-metadata";
import type { GitHubFailure } from "../shared/github";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  PackageManager,
  recoveryChoiceId,
  type Candidate,
} from "./packages";
import { PluginHost } from "./host";
import { parseRepository, resolveGithub } from "./plugin-github";
import { compatibilityOf, inspectPlugin, type PackageNeeds } from "./plugin-inspection";
import { incompatibilityText } from "../shared/plugin-inspection";
import { identityOf } from "./services";
import { apiServes, type ServiceState } from "../shared/services";
export type ManagerRequest = {
  operation: string;
  repo?: string;
  release?: string;
  prerelease?: boolean;
  token?: string;
  id?: string;
  enabled?: boolean;
  deleteData?: boolean;
  channel?: "stable" | "prerelease";
  operationId?: string;
  choiceId?: string;
  /**
   * `serviceAllow`: the service `id` (the consumer) uses, and the plugin it may use it from (null: none);
   * `deleteData` asks the provider it no longer uses to delete what it keeps for it.
   */
  service?: string;
  provider?: string | null;
};
/** One control plane shared by the native app and preview; never executes publisher install scripts. */
export class PluginManagerService {
  private candidates = new Map<
    string,
    { candidate: Candidate; expires: number }
  >();
  private controllers = new Map<string, AbortController>();
  private operations = new Map<
    string,
    { id: string; phase: string; detail?: string; cancellable: boolean }
  >();
  private states = new Map<
    string,
    { phase: string; error?: string; logs: string[] }
  >();
  private listeners = new Set<
    (state: ReturnType<PluginManagerService["read"]>) => void
  >();
  private runtimeFailures = new Map<string, {message: string; at: number}>();
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    readonly packages: PackageManager,
    readonly host: PluginHost,
    private resolveRelease: typeof resolveGithub = resolveGithub,
  ) {
    packages.listeners.add((id, phase, detail) => {
      const previous = this.states.get(id);
      this.states.set(id, {
        phase,
        error: phase === "failed" ? detail : undefined,
        logs: [
          ...(previous?.logs ?? this.packages.registry().plugins[id]?.checkActivities ?? []),
          `${new Date().toLocaleString()} · ${phase}${detail ? ": " + detail : ""}`,
        ].slice(-40),
      });
      this.emit();
    });
    host.subscribe({
      plugins: () => this.emit(),
      tree: () => {},
      toast: () => {},
    });
    // Hosts made for tests may have no broker.
    host.services?.grants.subscribe(() => this.emit());
  }
  subscribe(
    listener: (state: ReturnType<PluginManagerService["read"]>) => void,
  ) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private get hostVersion() {
    return this.packages.hostVersion ?? "0.1.0";
  }
  /** Why this ToolBelt can't run a found release; compared anew each time, as ToolBelt may have updated since. */
  private blocked(needs: PackageNeeds | undefined): { availableBlocked?: string; availableToolBelt?: string } {
    if (!needs) return {};
    try {
      const compatibility = compatibilityOf(needs, { hostVersion: this.hostVersion });
      return {
        availableBlocked: incompatibilityText(compatibility),
        ...(compatibility.host.ok ? {} : { availableToolBelt: needs.requires.host }),
      };
    } catch {
      return {}; // A damaged record: the review compares the release itself.
    }
  }
  private emit() {
    const state = this.read();
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch {}
    }
  }
  read() {
    const registry = this.packages.registry();
    return {
      githubHistory: githubMetadata(join(this.packages.root, "cache/github-metadata.json")).history(),
      plugins: Object.values(registry.plugins)
        .filter((p) => !p.removed)
        .map((p) => {
          const runtime = this.host.list().find((x) => x.manifest.id === p.id);
          if (runtime?.error && this.runtimeFailures.get(p.id)?.message !== runtime.error) this.runtimeFailures.set(p.id, {message: runtime.error, at: Date.now()});
          if (!runtime?.error) this.runtimeFailures.delete(p.id);
          return {
            ...p,
            ...this.states.get(p.id),
            phase: !p.enabled
              ? "disabled"
              : runtime?.state === "crashed"
                ? "failed"
                : (this.states.get(p.id)?.phase ??
                  (!p.enabled
                    ? "disabled"
                    : runtime?.state === "running"
                      ? "ready"
                      : "starting")),
            error: this.states.get(p.id)?.error ?? runtime?.error,
            logs: [
              ...(this.states.get(p.id)?.logs ?? p.checkActivities ?? []),
              ...(runtime?.error
                ? [
                    `${new Date(this.runtimeFailures.get(p.id)!.at).toLocaleString()} · Runtime failure ${p.id} (${p.repo}): ${runtime.error.slice(0, 16000)}`,
                  ]
                : []),
            ].slice(-40),
            cleanup: !!p.manifest.cli?.cleanupScreen,
            // Whether it can use each service it uses now, as the plugin was told.
            ...(p.manifest.services?.uses?.length && this.host.services
              ? { serviceStates: Object.fromEntries(p.manifest.services.uses.map((u) => [u.id, this.host.services.state(p.manifest, u.id)])) as Record<string, ServiceState> }
              : {}),
            inspection: inspectPlugin(p.manifest, { hostVersion: this.hostVersion, sdk: runtime?.sdk }),
            availableVersion: this.available.get(p.id) ?? p.availableVersion,
            ...this.blocked(p.availableNeeds),
            recovery: (p.history ?? []).map((h) => ({
              id: recoveryChoiceId(h),
              version: h.installed.version,
              schemaCompatible: (
                h.installed.manifest.data.supports ?? [
                  h.installed.manifest.data.schema,
                ]
              ).includes(p.dataSchema ?? p.manifest.data.schema),
              snapshotAt: existsSync(h.snapshot) ? h.at : undefined,
            })),
          };
        }),
      operations: [
        ...this.operations.values(),
        ...(this.packages.unreadable ? [{ id: "registry-unreadable", phase: "failed", detail: this.packages.unreadable, cancellable: false }] : []),
        ...Object.entries(registry.invalid ?? {}).map(([id, { error }]) => ({
          id: `invalid-${id}`,
          phase: "failed",
          detail: `${id} isn't loaded: its installation can't be used (${error}). Install it again to replace it.`,
          cancellable: false,
        })),
        ...this.packages.recoveryWarnings
          .slice(-10)
          .map((detail, index) => ({
            id: `recovery-${index}`,
            phase: "failed",
            detail,
            cancellable: false,
          })),
      ],
      services: { grants: this.host.services?.grants.list() ?? [] },
      schedule: { intervalHours: 6, ...registry.updateSchedule, failure: githubMetadata(join(this.packages.root, "cache/github-metadata.json")).notice("https://api.github.com"), retryAt: githubMetadata(join(this.packages.root, "cache/github-metadata.json")).cooldown("https://api.github.com")?.retryAt },
    };
  }
  private metadataChanged = () => this.emit();
  /** `scheduledChecks: false` (plugin development mode) keeps approvals expiring without GitHub checks. */
  start({ scheduledChecks = true }: { scheduledChecks?: boolean } = {}) {
    githubMetadata(join(this.packages.root, "cache/github-metadata.json")).listeners.add(this.metadataChanged);
    this.expireApprovals();
    if (!scheduledChecks) {
      this.timer = setInterval(() => this.expireApprovals(), 15 * 60 * 1000);
      this.timer.unref();
      return;
    }
    if (
      !this.packages.registry().updateSchedule?.nextCheck ||
      Date.now() >= (this.packages.registry().updateSchedule?.nextCheck ?? 0)
    )
      void this.checkUpdates("startup");
    this.timer = setInterval(
      () => {
        this.expireApprovals();
        const schedule = this.packages.registry().updateSchedule;
        if (!schedule?.nextCheck || Date.now() >= schedule.nextCheck)
          void this.checkUpdates("scheduled");
      },
      15 * 60 * 1000,
    );
    this.timer.unref();
  }
  stop() {
    githubMetadata(join(this.packages.root, "cache/github-metadata.json")).listeners.delete(this.metadataChanged);
    clearInterval(this.timer);
    for (const controller of this.controllers.values()) controller.abort();
    for (const record of this.candidates.values())
      this.packages.releaseCandidate(record.candidate);
    this.candidates.clear();
  }
  private expireApprovals() {
    for (const [token, record] of this.candidates)
      if (record.expires < Date.now()) {
        this.packages.releaseCandidate(record.candidate);
        this.candidates.delete(token);
      }
    this.packages.collectCandidates();
  }
  private async resolve(request: ManagerRequest) {
    this.expireApprovals();
    const operationId = crypto.randomUUID(),
      controller = new AbortController();
    this.controllers.set(operationId, controller);
    this.operations.set(operationId, {
      id: operationId,
      phase: "downloading",
      detail: request.repo,
      cancellable: true,
    });
    this.emit();
    try {
      const installed = this.installedFrom(request.repo ?? "");
      const candidate = await this.resolveRelease(this.packages, request.repo ?? "", {
        release: request.release,
        prerelease: request.prerelease,
        ...(installed ? { since: installed.version } : {}),
        signal: controller.signal,
        onPhase: (phase) => {
          this.operations.set(operationId, {
            id: operationId,
            phase,
            detail: request.repo,
            cancellable: phase === "downloading",
          });
          this.emit();
        },
      });
      const compatibility = compatibilityOf(candidate.manifest, { hostVersion: this.hostVersion });
      const token = crypto.randomUUID();
      this.candidates.set(token, {
        candidate,
        expires: Date.now() + 10 * 60 * 1000,
      });
      return {
        token,
        id: candidate.manifest.id,
        name: candidate.manifest.name,
        version: candidate.manifest.version,
        repo: candidate.repo,
        hash: candidate.hash,
        release: candidate.release,
        notes: candidate.notes,
        // Only for the plugin it updates: a release with another id is no update of it.
        ...(candidate.releaseHistory && installed?.id === candidate.manifest.id ? { releaseHistory: candidate.releaseHistory } : {}),
        ...(candidate.manifest.services ? { services: candidate.manifest.services } : {}),
        channel: candidate.channel ?? "stable",
        compatibility: {
          compatible: compatibility.compatible,
          summary:
            incompatibilityText(compatibility) ??
            "Host, Bun, platform and required capabilities are compatible",
          host: compatibility.host,
        },
      };
    } finally {
      this.controllers.delete(operationId);
      this.operations.delete(operationId);
      this.emit();
    }
  }
  /** The released plugin installed from this repository, whose update a resolve would review. */
  private installedFrom(input: string) {
    let repo: string;
    try { repo = parseRepository(input).toLowerCase(); } catch { return undefined; }
    return Object.values(this.packages.registry().plugins).find(
      (p) => !p.removed && !p.local && p.repo?.toLowerCase() === repo,
    );
  }
  private checking = false;
  /** Checks every released plugin, or only `only` (one plugin's own check, which leaves the schedule's last full check alone). */
  async checkUpdates(trigger: "manual" | "startup" | "scheduled" = "manual", only?: string) {
    if (only !== undefined) {
      const target = this.packages.registry().plugins[only];
      if (!target || target.removed) throw new Error("Plugin missing");
      if (target.local) throw new Error("Local archives aren’t checked for updates");
      if (this.checking) throw new Error("ToolBelt is already checking for updates");
    }
    if (this.checking) return;
    this.checking = true;
    try {
      let error: string | undefined;
      const results = new Map<string, {checkedAt?: number; failure?: GitHubFailure}>();
      const updates = new Map<string, {version: string; channel?: "stable" | "prerelease"; commit?: string; publishedAt?: number; needs?: PackageNeeds} | undefined>();
      // Local development archives have no release to compare against.
      for (const p of Object.values(this.packages.registry().plugins).filter(
        (p) => !p.removed && !p.local && (only === undefined || p.id === only),
      )) {
        try {
          const candidate = await this.resolveRelease(this.packages, p.repo, {
            trigger,
            prerelease: p.channel === "prerelease",
          });
          if (Bun.semver.order(candidate.manifest.version, p.version) > 0) {
            const { protocol, requires, capabilities } = candidate.manifest;
            const blocked = this.blocked({ protocol, requires, capabilities }).availableBlocked;
            this.states.set(p.id, {
              phase: p.enabled ? "ready" : "disabled",
              logs: [...(this.states.get(p.id)?.logs ?? p.checkActivities ?? []), `${new Date().toLocaleString()} · Update available: ${candidate.manifest.version}${blocked ? ` (${blocked})` : ""}`].slice(-40),
            });
            this.available.set(p.id, candidate.manifest.version);
            updates.set(p.id, {version: candidate.manifest.version, channel: candidate.channel, commit: candidate.commit, publishedAt: candidate.publishedAt, ...(blocked ? {needs: {protocol, requires, capabilities}} : {})});
          } else {
            this.states.set(p.id, {phase: p.enabled ? "ready" : "disabled", logs: [...(this.states.get(p.id)?.logs ?? p.checkActivities ?? []), `${new Date().toLocaleString()} · Update check succeeded: already up to date`].slice(-40)});
            this.available.delete(p.id);
            updates.set(p.id, undefined);
          }
          results.set(p.id, {checkedAt: Date.now()});
          this.packages.releaseCandidate(candidate);
        } catch (e) {
          results.set(p.id, {failure: e instanceof GitHubError ? e.failure : {kind: "invalid", message: String(e), at: Date.now()}});
          const detail = `${p.id} (${p.repo}): ${String(e)}`;
          error = error ? `${error}\n${detail}` : detail;
          const previous = this.states.get(p.id);
          this.states.set(p.id, {
            phase: p.enabled ? "ready" : "disabled",
            logs: [
              ...(previous?.logs ?? p.checkActivities ?? []),
              `${new Date().toLocaleString()} · Update check failed: ${detail}`,
            ].slice(-40),
          });
        }
      }
      const registry = this.packages.registry();
      for (const [id, result] of results) {
        const plugin = registry.plugins[id];
        if (plugin) {
          plugin.updateFailure = result.failure;
          if (result.checkedAt) plugin.updateCheckedAt = result.checkedAt;
        }
      }
      for (const [id, release] of updates) {
        const version = release?.version;
        const plugin = registry.plugins[id];
        if (plugin) {
          plugin.availableSince = version ? (plugin.availableVersion === version ? plugin.availableSince ?? Date.now() : Date.now()) : undefined;
          plugin.availableVersion = version;
          plugin.availableChannel = release?.channel;
          plugin.availableCommit = release?.commit;
          plugin.availablePublishedAt = release?.publishedAt;
          plugin.availableNeeds = release?.needs;
        }
      }
      for (const plugin of Object.values(registry.plugins)) {
        if (!plugin.removed) plugin.checkActivities = this.states.get(plugin.id)?.logs.slice(-3).map(line => line.slice(0,20000)) ?? plugin.checkActivities;
      }
      if (only === undefined) {
        registry.updateSchedule = {
          lastChecked: Date.now(),
          nextCheck: Date.now() + 6 * 3600000,
          error,
        };
      } else {
        // Keep the other plugins' failures from the last full check; replace this plugin's.
        const others = registry.updateSchedule?.error?.split("\n").filter(line => !line.startsWith(`${only} (`));
        const merged = [...(others ?? []), ...(error ? [error] : [])].join("\n") || undefined;
        registry.updateSchedule = { ...registry.updateSchedule, error: merged };
      }
      this.packages.save(registry);
      this.emit();
    } finally {
      this.checking = false;
    }
  }
  private available = new Map<string, string>();
  /**
   * Lets an installed plugin use a service from an installed provider that serves the API it needs,
   * or (`provider` null) stops it. `deleteData`: the provider it stops using (also when it moves to
   * another one) is asked to delete what it keeps for it.
   */
  private allowService(id: string, service: string, provider: string | null, deleteData: boolean) {
    const plugins = this.packages.registry().plugins;
    const consumer = plugins[id];
    const use = consumer?.manifest.services?.uses?.find((u) => u.id === service);
    if (!consumer || consumer.removed || !use) throw new Error(`${id} doesn't use ${service}`);
    const grants = this.host.services?.grants;
    if (!grants) throw new Error("This ToolBelt doesn't pass service calls");
    const identity = identityOf(consumer.manifest);
    const forget = deleteData ? { plugin: consumer.id, name: consumer.manifest.name, repo: identity.repo } : undefined;
    if (provider === null) {
      grants.revoke(service, identity, forget);
      return;
    }
    const from = plugins[provider];
    const offered = from?.manifest.services?.provides?.find((p) => p.id === service);
    if (!from || from.removed || !offered) throw new Error(`${provider} doesn't provide ${service}`);
    if (!apiServes(offered.api, use.api)) throw new Error(`${from.manifest.name} provides ${service} ${offered.api}; ${consumer.manifest.name} needs ${use.api}`);
    grants.allow(service, identity, identityOf(from.manifest), forget);
  }
  async handle(request: ManagerRequest) {
    try {
      switch (request.operation) {
        case "discard": {
          const record = this.candidates.get(request.token ?? "");
          if (record) {
            this.packages.releaseCandidate(record.candidate);
            this.candidates.delete(request.token!);
            this.packages.collectCandidates();
          }
          break;
        }
        case "resolve":
          return { candidate: await this.resolve(request) };
        case "install": {
          const record = this.candidates.get(request.token ?? "");
          if (!record || record.expires < Date.now())
            throw new Error(
              "Resolve release before execution approval (approval expired)",
            );
          await this.packages.install(record.candidate, true);
          this.available.delete(record.candidate.manifest.id);
          this.candidates.delete(request.token!);
          break;
        }
        case "enable":
          await this.packages.enabled(request.id!, !!request.enabled);
          this.states.delete(request.id!);
          break;
        case "remove":
          await this.packages.remove(request.id!, !!request.deleteData);
          this.states.delete(request.id!);
          break;
        case "cancel": {
          const controller = this.controllers.get(request.operationId!);
          if (!controller)
            throw new Error(
              "Operation is no longer at a safe cancellation boundary",
            );
          controller.abort();
          break;
        }
        case "checkUpdates":
          await this.checkUpdates();
          break;
        case "checkUpdate":
          await this.checkUpdates("manual", request.id ?? "");
          break;
        case "setChannel": {
          if (!["stable", "prerelease"].includes(request.channel ?? ""))
            throw new Error("Invalid channel");
          const registry = this.packages.registry(),
            p = registry.plugins[request.id!];
          if (!p) throw new Error("Plugin missing");
          p.channel = request.channel!;
          delete p.availableVersion;
          delete p.availableChannel;
          delete p.availableCommit;
          delete p.availableSince;
          delete p.availablePublishedAt;
          delete p.availableNeeds;
          delete p.updateFailure;
          delete p.updateCheckedAt;
          this.available.delete(p.id);
          this.packages.save(registry);
          break;
        }
        case "cleanup": {
          const p = this.packages.registry().plugins[request.id!];
          const screen = p?.manifest.cli?.cleanupScreen;
          if (!p || !screen)
            throw new Error("No plugin cleanup screen declared");
          if (!p.enabled) await this.packages.enabled(p.id, true);
          return { state: this.read(), navigate: { plugin: p.id, screen } };
        }
        case "recover":
          await this.packages.restore(request.id!, request.choiceId!);
          break;
        case "serviceAllow":
          this.allowService(request.id ?? "", request.service ?? "", request.provider ?? null, !!request.deleteData);
          break;
        case "list":
        case "read":
          break;
        default:
          throw new Error("Unknown plugin operation");
      }
      this.emit();
      return {
        state: this.read(),
        installed: Object.values(this.packages.registry().plugins).filter(
          (p) => !p.removed,
        ),
      };
    } catch (error) {
      return {
        failure: error instanceof GitHubError ? error.failure : undefined,
        error: `${request.id ?? request.repo ?? request.operation}: ${String(error)}`,
        state: this.read(),
      };
    }
  }
}
