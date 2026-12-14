// A plugin in declared mode whose declaration leaves out one of its manifest's screens: the host
// refuses it when it arrives, since a map of part of a plugin is what declared mode rules out.
import { declarePlugin, definePlugin } from "../../../../src/sdk";

definePlugin({
	declared: declarePlugin({ purpose: "Half a plugin.", surfaces: { "screen:main": { purpose: "The one screen it declares." } }, actions: {} }),
	render: { "screen:main": () => ({ type: "text", text: "main" }), "screen:more": () => ({ type: "text", text: "more" }) },
});
