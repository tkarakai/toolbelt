/** An id as words, where nothing names it: "add-update" → "Add update", "dueDate" → "Due date". */
export function humanize(id: string) {
	const words = id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_\s]+/g, " ").trim().toLowerCase();
	return words ? words[0]!.toUpperCase() + words.slice(1) : id;
}
