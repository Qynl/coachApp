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
  insights: readInsights(),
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

function readInsights() {
  try {
    const parsed = JSON.parse(localStorage.getItem("fa.insights") || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => entry && typeof entry === "object" && entry.text)
      .slice(0, 60);
  } catch (error) {
    return [];
  }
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

export function addInsight({ text, game, persona, label = "", createdAt = "" }) {
  const clean = String(text || "").trim();
  if (!clean) return null;
  const entry = {
    id: `ins_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    text: clean.slice(0, 4000),
    game: game === "minecraft" ? "minecraft" : "rivals",
    persona: persona || state.persona,
    label: String(label || "").slice(0, 90),
    createdAt: createdAt || new Date().toISOString(),
  };
  const next = [entry, ...state.insights].slice(0, 60);
  state.insights = next;
  try {
    localStorage.setItem("fa.insights", JSON.stringify(next));
  } catch (error) {
    /* storage may be full */
  }
  emit("insights", next);
  return entry;
}

export function removeInsight(id) {
  const next = state.insights.filter((entry) => entry.id !== id);
  if (next.length === state.insights.length) return;
  state.insights = next;
  try {
    localStorage.setItem("fa.insights", JSON.stringify(next));
  } catch (error) {
    /* ignore */
  }
  emit("insights", next);
}

export function clearInsights() {
  state.insights = [];
  try {
    localStorage.removeItem("fa.insights");
  } catch (error) {
    /* ignore */
  }
  emit("insights", []);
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
