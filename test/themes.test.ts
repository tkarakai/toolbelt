// Every theme, light and dark, keeps text readable: WCAG AA (4.5:1) for each text/background
// pairing the UI uses, and 3:1 for the focus ring against the page.
import { describe, expect, test } from "bun:test";
import { HUES } from "../src/shared/protocol";
import { SHADE_STRENGTHS, THEMES, contrast, shadeStep, textPairs, tokens } from "../src/ui/themes";

describe.each(THEMES.flatMap((t) => (["light", "dark"] as const).map((mode) => [`${t.name} ${mode}`, t[mode]] as const)))("%s", (_name, palette) => {
	test.each(textPairs(palette))("%s ≥ 4.5:1", (_label, fg, bg) => {
		expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
	});
	test("focus ring ≥ 3:1 on the page", () => {
		expect(contrast(palette.ring, palette.bg)).toBeGreaterThanOrEqual(3);
	});
	// The outline that marks a control narrowing what's shown (a search, a filter) uses `group`.
	test("filtering outline ≥ 3:1 on the page", () => {
		expect(contrast(palette.group, palette.bg)).toBeGreaterThanOrEqual(3);
	});
	test("defines every token as a hex color", () => {
		for (const v of Object.values(tokens(palette))) expect(v).toMatch(/^#[0-9a-f]{6}$/);
	});
});

describe.each(THEMES.flatMap(t => [t.light,t.dark]))("selection semantics", palette => {
    test("all semantic colors retain AA contrast on the selection", () => {
        const values = tokens(palette);
        for (const tone of ["default", "muted", "success", "warning", "danger", "info", ...HUES]) {
            const color = values[`selected-${tone}`];
            expect(color).toMatch(/^#[0-9a-f]{6}$/);
            expect(contrast(color,palette.selected)).toBeGreaterThanOrEqual(4.5);
        }
    });
    // A pill on a selected row keeps its own tint: readable on itself, and set apart from the
    // selection by its hairline.
    test("pills keep AA text and stand apart from the selection", () => {
        const values = tokens(palette);
        for (const tone of ["default", "muted", "success", "warning", "danger", "info", ...HUES]) {
            const [fill, text, ring] = [values[`pill-${tone}`], values[`pill-${tone}-foreground`], values[`pill-${tone}-ring`]];
            expect(contrast(text, fill)).toBeGreaterThanOrEqual(4.5);
            for (const selection of [palette.selected, values["inactive-selected"]])
                expect(contrast(ring, selection)).toBeGreaterThanOrEqual(1.6);
        }
    });
});

describe.each(THEMES.flatMap(theme => [theme.light, theme.dark]))("inactive selection semantics", palette => {
    test("quiet selections and semantic pills retain AA contrast", () => {
        const values = tokens(palette);
        const background = values["inactive-selected"];
        expect(contrast(values["inactive-selected-foreground"], background)).toBeGreaterThanOrEqual(4.5);
        expect(background).not.toBe(palette.selected);
        for (const tone of ["default", "muted", "success", "warning", "danger", "info", ...HUES]) {
            const foreground = values[`inactive-selected-${tone}`];
            expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
        }
    });
});

// The selection is a soft tint, not an inverted fill, yet still reads as distinct from the page,
// the sidebar and the hover fill.
describe.each(THEMES.flatMap(t => [t.light, t.dark]))("soft selection", palette => {
    test("keeps body text and stands apart from page, sidebar and hover", () => {
        const values = tokens(palette);
        expect(palette.selectedFg).toBe(palette.fg);
        expect(contrast(palette.selected, palette.bg)).toBeGreaterThan(1.3);
        expect(contrast(palette.selected, palette.sidebar)).toBeGreaterThan(1.25);
        expect(contrast(palette.selected, values.accent)).toBeGreaterThan(1.08);
    });
});

// Hover stays visible on the surfaces it is drawn on, yet quieter than a remembered selection,
// so hovering a row never looks like selecting it.
describe.each(THEMES.flatMap(t => [t.light, t.dark]))("hover semantics", palette => {
    test("shows on page, card and sidebar, and stays apart from the remembered selection", () => {
        const values = tokens(palette);
        expect(contrast(values.accent, palette.bg)).toBeGreaterThan(1.08);
        expect(contrast(values.accent, palette.surface)).toBeGreaterThan(1.08);
        expect(contrast(values["sidebar-accent"], palette.sidebar)).toBeGreaterThan(1.08);
        expect(contrast(values.accent, values["inactive-selected"])).toBeGreaterThan(1.1);
        expect(contrast(values["inactive-selected"], palette.bg)).toBeGreaterThan(contrast(values.accent, palette.bg));
    });
});

describe.each(THEMES.flatMap(t => [t.light, t.dark]))("tag shades", palette => {
    test("every shade of every hue keeps AA text and gets stronger step by step", () => {
        const values = tokens(palette);
        for (const hue of ["success", "warning", "danger", "info", ...HUES]) {
            let previous = 0;
            for (let step = 0; step < SHADE_STRENGTHS.length; step++) {
                const background = values[`shade-${hue}-${step}`]!;
                expect(contrast(values[`shade-${hue}-${step}-foreground`]!, background)).toBeGreaterThanOrEqual(4.5);
                const distance = contrast(background, palette.bg);
                expect(distance).toBeGreaterThanOrEqual(previous);
                previous = distance;
            }
        }
    });
});

test("tag shade values map to steps", () => {
    expect([0, 0.1, 0.5, 0.9, 1, -1, 2].map(shadeStep)).toEqual([0, 0, 2, 4, 4, 0, 4]);
});
