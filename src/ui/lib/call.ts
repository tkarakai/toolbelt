// What the call panel shows of a floating plugin's window (src/ui/Call.tsx): the exchange going on,
// not the whole chat, and the composer the person talks to.
import type { Node } from "../../shared/formatted";

type Floating = Extract<Node, { type: "floating" }>;
type Composer = Extract<Node, { type: "composer" }>;

/** The composer to talk to, and what goes above it: a conversation from the person's last message on. */
export function callView(tree: Node | null, composer: string): { composer: Composer | null; body: Node[] } {
	const floating: Floating | null = tree?.type === "floating" ? tree : null;
	const found = floating?.children.find((c): c is Composer => c.type === "composer" && c.id === composer && !!c.voice) ?? null;
	if (!floating || !found) return { composer: null, body: [] };
	const body = floating.children.flatMap((c): Node[] => {
		if (c === found) return [];
		if (c.type !== "conversation") return [c];
		const from = c.messages.map((m) => m.role).lastIndexOf("user");
		if (from < 0) return [];
		const { more: _, empty: __, ...rest } = c;
		return [{ ...rest, messages: c.messages.slice(from) }];
	});
	return { composer: found, body };
}
