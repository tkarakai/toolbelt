// What agents ask of the person's screens (docs/agent-interface.md, Showing the person a screen and
// Approvals): the dialog that asks whether an agent may change their view and for how long, or
// make a change in a plugin, shown on every person's screen at once and drawn by ToolBelt from
// what it resolved (never the agent's words), with the plugin's own description of the change
// (an approval preview, labelled as the plugin's), View details over it for what each item the
// change acts on showed when the agent asked (with what the change does there marked), and the
// "Shown by" notice on a screen an agent changed, with Restore.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Bot, ChevronLeft, ChevronRight, LoaderCircle, RotateCcw, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AllowButton } from "@/components/allow-button";
import { agentsRequest, approvalDetails, useAgents } from "@/lib/store";
import { cn } from "@/lib/utils";
import { allowAnswer, approvalChoices, changeSentence, defaultChoice, denyAnswer, viewSentence, type ApprovalChoice } from "@/lib/approval-choice";
import { pillClass } from "./renderer/colors";
import { Markdown, ReadOnlyDetails } from "./renderer/Render";
import { MarkNote } from "./renderer/read-only";
import type { ApprovalDetails, ChangePreview, ChangeRequest, GrantDuration, PlacedMark, ViewApproval } from "../shared/agents";

async function run(request: Parameters<typeof agentsRequest>[0]) {
	try {
		await agentsRequest(request);
	} catch (error) {
		toast.error(error instanceof Error ? error.message : String(error));
	}
}

/** Seconds left until `at`, ticking. */
function useSecondsLeft(at: number | undefined) {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!at) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [at]);
	return at ? Math.max(0, Math.ceil((at - now) / 1000)) : 0;
}

/** The line above the footer: what pressing Allow will do, read out when the choice changes. */
const Explanation = ({ children }: { children: string }) => (
	<p aria-live="polite" className="text-sm break-words text-muted-foreground">
		{children}
	</p>
);

/** "It waits 55s for your answer", ticking. */
const Countdown = ({ left }: { left: number }) => (
	<span className="mr-auto text-xs text-muted-foreground tabular-nums" aria-live="off">
		It waits {left}s for your answer
	</span>
);

/** What a change does, in a sentence, by its declared effect. */
const EFFECT_TEXT: Record<ChangeRequest["effect"], (plugin: string) => string> = {
	view: () => "It changes only the agent’s own copy of the screen.",
	write: (plugin) => `It changes your data in ${plugin}.`,
	external: (plugin) => `It reaches outside ${plugin}: it may open an app or website, start a process or send something.`,
	destructive: () => "It deletes something, or can’t be undone.",
};
const EFFECT_PILL: Record<ChangeRequest["effect"], { label: string; tone: "default" | "info" | "warning" | "danger" }> = {
	view: { label: "View", tone: "default" },
	write: { label: "Change", tone: "info" },
	external: { label: "Outside ToolBelt", tone: "warning" },
	destructive: { label: "Can’t be undone", tone: "danger" },
};

/** "2 changes": how many marks point at a target or into a dialog's content. */
const MarkCount = ({ n }: { n?: number }) =>
	n ? <span className={cn("shrink-0 rounded-full px-1.5 text-[0.6875rem] leading-4 font-medium", pillClass("warning"))}>{n === 1 ? "1 change" : `${n} changes`}</span> : null;

