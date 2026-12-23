import { CAPABILITIES, type PackageManifest } from "../shared/package";
import { PROTOCOL_VERSION } from "../shared/protocol";
import type { PluginCompatibility, PluginInspection } from "../shared/plugin-inspection";

/** True when `version` satisfies `range`; malformed ranges count as unmet instead of throwing. */
function satisfies(version: string, range: string) {
  try {
    return Bun.semver.satisfies(version, range);
  } catch {
    return false;
  }
}

/** What a package needs from its host: the part of its manifest compatibility depends on. */
export type PackageNeeds = Pick<PackageManifest, "protocol" | "requires" | "capabilities">;
type HostContext = { hostVersion: string; bunVersion?: string; platform?: string };

/** Compares a package's requirements with this host; reports what isn't met instead of throwing. */
export function compatibilityOf(needs: PackageNeeds, context: HostContext): PluginCompatibility {
  const supported = CAPABILITIES as readonly string[];
  const bunVersion = context.bunVersion ?? Bun.version;
  const platform = context.platform ?? `${process.platform}-${process.arch}`;
  const capability = (id: string) => ({ id, supported: supported.includes(id) });
  const required = needs.capabilities.required.map(capability);
  const optional = needs.capabilities.optional.map(capability);
  const checks = {
    protocol: needs.protocol === PROTOCOL_VERSION,
    host: satisfies(context.hostVersion, needs.requires.host),
    bun: satisfies(bunVersion, needs.requires.bun),
    platform: needs.requires.platforms.includes("portable") || needs.requires.platforms.includes(platform),
    capabilities: required.every((c) => c.supported),
  };
  return {
    compatible: Object.values(checks).every(Boolean),
    protocol: { plugin: needs.protocol, host: PROTOCOL_VERSION, ok: checks.protocol },
    host: { requires: needs.requires.host, version: context.hostVersion, ok: checks.host },
    bun: { requires: needs.requires.bun, version: bunVersion, ok: checks.bun },
    platforms: { declared: needs.requires.platforms, current: platform, ok: checks.platform },
    capabilities: { required, optional },
  };
}

/**
 * Compatibility facts for an installed plugin, compared with this host. Reads only the
 * installed manifest and what the running plugin reported; never contacts GitHub or runs code.
 */
export function inspectPlugin(manifest: PackageManifest, context: HostContext & { sdk?: string }): PluginInspection {
  return {
    ...compatibilityOf(manifest, context),
    agentAccess: manifest.agent?.access,
    sdk: context.sdk,
    data: { schema: manifest.data.schema, supports: manifest.data.supports },
    screens: manifest.screens.length,
    floating: !!manifest.floating,
    command: manifest.cli?.command,
  };
}
