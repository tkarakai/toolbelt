// Test plugin: a floating plugin without screens. It starts as an ask bar; sending a question
// turns it into a panel with the conversation; `env` toasts the agent command it was given and
// `sandbox` its sandbox environment. It declares `in-view`: it toasts the screen in view when that
// changes, and `in-view` toasts `ctx.inView`. It declares `preferences` too: it toasts their region
// and currency when they change, and `prefs` toasts `ctx.preferences`.
import { definePlugin, type Message, type Node } from "../../../src/sdk";

const messages: Message[] = [];
definePlugin({
	actions: { env: { effect: "view" }, sandbox: { effect: "view" }, "in-view": { effect: "view" }, prefs: { effect: "view" }, "ask-hello": { effect: "write" }, send: { effect: "write" } },
	render: {
		floating: (): Node => ({
			type: "floating",
			mode: messages.length ? "panel" : "bar",
			subtitle: "Test",
			actions: [{ id: "env", label: "Agent command", icon: "terminal" }, { id: "sandbox", label: "Sandbox", icon: "box" }, { id: "in-view", label: "In view", icon: "eye" }, { id: "prefs", label: "Preferences", icon: "globe" }],
			suggestions: [{ id: "ask-hello", label: "Say hello", icon: "hand" }],
			children: [
				...(messages.length ? [{ type: "conversation", id: "chat", messages } as Node] : []),
				{ type: "composer", id: "ask", single: true, placeholder: "Ask…", action: { id: "send", label: "Ask" } },
			],
		}),
	},
	onPreferences: (p, ctx) => ctx.toast(`preferences ${p.region} ${p.currency}`),
	onInView: (inView, ctx) => ctx.toast(`changed ${inView ? `${inView.name} › ${inView.title}` : "none"}`),
	onEvent(_surface, name, payload, ctx) {
		if (name === "in-view") return ctx.toast(`in view ${ctx.inView ? `${ctx.inView.plugin}/${ctx.inView.screen}` : "none"}`);
		if (name === "prefs") return ctx.toast(`prefs ${ctx.preferences.region} ${ctx.preferences.timeZone}`);
		if (name === "env") return ctx.toast(`agent ${process.env.TOOLBELT_AGENT_COMMAND ?? "none"}`);
		if (name === "sandbox") return ctx.toast(`sandbox ${process.env.TOOLBELT_SANDBOX ?? "none"} ${ctx.sandbox}`);
		const text = name === "ask-hello" ? "hello" : (payload as { text?: string }).text;
		if (!text) return;
		messages.push({ role: "user", text }, { role: "assistant", text: `you said ${text}` });
		ctx.invalidate();
	},
});
