// Settings → Keyboard's reference list: ToolBelt's shortcuts grouped by where you use them, with
// a search field (⌘F or / to reach it) and links that jump to each group. The entries and the
// search live in lib/shortcut-reference.ts.
import { Fragment, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { isTyping } from "@/lib/uistate";
import { overlayOpen, useWindowKeys } from "@/lib/keyboard";
import { MODIFIERS, SHORTCUT_GROUPS, searchShortcuts, type ShortcutEntry } from "@/lib/shortcut-reference";
import { Kbd } from "@/components/ui/kbd";
import { Button } from "@/components/ui/button";

/** One key as a cap: a modifier quieter than the key it modifies, "letter" as a placeholder. */
function Cap({ cap }: { cap: string }) {
	return (
		<Kbd className={cn("h-6 min-w-6 rounded-md border border-b-2 bg-card px-1.5 text-xs text-foreground", MODIFIERS.includes(cap) && "px-1 text-muted-foreground", cap === "letter" && "font-normal text-muted-foreground italic")}>
			{cap}
		</Kbd>
	);
}

function Keys({ entry }: { entry: ShortcutEntry }) {
	return (
		<span className="flex flex-wrap items-center justify-end gap-1.5">
			{entry.keys.map((alt, i) => (
				<Fragment key={alt.join("+")}>
					{i > 0 && !entry.set && <span className="text-xs text-muted-foreground">or</span>}
					<span className="inline-flex gap-0.5">{alt.map((cap, j) => <Cap key={`${cap}${j}`} cap={cap} />)}</span>
				</Fragment>
			))}
		</span>
	);
}

export function KeyboardShortcuts({ description }: { description?: string }) {
	const [query, setQuery] = useState("");
	const field = useRef<HTMLInputElement>(null);
	const results = useMemo(() => searchShortcuts(query), [query]);
	const groups = SHORTCUT_GROUPS.map((g) => ({ ...g, entries: results.filter((s) => s.group === g.id) })).filter((g) => g.entries.length);
	const searching = query.trim() !== "";

	// ⌘F or / reaches the search, as it reaches a list's filter elsewhere.
	useWindowKeys((e) => {
		if (e.defaultPrevented || overlayOpen()) return;
		const find = (e.metaKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === "f") || (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e));
		if (!find) return;
		e.preventDefault();
		field.current?.focus();
		field.current?.select();
	});
	const header = useRef<HTMLDivElement>(null);
	// A group link scrolls its group up to just under the search header and takes the keyboard
	// there, so Tab and the arrows carry on from the group.
	const jump = (id: string) => {
		const heading = document.getElementById(`shortcuts-${id}`);
		const scroller = heading?.closest<HTMLElement>("[data-focus-region=content]");
		if (!heading || !scroller) return;
		const top = heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - (header.current?.offsetHeight ?? 0) - 12;
		scroller.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
		heading.focus({ preventScroll: true });
	};
	// Esc in an empty field hands the keyboard back to the page, so the arrows scroll it and
	// another Esc closes Settings.
	const leave = (input: HTMLInputElement) => {
		const region = input.closest<HTMLElement>("[data-focus-region=content]");
		if (region) region.focus({ preventScroll: true });
		else input.blur();
	};

	return (
		<section aria-label="Shortcuts" className="min-w-0 space-y-6">
			<div ref={header} className="sticky top-0 z-10 -mx-4 -mt-3 space-y-3 bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6">
				<div className="flex min-h-6 items-baseline justify-between gap-3 px-1">
					<h2 className="text-base font-semibold">Shortcuts</h2>
					<span className="text-sm text-muted-foreground" aria-live="polite">{searching && (results.length === 1 ? "1 shortcut" : `${results.length} shortcuts`)}</span>
				</div>
				{description && <p className="px-1 text-sm text-muted-foreground">{description}</p>}
				<div className="relative">
					<Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
					<input
						ref={field}
						type="search"
						data-view-control
						aria-label="Search shortcuts"
						aria-keyshortcuts="Meta+F /"
						placeholder="Search actions or keys"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={(e) => {
							if (e.key !== "Escape") return;
							e.preventDefault();
							e.stopPropagation();
							if (query) setQuery("");
							else leave(e.currentTarget);
						}}
						className="h-10 w-full min-w-0 rounded-lg border bg-card pr-9 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
					/>
					{searching ? (
						<Button variant="ghost" size="icon-sm" className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground" onClick={() => (setQuery(""), field.current?.focus())} aria-label="Clear search">
							<X />
						</Button>
					) : (
						<Kbd className="absolute top-1/2 right-3 -translate-y-1/2">/</Kbd>
					)}
				</div>
				{groups.length > 1 && (
					<nav aria-label="Shortcut groups" className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
						{groups.map((g) => (
							<button key={g.id} type="button" onClick={() => jump(g.id)} className="shrink-0 rounded-full border bg-card px-2.5 py-1 text-xs outline-none transition-colors duration-200 ease-out hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring">
								{g.title}
								{searching && <span className="ml-1.5 text-muted-foreground">{g.entries.length}</span>}
							</button>
						))}
					</nav>
				)}
			</div>
			{groups.length ? (
				<div data-keep-keys className="space-y-6">
				{groups.map((g) => (
					<section key={g.id} aria-labelledby={`shortcuts-${g.id}`} className="min-w-0 space-y-3">
						<h3 id={`shortcuts-${g.id}`} tabIndex={-1} className="rounded-sm px-1 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{g.title}</h3>
						<ul className="divide-y rounded-xl border bg-card shadow-sm">
							{g.entries.map((s) => (
								<li key={s.label} className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-2 text-sm sm:px-5">
									<span className="min-w-0">
										{s.label}
										{s.hint && <span className="block text-[13px] text-muted-foreground">{s.hint}</span>}
									</span>
									<Keys entry={s} />
								</li>
							))}
						</ul>
					</section>
				))}
				</div>
			) : (
				<div className="rounded-xl border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
					<p>No shortcut matches “{query.trim()}”.</p>
					<p className="mt-1">Try a word like “tab”, “close” or “row”, or a key like “esc”.</p>
					<Button variant="outline" size="sm" className="mt-4" onClick={() => (setQuery(""), field.current?.focus())}>
						Clear search
					</Button>
				</div>
			)}
		</section>
	);
}
