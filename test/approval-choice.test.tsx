import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AllowButton } from "../src/ui/components/allow-button";
import { allowAnswer, allowLabel, approvalChoices, changeSentence, choiceLabel, defaultChoice, denyAnswer, viewSentence, type ApprovalChoice } from "../src/ui/lib/approval-choice";
import { GRANT_DURATIONS } from "../src/shared/agents";

const durations = GRANT_DURATIONS.map((d) => d.id);

describe("the approval dialogs' choices", () => {
	test("a change opens on Allow once, a view on today; never an earlier dialog's choice", () => {
		expect(defaultChoice({ kind: "change" })).toBe("once");
		expect(defaultChoice({ kind: "view" })).toBe("today");
	});
	test("a plain write offers once and the shorter durations; a call that always asks offers only once; a view only durations", () => {
		expect(approvalChoices({ kind: "change", grantable: true })).toEqual(["once", "session", "hour", "today"]);
		expect(approvalChoices({ kind: "change", grantable: false })).toEqual(["once"]);
		expect(approvalChoices({ kind: "view" })).toEqual(durations);
	});
	test("the button says what it will do", () => {
		expect(["once", ...durations].map((c) => allowLabel(c as ApprovalChoice))).toEqual(["Allow once", "Allow for this session", "Allow for 1 hour", "Allow until midnight", "Allow for 7 days", "Allow for 30 days"]);
		expect(choiceLabel("once")).toBe("Allow once");
		expect(durations.map(choiceLabel)).toEqual(["This session", "1 hour", "Today", "7 days", "30 days"]);
	});
	test("the line above the footer follows the choice", () => {
		expect(changeSentence("once", "Claude Code", "Errands")).toBe("Claude Code will make only this change, and asks you again next time.");
		expect(changeSentence("today", "Claude Code", "Errands")).toBe("Claude Code will make this change. Until midnight it can also make other changes in Errands without asking.");
		expect(changeSentence("session", "Claude Code", "Errands")).toBe("Claude Code will make this change. For this session it can also make other changes in Errands without asking.");
		expect(viewSentence("week", "Claude Code")).toBe("Claude Code can change your view for 7 days without asking again.");
	});
	test("Allow sends the answer the core expects for each choice; Deny refuses", () => {
		expect(allowAnswer("a1", "change", "once")).toEqual({ operation: "answer", id: "a1", allow: true, scope: "once" });
		for (const d of durations) expect(allowAnswer("a1", "change", d)).toEqual({ operation: "answer", id: "a1", allow: true, duration: d, scope: "grant" });
		for (const d of durations) expect(allowAnswer("a1", "view", d)).toEqual({ operation: "answer", id: "a1", allow: true, duration: d });
		expect(denyAnswer("a1")).toEqual({ operation: "answer", id: "a1", allow: false });
	});
});

describe("the Allow button", () => {
	const markup = (choices: ApprovalChoice[], choice: ApprovalChoice, destructive?: boolean) => renderToStaticMarkup(<AllowButton choices={choices} choice={choice} onChoose={() => {}} onAllow={() => {}} heading="Allow changes in Errands for…" destructive={destructive} />);
	test("a call that always asks gets a plain Allow once, destructive in tone when it deletes, with no menu", () => {
		const plain = markup(["once"], "once", true);
		expect(plain).toContain(">Allow once</button>");
		expect(plain).toContain('data-variant="destructive"');
		expect(plain).not.toContain('aria-haspopup="menu"');
		expect(plain).not.toContain("split-button");
	});
	test("a grantable write gets a split button labelled by the current choice, with a menu to change it", () => {
		const split = markup(approvalChoices({ kind: "change", grantable: true }), "hour");
		expect(split).toContain('data-slot="split-button"');
		expect(split).toContain("Allow for 1 hour");
		expect(split).toContain('aria-haspopup="menu"');
		expect(split).toContain('aria-label="Choose how long to allow"');
		expect(split).toContain('data-variant="default"');
	});
});
