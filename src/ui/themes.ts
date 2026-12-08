// Color themes: classic palettes, each with a light and a dark variant. A palette is a handful
// of colors; `tokens()` expands it to the shadcn CSS variables (plus `selected`, for the
// selected row / active item). test/themes.test.ts checks every pairing against WCAG AA.

export type Palette = {
	bg: string; // page
	fg: string; // text
	surface: string; // cards, popovers, inputs
	subtle: string; // muted / secondary backgrounds, group headers
	mutedFg: string; // secondary text
	border: string;
	primary: string;
	primaryFg: string;
	accent: string; // hover
	selected: string; // selected row, active item: a soft tint of `group`, not an inverted fill
	selectedFg: string;
	sidebar: string;
	ring: string;
	destructive: string;
	/** Folder / group headers: a hue that stands out from body text. */
	group: string;
};

export type Theme = { id: string; name: string; light: Palette; dark: Palette };

export const THEMES: Theme[] = [
	{
		id: "graphite",
		name: "Graphite",
		light: { bg: "#ffffff", fg: "#0a0a0a", surface: "#ffffff", subtle: "#f4f4f5", mutedFg: "#5f5f66", border: "#e4e4e7", primary: "#18181b", primaryFg: "#fafafa", accent: "#f1f1f3", selected: "#cdd8f6", selectedFg: "#0a0a0a", sidebar: "#fafafa", ring: "#8f8f99", destructive: "#c81e1e", group: "#1d4ed8" },
		dark: { bg: "#09090b", fg: "#fafafa", surface: "#141417", subtle: "#1f1f23", mutedFg: "#a1a1aa", border: "#2a2a30", primary: "#ececef", primaryFg: "#18181b", accent: "#232327", selected: "#303e4f", selectedFg: "#fafafa", sidebar: "#111114", ring: "#71717a", destructive: "#f87171", group: "#93c5fd" },
	},
	{
		id: "nord",
		name: "Nord",
		light: { bg: "#eceff4", fg: "#2e3440", surface: "#f5f7fa", subtle: "#e2e7ef", mutedFg: "#4c566a", border: "#d8dee9", primary: "#3b5b85", primaryFg: "#ffffff", accent: "#e2e7ef", selected: "#c5cedc", selectedFg: "#2e3440", sidebar: "#e5e9f0", ring: "#5e81ac", destructive: "#a3434c", group: "#3b5b85" },
		dark: { bg: "#2e3440", fg: "#eceff4", surface: "#353c4a", subtle: "#3b4252", mutedFg: "#b4bccb", border: "#4c566a", primary: "#88c0d0", primaryFg: "#2e3440", accent: "#3b4252", selected: "#475b68", selectedFg: "#eceff4", sidebar: "#292e39", ring: "#88c0d0", destructive: "#e0868e", group: "#88c0d0" },
	},
	{
		id: "solarized",
		name: "Solarized",
		light: { bg: "#fdf6e3", fg: "#073642", surface: "#fffbee", subtle: "#eee8d5", mutedFg: "#4a5f66", border: "#e3dcc6", primary: "#1f6fa8", primaryFg: "#ffffff", accent: "#f3edda", selected: "#cbd5d1", selectedFg: "#073642", sidebar: "#f5efdc", ring: "#268bd2", destructive: "#b02a23", group: "#1a5f91" },
		dark: { bg: "#002b36", fg: "#eee8d5", surface: "#073642", subtle: "#0a3d4a", mutedFg: "#a3b1b1", border: "#164e5c", primary: "#5eaee6", primaryFg: "#002b36", accent: "#073642", selected: "#1a5067", selectedFg: "#eee8d5", sidebar: "#00232c", ring: "#268bd2", destructive: "#f26b66", group: "#5eaee6" },
	},
	{
		id: "gruvbox",
		name: "Gruvbox",
		light: { bg: "#fbf1c7", fg: "#3c3836", surface: "#fdf6d8", subtle: "#f2e5bc", mutedFg: "#5f554d", border: "#e0d0a6", primary: "#076678", primaryFg: "#fbf1c7", accent: "#f2e5bc", selected: "#c5d2b6", selectedFg: "#3c3836", sidebar: "#f5e9bf", ring: "#458588", destructive: "#9d0006", group: "#076678" },
		dark: { bg: "#282828", fg: "#ebdbb2", surface: "#32302f", subtle: "#3c3836", mutedFg: "#bdae93", border: "#504945", primary: "#fabd2f", primaryFg: "#282828", accent: "#3c3836", selected: "#49524f", selectedFg: "#ebdbb2", sidebar: "#1d2021", ring: "#d79921", destructive: "#fc5c48", group: "#9fbfb3" },
	},
	{
		id: "catppuccin",
		name: "Catppuccin",
		light: { bg: "#eff1f5", fg: "#4c4f69", surface: "#f6f7fa", subtle: "#e6e9ef", mutedFg: "#545770", border: "#ccd0da", primary: "#7c2fe0", primaryFg: "#ffffff", accent: "#e6e9ef", selected: "#c1d0ef", selectedFg: "#4c4f69", sidebar: "#e6e9ef", ring: "#8839ef", destructive: "#b80d32", group: "#1e5ad8" },
		dark: { bg: "#1e1e2e", fg: "#cdd6f4", surface: "#24273a", subtle: "#313244", mutedFg: "#a6adc8", border: "#45475a", primary: "#cba6f7", primaryFg: "#1e1e2e", accent: "#313244", selected: "#3c4867", selectedFg: "#cdd6f4", sidebar: "#181825", ring: "#cba6f7", destructive: "#f38ba8", group: "#89b4fa" },
	},
	{
		id: "tokyo-night",
		name: "Tokyo Night",
		light: { bg: "#e6e7ed", fg: "#343b58", surface: "#eeeff3", subtle: "#dcdee6", mutedFg: "#4a5480", border: "#c8cbd8", primary: "#2959aa", primaryFg: "#ffffff", accent: "#dcdee6", selected: "#bcc8de", selectedFg: "#343b58", sidebar: "#dfe0e7", ring: "#2e7de9", destructive: "#a72828", group: "#2959aa" },
		dark: { bg: "#1a1b26", fg: "#c0caf5", surface: "#1f2133", subtle: "#24283b", mutedFg: "#9aa5ce", border: "#2f3449", primary: "#7aa2f7", primaryFg: "#1a1b26", accent: "#24283b", selected: "#354161", selectedFg: "#c0caf5", sidebar: "#16161e", ring: "#7aa2f7", destructive: "#f7768e", group: "#7aa2f7" },
	},
	{
		id: "rose-pine",
		name: "Rosé Pine",
		light: { bg: "#faf4ed", fg: "#575279", surface: "#fffaf3", subtle: "#f2e9e1", mutedFg: "#625e7c", border: "#dfdad9", primary: "#286983", primaryFg: "#faf4ed", accent: "#f4ede8", selected: "#ccd5d6", selectedFg: "#575279", sidebar: "#f6efe8", ring: "#56949f", destructive: "#a03f5b", group: "#286983" },
		dark: { bg: "#191724", fg: "#e0def4", surface: "#1f1d2e", subtle: "#26233a", mutedFg: "#a29fbf", border: "#403d52", primary: "#c4a7e7", primaryFg: "#191724", accent: "#26233a", selected: "#3e4b56", selectedFg: "#e0def4", sidebar: "#16141f", ring: "#c4a7e7", destructive: "#eb6f92", group: "#9ccfd8" },
	},
];

