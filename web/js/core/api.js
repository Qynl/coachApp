/** Client for the local Frame Advantage API. No external dependencies. */

export class ApiError extends Error {
  constructor(message, status = 0, code = "error") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function request(path, options = {}) {
  const { method = "GET", body, signal, headers } = options;
  let response;
  try {
    response = await fetch(path, {
      method,
      signal,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(headers || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError(
      "Can't reach the Frame Advantage server. Is app.py still running?",
      0,
      "offline",
    );
  }
  const raw = await response.text();
  let payload = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch (error) {
      payload = null;
    }
  }
  if (!response.ok) {
    const message =
      payload?.error?.message ||
      payload?.error ||
      `Request failed (${response.status} ${response.statusText})`;
    throw new ApiError(String(message), response.status, payload?.error?.code || "error");
  }
  return payload ?? {};
}

/**
 * Stream NDJSON from the server, calling `onEvent` for each parsed line.
 * Throws if the stream reports an error object, so callers can render it.
 */
async function stream(path, body, { onEvent, signal } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError("Can't reach the local server. Try reloading the page.", 0, "offline");
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code = "error";
    try {
      const parsed = await response.json();
      message = parsed?.error?.message || message;
      code = parsed?.error?.code || code;
    } catch (error) {
      /* keep default */
    }
    throw new ApiError(message, response.status, code);
  }
  if (!response.body) {
    throw new ApiError("This browser cannot read streamed responses.", 0, "no_stream");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let streamError = null;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) {
          let event = null;
          try {
            event = JSON.parse(line);
          } catch (error) {
            event = null;
          }
          if (event) {
            if (event.error) {
              const message =
                typeof event.error === "string"
                  ? event.error
                  : event.error.message || "Ollama reported an error.";
              streamError = new ApiError(message, 0, event.error.code || "ollama_error");
              throw streamError;
            }
            onEvent?.(event);
          }
        }
        newline = buffer.indexOf("\n");
      }
    }
    const tail = buffer.trim();
    if (tail) {
      try {
        const event = JSON.parse(tail);
        if (event?.error) {
          const message =
            typeof event.error === "string" ? event.error : event.error.message || "Ollama error";
          throw new ApiError(message, 0, event.error.code || "ollama_error");
        }
        if (event) onEvent?.(event);
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw error instanceof ApiError
      ? error
      : new ApiError(error.message || "The stream ended unexpectedly.", 0, "stream_error");
  } finally {
    try {
      await reader.cancel();
    } catch (error) {
      /* already closed */
    }
  }
}

export const api = {
  health: () => request("/api/health"),
  models: (refresh = false) => request(`/api/models${refresh ? "?refresh=1" : ""}`),
  pull: (name, handlers) => stream("/api/models/pull", { name }, handlers),

  settings: () => request("/api/settings"),
  saveSettings: (patch) => request("/api/settings", { method: "PUT", body: patch }),

  chat: (payload, handlers) => stream("/api/chat", payload, handlers),

  ttsStatus: () => request("/api/tts/status"),
  speak: (text) => request("/api/tts", { method: "POST", body: { text } }),

  sessions: (params = {}) => {
    const query = new URLSearchParams();
    if (params.game) query.set("game", params.game);
    if (params.q) query.set("q", params.q);
    if (params.limit) query.set("limit", String(params.limit));
    const suffix = query.toString();
    return request(`/api/sessions${suffix ? `?${suffix}` : ""}`);
  },
  createSession: (body) => request("/api/sessions", { method: "POST", body }),
  session: (id) => request(`/api/sessions/${encodeURIComponent(id)}`),
  patchSession: (id, patch) =>
    request(`/api/sessions/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }),
  deleteSession: (id) => request(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addMessage: (id, message) =>
    request(`/api/sessions/${encodeURIComponent(id)}/messages`, { method: "POST", body: message }),
  deleteMessage: (sessionId, messageId) =>
    request(`/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`, {
      method: "DELETE",
    }),

  analyses: (params = {}) => {
    const query = new URLSearchParams();
    if (params.game) query.set("game", params.game);
    if (params.limit) query.set("limit", String(params.limit));
    const suffix = query.toString();
    return request(`/api/analyses${suffix ? `?${suffix}` : ""}`);
  },
  analysis: (id) => request(`/api/analyses/${encodeURIComponent(id)}`),
  createAnalysis: (body) => request("/api/analyses", { method: "POST", body }),
  patchAnalysis: (id, patch) =>
    request(`/api/analyses/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }),
  deleteAnalysis: (id) => request(`/api/analyses/${encodeURIComponent(id)}`, { method: "DELETE" }),

  saveAsset: (dataUrl) => request("/api/assets", { method: "POST", body: { dataUrl } }),

  aimRuns: (params = {}) => {
    const query = new URLSearchParams();
    if (params.game) query.set("game", params.game);
    if (params.mode) query.set("mode", params.mode);
    if (params.limit) query.set("limit", String(params.limit));
    const suffix = query.toString();
    return request(`/api/aim/runs${suffix ? `?${suffix}` : ""}`);
  },
  logAimRun: (body) => request("/api/aim/runs", { method: "POST", body }),
  deleteAimRun: (id) => request(`/api/aim/runs/${encodeURIComponent(id)}`, { method: "DELETE" }),

  drillLog: () => request("/api/drills/log"),
  logDrill: (body) => request("/api/drills/log", { method: "POST", body }),
  deleteDrill: (id) => request(`/api/drills/log/${id}`, { method: "DELETE" }),

  progress: () => request("/api/progress"),
  knowledge: () => request("/api/knowledge"),
  saveKnowledge: (game, notes) =>
    request("/api/knowledge", { method: "PUT", body: { game, notes } }),

  diagnostics: () => request("/api/diagnostics"),
  reset: (scope) => request("/api/data/reset", { method: "POST", body: { scope, confirm: true } }),
  exportUrl: "/api/data/export",
};
