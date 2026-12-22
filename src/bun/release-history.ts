import type { ReleaseEntry, ReleaseHistory } from "../shared/release-history";

/** How many releases one history lookup reads: GitHub's largest page, one request. */
export const HISTORY_PAGE = 100;

/** `v1.2.3` or `1.2.3` → `1.2.3`; tags of other products in the repository (`sdk-v1.0.0`) → null. */
export function tagVersion(tag: unknown): string | null {
  if (typeof tag !== "string") return null;
  const version = tag.startsWith("v") ? tag.slice(1) : tag;
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version) ? version : null;
}

/**
 * A GitHub release list → the releases after `from` up to and including `to`, newest first.
 * Drafts are left out, and prereleases unless `to` is one: a stable release's notes cover its
 * own prereleases. Null when the list isn't one, or doesn't hold `to` (nothing to show beyond
 * the reviewed release's own notes).
 */
export function releasesBetween(
  list: unknown,
  from: string,
  to: string,
  options: { notes?: (body: string) => string; releases?: string } = {},
): ReleaseHistory | null {
  if (!Array.isArray(list)) return null;
  const withPrereleases = to.includes("-");
  const byVersion = new Map<string, ReleaseEntry>();
  let reachedFrom = false;
  for (const r of list) {
    if (!r || typeof r !== "object" || r.draft) continue;
    const version = tagVersion(r.tag_name);
    if (!version) continue;
    if (Bun.semver.order(version, from) <= 0) { reachedFrom = true; continue; }
    if (Bun.semver.order(version, to) > 0) continue;
    if (r.prerelease && !withPrereleases && version !== to) continue;
    if (byVersion.has(version)) continue;
    const body = typeof r.body === "string" ? r.body : "";
    const published = typeof r.published_at === "string" ? Date.parse(r.published_at) : NaN;
    byVersion.set(version, {
      version,
      notes: (options.notes ? options.notes(body) : body).trim(),
      ...(typeof r.html_url === "string" ? { page: r.html_url } : {}),
      ...(Number.isFinite(published) ? { published } : {}),
      ...(r.prerelease ? { prerelease: true } : {}),
    });
  }
  if (!byVersion.has(to)) return null;
  const entries = [...byVersion.values()].sort((a, b) => Bun.semver.order(b.version, a.version));
  return {
    entries,
    ...(!reachedFrom && list.length >= HISTORY_PAGE ? { incomplete: true } : {}),
    ...(options.releases ? { releases: options.releases } : {}),
  };
}

/** Persisted or received history, checked before it's shown. */
export function validHistory(value: unknown): ReleaseHistory | null {
  const h = value as ReleaseHistory | null;
  if (!h || typeof h !== "object" || !Array.isArray(h.entries)) return null;
  const entries = h.entries.filter((e) => e && typeof e.version === "string" && tagVersion(e.version) !== null && typeof e.notes === "string"
    && (e.page === undefined || typeof e.page === "string") && (e.published === undefined || Number.isFinite(e.published)));
  if (entries.length !== h.entries.length) return null;
  return { entries, ...(h.incomplete === true ? { incomplete: true } : {}), ...(typeof h.releases === "string" ? { releases: h.releases } : {}) };
}
