/** Whether a package's requirements are met by this host (see src/bun/plugin-inspection.ts). */
export type PluginCompatibility = {
  /** Every requirement below is met by this host. */
  compatible: boolean;
  protocol: { plugin: number; host: number; ok: boolean };
  host: { requires: string; version: string; ok: boolean };
  bun: { requires: string; version: string; ok: boolean };
  platforms: { declared: string[]; current: string; ok: boolean };
  capabilities: {
    required: { id: string; supported: boolean }[];
    optional: { id: string; supported: boolean }[];
  };
};
/** Compatibility facts about an installed plugin, shown in Settings → Plugins. */
export type PluginInspection = PluginCompatibility & {
  /** `agent.access` as the plugin declares it; undefined when it doesn't declare one. */
  agentAccess?: "none" | "read" | "act";
  /** SDK version the running plugin reported when it started; undefined until it has started. */
  sdk?: string;
  data: { schema: number; supports?: number[] };
  screens: number;
  floating: boolean;
  command?: string;
};

const minimumOf = (range: string) => /^\s*>=\s*(\d[\w.+-]*)\s*$/.exec(range)?.[1];
/** A host range in words: ">=0.55.0" → "0.55.0 or newer". Other ranges read as they're written. */
export function hostRangeText(range: string) {
  const minimum = minimumOf(range);
  return minimum ? `${minimum} or newer` : range;
}

/** Whether a released `version` reaches a plain minimum (">=0.55.0"); false when the range says more than that. */
export function reachesMinimum(version: string, range: string) {
  const minimum = minimumOf(range);
  if (!minimum) return false;
  const parts = (v: string) => v.split(/[-+]/)[0]!.split(".").map(Number);
  const have = parts(version), need = parts(minimum);
  for (let i = 0; i < 3; i++) if ((have[i] ?? 0) !== (need[i] ?? 0)) return (have[i] ?? 0) > (need[i] ?? 0);
  return !version.includes("-") || minimum.includes("-");
}

/** Requirements the plugin declares that this host doesn't meet, in words. */
export function unmetRequirements(i: PluginCompatibility) {
  const unmet: string[] = [];
  if (!i.host.ok) unmet.push(`ToolBelt ${hostRangeText(i.host.requires)}`);
  if (!i.bun.ok) unmet.push(`Bun ${i.bun.requires}`);
  if (!i.platforms.ok) unmet.push(`platform ${i.platforms.declared.join(", ")}`);
  if (!i.protocol.ok) unmet.push(`protocol ${i.protocol.plugin}`);
  const missing = i.capabilities.required.filter((c) => !c.supported);
  if (missing.length) unmet.push(`${missing.length === 1 ? "capability" : "capabilities"} ${missing.map((c) => c.id).join(", ")}`);
  return unmet;
}

/**
 * Why this host can't run the package, in a few words; undefined when it can. An unmet ToolBelt
 * version stands alone: updating ToolBelt is what brings a missing protocol, Bun or capability.
 */
export function incompatibilityText(i: PluginCompatibility) {
  if (i.compatible) return undefined;
  const unmet = unmetRequirements(i);
  return `Needs ${i.host.ok ? unmet.join("; ") : unmet[0]}`;
}

/** An update the person can install now; one this ToolBelt can't run is listed but never announced. */
export function updateReady(p: { removed?: boolean; availableVersion?: string; availableBlocked?: string }) {
  return !p.removed && !!p.availableVersion && !p.availableBlocked;
}
