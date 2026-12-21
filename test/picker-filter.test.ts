import { expect, test } from "bun:test";
import { pickerFilter, USE_ITEM } from "../src/ui/renderer/pure";

test("a free-form picker ranks the typed text's own “Use …” after every match", () => {
	const match = pickerFilter("Northwind Stationery  \u0002northwind", "nor");
	const use = pickerFilter(`${USE_ITEM}nor`, "nor");
	expect(match).toBeGreaterThan(0);
	expect(use).toBeGreaterThan(0);
	expect(use).toBeLessThan(match);
	// Options that don't match still drop out.
	expect(pickerFilter("Contoso  \u0002contoso", "xyz")).toBe(0);
});
