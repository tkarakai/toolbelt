// What the approval dialogs' one Allow button will do (docs/agent-interface.md, Approvals and
// Showing the person a screen): allow once, or allow for a while. Picking in its menu only changes
// the choice; pressing the button answers with it. Every dialog starts from its default choice,
// never from what an earlier dialog chose.
import { DEFAULT_GRANT, GRANT_DURATIONS, WRITE_GRANT_DURATIONS, type AgentsRequest, type GrantDuration } from "../../shared/agents";

export type ApprovalChoice = "once" | GrantDuration;

/**
 * The choices a dialog offers, in menu order; one choice means no menu. A change offers the
 * shorter grants only (this session, 1 hour, today).
 */
export function approvalChoices(dialog: { kind: "change"; grantable: boolean } | { kind: "view" }): ApprovalChoice[] {
	if (dialog.kind === "view") return GRANT_DURATIONS.map((d) => d.id); // view grants are always timed: the core has no "once"
	return dialog.grantable ? ["once", ...WRITE_GRANT_DURATIONS] : ["once"];
}

/** The choice a dialog opens with: once for a change, today for a view. */
export const defaultChoice = (dialog: { kind: "change" } | { kind: "view" }): ApprovalChoice => (dialog.kind === "change" ? "once" : DEFAULT_GRANT);

/** "for this session", "until midnight": how long a timed choice lasts, inside a sentence. */
const SPAN: Record<GrantDuration, string> = {
	session: "for this session",
	hour: "for 1 hour",
	today: "until midnight",
	week: "for 7 days",
	month: "for 30 days",
};

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The Allow button's label for a choice; allowing several changes at once says how many ("Allow all 3"). */
export const allowLabel = (choice: ApprovalChoice, changes = 1) => (choice === "once" ? (changes > 1 ? `Allow all ${changes}` : "Allow once") : `Allow ${SPAN[choice]}`);

/** A menu item's label: the duration's own name ("This session", "Today"), or "Allow once". */
export const choiceLabel = (choice: ApprovalChoice) => (choice === "once" ? "Allow once" : GRANT_DURATIONS.find((d) => d.id === choice)!.label);

/** The line above the footer of a change approval: what pressing Allow does. */
export function changeSentence(choice: ApprovalChoice, client: string, plugin: string, changes = 1) {
	const these = changes > 1 ? `these ${changes} changes` : "this change";
	if (choice === "once") return `${client} will make only ${these}, and asks you again next time.`;
	return `${client} will make ${these}. ${capital(SPAN[choice])} it can also make other changes in ${plugin} without asking.`;
}

/** The line above the footer of a view approval: what pressing Allow does. */
export const viewSentence = (choice: GrantDuration, client: string) => `${client} can change your view ${SPAN[choice]} without asking again.`;

/** The answer pressing Allow sends: once, or a grant for the chosen duration. */
export function allowAnswer(id: string, dialog: "change" | "view", choice: ApprovalChoice): Extract<AgentsRequest, { operation: "answer" }> {
	if (dialog === "view") return { operation: "answer", id, allow: true, duration: choice === "once" ? DEFAULT_GRANT : choice };
	return choice === "once" ? { operation: "answer", id, allow: true, scope: "once" } : { operation: "answer", id, allow: true, duration: choice, scope: "grant" };
}

/** The answer Deny (or closing the dialog) sends. */
export const denyAnswer = (id: string): Extract<AgentsRequest, { operation: "answer" }> => ({ operation: "answer", id, allow: false });
