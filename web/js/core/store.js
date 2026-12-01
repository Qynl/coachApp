/**
 * A very small reactive store + event bus. Views subscribe to the events they
 * care about instead of re-rendering the whole app on every change.
 */

const listeners = new Map();

export const state = {
  ready: false,
  game: readGame(),
  persona: readPersona(),
  route: { view: "deck", param: "" },
  health: null,
  settings: null,
  models: [],
  recommended: [],
  modelsLoading: true,
  modelsReachable: false,
  modelsError: "",
  sessions: [],
  analyses: [],
  progress: null,
  metaNotes: { rivals: "", minecraft: "" },
  metaUpdatedAt: "",
  streaming: false,
  activeSessionId: "",
  pendingPrompt: "",
  preferences: readPreferences(),
};

function readGame() {
  try {
    const stored = localStorage.getItem("fa.game");
    return stored === "minecraft" ? "minecraft" : "rivals";
  } catch (error) {
    return "rivals";
  }
}

function readPersona() {
  try {
    return localStorage.getItem("fa.persona") || "vex";
  } catch (error) {
    return "vex";
  }
}

function readPreferences() {
  const prefs = { motion: "on", density: "cozy", lastView: "deck" };
  try {
    if (localStorage.getItem("fa.motion") === "off") prefs.motion = "off";
    if (localStorage.getItem("fa.density") === "compact") prefs.density = "compact";
    prefs.lastView = localStorage.getItem("fa.lastView") || "deck";
  } catch (error) {
    /* ignore */
  }
  return prefs;
}

export function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => off(event, handler);
}

export function off(event, handler) {
  const set = listeners.get(event);
  if (set) set.delete(handler);
}

export function emit(event, payload) {
  const set = listeners.get(event);
  if (set) {
    for (const handler of Array.from(set)) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`[event:${event}]`, error);
      }
    }
  }
  const all = listeners.get("*");
  if (all) {
    for (const handler of Array.from(all)) {
      try {
        handler({ event, payload });
      } catch (error) {
        console.error("[event:*]", error);
      }
    }
  }
}

export function set(patch) {
  const changed = [];
  for (const [key, value] of Object.entries(patch)) {
    if (state[key] !== value) {
      state[key] = value;
      changed.push(key);
    }
  }
  if (!changed.length) return changed;
  for (const key of changed) emit(key, state[key]);
  emit("change", changed);
  return changed;
}

export function setGame(game) {
  const next = game === "minecraft" ? "minecraft" : "rivals";
  if (next === state.game) return;
  state.game = next;
  try {
    localStorage.setItem("fa.game", next);
  } catch (error) {
    /* ignore */
  }
  document.documentElement.dataset.game = next;
  emit("game", next);
}

export function setPersona(persona) {
  state.persona = persona;
  try {
    localStorage.setItem("fa.persona", persona);
  } catch (error) {
    /* ignore */
  }
  emit("persona", persona);
}

export function setPreference(key, value) {
  state.preferences[key] = value;
  try {
    localStorage.setItem(`fa.${key}`, value);
  } catch (error) {
    /* ignore */
  }
  if (key === "motion") {
    if (value === "off") document.documentElement.dataset.motion = "off";
    else delete document.documentElement.dataset.motion;
  }
  if (key === "density") {
    if (value === "compact") document.documentElement.dataset.density = "compact";
    else delete document.documentElement.dataset.density;
  }
  emit("preferences", state.preferences);
}

export function rememberView(view) {
  state.preferences.lastView = view;
  try {
    localStorage.setItem("fa.lastView", view);
  } catch (error) {
    /* ignore */
  }
}

export function currentModel() {
  return state.settings?.model || "";
}

export function currentVisionModel() {
  return state.settings?.visionModel || "";
}

export function isVisionModel(name) {
  return Boolean(state.models.find((model) => model.name === name)?.vision);
}