export const themeById = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0];

/** The CSS variables a palette sets (names without the leading `--`). */
export function tokens(p: Palette): Record<string, string> {
	return {
        ...selectionTokens(p),
        ...inactiveSelectionTokens(p),
        ...shadeTokens(p),
        ...pillTokens(p),
        ...toastTokens(p),
		background: p.bg,
		foreground: p.fg,
		card: p.surface,
		"card-foreground": p.fg,
		popover: p.surface,
		"popover-foreground": p.fg,
		primary: p.primary,
		"primary-foreground": p.primaryFg,
		secondary: p.subtle,
		"secondary-foreground": p.fg,
		muted: p.subtle,
		"muted-foreground": p.mutedFg,
		accent: hoverColor(p),
		"accent-foreground": p.fg,
		destructive: p.destructive,
		border: p.border,
		input: p.border,
		ring: p.ring,
		selected: p.selected,
		group: p.group,
		"selected-foreground": p.selectedFg,
		sidebar: p.sidebar,
		"sidebar-foreground": p.fg,
		"sidebar-primary": p.primary,
		"sidebar-primary-foreground": p.primaryFg,
		"sidebar-accent": hoverColor(p, p.sidebar),
		"sidebar-accent-foreground": p.fg,
		"sidebar-border": p.border,
		"sidebar-ring": p.ring,
	};
}

