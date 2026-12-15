// What agents ask of the person's screens (docs/agent-interface.md, Showing the person a screen and
// Approvals): the dialog that asks whether an agent may change their view and for how long, or
// make changes in a plugin (ChangeApproval.tsx), shown on every person's screen at once and drawn
// by ToolBelt from what it resolved (never the agent's words), and the "Shown by" notice on a
// screen an agent changed, with Restore.
import { useEffect, useState } from "react";
import { Bot, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AllowButton } from "@/components/allow-button";
import { agentsRequest, useAgents } from "@/lib/store";
import { allowAnswer, approvalChoices, defaultChoice, denyAnswer, viewSentence, type ApprovalChoice } from "@/lib/approval-choice";
import { chimeOnOpen } from "@/lib/chime";
import { ChangeApprovalDialog, useSecondsLeft } from "./ChangeApproval";
import type { ChangeRequest, GrantDuration, ViewApproval } from "../shared/agents";

async function run(request: Parameters<typeof agentsRequest>[0]) {
	try {
		await agentsRequest(request);
	} catch (error) {
		toast.error(error instanceof Error ? error.message : String(error));
	}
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

/** An agent asking to change what the person's screens show, or to make a change; the oldest question first. */
export function ViewApprovalDialog() {
	const state = useAgents();
	const approval = state?.approvals[0];
	// The app chimes every screen as an approval appears; a screen opened just for it chimes itself.
	useEffect(() => {
		if (approval && state) chimeOnOpen(approval, state.chime);
	}, [approval?.id]);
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
