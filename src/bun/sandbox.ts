// Sandbox mode (docs/plugins.md, "Sandbox mode"): plugin processes get TOOLBELT_SANDBOX=1 and
// promise to use fakes instead of real software, services and private data.
import { resolve } from "node:path";

/** Set to "1" in sandboxed plugin processes, and on ToolBelt itself to request sandbox mode. */
export const SANDBOX_ENV = "TOOLBELT_SANDBOX";

/** The environment variables a sandboxed plugin process gets. */
export const sandboxEnv = (sandbox: boolean | undefined): Record<string, string> =>
  sandbox ? { [SANDBOX_ENV]: "1" } : {};

/**
 * Whether this ToolBelt's plugins run sandboxed. A development profile saved as sandboxed always
 * is. `TOOLBELT_SANDBOX=1` on ToolBelt counts only away from the app's own profile (a development
 * profile or a scratch `TOOLBELT_CONFIG_DIR`): on the person's own profile it is ignored and
 * logged, so released plugins never pretend over real data.
 */
export function resolveSandbox(o: {
  env: Record<string, string | undefined>;
  /** The profile plugins run on (a development profile's folder in development mode). */
  profileRoot: string;
  /** This app's own default profile folder. */
  ownProfile: string;
  developmentProfile: string | null;
  /** The development profile is saved as sandboxed. */
  profileSandbox: boolean;
  log?: (line: string) => void;
}): boolean {
  if (o.developmentProfile && o.profileSandbox) return true;
  const requested = o.env[SANDBOX_ENV];
  if (requested === undefined || requested === "" || requested === "0") return false;
  if (requested !== "1") {
    o.log?.(`sandbox: ${SANDBOX_ENV}=${JSON.stringify(requested)} isn't "1"; plugins run normally`);
    return false;
  }
  if (!o.developmentProfile && resolve(o.profileRoot) === resolve(o.ownProfile)) {
    o.log?.(
      `sandbox: ${SANDBOX_ENV}=1 ignored on ToolBelt's own profile (${o.ownProfile}); use a development profile or a scratch TOOLBELT_CONFIG_DIR`,
    );
    return false;
  }
  return true;
}

/**
 * The browser preview's sandbox: on unless `PREVIEW_SANDBOX=0`, and then still on with
 * `TOOLBELT_SANDBOX=1` or a sandboxed development profile.
 */
export function previewSandbox(o: Parameters<typeof resolveSandbox>[0]): boolean {
  return o.env.PREVIEW_SANDBOX !== "0" || resolveSandbox(o);
}

/** What the browser preview prints on start about sandbox mode. */
export const previewSandboxNotice = (sandbox: boolean) =>
  sandbox
    ? `Sandbox mode: on. Plugins get ${SANDBOX_ENV}=1 and should use fakes, not real software or services (PREVIEW_SANDBOX=0 turns it off).`
    : `Sandbox mode: off. Plugins may run real commands and reach real services.`;
