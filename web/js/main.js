import { api } from "./core/api.js";
import { clear, h, icon, isTyping } from "./core/dom.js";
import { parseRoute, navigate, VIEW_ORDER } from "./core/nav.js";
import { openPalette, setCommands } from "./core/palette.js";
import { openModal } from "./core/modal.js";
import {
  emit,
  on,
  set,
  setGame,
  setPersona,
  state,
} from "./core/store.js";
import { toast } from "./core/toast.js";
import {
  checkHealth,
  loadModels,
  loadSettings,
  modelByName,
  startHealthPolling,
  textModels,
  visionModels,
} from "./features/ollama.js";
import { openShortcutsModal } from "./ui/shortcutList.js";

import * as deck from "./views/deck.js";
import * as aim from "./views/aim.js";
import * as coach from "./views/coach.js";
import * as film from "./views/film.js";
import * as lab from "./views/lab.js";
import * as drills from "./views/drills.js";
import * as progress from "./views/progress.js";
import * as library from "./views/library.js";
import * as settings from "./views/settings.js";

const REGISTRY = { deck, aim, coach, film, lab, drills, progress, library, settings };
const NAV = VIEW_ORDER.map((id) => REGISTRY[id].meta);

const stage = document.getElementById("stage");
const viewRoot = document.getElementById("view-root");
const rail = document.getElementById("rail");
const topbar = document.getElementById("topbar");

let activeView = null;
let currentRoute = "deck";
let hadConnection = null;
let booting = true;

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------
function brandMark() {
  return h(
    "a",
    { class: "rail-brand", href: "#/deck", "aria-label": "Frame Advantage home" },
    "FA",
  );
}

function buildRail() {
  clear(rail);
  const nav = h("nav", { class: "rail-nav", "aria-label": "Views" });
  for (const meta of NAV) {
    nav.append(
      h(
        "a",
        {
          class: "nav-btn",
          href: `#/${meta.id}`,
          dataset: { view: meta.id },
          "aria-label": `${meta.title} (Alt+${meta.key})`,
          title: meta.title,
        },
        icon(meta.icon, 20),
        h(
          "span",
          { class: "nav-tip" },
          meta.title,
          h("kbd", null, `Alt ${meta.key}`),
        ),
      ),
    );
  }
  rail.append(brandMark(), nav, h("div", { class: "rail-spacer" }), buildGameSwitch());
  paintRail();
}

function buildGameSwitch(extraClass = "") {
  return h(
    "div",
    { class: `game-switch ${extraClass}`.trim(), role: "group", "aria-label": "Game" },
    h(
      "button",
      {
        class: `game-btn ${state.game === "rivals" ? "is-active" : ""}`.trim(),
        type: "button",
        dataset: { game: "rivals" },
        title: "Roblox Rivals",
        onclick: () => switchGame("rivals"),
      },
      "RIV",
    ),
    h(
      "button",
      {
        class: `game-btn ${state.game === "minecraft" ? "is-active" : ""}`.trim(),
        type: "button",
        dataset: { game: "minecraft" },
        title: "Minecraft",
        onclick: () => switchGame("minecraft"),
      },
      "MC",
    ),
  );
}

