// The `history` node (capability `ui.history`; docs/plugins.md, "The history element"): a row's
// records as the host filled them, newest first, down a rail like a timeline: who and when, the
// field and `from → to`. "Show more" pages older records (`rowHistory`). Records the host marked
// `revertible` (the Mac's screens only) get Revert, a host action: it asks first, then reverts the
// record through the `history` request and says how it went, here (the popover has no toasts).
// Read-only mode (View details) shows the records without Revert or paging.
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import type { FilledHistory, HistoryNodeRecord } from "../../shared/protocol";
import type { RevertResult } from "../../shared/history";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SurfaceContext } from "@/lib/uistate";
import { rpc } from "@/lib/store";
import { byWho, mergeRecords, recordText, revertOutcome, revertText } from "@/lib/history-names";
import { When } from "./Render";
import { PaneRow } from "./compose";
import { ReadOnly } from "./read-only";
import { ENTERING, enterStyle, LEAVING, leavingProps, useRowMotion } from "./row-motion";

type Shown = HistoryNodeRecord & { id: number };

export function HistoryTimeline({ node }: { node: FilledHistory }) {
	const key = useContext(SurfaceContext);
	const slash = key.indexOf("/");
	const plugin = key.slice(0, slash);
	const surface = key.slice(slash + 1);
	const readOnly = useContext(ReadOnly);
	const inPane = useContext(PaneRow) !== undefined;
	const records = Array.isArray(node.records) ? node.records : [];
	// Older pages the person loaded, and records the node showed since (so none fall in between).
	const [older, setOlder] = useState<HistoryNodeRecord[]>([]);
	const [olderMore, setOlderMore] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const kept = useRef(new Map<number, HistoryNodeRecord>());
	useEffect(() => {
		setOlder([]);
		kept.current.clear();
		setError(null);
	}, [node.row, key]);
	// A history that was deleted starts again from the node.
	useEffect(() => {
		if (!records.length && older.length) {
			setOlder([]);
			kept.current.clear();
		}
	}, [records.length, older.length]);
	if (older.length) for (const r of records) kept.current.set(r.id, r);
	const all = useMemo(() => (older.length ? mergeRecords([...kept.current.values(), ...records], older) : records), [records, older]);
	const more = older.length ? olderMore : node.more === true;

	const list = useRef<HTMLOListElement>(null);
	const items = useMemo(() => all.map((r) => ({ ...r, key: String(r.id), id: String(r.id), record: r })), [all]);
	const motion = useRowMotion(items, { container: list, attr: "data-record" });

	const showMore = async () => {
		const last = all.at(-1);
		if (!last) return;
		setLoading(true);
		setError(null);
		try {
			const page = await rpc.request.rowHistory({ plugin, surface, row: node.row, before: last.id });
			for (const r of records) kept.current.set(r.id, r);
			setOlder((o) => [...o, ...page.records]);
			setOlderMore(page.more);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setLoading(false);
		}
	};

	const [asking, setAsking] = useState<Shown | null>(null);
	// Shown while the dialog closes, too.
	const lastAsked = useRef<Shown | null>(null);
	if (asking) lastAsked.current = asking;
	const target = asking ?? lastAsked.current;
	const [busy, setBusy] = useState(false);
	const [refusal, setRefusal] = useState<string | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	useEffect(() => {
		if (!status) return;
		const t = setTimeout(() => setStatus(null), 6000);
		return () => clearTimeout(t);
	}, [status]);
	const revert = async () => {
		if (!asking) return;
		setBusy(true);
		setRefusal(null);
		const result = (await rpc.request.history({ kind: "revert", plugin, seq: asking.seq, record: asking.id }).catch((e: unknown): RevertResult => ({ ok: false, error: e instanceof Error ? e.message : String(e), reverted: [], failed: [] }))) as RevertResult;
		setBusy(false);
		const outcome = revertOutcome(result);
		if (outcome.ok) {
			setAsking(null);
			setStatus(asking.field ? `Reverted ${asking.field}.` : outcome.text);
		} else setRefusal(outcome.text);
	};

	const empty = node.empty ?? "No changes recorded yet.";
	return (
		<section aria-label={node.title ?? "History"} className="min-w-0 space-y-1.5">
			{node.title && <h3 className="px-1 text-xs font-medium text-muted-foreground">{node.title}</h3>}
			<p role="status" aria-live="polite" className={cn("px-1 text-xs text-emerald-700 dark:text-emerald-400", !status && "sr-only")}>
				{status}
			</p>
			{!all.length ? (
				<p className={cn("px-1 text-muted-foreground", inPane ? "text-xs" : "text-sm")}>{empty}</p>
			) : (
				<ol ref={list} aria-label={node.title ?? "History"} className="relative flex flex-col">
					{motion.rows.map((item, i) => {
						const r = item.record;
						const canRevert = !readOnly && r.revertible === true && !r.reverted && !item.leaving;
						return (
							<li
								key={item.id}
								{...(item.leaving ? leavingProps : motion.entering.has(item.id) ? { style: enterStyle } : {})}
								data-record={item.id}
								className={cn("relative rounded-lg py-2 pr-1 pl-7", item.leaving ? LEAVING : motion.entering.has(item.id) && ENTERING)}
							>
								<span aria-hidden className={cn("absolute top-0 bottom-0 left-[0.6875rem] w-px bg-border", i === 0 && "top-3.5", i === motion.rows.length - 1 && "bottom-auto h-3.5")} />
								<span aria-hidden className="absolute top-[0.8rem] left-2 size-2 rounded-full bg-muted-foreground/50 ring-4 ring-background" />
								<div className="flex min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-1">
									<div className="min-w-0 flex-1">
										<div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
											<span className="max-w-full truncate font-medium text-foreground">{byWho(r.by)}</span>
											<span aria-hidden>·</span>
											<When at={r.at} className="tabular-nums" />
											{r.reverts && <span className="rounded-sm bg-muted px-1 py-px text-[0.6875rem] font-medium text-muted-foreground">Revert</span>}
										</div>
										<p className={cn("mt-0.5 text-sm break-words", r.reverted && "text-muted-foreground")}>{recordText(r)}</p>
									</div>
									{r.reverted && <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">Reverted</span>}
									{canRevert && (
										<Button type="button" variant="ghost" size="xs" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => (setRefusal(null), setAsking(r as Shown))}>
											<RotateCcw />
											Revert
										</Button>
									)}
								</div>
							</li>
						);
					})}
				</ol>
			)}
			{error && <p role="alert" className="px-1 text-xs break-words text-destructive">{error}</p>}
			{more && !readOnly && (
				<Button type="button" variant="ghost" size="xs" className="ml-6 text-muted-foreground" disabled={loading} onClick={() => void showMore()}>
					{loading && <Loader2 className="animate-spin" />}
					Show more
				</Button>
			)}
			<Dialog open={!!asking} onOpenChange={(o) => !o && !busy && setAsking(null)}>
				<DialogContent className="sm:max-w-sm">
					<DialogHeader>
						<DialogTitle icon={<RotateCcw className="size-5" />}>Revert this change?</DialogTitle>
						<DialogDescription>{target ? revertText(target) : ""} The revert is a change of its own, so it can be reverted too.</DialogDescription>
					</DialogHeader>
					{target && (
						<p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm break-words">
							<span className="text-muted-foreground">{byWho(target.by)} · </span>
							{recordText(target)}
						</p>
					)}
					{refusal && (
						<p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm break-words text-destructive">
							{refusal}
						</p>
					)}
					<DialogFooter>
						<Button variant="outline" autoFocus aria-keyshortcuts="Escape" disabled={busy} onClick={() => setAsking(null)}>
							{refusal ? "Close" : "Cancel"}
						</Button>
						{!refusal && (
							<Button disabled={busy} onClick={() => void revert()}>
								{busy && <Loader2 className="animate-spin" />}
								{busy ? "Reverting…" : "Revert"}
							</Button>
						)}
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</section>
	);
}
