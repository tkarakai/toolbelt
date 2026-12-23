import type { GitHubFailure } from "../shared/github";
import { terminateOwned } from "./owned-process";
import { sandboxEnv } from "./sandbox";
import { syncTree, syncPath, syncParents } from "./durability";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  cpSync,
  readdirSync,
  lstatSync,
  openSync,
  fsyncSync,
  closeSync,
} from "node:fs";
import { join, dirname, resolve, basename } from "node:path";
import { gunzipSync } from "node:zlib";
import { requireProtocol } from "../shared/protocol";
import { hostRangeText } from "../shared/plugin-inspection";
import { randomUUID } from "node:crypto";
import {
  CAPABILITIES,
  LIMITS,
  parsePackageManifest,
  safeRelative,
  type PackageManifest,
} from "../shared/package";

export type Installed = {
  id: string;
  repo: string;
  commit?: string;
  version: string;
  hash: string;
  packageRoot: string;
  enabled: boolean;
  manifest: PackageManifest;
  /** Preference for future checks; independent of the installed release. */
  channel: "stable" | "prerelease";
  checkActivities?: string[];
  updateFailure?: GitHubFailure;
  updateCheckedAt?: number;
  installedChannel?: "stable" | "prerelease";
  release?: string;
  requestedRelease?: string;
  asset?: string;
  /** When the installed GitHub release was published (ms). */
  publishedAt?: number;
  /** When this version was installed (ms). */
  installedAt?: number;
  removed?: boolean;
  /** Installed from a local archive in a development profile; never update-checked. */
  local?: true;
  availableVersion?: string;
  availableChannel?: "stable" | "prerelease";
  availableCommit?: string;
  availableSince?: number;
  availablePublishedAt?: number;
  /** What the available release needs, kept only when the ToolBelt that found it couldn't run it. */
  availableNeeds?: Pick<PackageManifest, "protocol" | "requires" | "capabilities">;
  dataInitialized?: boolean;
  deleteDataPending?: boolean;
  dataSchema?: number;
  history?: {
    installed: Omit<Installed, "history">;
    snapshot: string;
    at: number;
  }[];
};
export type Registry = {
  formatVersion: 1;
  plugins: Record<string, Installed>;
  /**
   * Installation records this ToolBelt can't use (damaged, or written by another version), kept
   * as they were so nothing is lost: they don't run, Settings → Plugins says why, and a valid
   * record for the same plugin (reinstalling it) replaces them.
   */
  invalid?: Record<string, { record: unknown; error: string }>;
  seeded?: boolean;
  updateSchedule?: { lastChecked?: number; nextCheck?: number; error?: string };
};
export function recoveryChoiceId(choice: {
  installed: { hash: string };
  snapshot: string;
}) {
  return `${choice.installed.hash}:${basename(choice.snapshot)}`;
}
export type ReleaseDescriptor = {
  formatVersion: 1;
  id: string;
  version: string;
  repo: string;
  commit: string;
  packages: { target: string; asset: string; sha256: string; size: number }[];
};
export type Candidate = {
  notes?: string;
  /** Every release since the installed version, newest first, when reviewing an update. */
  releaseHistory?: import("../shared/release-history").ReleaseHistory;
  lease?: string;
  manifest: PackageManifest;
  hash: string;
  packageRoot: string;
  repo: string;
  commit?: string;
  release?: string;
  requestedRelease?: string;
  asset?: string;
  channel?: "stable" | "prerelease";
  /** When the GitHub release was published (ms). */
  publishedAt?: number;
  /** A local archive staged by a development profile. */
  local?: true;
};
export type RuntimeHooks = {
  prepare(id: string, reason: string): Promise<void>;
  stop(id: string): Promise<void>;
  probe(candidate: Candidate, dataDir: string): Promise<void>;
  activate(installed: Installed): Promise<void>;
  remove(id: string): void;
  /**
   * Deletes the plugin's secrets with its data (capability `secrets`). Logs its own failures:
   * removal goes on without them.
   */
  deleteSecrets?(installed: Installed): Promise<void>;
  /**
   * Forgets the plugin's service permissions with its data (capability `services`), and asks the
   * providers it used to delete what they keep for it (src/bun/service-grants.ts).
   */
  forgetServices?(installed: Installed): void;
  /**
   * Snapshots the plugin's data before an upgrade (`installed` is the version being replaced; the
   * plugin is stopped). Resolves once the data is cloned; never rejects (src/bun/history.ts).
   */
  snapshot?(installed: Installed): Promise<void>;
  /** Deletes the plugin's snapshots with its data, after any snapshot work in progress. */
  deleteHistory?(id: string): Promise<void>;
  /**
   * A restore stood: journal it (`toolbelt:restore`). Called again by startup recovery for a
   * committed restore whose transaction remained, so it must not journal the same `tx` twice.
   */
  restored?(record: RestoreRecord): void;
};
/** Who restored a plugin's data (the change journal's actor). */
export type RestoreActor = { kind: "person"; via: "window" | "popover" | "remote"; device?: string };
/** A restore that stood, for the change journal (`toolbelt:restore`); `tx` is the entry's event id. */
export type RestoreRecord = {
  id: string;
  tx: string;
  snapshot: string;
  actor: RestoreActor;
  at: number;
  /** Startup recovery reports a restore that stood before an interruption (it may be journaled already). */
  recovered?: true;
};
/** What a restore restores, from the history (src/bun/history.ts, `History.restoreSource`). */
export type RestoreSource = {
  /** The snapshot's id. */
  snapshot: string;
  /** The snapshot's data schema (null: unknown, taken as the current one) and plugin version. */
  schema: number | null;
  version?: string;
  actor?: RestoreActor;
  /** Runs the whole restore with no snapshot or prune of the plugin's history overlapping it. */
  exclusive<T>(work: () => Promise<T>): Promise<T>;
  /**
   * Snapshots the current data (reason `restore`; the plugin is stopped) as `installed` wrote it.
   * Throws to refuse the restore.
   */
  before(installed: Installed): Promise<void>;
  /** Rebuilds the snapshot into `staged` (which doesn't exist yet), with excluded folders from `current`. */
  rebuild(staged: string, current: string): Promise<void>;
  /** The restore didn't stand (after `before`): forget it. */
  abandoned?(): void;
};
export type RestoreOutcome = { tx: string; snapshot: string; migrated: boolean };
/**
 * How a snapshot with data `schema` can be restored by the installed version: as it is, through
 * the plugin's migration (an older schema it doesn't read), or not: a newer schema, or an older
 * one without a migration.
 */
