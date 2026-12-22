// A simulated person for conversations whose turns can't be scripted: the assistant asks what it
// likes, and the person answers from a sheet of facts about their (fictional) life, in a set manner.
// It runs on oMLX like everything else here, on another model than the one under test, so the
// assistant's prompt cache is left alone.
import { OMLX_KEY, OMLX_URL } from "./omlx";

export const PERSON_MODEL = process.env.EVAL_PERSON_MODEL ?? "gemma-4-12B-it-8bit";

export type Persona = {
	/** Everything true about the person that matters here: they answer only from this. */
	sheet: string;
	/** What they want from this conversation and how they go about it, in a sentence or two. */
	manner: string;
	/** Turns the simulated person may add after the scripted ones. */
	maxTurns: number;
};

export type Said = { who: "person" | "assistant"; text: string };

const RULES = `You play a person talking out loud to the voice assistant of an app on their Mac. The app keeps track of the people, things and places in their life and the arrangements between them (insurance, a lease, a bank account, who is family). You are the person, never the assistant.

How to answer:
- Say one to three short sentences, as someone speaks: plain words, no lists, no Markdown, numbers as people say them ("eighteen fifty a month", "March first").
- Answer what the assistant just asked, from your facts below. If it asks several things, answer the ones your facts cover.
- If it asks about something your facts don't say, say you don't know or that it doesn't matter. Never make up names, numbers or dates.
- You are not technical: you don't know the app's words (arrangement, term, role, kind). If the assistant uses them, answer in everyday words anyway.
- If the assistant says something is wrong with what it recorded, or it recorded something wrongly, correct it from your facts.
- If the assistant says it can't do something, accept that and move on.
- Follow your manner below for what you bring up on your own.
- When you have nothing more to say or add, and the assistant asked you nothing, reply with exactly: DONE
- If the assistant asks whether there is anything else and there isn't, say so in a few words ("No, that's all").`;

/** The simulated person's next words; `done` when they have nothing more to say. */
export async function personSays(persona: Persona, conversation: Said[]): Promise<{ text: string; done: boolean; ms: number }> {
	const t0 = Date.now();
	const system = `${RULES}\n\nYour facts:\n${persona.sheet.trim()}\n\nYour manner:\n${persona.manner.trim()}`;
	// From the person's side: what the assistant said is what they hear, what they said is theirs.
	const messages = [{ role: "system", content: system }, ...conversation.map((s) => ({ role: s.who === "person" ? "assistant" : "user", content: s.text || "(the assistant said nothing)" }))];
	const r = await fetch(`${OMLX_URL}/v1/chat/completions`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(OMLX_KEY ? { Authorization: `Bearer ${OMLX_KEY}` } : {}) },
		body: JSON.stringify({ model: PERSON_MODEL, messages, max_tokens: 200, temperature: 0.3, chat_template_kwargs: { enable_thinking: false } }),
	});
	if (!r.ok) throw new Error(`the simulated person (${PERSON_MODEL}): HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
	const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
	const text = (j.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
	const done = /^\W*DONE\W*$/i.test(text) || text === "";
	return { text: done ? "" : text.replace(/\s*\bDONE\b\W*$/, "").trim(), done, ms: Date.now() - t0 };
}
