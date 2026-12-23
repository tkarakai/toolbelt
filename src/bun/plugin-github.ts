import { join } from "node:path";
import { githubMetadata, GitHubError, type GitHubCheckTrigger } from "./github-metadata";
import { LIMITS } from "../shared/package";
import {
  PackageManager,
  type Candidate,
  type ReleaseDescriptor,
} from "./packages";
import { HISTORY_PAGE, releasesBetween } from "./release-history";
const repoPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
export function parseRepository(input: string) {
  const value = input
    .trim()
    .replace(/^https:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  if (
    !repoPattern.test(value) ||
    [".", ".."].includes(value.split("/")[1] ?? "")
  )
    throw new Error("Use a public GitHub owner/repo or repository URL");
  return value;
}
async function download(url: string, limit: number, signal: AbortSignal | undefined, metadata: ReturnType<typeof githubMetadata>, trigger?: GitHubCheckTrigger) {
  const timeout = AbortSignal.timeout(60000);
  const response = await metadata.fetchResponse(url, {
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    headers: { Accept: "application/octet-stream" },
  }, { purpose: "download", trigger: trigger ?? "plugin-resolve" });
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > limit) throw new Error("Download size limit");
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!response.body) throw new Error("Missing response body");
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error("Download size limit");
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
export async function resolveGithub(
  manager: PackageManager,
  input: string,
  options: {
    release?: string;
    prerelease?: boolean;
    /** The installed version, when reviewing an update: the candidate carries every release since. */
    since?: string;
    trigger?: GitHubCheckTrigger;
    signal?: AbortSignal;
    onPhase?: (phase: "downloading" | "verifying") => void;
  } = {},
): Promise<Candidate> {
  const repo = parseRepository(input);
  const metadata = githubMetadata(join(manager.root, "cache/github-metadata.json"));
  const response = await metadata.get(
    `https://api.github.com/repos/${repo.toLowerCase()}/releases${options.release ? `/tags/${encodeURIComponent(options.release)}` : options.prerelease ? "?per_page=30" : "/latest"}`,
    { signal: options.signal, trigger: options.trigger ?? "plugin-resolve" },
  );
  if (
    !new URL(response.url).pathname
      .toLowerCase()
      .startsWith("/repos/" + repo.toLowerCase() + "/releases")
  )
    throw new Error(
      "Repository identity changed; review new publisher explicitly",
    );
  const result = response.data as any;
  const release = Array.isArray(result)
    ? result.find((r) => !r.draft && (options.prerelease || !r.prerelease))
    : result;
  if (!release) throw new GitHubError({ kind: "missing", message: "No public release was found for this channel." });
  if (
    typeof release.html_url !== "string" ||
    !release.html_url
      .toLowerCase()
      .startsWith("https://github.com/" + repo.toLowerCase() + "/releases/")
  )
    throw new Error("Release publisher identity changed");
  if (release.draft || (release.prerelease && !options.prerelease))
    throw new Error("Prerelease requires explicit opt-in");
  const assets = release.assets as any[];
  if (!Array.isArray(assets)) throw new Error("Release assets missing");
  const descriptors = assets.filter((a) => a.name === "toolbelt-release.json");
  if (descriptors.length !== 1)
    throw new Error("Expected one toolbelt-release.json");
  const descriptor = JSON.parse(
    new TextDecoder().decode(
      await download(
        descriptors[0].browser_download_url,
        1024 * 1024,
        options.signal,
        metadata,
        options.trigger,
      ),
    ),
  ) as ReleaseDescriptor;
  if (
    descriptor.formatVersion !== 1 ||
    descriptor.repo.toLowerCase() !== repo.toLowerCase() ||
    !Array.isArray(descriptor.packages) ||
    !/^[a-f0-9]{40}$/.test(descriptor.commit)
  )
    throw new Error("Invalid release descriptor/publisher");
  const targets = descriptor.packages.filter(
    (p) =>
      p.target === `${process.platform}-${process.arch}` ||
      p.target === "portable",
  );
  if (targets.length !== 1)
    throw new Error("Ambiguous or unsupported package target");
  const target = targets[0]!;
  const matches = assets.filter((a) => a.name === target.asset);
  if (matches.length !== 1 || matches[0].size !== target.size)
    throw new Error("Release package asset mismatch");
  const asset = matches[0];
  if (asset.digest && asset.digest !== `sha256:${target.sha256}`)
    throw new Error("GitHub asset digest mismatch");
  const bytes = await download(
    asset.browser_download_url,
    LIMITS.archiveBytes,
    options.signal,
    metadata,
    options.trigger,
  );
  if (bytes.length !== target.size)
    throw new Error("Downloaded package size mismatch");
  options.onPhase?.("verifying");
  const candidate = await manager.stage(bytes, target.sha256, repo, { review: true });
  if (
    candidate.manifest.id !== descriptor.id ||
    candidate.manifest.version !== descriptor.version
  )
    throw new Error("Descriptor/manifest identity mismatch");
  const history = options.since && Bun.semver.order(descriptor.version, options.since) > 0
    ? await releaseHistory(metadata, repo, options.since, descriptor.version, options)
    : undefined;
  return {
    ...candidate,
    release: release.tag_name,
    notes: typeof release.body === "string" ? release.body : undefined,
    ...(history ? { releaseHistory: history } : {}),
    requestedRelease: options.release?.trim() || undefined,
    asset: String(asset.id),
    commit: descriptor.commit,
    channel: release.prerelease ? "prerelease" : "stable",
    ...(Number.isFinite(Date.parse(release.published_at)) ? { publishedAt: Date.parse(release.published_at) } : {}),
  };
}

/**
 * The repository's releases after `from` up to `to`, newest first, for an update's review. Best
 * effort: one more metadata request, and the review shows the candidate's own notes without it.
 */
async function releaseHistory(
  metadata: ReturnType<typeof githubMetadata>,
  repo: string,
  from: string,
  to: string,
  options: { signal?: AbortSignal; trigger?: GitHubCheckTrigger },
) {
  try {
    const response = await metadata.get(
      `https://api.github.com/repos/${repo.toLowerCase()}/releases?per_page=${HISTORY_PAGE}`,
      { signal: options.signal, trigger: options.trigger ?? "plugin-resolve" },
    );
    if (!new URL(response.url).pathname.toLowerCase().startsWith("/repos/" + repo.toLowerCase() + "/releases")) return undefined;
    const list = Array.isArray(response.data)
      ? response.data.filter((r: any) => typeof r?.html_url === "string" && r.html_url.toLowerCase().startsWith("https://github.com/" + repo.toLowerCase() + "/releases/"))
      : response.data;
    return releasesBetween(list, from, to, { releases: `https://github.com/${repo}/releases` }) ?? undefined;
  } catch {
    options.signal?.throwIfAborted();
    return undefined;
  }
}
