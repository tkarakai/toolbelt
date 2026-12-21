// The `conversation` node: an agent session the way a chat app shows it. The person's questions
// sit on the right in a quiet bubble; under each one, the agent's work (tool calls, thoughts, what
// it said between them) folds into one line, "Worked for 12s", with the answer below it as plain
// text. The work stays open, its line shimmering, while the agent is still on it. Follows new
// messages unless the person scrolled up. ⌘+ / ⌘- zoom it. Message times are compact stamps
// ("Mon 14:03"); hovering or focusing one shows the full date.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FloatingSurface } from "./floating-context";
import { Activity, AppWindow, Brain, ChevronDown, ChevronRight, CircleAlert, Eye, Hand, LayoutGrid, MousePointerClick, Search, TextCursorInput, Wrench, type LucideIcon } from "lucide-react";
import type { Message } from "../../shared/protocol";
import type { Node } from "../../shared/formatted";
import { payloadFor } from "../../shared/actions";
import { cn } from "@/lib/utils";
import { useZoomLevel, useZoomTarget, ZoomIndicator } from "@/lib/zoom";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fullStamp, stamp, stampRefresh } from "../../shared/time";
import { usePreferences } from "@/lib/preferences";
import { guessWorking, showsStamp, toolLabel, turnsOf, workDuration, type Step, type Turn } from "./pure";
import { Markdown } from "./Render";

type ConversationNode = Extract<Node, { type: "conversation" }>;

