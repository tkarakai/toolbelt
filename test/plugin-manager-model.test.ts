import { expect, test } from "bun:test";
import { updateReady } from "../src/shared/plugin-inspection";
import {
  canInstall,
  canRecover,
  isActivePhase,
  pluginCheckResult,
  matchesFilter,
  matchesSearch,
  hasIssue,
  activitySummary,
  type Candidate,
} from "../src/ui/plugin-manager-model";
test("publisher approval cannot bypass missing or incompatible compatibility review", () => {
  const c: Candidate = {
    token: "review",
    id: "fixture",
    name: "Fixture",
    version: "1.0.0",
    repo: "fixture/plugin",
    hash: "a".repeat(64),
  };
  expect(canInstall(c)).toBe(false);
  expect(
    canInstall({
      ...c,
      compatibility: { compatible: false, summary: "Unsupported host" },
    }),
  ).toBe(false);
  expect(
    canInstall({
      ...c,
      compatibility: { compatible: true, summary: "Compatible" },
    }),
  ).toBe(true);
});
test("incompatible older code requires matching snapshot", () => {
  expect(canRecover({ id: "old", version: "1", schemaCompatible: false })).toBe(
    false,
  );
  expect(canRecover({ id: "old", version: "1", schemaCompatible: true })).toBe(
    true,
  );
  expect(
    canRecover({
      id: "snapshot",
      version: "1",
      schemaCompatible: false,
      snapshotAt: 1000,
    }),
  ).toBe(true);
});
test("all mutating lifecycle phases block conflicting actions", () => {
  for (const phase of [
    "downloading",
    "verifying",
    "starting",
    "migrating",
    "stopping",
    "updating",
    "removing",
  ] as const)
    expect(isActivePhase(phase)).toBe(true);
  for (const phase of ["ready", "failed", "quarantined", "disabled"] as const)
    expect(isActivePhase(phase)).toBe(false);
});

test("manual update recovery follows each plugin's latest check, not runtime activity", async () => {
  const { updateCheckFailed } = await import("../src/ui/plugin-manager-model");
  const failure = "today · Update check failed: GitHub answered 403";
  expect(updateCheckFailed({ checkActivities: [failure] })).toBe(true);
  expect(updateCheckFailed({ logs: [failure, "today · ready"] })).toBe(true);
  expect(updateCheckFailed({ logs: [failure, "today · Update check succeeded: already up to date"] })).toBe(false);
  expect(updateCheckFailed({ logs: [failure, "today · Update available: 2.0.0"] })).toBe(false);
  expect(updateCheckFailed({ logs: ["today · Runtime failure: crash"] })).toBe(false);
  expect(updateCheckFailed({})).toBe(false);
});

test("a manual plugin check says what it found, including nothing new", () => {
  const p = (name: string, extra: Record<string, unknown> = {}) => ({ manifest: { name } as never, ...extra });
  expect(pluginCheckResult([p("Processes"), p("Upkeep")])).toEqual({ kind: "current", title: "All plugins are up to date", description: "Processes · Upkeep" });
  expect(pluginCheckResult([p("Processes")]).title).toBe("Processes is up to date");
  expect(pluginCheckResult([p("Processes", { availableVersion: "0.1.3" }), p("Upkeep")])).toEqual({ kind: "updates", title: "Update available for Processes", description: "Processes 0.1.3" });
  expect(pluginCheckResult([p("Processes", { updateFailure: { kind: "quota" } }), p("Upkeep")])).toEqual({ kind: "failed", title: "Couldn’t check Processes", description: "The other plugins are up to date." });
  expect(pluginCheckResult([p("Gone", { removed: true })]).kind).toBe("none");
  // One plugin's own check names it when it fails.
  expect(pluginCheckResult([p("Upkeep", { updateFailure: { kind: "quota" } })])).toEqual({ kind: "failed", title: "Couldn’t check Upkeep", description: undefined });
  expect(pluginCheckResult([p("Processes", { updateFailure: { kind: "quota" } }), p("Upkeep", { updateFailure: { kind: "quota" } })]).title).toBe("Couldn’t check plugin updates");
});

