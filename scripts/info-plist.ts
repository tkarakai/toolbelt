// Info.plist keys every ToolBelt bundle carries, set by the build scripts before signing.
/** Why ToolBelt asks for the microphone (macOS shows it in the permission prompt; without it
 *  WebKit hides `navigator.mediaDevices`). Talking to plugins that take voice (`ui.voice`). */
export const MICROPHONE_USAGE = "ToolBelt uses the microphone when you talk to a plugin, such as asking the agent a question out loud.";