export function ConversationView({ node, emit }: { node: ConversationNode; emit?: (name: string, payload?: unknown) => void }) {
	const box = useRef<HTMLDivElement>(null);
	const pinned = useRef(true);
	// Asking for earlier messages: the distance from the bottom, kept when they arrive above.
	const fromBottom = useRef<number | null>(null);
	const [zoom, applyZoom, zoomShownAt] = useZoomLevel("toolbelt.conversationZoom");
	useZoomTarget(applyZoom);
	// In a floating window the window is the frame: no border of its own, tighter spacing.
	const compact = useContext(FloatingSurface);
	// Where following last put the scroll: the scroll event that move fires later says nothing
	// about the person (the content may have grown since), so it doesn't unpin.
	const followedTo = useRef(-1);
	const follow = (el: HTMLElement) => {
		el.scrollTop = el.scrollHeight;
		followedTo.current = el.scrollTop;
	};
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		if (fromBottom.current !== null) {
			el.scrollTop = el.scrollHeight - fromBottom.current;
			fromBottom.current = null;
		} else if (pinned.current) follow(el);
	}, [node.messages, zoom]);
	const more = node.more;
	// Still following when the box or its content changes size (the window is resized, the
	// floating composer grows over the bottom, a tool call opens at the end).
	useEffect(() => {
		const el = box.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const watch = new ResizeObserver(() => pinned.current && follow(el));
		watch.observe(el);
		if (el.firstElementChild) watch.observe(el.firstElementChild);
		return () => watch.disconnect();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	return (
		<div className={cn("relative flex min-h-0 flex-1 flex-col overflow-hidden", !compact && "rounded-md border bg-muted/30")}>
			<div
				ref={box}
				onScroll={(e) => {
					const el = e.currentTarget;
					if (Math.abs(el.scrollTop - followedTo.current) < 1) return void (followedTo.current = -1);
					pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
				}}
				// In a floating window the composer floats over the bottom (Floating.tsx sets its height).
				className={cn("min-h-0 flex-1 overflow-auto", compact ? "px-2.5 pt-2 pb-[calc(var(--floating-composer-height,0px)+0.75rem)] [scroll-padding-bottom:var(--floating-composer-height,0px)]" : "px-4 py-4")}
			>
				<div className={cn("mx-auto flex max-w-3xl flex-col", compact ? "gap-5" : "gap-6")} style={{ zoom }}>
					{more && emit && (
						<button
							type="button"
							disabled={more.disabled}
							onClick={() => {
								const el = box.current;
								if (el) fromBottom.current = el.scrollHeight - el.scrollTop;
								emit(more.id, payloadFor({ kind: "action", action: more.id }));
							}}
							className="self-center rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-60"
						>
							{more.label}
						</button>
					)}
					{!node.messages.length && <p className="py-12 text-center text-sm text-muted-foreground">{node.empty ?? "No messages yet."}</p>}
					{turnsOf(node.messages, node.working ?? guessWorking(node.messages)).map((item) =>
						item.kind === "note" ? <Note key={item.key} m={item.m} /> : <TurnView key={item.key} turn={item} stamped={!!item.question && showsStamp(node.messages, item.index)} compact={compact} />,
					)}
				</div>
			</div>
			<ZoomIndicator zoom={zoom} shownAt={zoomShownAt} className="absolute top-2 right-3 z-10" />
		</div>
	);
}

/** A message's compact time; hovering or focusing it shows the full date and time. Redrawn at
 *  midnight, when "14:03" becomes "Thu 14:03". */
export function MessageTime({ at, className }: { at: number; className?: string }) {
	const [, tick] = useState(0);
	useEffect(() => {
		const t = setTimeout(() => tick((n) => n + 1), stampRefresh());
		return () => clearTimeout(t);
	});
	const prefs = usePreferences();
	const full = fullStamp(at, prefs);
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<time dateTime={new Date(at).toISOString()} tabIndex={0} aria-label={full} className={cn("rounded-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
					{stamp(at, Date.now(), prefs)}
				</time>
			</TooltipTrigger>
			<TooltipContent>{full}</TooltipContent>
		</Tooltip>
	);
}

/** A notice from the plugin ("Continued in a new session"): a small pill in the middle. */
function Note({ m }: { m: Message }) {
	return <div className="self-center rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{m.text}</div>;
}

/** One question, its work folded into a line, and the answer. */
function TurnView({ turn, stamped, compact }: { turn: Turn; stamped: boolean; compact: boolean }) {
	const q = turn.question;
	// When the answer started, above it.
	const answeredAt = turn.answer.find((m) => m.role === "assistant" && m.at !== undefined)?.at;
	return (
		<section className="flex flex-col gap-2.5" aria-label={q ? `Question: ${q.text.slice(0, 80)}` : undefined}>
			{q && (
				<div className="flex max-w-[85%] flex-col items-end gap-1 self-end">
					{stamped && q.at !== undefined && <MessageTime at={q.at} className="px-1 text-[11px] text-muted-foreground" />}
					<div className={cn("rounded-2xl bg-muted px-3.5 py-2 text-foreground [&_p]:my-0", compact ? "text-[13px]" : "text-sm")}>
						<Markdown text={q.text} className="text-[length:inherit]" />
					</div>
				</div>
			)}
			{turn.steps.length > 0 && <Work turn={turn} compact={compact} />}
			{answeredAt !== undefined && <MessageTime at={answeredAt} className="-mb-1.5 self-start text-[11px] text-muted-foreground" />}
			{turn.answer.map((m, i) =>
				m.role === "system" ? (
					<Note key={i} m={m} />
				) : (
					<Markdown key={i} text={m.text} className={cn("text-foreground [&_p+p]:mt-2", compact ? "text-[13.5px] leading-[1.6]" : "text-[15px] leading-[1.65]")} />
				),
			)}
		</section>
	);
}

/**
 * "Worked for 1m 28s ⌄" and, opened, the steps under it. Open while the agent works, unless the
 * person closed it; folded once the answer comes, unless they opened it.
 */
function Work({ turn, compact }: { turn: Turn; compact: boolean }) {
	const [chosen, setChosen] = useState<boolean | null>(null);
	const open = chosen ?? turn.working;
	const now = useNow(turn.working);
	const waiting = turn.steps.some((s) => s.kind === "tools" && s.status === "waiting");
	const end = turn.end ?? (turn.working ? now : undefined);
	const took = turn.start !== undefined && end !== undefined ? workDuration(end - turn.start) : null;
	const count = turn.steps.filter((s) => s.kind !== "text" && s.kind !== "note").length;
	const label = turn.working ? (took ? `Working for ${took}` : "Working") : took ? `Worked for ${took}` : `${count} step${count === 1 ? "" : "s"}`;
	return (
		<div className="flex flex-col">
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setChosen(!open)}
				className="group -mx-1 flex items-center gap-1.5 self-start rounded-md px-1 py-0.5 text-left text-[12.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
			>
				<span className={cn("tabular-nums", turn.working && !waiting && "tb-shimmer")}>{label}</span>
				<ChevronDown className={cn("size-3.5 shrink-0 transition-transform duration-200", !open && "-rotate-90")} />
			</button>
			<Collapse open={open}>
				<ol className={cn("flex flex-col pt-2", compact ? "gap-2" : "gap-2.5")}>
					{turn.steps.map((s) => (
						<li key={s.key}>
							<StepView step={s} compact={compact} />
						</li>
					))}
				</ol>
			</Collapse>
		</div>
	);
}

/** The current time, every second while `live`. */
function useNow(live: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!live) return;
		setNow(Date.now());
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [live]);
	return now;
}

const TOOL_ICONS: Record<string, LucideIcon> = {
	read_screen: Eye,
	search_screens: Search,
	show_screen: AppWindow,
	read_map: LayoutGrid,
	change: MousePointerClick,
	run_action: MousePointerClick,
	fill_form: TextCursorInput,
	list_plugins: LayoutGrid,
	list_screens: LayoutGrid,
	toolbelt_status: Activity,
};

