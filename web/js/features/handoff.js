import { navigate } from "../core/nav.js";
import { state } from "../core/store.js";

/**
 * Open the coach with a prepared message. `send: true` starts the request
 * immediately; otherwise the text lands in the composer for editing.
 */
export function askCoach(text, { send = true, fresh = true } = {}) {
  state.pendingPrompt = { text: String(text || ""), send };
  if (fresh) state.activeSessionId = "";
  navigate("coach");
}
