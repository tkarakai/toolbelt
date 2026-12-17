import { describe, expect, test } from "bun:test";
import { pastedLines } from "../src/ui/renderer/pasted-lines";

describe("a paste of several lines into a one-line composer (ui.composer-lines)", () => {
	test("keeps the line breaks and each line's indent, without trailing spaces or blank lines at either end", () => {
		expect(pastedLines("", "\n- Milk  \n- Eggs\r\n\tFree range\r\n\n", 0, 0)).toBe("- Milk\n- Eggs\n\tFree range");
	});
	test("joins the draft around the caret, replacing what was selected", () => {
		expect(pastedLines("Buy  soon", "milk\neggs", 4, 4)).toBe("Buy milk\neggs soon");
		expect(pastedLines("Buy XXX", "milk\neggs", 4, 7)).toBe("Buy milk\neggs");
	});
	test("a paste that comes to one line pastes as usual", () => {
		expect(pastedLines("", "Milk", 0, 0)).toBeUndefined();
		expect(pastedLines("", "Milk\n\n", 0, 0)).toBeUndefined();
		expect(pastedLines("", "\n", 0, 0)).toBeUndefined();
	});
});