/** Its height follows its content's, easing over 200 ms (not on first paint). */
function SmoothHeight({ children }: { children: ReactNode }) {
	const inner = useRef<HTMLDivElement>(null);
	const [height, setHeight] = useState<number>();
	useLayoutEffect(() => {
		const el = inner.current;
		if (!el) return;
		const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	return (
		<div style={{ height }} className="overflow-hidden transition-[height] duration-200 ease-out motion-reduce:transition-none">
			<div ref={inner}>{children}</div>
		</div>
	);
}

/**
 * The plugin's description of the change (an approval preview): "<Plugin> is describing this
 * change…" until it answers, then its light Markdown under "<Plugin> says", with the marks that
 * point at nothing on screen listed under it; or that it couldn't describe it, with the action's
 * own description and the plugin's reason where there are.
 */
function PreviewBox({ preview, plugin }: { preview: ChangePreview; plugin: string }) {
	return (
		<div aria-live="polite" className="rounded-lg border px-3 py-2">
			<SmoothHeight>
				{preview.state === "describing" ? (
					<p className="flex items-center gap-2 text-muted-foreground">
						<LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
						{plugin} is describing this change…
					</p>
				) : preview.state === "ready" ? (
					<div className="animate-in fade-in-0 duration-200 ease-out">
						<span className="block text-xs font-medium text-muted-foreground">{plugin} says</span>
						<Markdown light text={preview.text} className="mt-0.5 space-y-2" />
						{preview.unmatched.length > 0 && (
							<ul aria-label="Other changes" className="mt-2 space-y-1 border-t pt-2">
								{preview.unmatched.map((m, i) => (
									<li key={i} className="min-w-0">
										<MarkNote mark={m} className="mt-0" lead />
									</li>
								))}
							</ul>
						)}
					</div>
				) : (
					<div className="space-y-1 animate-in fade-in-0 duration-200 ease-out">
						<p className="text-muted-foreground">{plugin} couldn’t describe this change</p>
						{preview.describe && <p className="break-words">{preview.describe}</p>}
						{preview.reason && <p className="break-words text-muted-foreground">{preview.reason}</p>}
					</div>
				)}
			</SmoothHeight>
		</div>
	);
}

/** What View details shows: a target row (its id), or the dialog (null). */
type Looking = { target: string | null };

/**
 * An agent asking to run an action or fill a form. Everything shown is what ToolBelt resolved in
 * the agent's copy of the screen: the action's label, the plugin and screen, the rows' titles, the
 * plugin's own question and the dialog's values. The Allow button's menu offers "Allow changes in
 * <plugin>" for a while only for a plain write; it always opens on "Allow once". Each row, and a
 * dialog's values, have View details: what its details drawer (or the dialog) showed when the
 * agent asked, in a panel over this dialog; Allow and Deny stay here.
 */
function ChangeApprovalDialog({ approval }: { approval: ViewApproval & { change: ChangeRequest } }) {
	const c = approval.change;
	// Keyed by the approval: every dialog starts on "Allow once".
	const [choice, setChoice] = useState<ApprovalChoice>(defaultChoice({ kind: "change" }));
	const [looking, setLooking] = useState<Looking | null>(null);
	const left = useSecondsLeft(approval.expires);
	const deny = () => void run(denyAnswer(approval.id));
	const allow = () => void run(allowAnswer(approval.id, "change", choice));
	const choices = approvalChoices({ kind: "change", grantable: c.grantable });
	const destructive = c.effect === "destructive";
	const pill = EFFECT_PILL[c.effect];
	const shown = c.targets.slice(0, 5);
	const more = c.rowCount - shown.length;
	return (
		<Dialog open onOpenChange={(open) => !open && deny()}>
			<DialogContent showCloseButton={false} className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle icon={destructive ? <TriangleAlert className="size-5 text-destructive" /> : <Bot className="size-5" />}>
						{c.kind === "run" ? (
							<>
								{approval.client} wants to run “{c.label}”
							</>
						) : (
							<>
								{approval.client} wants to change “{c.label}”
							</>
						)}
					</DialogTitle>
					<DialogDescription>
						In <span className="font-medium text-foreground">{c.pluginName} › {c.screen}</span>. {EFFECT_TEXT[c.effect](c.pluginName)}
					</DialogDescription>
				</DialogHeader>
				<div className="max-h-[50vh] min-w-0 space-y-3 overflow-y-auto text-sm">
					<div className="flex flex-wrap items-center gap-2">
						<span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", pillClass(pill.tone))}>{pill.label}</span>
						{c.rowCount > 0 && (
							<span className="text-xs text-muted-foreground">
								{c.rowCount === 1 ? "On 1 item" : `On ${c.rowCount} items`}
							</span>
						)}
					</div>
					{shown.length > 0 && (
						<ul aria-label="What it acts on" className="space-y-0.5 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
							{shown.map((t) => (
								<li key={t.id} className="flex min-h-7 min-w-0 items-center gap-2">
									<span className="min-w-0 flex-1 truncate" title={t.title}>
										{t.title}
									</span>
									<MarkCount n={t.marks} />
									{t.details && (
										<Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label={`View details of ${t.title}`} onClick={() => setLooking({ target: t.id })}>
											View details
										</Button>
									)}
								</li>
							))}
							{more > 0 && <li className="text-xs text-muted-foreground">and {more} more</li>}
						</ul>
					)}
					{c.confirm && (
						<p className="rounded-lg border px-3 py-2">
							<span className="block text-xs font-medium text-muted-foreground">{c.pluginName} asks</span>
							<span className="break-words">{c.confirm}</span>
						</p>
					)}
					{c.fields && c.fields.values.length > 0 && (
						<div className="rounded-lg border px-3 py-2">
							{(c.fields.title || c.dialogDetails) && (
								<div className="flex min-h-6 items-center gap-2">
									<span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">{c.kind === "fill" ? "It sets" : c.fields.title}</span>
									<MarkCount n={c.dialogMarks} />
									{c.dialogDetails && (
										<Button size="xs" variant="ghost" className="-mr-1.5 shrink-0 text-muted-foreground hover:text-foreground" aria-label={`View details of ${c.fields.title ?? "the dialog"}`} onClick={() => setLooking({ target: null })}>
											View details
										</Button>
									)}
								</div>
							)}
							<dl className="mt-1 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1">
								{c.fields.values.map((f, i) => (
									<div key={i} className="contents">
										<dt className="truncate text-muted-foreground">{f.label}</dt>
										<dd className="break-words">{f.value || <span className="text-muted-foreground">empty</span>}</dd>
									</div>
								))}
							</dl>
						</div>
					)}
					{/* After what ToolBelt resolved: the plugin's own description. */}
					{c.preview && <PreviewBox preview={c.preview} plugin={c.pluginName} />}
				</div>
				{choices.length > 1 && <Explanation>{changeSentence(choice, approval.client, c.pluginName)}</Explanation>}
				<DialogFooter className="flex-row flex-wrap items-center justify-end gap-2">
					<Countdown left={left} />
					{/* Enter answers with the Allow button, except for a destructive change, where Deny keeps the focus. */}
					<div className="ml-auto flex min-w-0 items-center gap-2">
						<Button variant="outline" autoFocus={destructive} onClick={deny}>
							Deny
						</Button>
						<AllowButton choices={choices} choice={choice} onChoose={setChoice} onAllow={allow} heading={`Allow changes in ${c.pluginName} for…`} destructive={destructive} autoFocus={!destructive} />
					</div>
				</DialogFooter>
			</DialogContent>
			<DetailsPanel approval={approval} looking={looking} onLook={setLooking} onClose={() => setLooking(null)} left={left} />
		</Dialog>
	);
}

/** How often an open details panel tells the core the person is still looking (ms): it waits longer. */
const INSPECTING_EVERY_MS = 10_000;

/**
 * View details: what a target's details drawer, or the dialog, showed when the agent asked, read
 * only, over the approval dialog (a full-height sheet on a phone). Fetched only when opened. With
 * several targets, previous and next step through them. While it's open the agent waits longer
 * (`inspecting`, up to 5 minutes from when it asked); Esc or Back goes back to the approval
 * without answering it.
 */
function DetailsPanel({ approval, looking, onLook, onClose, left }: { approval: ViewApproval & { change: ChangeRequest }; looking: Looking | null; onLook: (l: Looking) => void; onClose: () => void; left: number }) {
	const c = approval.change;
	const open = looking !== null;
	// The last target stays while the panel animates away.
	const last = useRef<Looking>({ target: null });
	if (looking) last.current = looking;
	const at = looking ?? last.current;
	const key = at.target === null ? "\0dialog" : at.target;
	const [fetched, setFetched] = useState<Record<string, ApprovalDetails | null>>({});
	// Marks arrive with the plugin's preview: what was fetched before it is fetched again.
	const described = c.preview?.state;
	useEffect(() => setFetched({}), [described]);
	useEffect(() => {
		if (!open || key in fetched) return;
		let live = true;
		approvalDetails(approval.id, at.target ?? undefined)
			.then((d) => live && setFetched((f) => ({ ...f, [key]: d })))
			.catch(() => live && setFetched((f) => ({ ...f, [key]: null })));
		return () => void (live = false);
	}, [open, key, fetched, approval.id, at.target]);
	// While it's open, the agent waits longer for the answer.
	useEffect(() => {
		if (!open) return;
		const tell = () => void agentsRequest({ operation: "inspecting", id: approval.id }).catch(() => {});
		tell();
		const t = setInterval(tell, INSPECTING_EVERY_MS);
		return () => clearInterval(t);
	}, [open, approval.id]);
	const browsable = c.targets.filter((t) => t.details);
	const index = at.target === null ? -1 : browsable.findIndex((t) => t.id === at.target);
	const title = at.target === null ? (c.fields?.title ?? c.label) : (browsable[index]?.title ?? at.target);
	const details = fetched[key];
	// One dialog at every width (a phone gets it as a full-height sheet: `[data-full-sheet]` in
	// index.css), so crossing the phone width while it's open keeps it open.
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent data-full-sheet showCloseButton={false} className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0 ease-out data-closed:duration-150 sm:max-w-3xl">
				<div className="flex shrink-0 items-start gap-2 border-b px-3 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-4">
					<Button variant="ghost" size="sm" className="-ml-1 shrink-0" onClick={onClose}>
						<ArrowLeft />
						Back
					</Button>
					<div className="min-w-0 flex-1 pt-0.5">
						<DialogTitle icon={null} className="text-base leading-snug font-semibold text-foreground">
							{title}
						</DialogTitle>
						<DialogDescription className="mt-0.5 flex flex-col text-xs text-muted-foreground sm:flex-row sm:flex-wrap sm:gap-x-2">
							<span>As it was when {approval.client} asked</span>
							<span aria-hidden className="hidden sm:inline">
								·
							</span>
							<span className="tabular-nums">It waits {left}s for your answer</span>
						</DialogDescription>
					</div>
					{index >= 0 && browsable.length > 1 && (
						<div className="flex shrink-0 items-center gap-0.5">
							<Button variant="ghost" size="icon-sm" aria-label="Previous item" disabled={index === 0} onClick={() => onLook({ target: browsable[index - 1]!.id })}>
								<ChevronLeft />
							</Button>
							<span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums" aria-live="polite">
								{index + 1} of {browsable.length}
							</span>
							<Button variant="ghost" size="icon-sm" aria-label="Next item" disabled={index === browsable.length - 1} onClick={() => onLook({ target: browsable[index + 1]!.id })}>
								<ChevronRight />
							</Button>
						</div>
					)}
				</div>
				<div className="flex min-h-0 flex-1 flex-col bg-background">
					{details === undefined ? (
						<p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p>
					) : details === null ? (
						<p className="px-4 py-6 text-sm text-muted-foreground">These details aren’t available any more.</p>
					) : (
						<>
							<WholeMarks marks={details.marks} />
							<ReadOnlyDetails key={key} details={details} surface={`approval:${approval.id}`} />
							{details.cut && <p className="shrink-0 border-t px-4 py-2 text-xs text-muted-foreground">Shortened: this was longer than ToolBelt keeps for an approval.</p>}
						</>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}

/** What a mark on the whole item says when it carries no values. */
const WHOLE: Record<PlacedMark["kind"], string> = { change: "This item changes", remove: "This item is removed", add: "This item is added" };

/** Marks on the whole item (it goes, say), above its details. */
function WholeMarks({ marks }: { marks?: PlacedMark[] }) {
	const whole = (marks ?? []).filter((m) => "whole" in m.at);
	if (!whole.length) return null;
	return (
		<ul aria-label="What changes" className="shrink-0 space-y-1 border-b px-4 py-2">
			{whole.map((m, i) => (
				<li key={i} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs">
					{"whole" in m.at && m.at.label && <span className="text-muted-foreground">{m.at.label}</span>}
					<MarkNote mark={m.from === undefined && m.to === undefined && !m.note ? { ...m, note: WHOLE[m.kind] } : m} className="mt-0 w-auto flex-1" />
				</li>
			))}
		</ul>
	);
}

/** An agent asking to change what the person's screens show, or to make a change; the oldest question first. */
export function ViewApprovalDialog() {
	const state = useAgents();
	const approval = state?.approvals[0];
	if (!approval) return null;
	if (approval.change) return <ChangeApprovalDialog key={approval.id} approval={approval as ViewApproval & { change: ChangeRequest }} />;
	return <ViewGrantDialog key={approval.id} approval={approval} />;
}

/**
 * An agent asking to change what the person's screens show. View grants are always timed, so the
 * Allow button's menu offers only durations; every dialog starts on today.
 */
function ViewGrantDialog({ approval }: { approval: ViewApproval }) {
	const [choice, setChoice] = useState<ApprovalChoice>(defaultChoice({ kind: "view" }));
	const left = useSecondsLeft(approval.expires);
	const deny = () => void run(denyAnswer(approval.id));
	return (
		<Dialog open onOpenChange={(open) => !open && deny()}>
			<DialogContent showCloseButton={false} className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle icon={<Bot className="size-5" />}>{approval.client} wants to change your view</DialogTitle>
					<DialogDescription>
						It wants to show you <span className="font-medium text-foreground">{approval.what}</span> on every ToolBelt screen you have open, here and on paired devices, as if you had set it yourself. You can put your view back with Restore.
					</DialogDescription>
				</DialogHeader>
				<Explanation>{viewSentence(choice as GrantDuration, approval.client)}</Explanation>
				<DialogFooter className="flex-row flex-wrap items-center justify-end gap-2">
					<Countdown left={left} />
					<div className="ml-auto flex min-w-0 items-center gap-2">
						<Button variant="outline" onClick={deny}>
							Deny
						</Button>
						<AllowButton choices={approvalChoices({ kind: "view" })} choice={choice} onChoose={setChoice} onAllow={() => void run(allowAnswer(approval.id, "view", choice))} heading={`Let ${approval.client} change your view for…`} autoFocus />
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** "Shown by <agent>" above a screen an agent changed, with Restore to put the person's view back. */
export function ShownNotice({ plugin, surface }: { plugin: string; surface: string }) {
	const state = useAgents();
	const shown = state?.shown.find((s) => s.plugin === plugin && s.surface === surface);
	if (!shown) return null;
	return (
		<div role="status" className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-1.5 text-xs text-muted-foreground animate-in fade-in-0 slide-in-from-top-1 duration-200 ease-out motion-reduce:animate-none">
			<Bot className="size-3.5 shrink-0" aria-hidden />
			<span className="min-w-0 flex-1 truncate">Shown by {shown.client}</span>
			<Button size="xs" variant="ghost" onClick={() => void run({ operation: "restoreView", plugin, surface })}>
				<RotateCcw />
				Restore
			</Button>
			<Button size="icon-xs" variant="ghost" aria-label="Keep this view and close the notice" onClick={() => void run({ operation: "dismissShown", plugin, surface })}>
				<X />
			</Button>
		</div>
	);
}
