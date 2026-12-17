/**
 * What a multi-line paste into a one-line composer sends: the draft with the paste at the caret,
 * line breaks and each line's indent kept, trailing spaces and blank lines at either end dropped.
 * `undefined` when the result is a single line, which pastes as usual.
 */
export function pastedLines(draft: string, pasted: string, start: number, end: number): string | undefined {
	const lines = (draft.slice(0, start) + pasted.replace(/\r\n?/g, "\n") + draft.slice(end)).split("\n").map((l) => l.trimEnd());
	while (lines.length && !lines[0]) lines.shift();
	while (lines.length && !lines[lines.length - 1]) lines.pop();
	return lines.length > 1 ? lines.join("\n") : undefined;
}
