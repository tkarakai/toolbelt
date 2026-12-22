import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { Markdown } from "@/renderer/Render";
import { openUrl } from "@/lib/store";
import { dateOf } from "@/lib/time";
import type { ReleaseHistory } from "../../shared/release-history";

function Link({ url, children, label }: { url: string; children: ReactNode; label?: string }) {
  return (
    <a
      href={url}
      aria-label={label}
      className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-2 transition-colors duration-200 ease-out hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
      onClick={(event) => {
        event.preventDefault();
        openUrl(url);
      }}
    >
      {children}
      <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
    </a>
  );
}

/**
 * The notes of an update's review. With releases between the installed version and the reviewed
 * one, every release's notes, newest first, each under its version and date; otherwise the
 * reviewed release's own notes.
 */
export function ReleaseNotes({
  notes,
  history,
  since,
  empty,
}: {
  notes?: string | null;
  history?: ReleaseHistory | null;
  /** The installed version. */
  since?: string;
  empty: string;
}) {
  const entries = history?.entries ?? [];
  if (entries.length < 2)
    return notes?.trim() ? <Markdown text={notes} /> : <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {entries.length} releases{since ? ` since v${since}` : ""}, newest first.
      </p>
      <ol className="space-y-4">
        {entries.map((entry, index) => (
          <li key={entry.version} className="min-w-0 space-y-2 border-t pt-4 first:border-t-0 first:pt-0" aria-label={`Version ${entry.version}`}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h5 className="font-mono text-sm font-semibold">v{entry.version}</h5>
              {index === 0 && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">This update</span>}
              {entry.prerelease && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Prerelease</span>}
              {entry.published !== undefined && <span className="text-xs text-muted-foreground">{dateOf(entry.published)}</span>}
              {entry.page && (
                <span className="ml-auto">
                  <Link url={entry.page} label={`Release page of v${entry.version}`}>Release page</Link>
                </span>
              )}
            </div>
            {entry.notes ? <Markdown text={entry.notes} /> : <p className="text-sm text-muted-foreground">No notes for this release.</p>}
          </li>
        ))}
      </ol>
      {history?.incomplete && (
        <p className="border-t pt-4 text-sm text-muted-foreground">
          Older releases aren’t listed here.{" "}
          {history.releases && <Link url={history.releases}>See every release</Link>}
        </p>
      )}
    </div>
  );
}
