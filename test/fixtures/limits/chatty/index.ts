// Test plugin for the message allowance: `tick` answers one event with a handful of messages,
// `flood` sends hundreds for a single event. Neither renders: renders have a limit of their own.
import { definePlugin, type Node } from "../../../../src/sdk";

let n = 0;
const actions = ["tick", "flood"].map((id) => ({ id, label: id }));
definePlugin({
	actions: { tick: { effect: "write" }, flood: { effect: "write" } },
	render: { "screen:main": (): Node => ({ type: "page", actions, children: [{ type: "text", text: `count ${n}` }] }) },
	onEvent(_s, name, _p, ctx) {
		const times = name === "flood" ? 400 : 5;
		for (let i = 0; i < times; i++) ctx.badge(++n);
	},
});