function StepView({ step, compact }: { step: Step; compact: boolean }) {
	const [open, setOpen] = useState(false);
	if (step.kind === "text")
		return <Markdown text={step.m.text} className={cn("text-foreground/85 [&_p+p]:mt-1.5", compact ? "text-[13px] leading-[1.55]" : "text-sm")} />;
	if (step.kind === "note") return <p className="text-[12.5px] text-muted-foreground">{step.m.text}</p>;
	if (step.kind === "thought") {
		const label = step.ms !== undefined ? `Thought for ${workDuration(step.ms)}` : "Thinking…";
		return (
			<StepRow icon={Brain} label={label} open={open} onToggle={step.m.text.trim() ? () => setOpen((o) => !o) : undefined}>
				<Markdown text={step.m.text} className="text-xs leading-relaxed text-muted-foreground [&_p+p]:mt-1.5" />
			</StepRow>
		);
	}
	const { calls, status, name } = step;
	const failed = calls.filter((m) => m.tool?.status === "failed" || (!m.tool?.status && /\bfailed\b/i.test(m.text))).length;
	const label = status === "waiting" ? "Waiting for your approval in ToolBelt" : toolLabel(name, calls.length, status);
	const icon = status === "waiting" ? Hand : status === "failed" ? CircleAlert : (TOOL_ICONS[name] ?? Wrench);
	return (
		<StepRow icon={icon} label={label} extra={failed && status !== "waiting" ? (failed === calls.length ? "failed" : `${failed} failed`) : undefined} tone={status === "waiting" ? "waiting" : failed ? "failed" : undefined} running={status === "running" || status === "waiting"} open={open} onToggle={() => setOpen((o) => !o)}>
			<ul className="flex flex-col gap-1.5">
				{calls.map((m, i) => (
					<li key={i} className="min-w-0 font-mono text-[11px] leading-relaxed">
						<span className="text-foreground/80">{m.tool?.name}</span> <span className="break-all text-muted-foreground">{m.text}</span>
						{m.tool?.detail && <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-muted/70 px-2 py-1.5 whitespace-pre-wrap text-muted-foreground">{m.tool.detail}</pre>}
					</li>
				))}
			</ul>
		</StepRow>
	);
}

/** A step's line: its icon, what it did, and (when it has details) a chevron that opens them. */
function StepRow({ icon: Icon, label, extra, tone, running, open, onToggle, children }: { icon: LucideIcon; label: string; extra?: string; tone?: "waiting" | "failed"; running?: boolean; open: boolean; onToggle?: () => void; children: ReactNode }) {
	// Waiting for the person is the one step that asks something of them: a tinted row of its own.
	const color = tone === "waiting" ? "rounded-md bg-amber-500/10 px-2 py-1 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300" : tone === "failed" ? "text-destructive" : "text-muted-foreground";
	const line = (
		<>
			<Icon aria-hidden className={cn("size-3.5 shrink-0", running && "tb-pulse")} />
			<span className="truncate">{label}</span>
			{extra && <span className="shrink-0 text-destructive">· {extra}</span>}
			{onToggle && <ChevronRight aria-hidden className={cn("size-3 shrink-0 opacity-0 transition duration-200 group-hover:opacity-100 group-focus-visible:opacity-100", open && "rotate-90 opacity-100")} />}
		</>
	);
	return (
		<div className="flex min-w-0 flex-col">
			{onToggle ? (
				<button type="button" aria-expanded={open} onClick={onToggle} className={cn("group -mx-1 flex max-w-full items-center gap-2 self-start rounded-md px-1 py-0.5 text-left text-[12.5px] outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", color)}>
					{line}
				</button>
			) : (
				<div className={cn("flex items-center gap-2 py-0.5 text-[12.5px]", color)}>{line}</div>
			)}
			{onToggle && (
				<Collapse open={open}>
					<div className="pt-1.5 pb-0.5">
						<div className="ml-[7px] border-l pl-[15px]">{children}</div>
					</div>
				</Collapse>
			)}
		</div>
	);
}

/**
 * Opens and closes with its height animated (rows from 0fr to 1fr), the content fading with it.
 * What's inside is first drawn when it first opens, then kept so it can fold away smoothly.
 */
function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
	const [drawn, setDrawn] = useState(open);
	useEffect(() => {
		if (open) setDrawn(true);
	}, [open]);
	return (
		<div inert={!open} className={cn("grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
			<div className="min-h-0 overflow-hidden">{(open || drawn) && children}</div>
		</div>
	);
}
