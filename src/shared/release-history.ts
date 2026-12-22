/** One release between the installed version and the one under review, newest first in a history. */
export type ReleaseEntry = {
  version: string;
  /** The release's Markdown notes (the app's without its download instructions). */
  notes: string;
  /** The GitHub release page. */
  page?: string;
  /** ms since the epoch */
  published?: number;
  prerelease?: boolean;
};

/**
 * Every release after the installed version up to the reviewed one, newest first. `incomplete`:
 * GitHub's single page of releases ended before reaching the installed version, so older notes
 * are missing; `releases` links to the full list.
 */
export type ReleaseHistory = {
  entries: ReleaseEntry[];
  incomplete?: boolean;
  releases?: string;
};
