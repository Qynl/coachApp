import { api } from "../core/api.js";
import { emit, set, state } from "../core/store.js";

const POLL_MS = 25_000;
let pollTimer = null;
let pollBusy = false;

export function textModels() {
  return state.models.filter((model) => !model.vision);
}

export function visionModels() {
  return state.models.filter((model) => model.vision);
}

export function modelByName(name) {
  return state.models.find((model) => model.name === name) || null;
}

export function modelLabel(model) {
  if (!model) return "";
  return model.name;
}

export function modelSub(model) {
  if (!model) return "";
  const bits = [];
  bits.push(model.vision ? "Vision" : "Text");
  if (model.parameterSize) bits.push(model.parameterSize);
  if (model.quantization) bits.push(model.quantization);
  return bits.join(" · ");
}

export function activeModel() {
  return state.settings?.model || "";
}

export function activeVisionModel() {
  return state.settings?.visionModel || "";
}

function pickTextModel(models) {
  if (!models.length) return "";
  const text = models.filter((model) => !model.vision);
  if (text.length) {
    const preferred = text.find((model) => /llama3\.1|qwen2\.5:7b|mistral/i.test(model.name));
    return (preferred || text[0]).name;
  }
  return models[0].name;
}

function pickVisionModel(models) {
  const vision = models.filter((model) => model.vision);
  if (!vision.length) return "";
  const preferred = vision.find((model) => /llama3\.2-vision|qwen2\.5vl|gemma3/i.test(model.name));
  return (preferred || vision[0]).name;
}

export async function ensureModelSelection() {
  if (!state.settings || !state.models.length) return;
  const names = state.models.map((model) => model.name);
  const patch = {};
  if (!state.settings.model || !names.includes(state.settings.model)) {
    patch.model = pickTextModel(state.models);
  }
  if (!state.settings.visionModel || !names.includes(state.settings.visionModel)) {
    patch.visionModel = pickVisionModel(state.models);
  }
  if (Object.keys(patch).length) {
    try {
      const payload = await api.saveSettings(patch);
      set({ settings: payload.values });
      emit("settings", payload.values);
      emit("models");
    } catch (error) {
      set({
        settings: { ...state.settings, ...patch },
      });
    }
  }
}

export async function loadSettings() {
  const payload = await api.settings();
  set({ settings: payload.values });
  emit("settings", payload.values);
  return payload.values;
}

export async function saveSettings(patch) {
  const payload = await api.saveSettings(patch);
  set({ settings: payload.values });
  emit("settings", payload.values);
  return payload.values;
}

export async function loadModels({ refresh = false, silent = false } = {}) {
  if (!silent) set({ modelsLoading: true });
  try {
    const payload = await api.models(refresh);
    set({
      models: payload.models || [],
      recommended: payload.recommended || [],
      modelsReachable: Boolean(payload.reachable),
      modelsError: payload.error || "",
      modelsLoading: false,
    });
    if (payload.reachable && state.settings) await ensureModelSelection();
    emit("models");
    return payload;
  } catch (error) {
    set({
      modelsLoading: false,
      modelsReachable: false,
      modelsError: error.message || "Ollama is not reachable.",
    });
    emit("models");
    return null;
  }
}

export async function setActiveModel(name) {
  if (!name) return;
  const model = modelByName(name);
  const patch = { model: name };
  if (model?.vision) {
    patch.visionModel = name;
  }
  await saveSettings(patch);
  emit("model:changed", name);
}

export async function setVisionModel(name) {
  await saveSettings({ visionModel: name });
  emit("model:changed", name);
}

export async function checkHealth() {
  if (pollBusy) return null;
  pollBusy = true;
  try {
    const health = await api.health();
    set({ health });
    emit("health", health);
    if (health.ollama?.reachable && !state.modelsReachable && !state.modelsLoading) {
      loadModels({ silent: true });
    }
    if (!health.ollama?.reachable && state.modelsReachable) {
      set({ modelsReachable: false });
      emit("models");
    }
    return health;
  } catch (error) {
    set({
      health: {
        ok: false,
        ollama: { reachable: false, error: "The local server did not answer.", baseUrl: "" },
      },
    });
    emit("health", state.health);
    return null;
  } finally {
    pollBusy = false;
  }
}

export function startHealthPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.hidden || state.streaming) return;
    checkHealth();
  }, POLL_MS);
  return () => stopHealthPolling();
}

export function stopHealthPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

export function friendlyModelError(error) {
  const message = String(error?.message || error || "Unknown error");
  if (/requires more system memory|out of memory|insufficient memory/i.test(message)) {
    return "Not enough memory to load that model. Try a smaller one (gemma3:4b for vision, llama3.1:8b for text), or close other apps and retry.";
  }
  if (/does not support images|no vision|vision.*not supported|mmproj/i.test(message)) {
    return "That model cannot read images. Pick a vision model in Settings — for example llama3.2-vision:11b, qwen2.5vl:7b, gemma3:4b or llava:7b.";
  }
  if (/connection refused|can't reach|unreachable|ECONNREFUSED/i.test(message)) {
    return "Ollama is not answering. Run `ollama serve` in a terminal, then retry. The lab proxies requests, so browser CORS is never the problem.";
  }
  if (/model .* not found|pull .* first|404/i.test(message)) {
    return `${message} Pull it from Settings → Models, or run \`ollama pull <model>\`.`;
  }
  if (/context length|too many tokens/i.test(message)) {
    return "The prompt was too large for this model's context. Lower the context setting, use fewer frames, or pick a model with a bigger window.";
  }
  return message;
}