export function restoreMigration(installed: Pick<Installed, "manifest" | "dataSchema">, schema: number | null): "none" | "migrate" | "newer" | "impossible" {
  const m = installed.manifest;
  if (schema === null || schema === (installed.dataSchema ?? m.data.schema)) return "none";
  if ((m.data.supports ?? [m.data.schema]).includes(schema)) return "none";
  if (schema > m.data.schema) return "newer";
  return m.migration ? "migrate" : "impossible";
}
/** The journal of a managed-data transaction, `plugins/transactions/<tx>/journal.json`. */
type TransactionJournal = {
  id: string;
  /** Absent for upgrades (and journals from before restores). */
  kind?: "restore";
  old: Installed | undefined;
  next: Installed;
  data: string;
  backup: string;
  staged: string;
  previous: string;
  hadData: boolean;
  phase: "prepared" | "promoting" | "committed";
  /** Restores: the snapshot restored and who restored it. */
  snapshot?: string;
  actor?: RestoreActor;
  at?: number;
};
type DataTransaction = {
  tx: string;
  dir: string;
  journal: TransactionJournal;
  /** The current data was renamed to `previous`. */
  movedOriginal: boolean;
  /** The staged data was renamed into place. */
  promoted: boolean;
};
const hash = (bytes: Uint8Array) =>
  new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
export function atomicJSON(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value, null, 2));
  const fd = openSync(temp, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, file);
  const directory = openSync(dirname(file), "r");
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}
export function readRegistry(root: string): Registry {
  const file = join(root, "plugins/registry.json");
  if (!existsSync(file)) return { formatVersion: 1, plugins: {} };
  return validateRegistry(JSON.parse(readFileSync(file, "utf8")), root);
}
/**
 * Checks the registry's shape, and each installation record on its own: a record that fails
 * moves to `invalid` instead of failing the registry, so one plugin can't stop ToolBelt.
 * `strict` (recovery journals) throws instead.
 */