test("an update this ToolBelt can't run is neither a failed check nor an available update", () => {
  const p = (name: string, extra: Record<string, unknown> = {}) => ({ manifest: { name } as never, ...extra });
  const world = p("World", { availableVersion: "0.9.0", availableBlocked: "Needs ToolBelt 0.55.0 or newer" });
  const money = p("Money", { availableVersion: "0.5.0", availableBlocked: "Needs ToolBelt 0.55.0 or newer" });
  expect(pluginCheckResult([world])).toEqual({ kind: "blocked", title: "World 0.9.0 can’t be installed yet", description: "Needs ToolBelt 0.55.0 or newer" });
  expect(pluginCheckResult([world, money, p("Upkeep")])).toEqual({ kind: "blocked", title: "2 plugin updates can’t be installed yet", description: "World 0.9.0: needs ToolBelt 0.55.0 or newer · Money 0.5.0: needs ToolBelt 0.55.0 or newer" });
  expect(pluginCheckResult([world, p("Agent", { availableVersion: "0.21.0" })])).toEqual({ kind: "updates", title: "Update available for Agent", description: "Agent 0.21.0 · World 0.9.0: needs ToolBelt 0.55.0 or newer" });
  expect(pluginCheckResult([world, p("Agent", { updateFailure: { kind: "quota" } })])).toMatchObject({ kind: "failed", title: "Couldn’t check Agent", description: "World 0.9.0: needs ToolBelt 0.55.0 or newer" });
  expect(updateReady({ availableVersion: "0.9.0", availableBlocked: "Needs ToolBelt 0.55.0 or newer" })).toBe(false);
  expect(updateReady({ availableVersion: "0.9.0" })).toBe(true);
  expect(updateReady({ availableVersion: "0.9.0", removed: true })).toBe(false);
});

test("the installed list's filters and search", () => {
  const p = (extra: Record<string, unknown> = {}) => ({ id: "upkeep", repo: "tkarakai/toolbelt-upkeep", manifest: { name: "Upkeep" } as never, enabled: true, ...extra });
  const old = { protocol: { ok: false } } as never, current = { protocol: { ok: true } } as never;
  expect(matchesFilter(p(), "all")).toBe(true);
  expect(matchesFilter(p({ availableVersion: "2.0.0" }), "updates")).toBe(true);
  expect(matchesFilter(p(), "updates")).toBe(false);
  expect(matchesFilter(p({ enabled: false }), "disabled")).toBe(true);
  expect(matchesFilter(p({ local: true }), "local")).toBe(true);
  expect(matchesFilter(p(), "local")).toBe(false);
  // Issues: a failed check, a version this ToolBelt won't start (only while enabled), a failed plugin.
  expect(hasIssue(p({ updateFailure: { kind: "quota" } }))).toBe(true);
  expect(hasIssue(p({ inspection: old }))).toBe(true);
  expect(hasIssue(p({ inspection: old, enabled: false }))).toBe(false);
  expect(hasIssue(p({ inspection: current }))).toBe(false);
  expect(hasIssue(p({ phase: "quarantined" }))).toBe(true);
  expect(matchesFilter(p({ phase: "failed" }), "issues")).toBe(true);
  expect(matchesSearch(p(), "")).toBe(true);
  expect(matchesSearch(p(), "  UPK ")).toBe(true);
  expect(matchesSearch(p(), "tkarakai/")).toBe(true);
  expect(matchesSearch(p(), "ontrack")).toBe(false);
});

test("a plugin's latest activity reads as its kind, without IDs or error text", () => {
  expect(activitySummary("12/2/2026, 7:26:45 PM · Runtime failure upkeep (tkarakai/toolbelt-upkeep): Error: Plugin needs an update", "upkeep")).toBe("Runtime failure");
  expect(activitySummary("12/2/2026, 7:26:45 PM · Update available: 0.6.0", "upkeep")).toBe("Update available");
  expect(activitySummary("12/2/2026, 7:26:45 PM · Update check failed: upkeep (tkarakai/toolbelt-upkeep): quota", "upkeep")).toBe("Update check failed");
  expect(activitySummary("ready", "x.y")).toBe("ready");
  expect(activitySummary(`today · ${"a".repeat(80)}`, "x")).toHaveLength(60);
});
