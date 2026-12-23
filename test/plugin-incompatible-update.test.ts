import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginHost } from "../src/bun/host";
import { PackageManager, readRegistry } from "../src/bun/packages";
import { PluginManagerService } from "../src/bun/plugin-manager-service";

/** A real archive of `test/fixture` for a ToolBelt range, and the GitHub release that offers it. */
async function release(version: string, host: string) {
  const source = mkdtempSync(join(tmpdir(), "tb-needs-source-"));
  writeFileSync(join(source, "toolbelt.json"), JSON.stringify({
    formatVersion: 1, id: "fixture", name: "Fixture", version, repo: "test/fixture", entry: "index.js", protocol: 3, agent: { access: "read" },
    screens: [{ id: "main", title: "Main" }], requires: { host, bun: ">=1.3.0", platforms: ["portable"] },
    capabilities: { required: ["ui.core"], optional: [] }, data: { schema: 1 },
  }));
  writeFileSync(join(source, "index.js"), "");
  const file = join(source, "package.tgz");
  expect(await Bun.spawn(["tar", "--format", "ustar", "-czf", file, "-C", source, "toolbelt.json", "index.js"]).exited).toBe(0);
  const bytes = new Uint8Array(await Bun.file(file).arrayBuffer());
  rmSync(source, { recursive: true, force: true });
  const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  const base = "https://github.com/test/fixture/releases";
  const descriptor = JSON.stringify({ formatVersion: 1, id: "fixture", repo: "test/fixture", version, commit: "c".repeat(40), packages: [{ target: "portable", asset: "fixture.tgz", sha256: hash, size: bytes.length }] });
  const data = {
    tag_name: `v${version}`, html_url: `${base}/tag/v${version}`, draft: false, prerelease: false, body: "- New", published_at: "2026-12-22T00:00:00Z",
    assets: [
      { id: 1, name: "toolbelt-release.json", size: descriptor.length, browser_download_url: `${base}/download/v${version}/toolbelt-release.json` },
      { id: 2, name: "fixture.tgz", size: bytes.length, browser_download_url: `${base}/download/v${version}/fixture.tgz` },
    ],
  };
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const response = url.endsWith("toolbelt-release.json") ? new Response(descriptor)
      : url.endsWith("fixture.tgz") ? new Response(bytes)
      : Response.json(url.includes("?per_page") ? [data] : data);
    Object.defineProperty(response, "url", { value: url });
    return response;
  }) as unknown as typeof fetch;
  return { bytes, hash, fetcher };
}

test("a release for a newer ToolBelt is found and reviewed, and can't be installed", async () => {
  const root = mkdtempSync(join(tmpdir(), "tb-needs-"));
  mkdirSync(join(root, "plugins"));
  const calls: string[] = [];
  const manager = (version: string) => new PackageManager(root, {
    prepare: async () => { calls.push("prepare"); }, stop: async () => { calls.push("stop"); }, probe: async () => { calls.push("probe"); }, activate: async () => {}, remove: () => {},
  }, version);
  const host = { subscribe: () => {}, list: () => [] } as unknown as PluginHost;
  const previousFetch = globalThis.fetch;
  try {
    const old = manager("0.54.0");
    const v1 = await release("1.0.0", ">=0.1.0"), v2 = await release("2.0.0", ">=0.55.0");
    await old.install(await old.stage(v1.bytes, v1.hash, "test/fixture"), true);
    calls.length = 0;
    globalThis.fetch = v2.fetcher;

    const service = new PluginManagerService(old, host);
    const checked = await service.handle({ operation: "checkUpdates" });
    expect(checked.error).toBeUndefined();
    expect(checked.state!.schedule.error).toBeUndefined();
    const plugin = checked.state!.plugins[0]!;
    expect(plugin.updateFailure).toBeUndefined();
    expect(plugin).toMatchObject({ version: "1.0.0", availableVersion: "2.0.0", availableBlocked: "Needs ToolBelt 0.55.0 or newer", availableToolBelt: ">=0.55.0" });
    expect(plugin.updateCheckedAt).toBeGreaterThan(0);
    expect(plugin.logs.at(-1)).toContain("Update available: 2.0.0 (Needs ToolBelt 0.55.0 or newer)");

    const review = await service.handle({ operation: "resolve", repo: "test/fixture" });
    expect(review.candidate).toMatchObject({
      version: "2.0.0", notes: "- New",
      compatibility: { compatible: false, summary: "Needs ToolBelt 0.55.0 or newer", host: { requires: ">=0.55.0", version: "0.54.0", ok: false } },
    });
    // The button is disabled; the host refuses too, before it touches the running plugin.
    const install = await service.handle({ operation: "install", token: review.candidate!.token });
    expect(install.error).toContain("Plugin needs ToolBelt 0.55.0 or newer; this is 0.54.0");
    expect(calls).toEqual([]);
    expect(readRegistry(root).plugins.fixture!.version).toBe("1.0.0");
    // Only a review stages it: other installs keep refusing it.
    await expect(old.stage(v2.bytes, v2.hash, "test/fixture")).rejects.toThrow("needs ToolBelt 0.55.0");
    service.stop();

    // Once ToolBelt is updated the found release can be installed, without another check.
    const updated = new PluginManagerService(manager("0.55.0"), host);
    expect(updated.read().plugins[0]).toMatchObject({ availableVersion: "2.0.0" });
    expect(updated.read().plugins[0]!.availableBlocked).toBeUndefined();
    const ready = await updated.handle({ operation: "resolve", repo: "test/fixture" });
    expect(ready.candidate!.compatibility).toMatchObject({ compatible: true, host: { ok: true } });
    expect((await updated.handle({ operation: "install", token: ready.candidate!.token })).error).toBeUndefined();
    expect(readRegistry(root).plugins.fixture).toMatchObject({ version: "2.0.0" });
    expect(readRegistry(root).plugins.fixture!.availableNeeds).toBeUndefined();
    updated.stop();
  } finally {
    globalThis.fetch = previousFetch;
    rmSync(root, { recursive: true, force: true });
  }
});
