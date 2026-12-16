// A dialog question with no default (capabilities `agent.required-fields` and `ui.select-unpicked`):
// declared `required`, refused while empty before the person is asked, and a select with nothing
// picked yet. The agent's side end to end is scenario 40-required-choices.
import { describe, expect, test } from "bun:test";
import { hiddenFields, isEmptyField, missingRequired } from "../src/bun/agent/act";
import { fieldText } from "../src/bun/agent/serialize";
import { CAPABILITIES } from "../src/shared/package";
import type { Declarations, Field, Node } from "../src/shared/protocol";
import { validateDeclarations } from "../src/shared/validation";

const select = (value: string): Extract<Field, { type: "select" }> => ({ type: "select", id: "subtasks", label: "What happens to them?", value, options: [{ value: "keep", label: "Keep them" }, { value: "delete", label: "Delete them too" }] });

const declared = (required?: unknown) =>
	({
		actions: { remove: { effect: "view", label: "Delete", on: ["rows:tasks"], opens: "delete" }, "remove-task": { effect: "destructive", label: "Delete task" } },
		forms: { delete: { effect: "view", fields: { subtasks: { label: "What happens to them?", type: "select", options: [{ value: "keep", label: "Keep them" }, { value: "delete", label: "Delete them too" }], when: { branch: [true] }, ...(required === undefined ? {} : { required }) } } } },
		dialogs: { delete: { title: "Delete this task?", forms: ["delete"], submit: ["remove-task"], facts: { branch: { label: "the task has subtasks" } } } },
		surfaces: {},
		views: {},
	}) as unknown as Declarations;

const dialog = (fields: Field[]): Node => ({ type: "page", children: [], dialog: { type: "dialog", id: "delete", title: "Delete this task?", submit: { name: "remove-task", label: "Delete task" }, children: [{ type: "form", id: "delete", fields }] } }) as unknown as Node;

describe("required dialog fields", () => {
	test("the capabilities are offered", () => {
		for (const c of ["agent.required-fields", "ui.select-unpicked", "agent.summary-choices"]) expect(CAPABILITIES).toContain(c as never);
	});

	test("a field hidden by a `when` on itself or on its form is explained with the rule", () => {
		const onField = declared();
		const onForm = declared() as unknown as { forms: { delete: { when?: unknown; fields: { subtasks: { when?: unknown } } } } };
		onForm.forms.delete.when = { branch: [true] };
		delete onForm.forms.delete.fields.subtasks.when;
		for (const d of [onField, onForm as unknown as Declarations]) {
			expect(hiddenFields(d, "delete", ["subtasks"])).toEqual([{ key: "subtasks", only: "the task has subtasks" }]);
			expect(hiddenFields(d, "delete", ["name"])).toEqual([]);
		}
	});

	test("a declaration may mark a field required, with true or false only", () => {
		expect(() => validateDeclarations(declared(true))).not.toThrow();
		expect(() => validateDeclarations(declared("yes"))).toThrow();
	});

	test("empty is nothing picked, no text, no date, no tags", () => {
		expect(isEmptyField(select(""))).toBe(true);
		expect(isEmptyField(select("gone"))).toBe(true);
		expect(isEmptyField(select("keep"))).toBe(false);
		expect(isEmptyField({ type: "text", id: "name", label: "Name", value: "  " })).toBe(true);
		expect(isEmptyField({ type: "text", id: "name", label: "Name", value: "Milk" })).toBe(false);
		expect(isEmptyField({ type: "datetime", id: "due", label: "Due", value: "" } as Field)).toBe(true);
	});

	test("missing: a required field the dialog shows, still empty; not one it hides, nor one that isn't required", () => {
		expect(missingRequired(dialog([select("")]), declared(true), "delete").map((f) => f.id)).toEqual(["subtasks"]);
		expect(missingRequired(dialog([select("keep")]), declared(true), "delete")).toEqual([]);
		// Not shown (the task has no subtasks): nothing to ask.
		expect(missingRequired(dialog([]), declared(true), "delete")).toEqual([]);
		expect(missingRequired(dialog([select("")]), declared(), "delete")).toEqual([]);
	});

	test("agents read a select with nothing picked as such", () => {
		expect(fieldText(select(""), 0)).toBe("nothing picked yet");
		expect(fieldText(select("delete"), 0)).toBe("Delete them too");
	});
});