function paintRail() {
  for (const link of rail.querySelectorAll(".nav-btn")) {
    const active = link.dataset.view === currentRoute;
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  for (const button of document.querySelectorAll(".game-btn")) {
    button.classList.toggle("is-active", button.dataset.game === state.game);
  }
}

function switchGame(game) {
  if (state.game === game) return;
  if (state.streaming) {
    toast("Stop the current answer before switching games.", { kind: "warn" });
    return;
  }
  setGame(game);
  paintRail();
  paintTopbar();
  toast(
    game === "minecraft"
      ? "Minecraft lab active — crystal, shield and combo coaching loaded."
      : "Roblox Rivals lab active — angle and tempo coaching loaded.",
    { kind: "info", timeout: 2400 },
  );
}

function modelSelect() {
  const select = h("select", {
    class: "select",
    style: "max-width:220px;height:32px;min-height:32px;padding-top:0;padding-bottom:0;font-size:12px",
    "aria-label": "Active model",
    title: "Active model",
    onchange: async (event) => {
      const name = event.target.value;
      try {
        const { setActiveModel } = await import("./features/ollama.js");
        await setActiveModel(name);
        const model = modelByName(name);
        toast(
          model?.vision
            ? `${name} active — vision features unlocked.`
            : `${name} active — text coaching ready.`,
          { kind: "good", timeout: 2600 },
        );
        emit("model:changed", name);
      } catch (error) {
        toast(error.message, { kind: "bad" });
      }
    },
  });
  const text = textModels();
  const vision = visionModels();
  if (text.length) {
    const group = h("optgroup", { label: "Text models" });
    for (const model of text) {
      group.append(
        h(
          "option",
          { value: model.name, selected: model.name === state.settings?.model },
          model.name,
        ),
      );
    }
    select.append(group);
  }
  if (vision.length) {
    const group = h("optgroup", { label: "Vision models" });
    for (const model of vision) {
      group.append(
        h(
          "option",
          { value: model.name, selected: model.name === state.settings?.model },
          model.name,
        ),
      );
    }
    select.append(group);
  }
  if (!text.length && !vision.length) {
    select.append(h("option", { value: "" }, "No models found"));
    select.disabled = true;
  }
  return select;
}

function paintTopbar() {
  const meta = NAV.find((item) => item.id === currentRoute) || NAV[0];
  const ollama = state.health?.ollama;
  const connected = Boolean(ollama?.reachable);
  clear(topbar);

  const statusPill = h(
    "button",
    {
      class: `pill ${connected ? "good live" : "bad"}`,
      type: "button",
      title: connected
        ? `Ollama ${ollama.version || ""} at ${ollama.baseUrl}`
        : ollama?.error || "Ollama is offline",
      onclick: () => navigate("settings"),
    },
    h("span", { class: "dot" }),
    connected ? `Ollama ${state.models.length ? `· ${state.models.length}` : ""}` : "Offline",
  );

  topbar.append(
    h(
      "div",
      { class: "topbar-left" },
      h(
        "div",
        { class: "crumb" },
        h(
          "div",
          { class: "eyebrow" },
          h("span", { class: "dot" }),
          `${state.game === "minecraft" ? "MINECRAFT" : "ROBLOX RIVALS"} · LOCAL LAB`,
        ),
        h("div", { class: "crumb-title" }, meta.title),
      ),
      buildGameSwitch("topbar-game"),
    ),
    h(
      "div",
      { class: "topbar-right" },
      statusPill,
      modelSelect(),
      h(
        "button",
        {
          class: "btn quiet",
          type: "button",
          title: "Command palette (⌘K)",
          onclick: () => openPalette(),
        },
        icon("search", 15),
        h("span", { class: "new-session-label", style: "display:inline" }, "⌘K"),
      ),
      h(
        "button",
        {
          class: "btn primary",
          type: "button",
          onclick: () => {
            emit("session:new");
            state.activeSessionId = "";
            navigate("coach");
          },
        },
        icon("plus", 15),
        h("span", { class: "new-session-label" }, "New session"),
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
async function renderRoute() {
  const route = parseRoute();
  currentRoute = route.view;
  paintRail();
  paintTopbar();
  paintBackgroundGame();

  if (activeView?.cleanup) {
    try {
      activeView.cleanup();
    } catch (error) {
      console.error("[cleanup]", error);
    }
  }
  activeView = null;
  clear(viewRoot);
  const container = h("div", { class: "view" });
  viewRoot.append(container);

  const viewModule = REGISTRY[route.view] || REGISTRY.deck;
  try {
    const result = await viewModule.mount(container, { param: route.param });
    activeView = {
      id: route.view,
      cleanup: typeof result === "function" ? result : result?.cleanup || null,
    };
  } catch (error) {
    console.error(`[view:${route.view}]`, error);
    container.append(
      h(
        "div",
        { class: "card", style: "padding:24px;max-width:720px;margin:40px auto" },
        h("div", { class: "empty-title", style: "margin-bottom:6px" }, "This view failed to load"),
        h("p", { class: "hint", style: "margin-bottom:12px" }, error.message),
        h(
          "button",
          { class: "btn", type: "button", onclick: () => renderRoute() },
          icon("refresh", 14),
          "Try again",
        ),
      ),
    );
  }
  stage.scrollTop = 0;
  document.title = `${viewModule.meta?.title || "Frame Advantage"} · Frame Advantage`;
}

function paintBackgroundGame() {
  document.documentElement.dataset.game = state.game;
}

// ---------------------------------------------------------------------------
// Palette + shortcuts
// ---------------------------------------------------------------------------
function buildCommands() {
  const commands = NAV.map((meta) => ({
    id: `nav:${meta.id}`,
    label: `Go to ${meta.title}`,
    group: "Navigate",
    icon: meta.icon,
    hint: `Alt ${meta.key}`,
    keywords: [meta.sub],
    run: () => navigate(meta.id),
  }));
  commands.push(
    {
      id: "session:new",
      label: "New coaching session",
      group: "Coach",
      icon: "plus",
      run: () => {
        emit("session:new");
        state.activeSessionId = "";
        navigate("coach");
      },
    },
    {
      id: "coach:warmup",
      label: "Generate a warm-up routine",
      group: "Drills",
      icon: "timer",
      run: () => navigate("drills"),
    },
    {
      id: "aim:lab",
      label: "Open the Aim Lab",
      group: "Train",
      icon: "target",
      hint: "Alt 2",
      keywords: ["aim", "flick", "tracking", "reaction", "targets"],
      run: () => navigate("aim"),
    },
    {
      id: "coach:film",
      label: "Break down a clip",
      group: "Film Room",
      icon: "film",
      run: () => navigate("film"),
    },
    {
      id: "models:refresh",
      label: "Refresh Ollama models",
      group: "System",
      icon: "refresh",
      run: async () => {
        const payload = await loadModels({ refresh: true });
        toast(
          payload?.reachable ? `${payload.models.length} models available.` : "Ollama is still offline.",
          { kind: payload?.reachable ? "good" : "warn" },
        );
        paintTopbar();
      },
    },
    {
      id: "health:check",
      label: "Test the Ollama connection",
      group: "System",
      icon: "cpu",
      run: async () => {
        const health = await checkHealth();
        toast(
          health?.ollama?.reachable
            ? `Connected to Ollama ${health.ollama.version || ""}.`
            : "Ollama did not answer. Open Settings for setup steps.",
          { kind: health?.ollama?.reachable ? "good" : "warn" },
        );
        paintTopbar();
      },
    },
    {
      id: "view:shortcuts",
      label: "Keyboard shortcuts",
      group: "System",
      icon: "keyboard",
      hint: "?",
      run: () => openShortcutsModal(),
    },
    {
      id: "prefs:motion",
      label: "Toggle reduced motion",
      group: "Appearance",
      icon: "zap",
      run: async () => {
        const { setPreference } = await import("./core/store.js");
        const next = state.preferences.motion === "off" ? "on" : "off";
        setPreference("motion", next);
        toast(next === "off" ? "Motion reduced." : "Motion restored.", { kind: "info", timeout: 1800 });
      },
    },
    {
      id: "prefs:density",
      label: "Toggle compact density",
      group: "Appearance",
      icon: "list",
      run: async () => {
        const { setPreference } = await import("./core/store.js");
        const next = state.preferences.density === "compact" ? "cozy" : "compact";
        setPreference("density", next);
        toast(next === "compact" ? "Compact layout on." : "Cozy layout restored.", { kind: "info", timeout: 1800 });
      },
    },
    {
      id: "data:export",
      label: "Export all local data",
      group: "Data",
      icon: "download",
      run: () => {
        window.location.href = api.exportUrl;
      },
    },
    {
      id: "game:toggle",
      label: "Switch game (Rivals ↔ Minecraft)",
      group: "System",
      icon: "shield",
      run: () => switchGame(state.game === "rivals" ? "minecraft" : "rivals"),
    },
  );
  return commands;
}

function initShortcuts() {
  document.addEventListener("keydown", (event) => {
    const typing = isTyping(event.target);
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openPalette();
      return;
    }
    const modalOpen = Boolean(
      document.querySelector(".modal-backdrop, .timer-backdrop, .lightbox"),
    );
    if (modalOpen) return;
    if (typing) return;
    if (event.altKey && /^[1-9]$/.test(event.key)) {
      event.preventDefault();
      navigate(VIEW_ORDER[Number(event.key) - 1]);
      return;
    }
    if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
      event.preventDefault();
      openShortcutsModal();
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      if (currentRoute !== "coach") navigate("coach");
      setTimeout(() => {
        const composer = document.querySelector(".composer textarea");
        composer?.focus();
      }, 90);
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function showBoot() {
  clear(viewRoot);
  viewRoot.append(
    h(
      "div",
      { class: "boot" },
      h(
        "div",
        { class: "boot-inner" },
        h("div", { class: "boot-mark" }),
        h("div", { class: "boot-line" }, "Warming up the lab"),
        h("div", { class: "hint" }, "Looking for Ollama and your saved sessions…"),
      ),
    ),
  );
}

function showBootError(error) {
  clear(viewRoot);
  viewRoot.append(
    h(
      "div",
      { class: "boot" },
      h(
        "div",
        { class: "boot-inner", style: "max-width:520px;text-align:center" },
        h("div", { class: "boot-mark", style: "animation:none" }),
        h("div", { class: "empty-title" }, "The local server stopped responding"),
        h("p", { class: "empty-text" }, error.message),
        h(
          "button",
          {
            class: "btn primary",
            type: "button",
            onclick: () => location.reload(),
          },
          "Retry",
        ),
        h(
          "p",
          { class: "hint" },
          "If you closed the terminal running app.py, start it again with `python3 app.py` and reload this page.",
        ),
      ),
    ),
  );
}

async function boot() {
  showBoot();
  buildRail();
  paintTopbar();
  document.documentElement.dataset.game = state.game;

  try {
    await loadSettings();
  } catch (error) {
    showBootError(error);
    return;
  }

  setCommands(buildCommands());
  initShortcuts();

  // Routing starts as soon as settings exist so views never see null settings.
  if (!location.hash) {
    const start = VIEW_ORDER.includes(state.preferences.lastView) ? state.preferences.lastView : "deck";
    history.replaceState(null, "", `#/${start}`);
  }
  window.addEventListener("hashchange", renderRoute);
  await renderRoute();
  booting = false;

  // Everything else loads in the background; views react to the events.
  Promise.allSettled([
    loadModels({ silent: false }),
    checkHealth(),
    api.knowledge().then((payload) => {
      set({
        metaNotes: {
          rivals: payload.notes?.rivals?.notes || "",
          minecraft: payload.notes?.minecraft?.notes || "",
        },
        metaUpdatedAt: payload.updatedAt || "",
      });
      emit("meta", state.metaNotes);
    }),
    api.progress().then((payload) => set({ progress: payload })),
    api.sessions({ limit: 40 }).then((payload) => set({ sessions: payload.sessions || [] })),
    api.analyses({ limit: 40 }).then((payload) => set({ analyses: payload.analyses || [] })),
  ]).then((results) => {
    for (const result of results) {
      if (result.status === "rejected") console.warn("[boot]", result.reason);
    }
    paintTopbar();
    if (!state.modelsReachable) {
      toast("Ollama isn't answering yet. Open Settings for the exact setup steps.", {
        kind: "warn",
        timeout: 7000,
      });
    } else if (!state.models.length) {
      toast("Ollama is running but no models are installed. Pull one in Settings.", {
        kind: "warn",
        timeout: 7000,
      });
    } else if (!visionModels().length) {
      toast("Text coaching is ready. Add a vision model to unlock film analysis.", {
        kind: "info",
        timeout: 6000,
      });
    }
  });

  startHealthPolling();

  on("settings", paintTopbar);
  on("models", () => {
    paintTopbar();
    if (hadConnection === false && state.modelsReachable) {
      toast("Ollama reconnected. Models are back online.", { kind: "good" });
    }
    hadConnection = state.modelsReachable;
  });
  on("health", () => {
    paintTopbar();
    const connected = Boolean(state.health?.ollama?.reachable);
    if (hadConnection === true && !connected) {
      toast("Lost the Ollama connection. Start `ollama serve` and retry.", { kind: "warn", timeout: 7000 });
    }
    if (hadConnection === false && connected) {
      toast("Ollama reconnected.", { kind: "good" });
    }
    hadConnection = connected;
  });
  on("game", () => {
    paintRail();
    paintTopbar();
    paintBackgroundGame();
  });
  on("streaming", () => {
    // Streaming state is surfaced inside the chat view; nothing global to paint.
  });

  // Global safety nets so a view error never blanks the app.
  window.addEventListener("error", (event) => {
    if (event?.error) console.error("[window]", event.error);
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (event?.reason?.name === "AbortError") return;
    console.error("[promise]", event.reason);
  });

  // A small, deliberate nudge for first-time users (persisted separately so a
  // cleared preference object cannot resurrect it on every reload).
  let seenWelcome = Boolean(state.preferences.seenWelcome);
  try {
    seenWelcome = seenWelcome || Boolean(localStorage.getItem("fa.seenWelcome"));
  } catch (error) {
    /* storage can be blocked; show it once per boot instead */
  }
  if (!seenWelcome) {
    setTimeout(() => showWelcome(), 700);
  }
}

function showWelcome() {
  if (!state.modelsReachable) return;
  try {
    localStorage.setItem("fa.seenWelcome", "1");
    state.preferences.seenWelcome = "1";
  } catch (error) {
    /* ignore */
  }
  openModal({
    title: "Welcome to Frame Advantage",
    subtitle: "Local coaching for Roblox Rivals and Minecraft.",
    width: "narrow",
    content: h(
      "div",
      { class: "stack", style: "gap:9px" },
      h(
        "p",
        { class: "hint" },
        "Four ways in: tune your aim in the Aim Lab, ask the coach a question, break down a gameplay clip in the Film Room, or run a timed drill. Everything is stored on this machine.",
      ),
      h(
        "div",
        { class: "chips" },
        h("span", { class: "tag accent" }, "Aim Lab"),
        h("span", { class: "tag" }, "Text coaching"),
        h("span", { class: "tag vision" }, "Vision breakdowns"),
        h("span", { class: "tag" }, "Drills"),
        h("span", { class: "tag" }, "Progress"),
      ),
      h(
        "p",
        { class: "hint" },
        "Press ⌘K (or Ctrl+K) at any time for the command palette, and ? for every shortcut.",
      ),
    ),
    actions: [
      {
        label: "Talk to the coach",
        variant: "primary",
        onClick: (close) => {
          close();
          navigate("coach");
        },
      },
    ],
  });
}

boot().catch((error) => {
  console.error("[boot]", error);
  showBootError(error);
});