// ── contrast (WCAG 2.x) ──────────────────────────────────────────────────
const channel = (c: number) => {
	const s = c / 255;
	return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export function luminance(hex: string) {
	const n = parseInt(hex.slice(1), 16);
	return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrast(a: string, b: string) {
	const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (l1 + 0.05) / (l2 + 0.05);
}

/** `a` over `b` at opacity `t`, as an opaque hex color. */
export function mix(a: string, b: string, t: number) {
	const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16);
	const ch = (s: number) => Math.round(((A >> s) & 255) * t + ((B >> s) & 255) * (1 - t));
	return "#" + ((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0");
}

/** Text/background pairs a palette must keep readable (4.5:1, AA for normal text). */
export function textPairs(p: Palette): [string, string, string][] {
	return [
		["text on page", p.fg, p.bg],
		["text on surface", p.fg, p.surface],
		["text on subtle", p.fg, p.subtle],
		["text on hover", p.fg, hoverColor(p)],
		["text on sidebar hover", p.fg, hoverColor(p, p.sidebar)],
		["muted on hover", p.mutedFg, hoverColor(p)],
		["muted on sidebar hover", p.mutedFg, hoverColor(p, p.sidebar)],
		["text on sidebar", p.fg, p.sidebar],
		["muted on page", p.mutedFg, p.bg],
		["muted on surface", p.mutedFg, p.surface],
		["muted on subtle", p.mutedFg, p.subtle],
		["muted on sidebar", p.mutedFg, p.sidebar],
		["primary button", p.primaryFg, p.primary],
		["selected", p.selectedFg, p.selected],
		// Secondary text in a selected row (index.css) is the selection text, softened only as far as AA allows.
		["muted in selected", selectionTokens(p)["selected-muted"]!, p.selected],
		["destructive text", p.destructive, p.bg],
		["group header on page", p.group, p.bg],
		["group header on subtle", p.group, p.subtle],
		["text on toast", p.fg, toastTokens(p).toast!],
		["muted on toast", toastTokens(p)["toast-muted"]!, toastTokens(p).toast!],
	];
}

/** How strongly a toast takes the theme's `group` hue over the card color, at most. */
export const TOAST_TINT = 0.14;

/**
 * Toasts stand apart from the page and its cards: a fill tinted with the theme's `group` hue
 * (backed off only as far as AA for secondary text needs), a hairline of the same hue, the body
 * text, and secondary text no weaker than AA allows.
 */
export function toastTokens(p: Palette): Record<string, string> {
    let toast = mix(p.group, p.surface, TOAST_TINT);
    for (let t = TOAST_TINT; t > 0 && Math.min(contrast(p.mutedFg, toast), contrast(p.fg, toast)) < 4.5; t -= 0.01) toast = mix(p.group, p.surface, t);
    let muted = p.mutedFg;
    for (let t = 0; t <= 1 && contrast(muted, toast) < 4.5; t += 0.05) muted = mix(p.fg, p.mutedFg, t);
    return { toast, "toast-foreground": p.fg, "toast-muted": muted, "toast-border": mix(p.group, p.surface, 0.4) };
}

/** Preserve semantic hue on the selection fill while meeting AA in every theme. */
export const SELECTION_HUES = {"red":"#ef4444","orange":"#f97316","amber":"#f59e0b","yellow":"#eab308","lime":"#84cc16","green":"#22c55e","emerald":"#10b981","teal":"#14b8a6","cyan":"#06b6d4","sky":"#0ea5e9","blue":"#3b82f6","indigo":"#6366f1","violet":"#8b5cf6","purple":"#a855f7","fuchsia":"#d946ef","pink":"#ec4899","rose":"#f43f5e","slate":"#64748b","stone":"#78716c","success":"#10b981","warning":"#f59e0b","danger":"#ef4444","info":"#0ea5e9"};
export function selectionTokens(p: Palette): Record<string,string> {
    const out: Record<string,string> = {};
    for (const [name, base] of Object.entries(SELECTION_HUES)) {
        let foreground = base;
        for (let step = 0; step <= 100 && contrast(foreground, p.selected) < 4.5; step++)
            foreground = mix(p.selectedFg, base, step / 100);
        out[`selected-${name}`] = foreground;
    }
    let neutralMuted = p.selectedFg;
    for (let strength = 75; strength <= 100; strength++) {
        neutralMuted = mix(p.selectedFg, p.selected, strength / 100);
        if (contrast(neutralMuted, p.selected) >= 4.5) break;
    }
    out["selected-default"] = p.selectedFg;
    out["selected-muted"] = neutralMuted;
    return out;
}

/** How strongly a tinted pill shows its hue over the page. */
export const PILL_TINT = 0.16;

/**
 * Tinted pills inside a selected row or active item (index.css): the hue over the page, opaque,
 * so a pill keeps its color on any selection fill instead of blending into it. Its text is the
 * hue pushed toward the body text only as far as AA on the pill requires, and a hairline between
 * text and fill (`-ring`) outlines it against the selection. They don't depend on the selection,
 * so active and remembered selections share them.
 */
export function pillTokens(p: Palette): Record<string, string> {
    const out: Record<string, string> = {};
    const pill = (name: string, background: string, start: string) => {
        let foreground = start;
        for (let step = 0; step <= 100 && contrast(foreground, background) < 4.5; step++)
            foreground = mix(p.fg, start, step / 100);
        out[`pill-${name}`] = background;
        out[`pill-${name}-foreground`] = foreground;
        // The hairline starts between text and fill and moves toward the text until it shows on
        // both the active and the remembered selection.
        let ring = foreground;
        for (let t = 40; t <= 100; t += 5) {
            ring = mix(foreground, background, t / 100);
            if (Math.min(contrast(ring, p.selected), contrast(ring, quietSelectionColor(p))) >= 1.6) break;
        }
        out[`pill-${name}-ring`] = ring;
    };
    for (const [name, base] of Object.entries(SELECTION_HUES)) pill(name, mix(base, p.bg, PILL_TINT), base);
    const neutral = mix(p.fg, p.bg, 0.1);
    pill("default", neutral, p.fg);
    pill("muted", neutral, p.mutedFg);
    return out;
}

/** Remembered selections use a neutral fill with a legible foreground, independently of the
 * active selection's polarity, twice as strong as hover so the two stay apart. Semantic colors
 * retain AA contrast. */
export function inactiveSelectionTokens(p: Palette): Record<string, string> {
    const background = quietSelectionColor(p);
    const foreground = [p.fg, p.selectedFg, "#000000", "#ffffff"].sort((a, b) => contrast(b, background) - contrast(a, background))[0]!;
    const colors = selectionTokens({ ...p, selected: background, selectedFg: foreground });
    return {
        "inactive-selected": background,
        "inactive-selected-foreground": foreground,
        ...Object.fromEntries(Object.entries(colors).map(([key, value]) => [`inactive-${key}`, value])),
    };
}

/** Of page and card, the one nearer the text color (the card in dark themes, the page in light
 * ones): a fill blended from it toward the text shows on both. */
const raisedSurface = (p: Palette) => (contrast(p.fg, p.surface) < contrast(p.fg, p.bg) ? p.surface : p.bg);

/** Hover fill: a light step toward the text color, visible on page and card (or on `surface`,
 * such as the sidebar), and lighter than a remembered selection. */
export function hoverColor(p: Palette, surface = raisedSurface(p)) {
    return mix(p.fg, surface, 0.07);
}

/** A remembered selection's fill (`inactive-selected`): twice hover's step. */
export function quietSelectionColor(p: Palette) {
    return mix(p.fg, raisedSurface(p), 0.14);
}


/** How strongly each tag shade step (`Tag.shade`, rounded to 0–4) shows its hue over the page. */
export const SHADE_STRENGTHS = [0.16, 0.34, 0.54, 0.76, 0.96];
/** The shade step for a `Tag.shade` value from 0 (lightest) to 1 (the full hue). */
export const shadeStep = (shade: number) => Math.round(Math.max(0, Math.min(1, shade)) * (SHADE_STRENGTHS.length - 1));

/**
 * Opaque tag backgrounds in steps of one hue, lightest to strongest, and a text color for each
 * that meets AA: the hue pushed toward black or white (whichever contrasts more) only as far
 * as it must, so lighter steps keep colored text. Pure black or white always reaches 4.5:1.
 */
export function shadeTokens(p: Palette): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, base] of Object.entries(SELECTION_HUES)) {
        SHADE_STRENGTHS.forEach((strength, step) => {
            const background = mix(base, p.bg, strength);
            const pole = contrast("#000000", background) >= contrast("#ffffff", background) ? "#000000" : "#ffffff";
            let foreground = pole;
            for (let t = 35; t <= 100; t++) {
                foreground = mix(pole, base, t / 100);
                if (contrast(foreground, background) >= 4.5) break;
            }
            out[`shade-${name}-${step}`] = background;
            out[`shade-${name}-${step}-foreground`] = foreground;
        });
    }
    return out;
}