function validateRegistry(value: any, root: string, strict = false): Registry {
  if (
    !value ||
    value.formatVersion !== 1 ||
    !value.plugins ||
    typeof value.plugins !== "object" ||
    Array.isArray(value.plugins) ||
    (value.invalid !== undefined && (!value.invalid || typeof value.invalid !== "object" || Array.isArray(value.invalid)))
  )
    throw new Error("Invalid plugin registry");
  const records: [string, unknown][] = [
    ...Object.entries(value.invalid ?? {}).map(([id, entry]) => [id, (entry as { record?: unknown } | null)?.record] as [string, unknown]),
    ...Object.entries(value.plugins),
  ];
  const plugins: Record<string, Installed> = {};
  const invalid: Record<string, { record: unknown; error: string }> = {};
  for (const [id, record] of records) {
    try {
      validateInstalled(id, record as Installed, root);
      plugins[id] = record as Installed;
      delete invalid[id];
    } catch (error) {
      if (strict) throw error;
      if (!plugins[id]) invalid[id] = { record, error: error instanceof Error ? error.message : String(error) };
    }
  }
  const { invalid: _, ...rest } = value;
  return { ...rest, plugins, ...(Object.keys(invalid).length ? { invalid } : {}) };
}
function validateInstalled(id: string, p: Installed, root: string) {
  if (!p || typeof p !== "object") throw new Error("Invalid installation record");
  {
    const manifest = parsePackageManifest(p.manifest);
    if (
      id !== manifest.id ||
      p.id !== id ||
      p.version !== manifest.version ||
      p.repo.toLowerCase() !== manifest.repo.toLowerCase() ||
      !/^[a-f0-9]{64}$/.test(p.hash) ||
      typeof p.enabled !== "boolean" ||
      !["stable", "prerelease"].includes(p.channel) ||
      resolve(p.packageRoot) !==
        resolve(root, "plugins/packages", id, `${p.version}-${p.hash}`)
    )
      throw new Error("Invalid installed plugin identity/path");
    if (p.local !== undefined && p.local !== true)
      throw new Error("Invalid local installation flag");
    if (p.checkActivities !== undefined && (!Array.isArray(p.checkActivities) || p.checkActivities.length > 3 || p.checkActivities.some(line => typeof line !== "string" || line.length > 20000))) throw new Error("Invalid plugin check activities");
    for (const channel of [p.installedChannel, p.availableChannel]) {
      if (channel !== undefined && !["stable", "prerelease"].includes(channel)) throw new Error("Invalid release channel");
    }
    if (p.requestedRelease !== undefined && (typeof p.requestedRelease !== "string" || !p.requestedRelease.trim() || p.requestedRelease.length > 1024)) throw new Error("Invalid requested release tag");
    for (const at of [p.publishedAt, p.installedAt, p.availablePublishedAt]) {
      if (at !== undefined && (typeof at !== "number" || !Number.isFinite(at) || at < 0)) throw new Error("Invalid plugin release time");
    }
    if (p.availableCommit !== undefined && !/^[a-f0-9]{40}$/.test(p.availableCommit)) throw new Error("Invalid available release commit");
    if (
      p.dataSchema !== undefined &&
      (!Number.isSafeInteger(p.dataSchema) || p.dataSchema < 0)
    )
      throw new Error("Invalid managed data schema");
    if (
      (p.dataInitialized !== undefined &&
        typeof p.dataInitialized !== "boolean") ||
      (p.deleteDataPending !== undefined &&
        typeof p.deleteDataPending !== "boolean")
    )
      throw new Error("Invalid data initialization state");
    if (
      p.history !== undefined &&
      (!Array.isArray(p.history) || p.history.length > 3)
    )
      throw new Error("Invalid recovery history");
    for (const history of p.history ?? []) {
      const previous = history.installed;
      const metadata = parsePackageManifest(previous.manifest);
      if (
        previous.id !== id ||
        metadata.id !== id ||
        previous.version !== metadata.version ||
        (previous.installedChannel !== undefined && !["stable", "prerelease"].includes(previous.installedChannel)) ||
        previous.repo.toLowerCase() !== p.repo.toLowerCase() ||
        !/^[a-f0-9]{64}$/.test(previous.hash) ||
        resolve(previous.packageRoot) !==
          resolve(
            root,
            "plugins/packages",
            id,
            `${previous.version}-${previous.hash}`,
          ) ||
        !Number.isFinite(history.at) ||
        !/^[a-f0-9-]{36}$/.test(basename(history.snapshot)) ||
        resolve(history.snapshot) !==
          resolve(root, "backups", id, basename(history.snapshot))
      )
        throw new Error("Invalid recovery selection/path");
    }
  }
}
export function checkCompatibility(m: PackageManifest, hostVersion = "0.1.0") {
  requireProtocol(m);
  if (!Bun.semver.satisfies(hostVersion, m.requires.host))
    throw new Error(`Plugin needs ToolBelt ${hostRangeText(m.requires.host)}; this is ${hostVersion}`);
  if (!Bun.semver.satisfies(Bun.version, m.requires.bun))
    throw new Error("Plugin requires another Bun version");
  if (
    !m.requires.platforms.includes("portable") &&
    !m.requires.platforms.includes(`${process.platform}-${process.arch}`)
  )
    throw new Error("Unsupported plugin platform");
  const missing = m.capabilities.required.filter(
    (c) => !(CAPABILITIES as readonly string[]).includes(c),
  );
  if (missing.length)
    throw new Error(`Unsupported required capabilities: ${missing.join(", ")}`);
}
/** Bounded tar reader. Reject links, special files, duplicate paths and extension headers. No publisher code executes. */
export function extractArchive(bytes: Uint8Array, target: string) {
  if (bytes.length > LIMITS.archiveBytes) throw new Error("Archive byte limit");
  const tar = gunzipSync(bytes, { maxOutputLength: LIMITS.expandedBytes });
  const seen = new Set<string>();
  let files = 0;
  let offset = 0;
  let ended = false;
  mkdirSync(target, { recursive: true });
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((x) => x === 0)) {
      if (
        offset + 512 > tar.length ||
        !tar.subarray(offset).every((x) => x === 0)
      )
        throw new Error("Invalid tar trailer");
      ended = true;
      break;
    }
    const text = (a: number, n: number) =>
      header
        .subarray(a, a + n)
        .toString()
        .split("\0")[0]!;
    const stored = parseInt(text(148, 8).trim(), 8);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i]!;
    if (stored !== sum) throw new Error("Invalid tar checksum");
    let name = [text(345, 155), text(0, 100)].filter(Boolean).join("/");
    while (name.startsWith("./")) name = name.slice(2);
    const type = text(156, 1) || "0";
    if (name === "" && type === "5") continue;
    if (type === "5") name = name.replace(/\/$/, "");
    safeRelative(name);
    if (seen.has(name) || ++files > LIMITS.files)
      throw new Error("Duplicate path or file limit");
    seen.add(name);
    if (!["0", "5"].includes(type))
      throw new Error("Archive links/special files are unsupported");
    const size = parseInt(text(124, 12).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + size > tar.length)
      throw new Error("Invalid tar size");
    if (type === "5" && size !== 0)
      throw new Error("Directory with file contents");
    const path = join(target, name);
    if (type === "5") mkdirSync(path, { recursive: true });
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, tar.subarray(offset, offset + size), {
        mode: parseInt(text(100, 8).trim() || "644", 8) & 0o777,
      });
    }
    offset += Math.ceil(size / 512) * 512;
  }
  if (
    !ended ||
    offset > tar.length ||
    !existsSync(join(target, "toolbelt.json"))
  )
    throw new Error("Incomplete plugin archive");
}
function validateFiles(root: string, m: PackageManifest) {
  for (const relative of [
    m.entry,
    ...Object.values(m.assets ?? {}),
    ...(m.migration ? [m.migration.entry] : []),
    ...(m.cli?.path ? [m.cli.path] : []),
  ]) {
    safeRelative(relative);
    const path = join(root, relative);
    if (!existsSync(path) || !lstatSync(path).isFile())
      throw new Error(`Missing package file: ${relative}`);
  }
}
export function verifyPackageBytes(
  root: string,
  candidate: Candidate,
  hostVersion = "0.1.0",
) {
  const bytes = new Uint8Array(
    readFileSync(join(root, "cache/packages", candidate.hash)),
  );
  if (hash(bytes) !== candidate.hash)
    throw new Error("Approved cached archive bytes changed");
  const expected = join(root, "plugins/staging", randomUUID());
  try {
    extractArchive(bytes, expected);
    const files = (root: string): Map<string, string> => {
      const out = new Map<string, string>();
      const walk = (dir: string, relative: string) => {
        for (const name of readdirSync(dir)) {
          const path = join(dir, name),
            key = relative ? `${relative}/${name}` : name,
            stat = lstatSync(path);
          if (stat.isSymbolicLink())
            throw new Error("Package path became a link");
          if (stat.isDirectory()) walk(path, key);
          else if (stat.isFile())
            out.set(key, hash(new Uint8Array(readFileSync(path))));
          else throw new Error("Package special file");
        }
      };
      walk(root, "");
      return out;
    };
    const wanted = files(expected),
      actual = files(candidate.packageRoot);
    if (
      wanted.size !== actual.size ||
      [...wanted].some(([file, digest]) => actual.get(file) !== digest)
    )
      throw new Error("Approved extracted package bytes changed");
    const manifest = parsePackageManifest(
      JSON.parse(readFileSync(join(expected, "toolbelt.json"), "utf8")),
    );
    if (JSON.stringify(manifest) !== JSON.stringify(candidate.manifest))
      throw new Error("Approved manifest changed");
    checkCompatibility(manifest, hostVersion);
  } finally {
    rmSync(expected, { recursive: true, force: true });
  }
}

