import { readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import {
  parsePackageManifest,
  safeRelative,
  type PackageManifest,
} from "../shared/package";
import { requireProtocol } from "../shared/protocol";
/** Validate an author's built output before archiving; never resolves dependencies or runs scripts. */
export function validatePackage(root: string): PackageManifest {
  const manifest = parsePackageManifest(
    JSON.parse(readFileSync(join(root, "toolbelt.json"), "utf8")),
  );
  requireProtocol(manifest);
  // ToolBelt reads a missing role as content, for plugins packaged before roles existed; a new
  // package says what each screen is (docs/plugins.md, "Screens and their roles").
  const unsaid = manifest.screens.filter((s) => s.role === undefined).map((s) => `"${s.id}"`);
  if (unsaid.length)
    throw new Error(
      `toolbelt.json: every screen needs a "role": "content" (one of the plugin's tabs) or "settings" (a page in ToolBelt's Settings); missing on ${unsaid.join(", ")}`,
    );
  const files = [
    manifest.entry,
    ...Object.values(manifest.assets ?? {}),
    ...(manifest.migration ? [manifest.migration.entry] : []),
    ...(manifest.cli?.path ? [manifest.cli.path] : []),
  ];
  for (const relative of files) {
    safeRelative(relative);
    for (const part of relative
      .split("/")
      .map((_x, i, a) => a.slice(0, i + 1).join("/"))) {
      const stat = lstatSync(join(root, part));
      if (stat.isSymbolicLink())
        throw new Error(`Package link is unsupported: ${part}`);
    }
    if (!lstatSync(join(root, relative)).isFile())
      throw new Error(`Package file required: ${relative}`);
  }
  return manifest;
}