export class PackageManager {
  private hostUpgrading = false;
  get upgradingHost() {
    return this.hostUpgrading;
  }
  beginHostUpgrade() {
    if (this.operations.size)
      throw new Error(
        "A plugin operation is in progress; try again after it completes",
      );
    this.hostUpgrading = true;
  }
  endHostUpgrade() {
    this.hostUpgrading = false;
  }
  readonly listeners = new Set<
    (id: string, phase: string, detail?: string) => void
  >();
  private report(id: string, phase: string, detail?: string) {
    for (const listener of this.listeners) {
      try {
        listener(id, phase, detail);
      } catch {}
    }
  }
  private operations = new Map<string, Promise<unknown>>();
  constructor(
    readonly root: string,
    private hooks: RuntimeHooks,
    readonly hostVersion = "0.1.0",
    private fault?: (point: string) => void,
    private environment?: Record<string, string | undefined>,
    /** Development profiles accept local archives, including rebuilt bytes of an installed version. */
    readonly development = false,
    /** Migrations run with `TOOLBELT_SANDBOX=1`, as the plugin processes do (src/bun/sandbox.ts). */
    readonly sandbox = false,
  ) {}
  /** Same-version byte changes are refused except for local archives in a development profile. */
  private replacesVersion(
    old: Installed | undefined,
    version: string,
    hash: string,
    local?: true,
  ) {
    if (!old || old.version !== version || old.hash === hash) return;
    if (local && this.development) return;
    throw new Error("Installed version asset bytes changed");
  }
  /** Why the plugin list can't be read at all, while it can't; plugins stay off meanwhile. */
  unreadable: string | undefined;
  /**
   * The plugin list. A damaged one reads as empty, so ToolBelt still starts; it stays on disk
   * untouched (save refuses to replace it) and `unreadable` says why.
   */
  registry(): Registry {
    try {
      const registry = readRegistry(this.root);
      this.unreadable = undefined;
      return registry;
    } catch (error) {
      this.unreadable = `ToolBelt couldn't read its plugin list (${join(this.root, "plugins/registry.json")}): ${error instanceof Error ? error.message : String(error)}. Plugins stay off until the file is fixed or removed.`;
      return { formatVersion: 1, plugins: {} };
    }
  }
  /** Writes the plugin list; never over one that can't be read. */
  save(registry: Registry) {
    readRegistry(this.root);
    atomicJSON(join(this.root, "plugins/registry.json"), registry);
    syncParents(join(this.root, "plugins"), this.root);
  }
  private serialize<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (this.hostUpgrading)
      return Promise.reject(
        new Error(
          "ToolBelt is preparing to update; plugin changes are temporarily deferred",
        ),
      );
    const previous = this.operations.get(id) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(run);
    this.operations.set(id, current);
    void current
      .finally(() => {
        if (this.operations.get(id) === current) this.operations.delete(id);
      })
      .catch(() => {});
    return current;
  }
  /**
   * Verifies an archive and keeps it as a candidate. `review`: a package this ToolBelt can't run
   * is staged too, so an update check or a review can say what it needs; `install` still refuses it.
   */
  async stage(
    bytes: Uint8Array,
    expectedHash: string,
    repo: string,
    options: { local?: boolean; review?: boolean } = {},
  ): Promise<Candidate> {
    if (options.local && !this.development)
      throw new Error("Local plugin archives are only accepted in a development profile");
    const local = options.local ? (true as const) : undefined;
    if (!/^[a-f0-9]{64}$/.test(expectedHash) || hash(bytes) !== expectedHash)
      throw new Error("Plugin archive checksum mismatch");
    const dir = join(this.root, "plugins/staging", randomUUID());
    try {
      extractArchive(bytes, dir);
      if (lstatSync(join(dir, "toolbelt.json")).size > 64 * 1024)
        throw new Error("Manifest size limit");
      const manifest = parsePackageManifest(
        JSON.parse(readFileSync(join(dir, "toolbelt.json"), "utf8")),
      );
      if (!options.review) checkCompatibility(manifest, this.hostVersion);
      validateFiles(dir, manifest);
      if (manifest.repo.toLowerCase() !== repo.toLowerCase())
        throw new Error("Package publisher/repository mismatch");
      const registry = this.registry();
      const old = registry.plugins[manifest.id];
      if (old && old.repo.toLowerCase() !== repo.toLowerCase())
        throw new Error("Plugin id belongs to another publisher");
      this.replacesVersion(old, manifest.version, expectedHash, local);
      const packageRoot = join(
        this.root,
        "plugins/packages",
        manifest.id,
        `${manifest.version}-${expectedHash}`,
      );
      mkdirSync(dirname(packageRoot), { recursive: true });
      if (!existsSync(packageRoot)) renameSync(dir, packageRoot);
      else rmSync(dir, { recursive: true, force: true });
      syncTree(packageRoot);
      syncParents(dirname(packageRoot), this.root);
      syncPath(join(this.root, "plugins/staging"));
      const cache = join(this.root, "cache/packages");
      mkdirSync(cache, { recursive: true });
      const cacheFile = join(cache, expectedHash);
      if (
        !existsSync(cacheFile) ||
        hash(new Uint8Array(readFileSync(cacheFile))) !== expectedHash
      ) {
        const pending = join(cache, `${expectedHash}-${randomUUID()}.tmp`);
        writeFileSync(pending, bytes);
        syncPath(pending);
        renameSync(pending, cacheFile);
      }
      syncPath(cacheFile);
      syncParents(cache, this.root);
      const lease = randomUUID();
      atomicJSON(join(this.root, "plugins/candidates", `${lease}.json`), {
        id: manifest.id,
        packageRoot,
        hash: expectedHash,
        expires: Date.now() + 10 * 60 * 1000,
      });
      return { manifest, repo, hash: expectedHash, packageRoot, lease, local };
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }
  async install(
    candidate: Candidate,
    approved: boolean,
    restoreSnapshot?: string,
  ) {
    if (!approved)
      throw new Error("Explicit publisher execution approval required");
    if (candidate.local && !this.development)
      throw new Error("Local plugin archives are only accepted in a development profile");
    return this.serialize(candidate.manifest.id, async () => {
      if (this.liveLeaseRoots(candidate.manifest.id).size)
        throw new Error(
          "Close this plugin's running command-line helpers before changing its managed data/version",
        );
      if (!existsSync(candidate.packageRoot))
        await this.stage(
          new Uint8Array(
            readFileSync(join(this.root, "cache/packages", candidate.hash)),
          ),
          candidate.hash,
          candidate.repo,
          { local: candidate.local },
        );
      verifyPackageBytes(this.root, candidate, this.hostVersion);
      const id = candidate.manifest.id,
        registry = this.registry(),
        old = registry.plugins[id];
      if (old && old.repo.toLowerCase() !== candidate.repo.toLowerCase())
        throw new Error("Publisher binding mismatch");
      this.replacesVersion(old, candidate.manifest.version, candidate.hash, candidate.local);
      const cli = candidate.manifest.cli?.command;
      if (
        cli &&
        Object.values(registry.plugins).some(
          (p) => p.id !== id && !p.removed && p.manifest.cli?.command === cli,
        )
      )
        throw new Error("Plugin CLI command collision");
      const data = join(this.root, "data", id);
      const hasData = existsSync(data) && old?.dataInitialized !== false;
      const next: Installed = {
        id,
        repo: candidate.repo,
        commit: candidate.commit,
        version: candidate.manifest.version,
        hash: candidate.hash,
        packageRoot: candidate.packageRoot,
        manifest: candidate.manifest,
        // An update or restore keeps a disabled plugin disabled; installing (or reinstalling a
        // removed one) turns it on.
        enabled: old && !old.removed ? old.enabled : true,
        dataInitialized: true,
        dataSchema:
          hasData &&
          !restoreSnapshot &&
          old &&
          (
            candidate.manifest.data.supports ?? [candidate.manifest.data.schema]
          ).includes(old.dataSchema ?? old.manifest.data.schema)
            ? (old.dataSchema ?? old.manifest.data.schema)
            : candidate.manifest.data.schema,
        channel: old?.channel ?? candidate.channel ?? "stable",
        installedChannel: candidate.channel,
        release: candidate.release,
        requestedRelease: candidate.requestedRelease,
        asset: candidate.asset,
        ...(candidate.publishedAt !== undefined ? { publishedAt: candidate.publishedAt } : {}),
        installedAt: Date.now(),
        ...(candidate.local ? { local: true as const } : {}),
      };
      const t = this.begin(id, { old, next, hadData: hasData });
      const { tx, dir: txDir, journal } = t;
      const { backup, staged } = journal;
      let prepared = false;
      let committed = false;
      try {
        await this.hooks.prepare(id, "upgrade");
        prepared = true;
        this.report(id, "stopping");
        await this.hooks.stop(id);
        // History continues across the upgrade: a snapshot of the data as the old version left it.
        if (hasData && old) await this.hooks.snapshot?.(old).catch(() => {});
        if (hasData) {
          cpSync(data, backup, { recursive: true });
          cpSync(restoreSnapshot ?? data, staged, { recursive: true });
          syncTree(backup);
          syncParents(dirname(backup), this.root);
        } else mkdirSync(staged, { recursive: true });
        this.fault?.("snapshot-synced");
        this.report(id, "migrating");
        if (!restoreSnapshot)
          await this.migrate(
            candidate,
            hasData ? old : undefined,
            staged,
            backup,
            tx,
          );
        this.report(id, "starting");
        await this.hooks.probe(candidate, staged);
        await this.promote(t, async () => {
          if (next.enabled) await this.hooks.activate(next);
        });
        if (old && hasData) {
          const { history, ...previousInstalled } = old;
          next.history = [
            ...(history ?? []),
            { installed: previousInstalled, snapshot: backup, at: Date.now() },
          ].slice(-3);
        }
        const fresh = this.registry();
        fresh.plugins[id] = next;
        this.save(fresh);
        this.fault?.("registry-committed");
        this.commitTransaction(t);
        committed = true;
        this.fault?.("journal-committed");
        rmSync(txDir, { recursive: true, force: true });
        this.report(id, next.enabled ? "ready" : "disabled");
        this.releaseCandidate(candidate);
        try {
          this.collectPackages(id);
        } catch (error) {
          this.report(
            id,
            "ready",
            `Deferred package cleanup: ${String(error)}`,
          );
        }
        return next;
      } catch (error) {
        if (committed) {
          this.report(
            id,
            "ready",
            `Deferred transaction cleanup: ${String(error)}`,
          );
          return next;
        }
        this.report(id, "failed", String(error));
        if (!prepared) {
          rmSync(txDir, { recursive: true, force: true });
          throw error;
        }
        await this.hooks.stop(id);
        this.undoData(t);
        const fresh = this.registry();
        if (old) {
          fresh.plugins[id] = old;
          this.save(fresh);
          if (old.enabled) await this.hooks.activate(old);
        } else {
          delete fresh.plugins[id];
          this.save(fresh);
          this.hooks.remove(id);
        }
        rmSync(txDir, { recursive: true, force: true });
        throw error;
      }
    });
  }
  /**
   * Starts a managed-data transaction: `plugins/transactions/<tx>/` with its journal in phase
   * `prepared`, synced. Upgrades and restores share it, and startup recovery reads it.
   */
  private begin(
    id: string,
    fields: Pick<TransactionJournal, "old" | "next" | "hadData"> &
      Partial<Pick<TransactionJournal, "kind" | "snapshot" | "actor" | "at">>,
  ): DataTransaction {
    const tx = randomUUID(),
      dir = join(this.root, "plugins/transactions", tx),
      backup = join(this.root, "backups", id, tx);
    mkdirSync(dir, { recursive: true });
    mkdirSync(dirname(backup), { recursive: true });
    const journal: TransactionJournal = {
      id,
      ...(fields.kind ? { kind: fields.kind } : {}),
      old: fields.old,
      next: fields.next,
      data: join(this.root, "data", id),
      backup,
      staged: join(dir, "data"),
      previous: join(dir, "previous"),
      hadData: fields.hadData,
      phase: "prepared",
      ...(fields.snapshot ? { snapshot: fields.snapshot } : {}),
      ...(fields.actor ? { actor: fields.actor } : {}),
      ...(fields.at !== undefined ? { at: fields.at } : {}),
    };
    atomicJSON(join(dir, "journal.json"), journal);
    syncParents(dir, this.root);
    return { tx, dir, journal, movedOriginal: false, promoted: false };
  }
  /**
   * Swaps the staged data in, durably: syncs the staged tree, journals `promoting`, renames the
   * current data to `previous` and the staged data to `data` with synced parents, runs `activate`
   * and syncs the final data. A crash before `commitTransaction` rolls back at the next start.
   */
  private async promote(t: DataTransaction, activate: () => Promise<void>) {
    const { data, staged, previous } = t.journal;
    syncTree(staged);
    syncParents(t.dir, this.root);
    this.fault?.("candidate-synced");
    t.journal.phase = "promoting";
    atomicJSON(join(t.dir, "journal.json"), t.journal);
    mkdirSync(dirname(data), { recursive: true });
    if (existsSync(data)) {
      renameSync(data, previous);
      t.movedOriginal = true;
      syncPath(dirname(data));
      syncPath(t.dir);
      this.fault?.("previous-renamed");
    }
    renameSync(staged, data);
    t.promoted = true;
    syncPath(t.dir);
    syncPath(dirname(data));
    this.fault?.("candidate-promoted");
    await activate();
    syncTree(data);
    syncParents(dirname(data), this.root);
  }
  /** Journals `committed`: from here on the transaction stands, even if cleanup is interrupted. */
  private commitTransaction(t: DataTransaction) {
    t.journal.phase = "committed";
    atomicJSON(join(t.dir, "journal.json"), t.journal);
  }
  /** Puts the data from before the transaction back (the plugin is stopped). */
  private undoData(t: DataTransaction) {
    const { data, previous } = t.journal;
    if (t.promoted) rmSync(data, { recursive: true, force: true });
    if (t.movedOriginal && existsSync(previous)) renameSync(previous, data);
    if (existsSync(data)) syncTree(data);
    syncParents(dirname(data), this.root);
    syncPath(t.dir);
  }
  /**
   * Replaces a plugin's data with a snapshot's (docs/architecture.md, "History"), as an upgrade
   * replaces it: prepare (reason `restore`; a refusal leaves the plugin running), stop, the
   * pre-restore snapshot, a recovery backup, the snapshot rebuilt in transaction staging, the
   * plugin's migration when the snapshot's schema is older, a `probe` start, the durable swap and
   * an `active` start. A failure keeps the current data. The whole restore runs in `exclusive`
   * (the history's queue for the plugin), inside this plugin's package operations.
   */
  async restoreData(id: string, source: RestoreSource): Promise<RestoreOutcome> {
    return this.serialize(id, () =>
      source.exclusive(async () => {
        const installed = this.registry().plugins[id];
        if (!installed || installed.removed) throw new Error("The plugin isn't installed");
        if (this.liveLeaseRoots(id).size)
          throw new Error(
            "Close this plugin's running command-line helpers before restoring its data",
          );
        verifyPackageBytes(this.root, installed, this.hostVersion);
        const m = installed.manifest;
        const current = installed.dataSchema ?? m.data.schema;
        const from = source.schema ?? current;
        const migration = restoreMigration(installed, source.schema);
        // The schema the restored data has: the migration's target, else the snapshot's.
        const schema = migration === "migrate" ? m.data.schema : from;
        if (migration === "newer")
          throw new Error(`The snapshot's data (schema ${from}) is newer than this version of the plugin uses (${current})`);
        if (migration === "impossible")
          throw new Error(`This version of the plugin can't read the snapshot's data (schema ${from}) and has no migration`);
        const data = join(this.root, "data", id);
        const hadData = existsSync(data);
        const actor: RestoreActor = source.actor ?? { kind: "person", via: "window" };
        const at = Date.now();
        const t = this.begin(id, { kind: "restore", old: installed, next: installed, hadData, snapshot: source.snapshot, actor, at });
        const { tx, dir: txDir, journal } = t;
        const candidate: Candidate = { ...installed };
        let prepared = false;
        let committed = false;
        try {
          await this.hooks.prepare(id, "restore");
          prepared = true;
          this.report(id, "stopping");
          await this.hooks.stop(id);
          // The current data, as a snapshot: the restore can itself be undone.
          await source.before(installed);
          if (hadData) {
            cpSync(data, journal.backup, { recursive: true });
            syncTree(journal.backup);
            syncParents(dirname(journal.backup), this.root);
          }
          this.report(id, "restoring");
          await source.rebuild(journal.staged, data);
          this.fault?.("snapshot-synced");
          if (migration === "migrate") {
            this.report(id, "migrating");
            // The migration reads the snapshot's files from a copy and rewrites the staged ones.
            const original = join(txDir, "source");
            cpSync(journal.staged, original, { recursive: true });
            await this.migrate(candidate, { ...installed, version: source.version ?? installed.version, dataSchema: from }, journal.staged, original, tx);
            rmSync(original, { recursive: true, force: true });
          }
          this.report(id, "starting");
          await this.hooks.probe(candidate, journal.staged);
          await this.promote(t, async () => {
            if (installed.enabled) await this.hooks.activate(installed);
          });
          if (schema !== current) {
            const fresh = this.registry();
            if (fresh.plugins[id]) fresh.plugins[id] = { ...fresh.plugins[id]!, dataSchema: schema };
            this.save(fresh);
            this.fault?.("registry-committed");
          }
          this.commitTransaction(t);
          committed = true;
          this.fault?.("journal-committed");
          this.hooks.restored?.({ id, tx, snapshot: source.snapshot, actor, at });
          this.fault?.("restore-journaled");
          // The recovery backup isn't needed once the restore stands: the history has the data.
          rmSync(journal.backup, { recursive: true, force: true });
          rmSync(txDir, { recursive: true, force: true });
          syncPath(dirname(txDir));
          this.report(id, installed.enabled ? "ready" : "disabled");
          return { tx, snapshot: source.snapshot, migrated: migration === "migrate" };
        } catch (error) {
          if (committed) {
            this.report(id, "ready", `Deferred transaction cleanup: ${String(error)}`);
            return { tx, snapshot: source.snapshot, migrated: migration === "migrate" };
          }
          if (!prepared) {
            rmSync(txDir, { recursive: true, force: true });
            throw error;
          }
          this.report(id, "failed", String(error));
          await this.hooks.stop(id);
          this.undoData(t);
          this.restoreSchema(id, installed);
          try {
            source.abandoned?.();
          } catch {}
          rmSync(journal.backup, { recursive: true, force: true });
          rmSync(txDir, { recursive: true, force: true });
          if (installed.enabled) await this.hooks.activate(installed).catch(() => {});
          this.report(id, installed.enabled ? "ready" : "disabled", `Restore failed: ${String(error)}`);
          throw error;
        }
      }),
    );
  }
  /** After a restore that didn't stand: the registry's data schema as it was (nothing else changes). */
  private restoreSchema(id: string, old: Installed) {
    const fresh = this.registry(),
      record = fresh.plugins[id];
    if (!record || record.dataSchema === old.dataSchema) return;
    const { dataSchema: _, ...rest } = record;
    fresh.plugins[id] = old.dataSchema === undefined ? rest : { ...rest, dataSchema: old.dataSchema };
    this.save(fresh);
  }
  private async migrate(
    candidate: Candidate,
    old: Installed | undefined,
    targetDir: string,
    sourceDir: string,
    transactionId: string,
  ) {
    const m = candidate.manifest;
    if (
      old &&
      (m.data.supports ?? [m.data.schema]).includes(
        old.dataSchema ?? old.manifest.data.schema,
      )
    )
      return;
    if (!m.migration) {
      if (!old) return;
      throw new Error("Schema change requires migration entrypoint");
    }
    const proc = Bun.spawn(
      [process.execPath, join(candidate.packageRoot, m.migration.entry)],
      {
        cwd: candidate.packageRoot,
        detached: true,
        env: {
          ...runtimeEnv(candidate, targetDir, this.environment),
          TOOLBELT_CONFIG_DIR: this.root,
          ...sandboxEnv(this.sandbox),
        },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    proc.stdin.write(
      JSON.stringify({
        type: "migrate",
        transactionId,
        fromVersion: old?.version ?? null,
        toVersion: m.version,
        fromSchema: old?.dataSchema ?? old?.manifest.data.schema ?? null,
        toSchema: m.data.schema,
        sourceDir,
        targetDir,
      }) + "\n",
    );
    proc.stdin.end();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => {
          const [stdout, error] = await Promise.all([
            boundedText(proc.stdout, LIMITS.logs),
            boundedText(proc.stderr, LIMITS.logs),
          ]);
          const code = await proc.exited;
          const messages = stdout
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line));
          if (code || messages.at(-1)?.type !== "migration-complete")
            throw new Error(`Migration failed: ${error || stdout}`);
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Migration timed out")),
            LIMITS.migrationMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      await terminateOwned(proc);
    }
  }
  async enabled(id: string, enabled: boolean) {
    return this.serialize(id, async () => {
      const registry = this.registry(),
        p = registry.plugins[id];
      if (!p || p.removed) throw new Error("Plugin not installed");
      if (enabled) {
        checkCompatibility(p.manifest, this.hostVersion);
        verifyPackageBytes(this.root, p, this.hostVersion);
        await this.hooks.activate(p);
      } else {
        await this.hooks.prepare(id, "disable");
        await this.hooks.stop(id);
        this.hooks.remove(id);
      }
      p.enabled = enabled;
      const fresh = this.registry();
      fresh.plugins[id] = p;
      this.save(fresh);
    });
  }
  async restore(id: string, choiceId: string) {
    const current = this.registry().plugins[id];
    if (!current) throw new Error("Invalid recovery choice");
    const choice = current.history?.find(
      (choice) => recoveryChoiceId(choice) === choiceId,
    );
    if (!choice) throw new Error("Recovery choice expired");
    const compatible = (
      choice.installed.manifest.data.supports ?? [
        choice.installed.manifest.data.schema,
      ]
    ).includes(current.dataSchema ?? current.manifest.data.schema);
    if (!compatible && !existsSync(choice.snapshot))
      throw new Error("Matching data snapshot unavailable");
    if (!existsSync(choice.installed.packageRoot))
      await this.stage(
        new Uint8Array(
          readFileSync(
            join(this.root, "cache/packages", choice.installed.hash),
          ),
        ),
        choice.installed.hash,
        current.repo,
      );
    return this.install(
      { ...choice.installed, repo: current.repo, channel: choice.installed.installedChannel },
      true,
      compatible ? undefined : choice.snapshot,
    );
  }
  async remove(id: string, deleteData = false) {
    return this.serialize(id, async () => {
      const registry = this.registry(),
        p = registry.plugins[id];
      if (!p) return;
      if (deleteData && this.liveLeaseRoots(id).size)
        throw new Error(
          "Close this plugin's running command-line helpers before deleting its managed data",
        );
      await this.hooks.prepare(id, "remove");
      await this.hooks.stop(id);
      this.hooks.remove(id);
      p.enabled = false;
      p.removed = true;
      if (deleteData) {
        p.dataInitialized = false;
        p.deleteDataPending = true;
      }
      const fresh = this.registry();
      fresh.plugins[id] = p;
      this.save(fresh);
      if (deleteData) {
        rmSync(join(this.root, "data", id), {
          recursive: true,
          force: true,
        });
        const parent = join(this.root, "data");
        if (existsSync(parent)) syncParents(parent, this.root);
        await this.deleteHistory(id);
        await this.deleteSecrets(p);
        this.forgetServices(p);
        const completed = this.registry();
        completed.plugins[id]!.deleteDataPending = false;
        this.save(completed);
      }
      this.collectPackages(id);
    });
  }
  /** A plugin's snapshots (`history/<id>/`) go with its data; failing to delete them never stops the removal. */
  private async deleteHistory(id: string) {
    try {
      await this.hooks.deleteHistory?.(id);
      rmSync(join(this.root, "history", id), { recursive: true, force: true });
    } catch (error) {
      console.error(`[${id}] history: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  /** A plugin's secrets go with its data; failing to delete them never stops the removal. */
  private async deleteSecrets(p: Installed) {
    try {
      await this.hooks.deleteSecrets?.(p);
    } catch (error) {
      console.error(`[${p.id}] secrets: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  /** Its service permissions go with its data; failing to forget them never stops the removal. */
  private forgetServices(p: Installed) {
    try {
      this.hooks.forgetServices?.(p);
    } catch (error) {
      console.error(`[${p.id}] services: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  /** Live helper leases pin immutable versions. Stale leases and unreferenced code are collected. */
  private liveLeaseRoots(id: string) {
    const roots = new Set<string>(),
      leases = join(this.root, "plugins/leases", id);
    if (existsSync(leases))
      for (const file of readdirSync(leases)) {
        const path = join(leases, file);
        try {
          const lease = JSON.parse(readFileSync(path, "utf8"));
          if (
            !Number.isSafeInteger(lease.pid) ||
            lease.pid < 1 ||
            typeof lease.packageRoot !== "string"
          )
            throw new Error("Invalid lease");
          process.kill(lease.pid, 0);
          roots.add(lease.packageRoot);
        } catch {
          rmSync(path, { force: true });
        }
      }
    return roots;
  }
  releaseCandidate(candidate: Candidate) {
    if (candidate.lease && /^[a-f0-9-]{36}$/.test(candidate.lease))
      rmSync(join(this.root, "plugins/candidates", `${candidate.lease}.json`), {
        force: true,
      });
  }
  collectCandidates() {
    const root = join(this.root, "plugins/packages");
    if (existsSync(root))
      for (const id of readdirSync(root))
        if (/^[a-z0-9][a-z0-9-]*$/.test(id) && !this.operations.has(id))
          this.collectPackages(id);
  }
  collectPackages(id: string) {
    const registry = this.registry(),
      installed = registry.plugins[id];
    const retained = new Set<string>();
    const candidates = join(this.root, "plugins/candidates");
    if (existsSync(candidates))
      for (const file of readdirSync(candidates)) {
        const path = join(candidates, file);
        try {
          const candidate = JSON.parse(readFileSync(path, "utf8"));
          if (
            !Number.isFinite(candidate.expires) ||
            candidate.expires <= Date.now()
          )
            throw new Error("Expired candidate");
          if (candidate.id === id && typeof candidate.packageRoot === "string")
            retained.add(candidate.packageRoot);
        } catch {
          rmSync(path, { force: true });
        }
      }
    if (installed && !installed.removed) {
      retained.add(installed.packageRoot);
      for (const history of installed.history ?? [])
        retained.add(history.installed.packageRoot);
    }
    for (const path of this.liveLeaseRoots(id)) retained.add(path);
    const packages = join(this.root, "plugins/packages", id);
    if (existsSync(packages))
      for (const name of readdirSync(packages)) {
        const path = join(packages, name);
        if (!retained.has(path)) rmSync(path, { recursive: true, force: true });
      }
    const backups = join(this.root, "backups", id);
    const quarantine = join(this.root, "plugins/quarantine-transactions"),
      quarantined = new Set(
        existsSync(quarantine) ? readdirSync(quarantine) : [],
      );
    const snapshots = new Set(
      installed && !installed.removed
        ? (installed.history ?? []).map((h) => h.snapshot)
        : [],
    );
    if (existsSync(backups))
      for (const name of readdirSync(backups)) {
        const path = join(backups, name);
        if (!snapshots.has(path) && !quarantined.has(name))
          rmSync(path, { recursive: true, force: true });
      }
  }
  readonly recoveryWarnings: string[] = [];
  async recover() {
    const quarantine = join(this.root, "plugins/quarantine-transactions");
    if (existsSync(quarantine) && readdirSync(quarantine).length)
      this.recoveryWarnings.push(
        `${readdirSync(quarantine).length} quarantined recovery transaction(s) retained for review`,
      );
    const pending = this.registry();
    let changed = false;
    for (const p of Object.values(pending.plugins))
      if (p.deleteDataPending) {
        const data = join(this.root, "data", p.id);
        rmSync(data, { recursive: true, force: true });
        if (existsSync(dirname(data))) syncParents(dirname(data), this.root);
        await this.deleteHistory(p.id);
        await this.deleteSecrets(p);
        this.forgetServices(p);
        p.dataInitialized = false;
        p.deleteDataPending = false;
        changed = true;
      }
    if (changed) this.save(pending);
    const root = join(this.root, "plugins/transactions");
    if (!existsSync(root)) {
      this.collectCandidates();
      return;
    }
    for (const tx of readdirSync(root)) {
      const txDir = join(root, tx),
        file = join(txDir, "journal.json");
      if (!existsSync(file)) {
        rmSync(txDir, { recursive: true, force: true });
        continue;
      }
      let j: any;
      try {
        if (lstatSync(file).size > 2 * 1024 * 1024)
          throw new Error("Journal size limit");
        j = JSON.parse(readFileSync(file, "utf8"));
        if (
          !j ||
          typeof j !== "object" ||
          !/^[a-z0-9][a-z0-9-]*$/.test(j.id) ||
          j.data !== join(this.root, "data", j.id) ||
          j.backup !== join(this.root, "backups", j.id, tx) ||
          j.staged !== join(txDir, "data") ||
          j.previous !== join(txDir, "previous") ||
          !["prepared", "promoting", "committed"].includes(j.phase) ||
          j.next?.id !== j.id ||
          (j.old && j.old.id !== j.id) ||
          (j.kind !== undefined && j.kind !== "restore") ||
          (j.kind === "restore" &&
            (!j.old ||
              j.old.hash !== j.next.hash ||
              typeof j.snapshot !== "string" ||
              !/^\d{8}T\d{9}Z-\d+$/.test(j.snapshot) ||
              !Number.isFinite(j.at) ||
              j.actor?.kind !== "person" ||
              !["window", "popover", "remote"].includes(j.actor?.via)))
        )
          throw new Error("Journal structure/path mismatch");
        validateRegistry(
          { formatVersion: 1, plugins: { [j.id]: j.next } },
          this.root,
          true,
        );
        if (j.old)
          validateRegistry(
            { formatVersion: 1, plugins: { [j.id]: j.old } },
            this.root,
            true,
          );
      } catch (error) {
        const quarantine = join(this.root, "plugins/quarantine-transactions");
        mkdirSync(quarantine, { recursive: true });
        renameSync(txDir, join(quarantine, tx));
        syncParents(quarantine, this.root);
        syncPath(root);
        const warning = `Recovery journal ${tx} quarantined: ${String(error)}`;
        this.recoveryWarnings.push(warning);
        this.report("registry", "failed", warning);
        continue;
      }
      if (j.phase !== "committed") {
        if (j.phase === "promoting") {
          if (existsSync(j.previous)) {
            rmSync(j.data, { recursive: true, force: true });
            renameSync(j.previous, j.data);
          } else if ((j.hadData ?? !!j.old) && existsSync(j.backup)) {
            rmSync(j.data, { recursive: true, force: true });
            cpSync(j.backup, j.data, { recursive: true });
          } else if (!(j.hadData ?? !!j.old))
            rmSync(j.data, { recursive: true, force: true });
          else
            throw new Error(
              `Recovery snapshot missing for ${j.id}; journal retained`,
            );
          if (existsSync(j.data)) syncTree(j.data);
          syncParents(dirname(j.data), this.root);
          syncPath(txDir);
        }
        // A restore changed no registry record but, maybe, its data schema.
        if (j.kind === "restore") this.restoreSchema(j.id, j.old);
        else {
          const registry = this.registry();
          if (j.old) registry.plugins[j.id] = j.old;
          else delete registry.plugins[j.id];
          this.save(registry);
        }
      } else if (j.kind === "restore")
        // A restore that stood: journaled, unless that happened before the interruption.
        this.hooks.restored?.({ id: j.id, tx, snapshot: j.snapshot, actor: j.actor, at: j.at, recovered: true });
      rmSync(txDir, { recursive: true, force: true });
      syncPath(root);
    }
    this.collectCandidates();
  }
}
export async function boundedText(
  stream: ReadableStream<Uint8Array>,
  limit: number,
) {
  let text = "";
  for await (const chunk of stream) {
    text += new TextDecoder().decode(chunk);
    if (Buffer.byteLength(text) > limit) throw new Error("Output byte limit");
  }
  return text;
}
export function runtimeEnv(
  candidate: Pick<Candidate, "manifest" | "packageRoot">,
  data: string,
  base: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of [
    "HOME",
    "PATH",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "TERM",
    "SHELL",
    "USER",
    "TOOLBELT_CONFIG_DIR",
    "TOOLBELT_PS_HOME",
  ])
    if (base[key]) env[key] = base[key]!;
  return {
    ...env,
    TOOLBELT_PLUGIN: candidate.manifest.id,
    TOOLBELT_PLUGIN_VERSION: candidate.manifest.version,
    TOOLBELT_PROTOCOL: "1",
    TOOLBELT_PACKAGE_ROOT: candidate.packageRoot,
    TOOLBELT_DATA_DIR: data,
  };
}
