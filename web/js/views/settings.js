import { api } from "../core/api.js";
import { clear, copyText, debounce, describeBytes, fmtScore, h, icon } from "../core/dom.js";
import { confirmDialog } from "../core/modal.js";
import { on, set, setGame, setPreference, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import {
  checkHealth,
  loadModels,
  saveSettings,
  setActiveModel,
  setVisionModel,
  textModels,
  visionModels,
} from "../features/ollama.js";
import { openShortcutsModal } from "../ui/shortcutList.js";
import { callout, card, emptyState, field, pageHead, progressBar, sectionTitle, switchControl, tag } from "../ui/kit.js";

export const meta = {
  id: "settings",
  title: "Settings",
  sub: "Connection, models, generation and local data",
  icon: "settings",
  key: "9",
};

const KEEP_ALIVE = ["0", "30s", "2m", "5m", "10m", "30m", "1h"];
const CONTEXT_CHOICES = [2048, 4096, 8192, 16384, 32768, 65536];
const FRAME_QUALITIES = [0.62, 0.78, 0.9];

function closestFrameQuality(value) {
  const preferred = Number(value ?? 0.78);
  return FRAME_QUALITIES.reduce((best, candidate) =>
    Math.abs(candidate - preferred) < Math.abs(best - preferred) ? candidate : best,
  );
}

function chooseGame(event, game) {
  setGame(game);
  const group = event.currentTarget?.parentElement;
  if (!group) return;
  for (const button of group.querySelectorAll("[data-game]")) {
    button.classList.toggle("is-on", button.dataset.game === game);
  }
}

export async function mount(root) {
  const cleanups = [];
  let localUrl = state.settings?.ollamaUrl || "http://127.0.0.1:11434";
  let pulling = {};
  let diagnostics = null;
  let pullInputValue = "";

  const modelsHost = h("div");
  const diagHost = h("div", { class: "hint" }, "No diagnostics collected yet.");
  const page = h("div");
  root.append(page);

  page.append(
    pageHead({
      title: meta.title,
      sub: "Frame Advantage runs on your machine and your own Ollama server. Nothing here needs an account, a key, or a cloud.",
      iconName: "settings",
      actions: [
        h(
          "button",
          { class: "btn", type: "button", onclick: openShortcutsModal },
          icon("keyboard", 14),
          "Shortcuts",
        ),
        h(
          "a",
          { class: "btn ghost", href: api.exportUrl, download: "frame-advantage-backup.json" },
          icon("download", 14),
          "Export data",
        ),
      ],
    }),
    h("div", { class: "stack", style: "max-width:960px" }, ...[]),
  );

  const grid = h("div", { class: "settings-grid" });
  page.append(grid);

  // ------------------------------------------------------------- connection
  function connectionCard() {
    const urlInput = h("input", {
      class: "input",
      type: "text",
      value: localUrl,
      spellcheck: "false",
      placeholder: "http://127.0.0.1:11434",
      oninput: (event) => {
        localUrl = event.target.value;
      },
      onkeydown: (event) => {
        if (event.key === "Enter") saveAndTest();
      },
    });
    const saveButton = h(
      "button",
      { class: "btn primary", type: "button", onclick: () => saveAndTest() },
      icon("refresh", 14),
      "Save & test",
    );
    const status = h("div");

    async function saveAndTest() {
      saveButton.disabled = true;
      saveButton.innerHTML = "";
      saveButton.append(h("span", { class: "spin" }), document.createTextNode("Testing"));
      try {
        await saveSettings({ ollamaUrl: localUrl });
        await checkHealth();
        const payload = await loadModels({ refresh: true });
        if (payload?.reachable) {
          toast(`Connected to Ollama (${state.health?.ollama?.version || "unknown version"}).`, { kind: "good" });
        } else {
          toast("Saved, but Ollama did not answer. Check the steps below.", { kind: "warn" });
        }
      } catch (error) {
        toast(error.message, { kind: "bad" });
      } finally {
        saveButton.disabled = false;
        saveButton.textContent = "Save & test";
        renderStatus();
      }
    }

    function renderStatus() {
      clear(status);
      const health = state.health?.ollama;
      status.append(
        callout({
          kind: health?.reachable ? "good" : "warn",
          iconName: health?.reachable ? "shieldCheck" : "wifiOff",
          title: health?.reachable ? "Ollama is connected" : "Ollama is not answering",
          text: health?.reachable
            ? `${state.models.length} model${state.models.length === 1 ? "" : "s"} found at ${health.baseUrl}${
                health.version ? ` · v${health.version}` : ""
              }. Requests are proxied by the local server, so browser CORS never applies.`
            : health?.error ||
              "Start the Ollama app or run `ollama serve`, then press Save & test. If Ollama runs on another machine, use its LAN URL and start it with OLLAMA_HOST=0.0.0.0.",
          actions: health?.reachable
            ? [
                h(
                  "button",
                  {
                    class: "btn sm",
                    type: "button",
                    onclick: async () => {
                      await loadModels({ refresh: true });
                      toast("Model list refreshed.", { kind: "good" });
                    },
                  },
                  "Refresh models",
                ),
              ]
            : [
                h(
                  "button",
                  {
                    class: "btn sm",
                    type: "button",
                    onclick: async () => {
                      await checkHealth();
                      await loadModels({ refresh: true });
                      renderStatus();
                    },
                  },
                  "Retry connection",
                ),
              ],
        }),
      );
    }
    renderStatus();
    const listener = on("health", renderStatus);
    cleanups.push(listener);

    return card({
      title: "Ollama connection",
      sub: "The only external service this app talks to — local by default, or the Ollama host you choose",
      iconName: "cpu",
      body: h(
        "div",
        { class: "stack" },
        field(
          "Ollama base URL",
          urlInput,
          "Default: http://127.0.0.1:11434. The Python server proxies every request, so you never need OLLAMA_ORIGINS.",
        ),
        h("div", { class: "row", style: "justify-content:flex-end;gap:6px" }, saveButton),
        status,
        h(
          "div",
          { class: "stack", style: "gap:6px" },
          sectionTitle("keyboard", "If it is not running yet"),
          h(
            "div",
            { class: "code-block" },
            "# 1. Install Ollama (one time): https://ollama.com/download\n# 2. Start the server\nollama serve\n# 3. Pull one text and one vision model\nollama pull llama3.1:8b\nollama pull gemma3:4b",
          ),
          h(
            "div",
            { class: "hint" },
            "Remote Ollama? Run it with OLLAMA_HOST=0.0.0.0, then enter http://<that-machine>:11434 here. Keep it on a trusted network — there is no authentication in front of Ollama.",
          ),
        ),
      ),
    });
  }

  // ------------------------------------------------------------------ models
  function renderModels() {
    clear(modelsHost);
    const installed = state.models || [];

    if (!state.modelsReachable) {
      modelsHost.append(
        callout({
          kind: "warn",
          iconName: "wifiOff",
          title: "No model list available",
          text: "The lab could not reach Ollama, so installed models are unknown. Fix the connection first, then refresh.",
        }),
      );
    } else if (!installed.length) {
      modelsHost.append(
        emptyState({
          iconName: "cpu",
          title: "Ollama is running but has no models",
          text: "Pull a text model first — llama3.1:8b is a strong default. Add a vision model for film analysis.",
          compact: true,
        }),
      );
    }

    for (const model of installed) {
      const isActive = model.name === state.settings?.model;
      const isVisionActive = model.name === state.settings?.visionModel;
      modelsHost.append(
        h(
          "div",
          { class: "model-row" },
          h(
            "div",
            { style: "min-width:0;flex:1" },
            h(
              "div",
              { class: "row", style: "gap:6px;flex-wrap:wrap" },
              h("span", { class: "model-name" }, model.name),
              isActive ? tag("active", "good") : null,
              isVisionActive ? tag("vision default", "vision") : null,
            ),
            h(
              "div",
              { class: "model-meta" },
              [
                model.vision ? "Vision" : "Text only",
                model.parameterSize,
                model.quantization,
                model.size ? describeBytes(model.size) : "",
                model.contextLength ? `${Math.round(model.contextLength / 1024)}K ctx` : "",
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          ),
          h(
            "div",
            { class: "model-actions" },
            h(
              "button",
              {
                class: "btn sm",
                type: "button",
                onclick: async () => {
                  try {
                    await setActiveModel(model.name);
                    toast(`${model.name} is now the default.`, { kind: "good" });
                  } catch (error) {
                    toast(error.message, { kind: "bad" });
                  }
                },
              },
              isActive ? "In use" : "Use",
            ),
            model.vision
              ? h(
                  "button",
                  {
                    class: "btn sm ghost",
                    type: "button",
                    onclick: async () => {
                      try {
                        await setVisionModel(model.name);
                        toast(`${model.name} will read your frames.`, { kind: "good" });
                      } catch (error) {
                        toast(error.message, { kind: "bad" });
                      }
                    },
                  },
                  isVisionActive ? "Vision set" : "Set for vision",
                )
              : null,
          ),
        ),
      );
    }

    const recommended = (state.recommended || []).filter(
      (item) => !installed.some((model) => model.name === item.name),
    );
    if (recommended.length) {
      modelsHost.append(
        h(
          "div",
          { style: "margin-top:14px" },
          sectionTitle("download", "Recommended for this lab"),
          ...recommended.map((item) =>
            h(
              "div",
              { class: "model-row", style: "align-items:flex-start" },
              h(
                "div",
                { style: "min-width:0;flex:1" },
                h(
                  "div",
                  { class: "row", style: "gap:6px;flex-wrap:wrap" },
                  h("span", { class: "model-name" }, item.name),
                  item.kind === "vision" ? tag("vision", "vision") : tag("text"),
                  h("span", { class: "model-meta" }, item.approx),
                ),
                h("div", { class: "model-meta", style: "margin-top:2px" }, item.note),
                pulling[item.name]
                  ? h(
                      "div",
                      { style: "margin-top:7px;max-width:320px" },
                      progressBar(pulling[item.name].percent || 2),
                      h(
                        "div",
                        { class: "hint", style: "margin-top:3px" },
                        `${pulling[item.name].status || "downloading"} · ${pulling[item.name].percent || 0}%`,
                      ),
                    )
                  : null,
              ),
              h(
                "div",
                { class: "model-actions" },
                h(
                  "button",
                  {
                    class: "btn sm",
                    type: "button",
                    disabled: Boolean(pulling[item.name]),
                    onclick: () => pullModel(item.name),
                  },
                  pulling[item.name] ? "Pulling…" : "Pull",
                ),
              ),
            ),
          ),
        ),
      );
    }

    const pullInput = h("input", {
      class: "input",
      type: "text",
      placeholder: "llama3.2-vision:11b",
      value: pullInputValue,
      spellcheck: "false",
      oninput: (event) => {
        pullInputValue = event.target.value;
      },
      onkeydown: (event) => {
        if (event.key === "Enter") pullModel(pullInput.value.trim());
      },
    });
    modelsHost.append(
      h(
        "div",
        { style: "margin-top:16px" },
        sectionTitle("plus", "Pull another model"),
        h(
          "div",
          { class: "row", style: "margin-top:8px;gap:6px" },
          pullInput,
          h(
            "button",
            {
              class: "btn",
              type: "button",
              onclick: () => pullModel(pullInput.value.trim()),
            },
            "Pull model",
          ),
        ),
        h(
          "div",
          { class: "hint", style: "margin-top:6px" },
          "Paste any Ollama model name or tag. Downloads use Ollama itself — the lab just shows progress.",
        ),
      ),
    );

    // Pulls in flight render their own progress rows above.
  }

  async function pullModel(name) {
    if (!name) {
      toast("Enter a model name first.", { kind: "warn" });
      return;
    }
    if (pulling[name]) return;
    if (!state.modelsReachable) {
      toast("Ollama is offline. Fix the connection first.", { kind: "warn" });
      return;
    }
    pulling[name] = { percent: 0, status: "starting" };
    renderModels();
    let lastRender = 0;
    try {
      await api.pull(name, {
        onEvent: (event) => {
          const total = Number(event.total);
          const completed = Number(event.completed);
          const percent =
            Number.isFinite(total) && total > 0 && Number.isFinite(completed)
              ? Math.round((completed / total) * 100)
              : pulling[name]?.percent || 0;
          pulling[name] = { percent, status: event.status || "downloading" };
          const now = Date.now();
          if (now - lastRender > 250) {
            lastRender = now;
            renderModels();
          }
        },
      });
      toast(`${name} is ready.`, { kind: "good" });
      delete pulling[name];
      await loadModels({ refresh: true, silent: true });
      renderModels();
    } catch (error) {
      delete pulling[name];
      renderModels();
      toast(`Pull failed: ${error.message}`, { kind: "bad", timeout: 7000 });
    }
  }

  // -------------------------------------------------------------- generation
  function generationCard() {
    const temperatureValue = h("span", { class: "mono" }, fmtScore(state.settings?.temperature ?? 0.7, 2));
    const temperature = h("input", {
      class: "range",
      type: "range",
      min: "0",
      max: "1.5",
      step: "0.05",
      value: String(state.settings?.temperature ?? 0.7),
      style: `--fill:${((state.settings?.temperature ?? 0.7) / 1.5) * 100}%`,
      oninput: (event) => {
        const value = Number(event.target.value);
        temperatureValue.textContent = fmtScore(value, 2);
        event.target.style.setProperty("--fill", `${(value / 1.5) * 100}%`);
      },
      onchange: (event) => patch({ temperature: Number(event.target.value) }),
    });

    const context = h(
      "select",
      {
        class: "select",
        onchange: (event) => patch({ numCtx: Number(event.target.value) }),
      },
      ...CONTEXT_CHOICES.map((value) =>
        h(
          "option",
          { value: String(value), selected: Number(state.settings?.numCtx) === value },
          `${Math.round(value / 1024)}K tokens`,
        ),
      ),
    );

    const keepAlive = h(
      "select",
      {
        class: "select",
        onchange: (event) => patch({ keepAlive: event.target.value }),
      },
      ...KEEP_ALIVE.map((value) =>
        h(
          "option",
          { value, selected: state.settings?.keepAlive === value },
          value === "0" ? "Unload immediately" : `Keep loaded ${value}`,
        ),
      ),
    );

    return card({
      title: "Generation",
      sub: "Defaults for text coaching and vision analysis",
      iconName: "sparkles",
      body: h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "Creativity"),
            h("div", { class: "sr-hint" }, "Lower is more direct and repeatable. Personas still colour the voice."),
          ),
          h(
            "div",
            { class: "sr-control" },
            h("div", { class: "row", style: "justify-content:space-between;margin-bottom:2px" }, h("span", { class: "hint" }, "precise"), temperatureValue),
            temperature,
          ),
        ),
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "Context window"),
            h("div", { class: "sr-hint" }, "Bigger windows remember more history; they also need more memory. 4K is plenty for chat."),
          ),
          h("div", { class: "sr-control" }, context),
        ),
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "Keep model loaded"),
            h("div", { class: "sr-hint" }, "Keeps the first reply fast between questions. Set to unload if you need the memory back."),
          ),
          h("div", { class: "sr-control" }, keepAlive),
        ),
      ),
    });
  }

  // ---------------------------------------------------------------- analysis
  function analysisCard() {
    const edgeValue = h("span", { class: "mono" }, `${state.settings?.frameMaxEdge || 896} px`);
    const edge = h("input", {
      class: "range",
      type: "range",
      min: "512",
      max: "1280",
      step: "64",
      value: String(state.settings?.frameMaxEdge || 896),
      style: `--fill:${(((state.settings?.frameMaxEdge || 896) - 512) / (1280 - 512)) * 100}%`,
      oninput: (event) => {
        edgeValue.textContent = `${event.target.value} px`;
        event.target.style.setProperty("--fill", `${((Number(event.target.value) - 512) / 768) * 100}%`);
      },
      onchange: (event) => patch({ frameMaxEdge: Number(event.target.value) }),
    });
    const quality = h(
      "select",
      {
        class: "select",
        onchange: (event) => patch({ frameQuality: Number(event.target.value) }),
      },
      ...[
        { value: 0.62, label: "Fast · smaller payload" },
        { value: 0.78, label: "Balanced" },
        { value: 0.9, label: "Sharp · larger payload" },
      ].map((option) =>
        h(
          "option",
          { value: String(option.value), selected: option.value === closestFrameQuality(state.settings?.frameQuality) },
          option.label,
        ),
      ),
    );
    return card({
      title: "Frame extraction",
      sub: "Applies to new clips in the Film Room",
      iconName: "image",
      body: h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "Max frame edge"),
            h("div", { class: "sr-hint" }, "Smaller frames are faster and use less memory but lose HUD detail. 896 px is a good balance."),
          ),
          h("div", { class: "sr-control" }, h("div", { class: "row", style: "justify-content:flex-end;margin-bottom:2px" }, edgeValue), edge),
        ),
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "JPEG quality"),
            h("div", { class: "sr-hint" }, "Higher quality keeps text sharp for the model, at the cost of bigger base64 payloads."),
          ),
          h("div", { class: "sr-control" }, quality),
        ),
      ),
    });
  }

  // -------------------------------------------------------------- appearance
  function appearanceCard() {
    return card({
      title: "Appearance",
      sub: "Local preferences, stored in this browser",
      iconName: "eye",
      body: h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "Reduce motion"),
            h("div", { class: "sr-hint" }, "Removes view transitions and streaming glow. Useful on low-end machines or if motion distracts you."),
          ),
          h(
            "div",
            { class: "sr-control" },
            switchControl({
              checked: state.preferences.motion === "off",
              onChange: (checked) => {
                setPreference("motion", checked ? "off" : "on");
                toast(checked ? "Motion reduced." : "Motion restored.", { kind: "info", timeout: 1600 });
              },
              label: state.preferences.motion === "off" ? "On" : "Off",
            }),
          ),
        ),
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "Compact density"),
            h("div", { class: "sr-hint" }, "Tighter spacing for smaller screens or more information per glance."),
          ),
          h(
            "div",
            { class: "sr-control" },
            switchControl({
              checked: state.preferences.density === "compact",
              onChange: (checked) => setPreference("density", checked ? "compact" : "cozy"),
              label: state.preferences.density === "compact" ? "On" : "Off",
            }),
          ),
        ),
        h(
          "div",
          { class: "setting-row" },
          h(
            "div",
            { class: "sr-main" },
            h("div", { class: "sr-label" }, "Game theme"),
            h("div", { class: "sr-hint" }, "Changes the accent colour across the lab. Each game keeps its own knowledge base and meta notes."),
          ),
          h(
            "div",
            { class: "sr-control" },
            h(
              "div",
              { class: "seg" },
              h(
                "button",
                {
                  class: state.game === "rivals" ? "is-on" : "",
                  type: "button",
                  dataset: { game: "rivals" },
                  onclick: (event) => chooseGame(event, "rivals"),
                },
                "Rivals",
              ),
              h(
                "button",
                {
                  class: state.game === "minecraft" ? "is-on" : "",
                  type: "button",
                  dataset: { game: "minecraft" },
                  onclick: (event) => chooseGame(event, "minecraft"),
                },
                "Minecraft",
              ),
            ),
          ),
        ),
      ),
    });
  }

  // -------------------------------------------------------------------- data
  function dataCard() {
    const stats = state.progress?.stats;
    return card({
      title: "Local data",
      sub: "Sessions, analyses, drill logs and extracted frames",
      iconName: "lock",
      body: h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "kv" },
          h("span", null, "Sessions"),
          h("b", null, String(stats?.sessions ?? state.sessions.length ?? 0)),
        ),
        h(
          "div",
          { class: "kv" },
          h("span", null, "Breakdowns"),
          h("b", null, String(stats?.analyses ?? state.analyses.length ?? 0)),
        ),
        h(
          "div",
          { class: "kv" },
          h("span", null, "Drill entries"),
          h("b", null, String(stats?.drills ?? 0)),
        ),
        h(
          "div",
          { class: "kv" },
          h("span", null, "Storage folder"),
          h("b", null, state.health?.app?.dataDir || "data/"),
        ),
        h(
          "div",
          { class: "row", style: "gap:6px;flex-wrap:wrap;margin-top:4px" },
          h(
            "a",
            { class: "btn sm", href: api.exportUrl, download: "frame-advantage-backup.json" },
            icon("download", 13),
            "Export JSON",
          ),
          h(
            "button",
            {
              class: "btn sm quiet",
              type: "button",
              onclick: () => resetScope("sessions", "all coaching sessions"),
            },
            "Clear sessions",
          ),
          h(
            "button",
            {
              class: "btn sm quiet",
              type: "button",
              onclick: () => resetScope("analyses", "all breakdowns and frame images"),
            },
            "Clear breakdowns",
          ),
          h(
            "button",
            {
              class: "btn sm quiet",
              type: "button",
              onclick: () => resetScope("drills", "the drill log"),
            },
            "Clear drill log",
          ),
          h(
            "button",
            {
              class: "btn sm danger",
              type: "button",
              style: "margin-left:auto",
              onclick: () => resetScope("all", "everything"),
            },
            icon("trash", 13),
            "Reset all data",
          ),
        ),
        h(
          "div",
          { class: "hint" },
          "Export writes one JSON file with sessions, breakdowns, drill entries and settings; saved frame JPEGs stay in the data folder. Reset deletes rows from the local SQLite database and removes saved frame images — no undo.",
        ),
      ),
    });
  }

  async function resetScope(scope, label) {
    const ok = await confirmDialog({
      title: `Delete ${label}?`,
      message:
        scope === "all"
          ? "This deletes every session, breakdown, frame image and drill log on this machine. There is no undo. Export first if you want a copy."
          : `This deletes ${label} from this machine. There is no undo.`,
      confirmLabel: scope === "all" ? "Delete everything" : "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.reset(scope);
      const progress = await api.progress();
      set({ progress, sessions: [] });
      if (scope === "all" || scope === "sessions") set({ activeSessionId: "" });
      const sessions = await api.sessions({ limit: 30 });
      set({ sessions: sessions.sessions || [] });
      emitSafe();
      toast("Data cleared.", { kind: "good" });
    } catch (error) {
      toast(error.message, { kind: "bad" });
    }
  }

  function emitSafe() {
    import("../core/store.js").then((module) => module.emit("progress", state.progress));
  }

  // ------------------------------------------------------------- diagnostics
  function diagnosticsCard() {
    const button = h(
      "button",
      {
        class: "btn sm",
        type: "button",
        onclick: async () => {
          button.disabled = true;
          button.textContent = "Collecting…";
          try {
            diagnostics = await api.diagnostics();
            renderDiagnostics();
            toast("Diagnostics updated.", { kind: "good" });
          } catch (error) {
            toast(error.message, { kind: "bad" });
          } finally {
            button.disabled = false;
            button.textContent = "Refresh diagnostics";
          }
        },
      },
      icon("refresh", 13),
      "Refresh diagnostics",
    );

    function renderDiagnostics() {
      clear(diagHost);
      if (!diagnostics) {
        diagHost.append(h("div", { class: "hint" }, "No diagnostics collected yet."));
        return;
      }
      const app = diagnostics.app || {};
      const paths = diagnostics.paths || {};
      const rows = [
        ["App version", app.version || "—"],
        ["Python", `${app.python || "—"}${app.platform ? ` · ${app.platform}` : ""}`],
        ["Data folder", paths.data || "—"],
        ["Database", paths.database || "—"],
        ["Frames on disk", `${paths.uploadsHuman || "0 B"} · ${diagnostics.counts?.analyses || 0} breakdowns`],
        ["Ollama", diagnostics.ollama?.reachable ? diagnostics.ollama.baseUrl : "offline"],
        ["Ollama version", diagnostics.ollama?.version || "—"],
      ];
      diagHost.append(
        ...rows.map(([label, value]) => h("div", { class: "kv" }, h("span", null, label), h("b", null, String(value)))),
        h(
          "div",
          { class: "row", style: "justify-content:space-between;margin:10px 0 6px" },
          h("div", { class: "label" }, "Recent server log"),
          h(
            "button",
            {
              class: "btn sm ghost",
              type: "button",
              onclick: async () => {
                const ok = await copyText(JSON.stringify(diagnostics, null, 2));
                toast(ok ? "Diagnostics JSON copied." : "Clipboard unavailable.", { kind: ok ? "good" : "warn" });
              },
            },
            icon("copy", 12),
            "Copy report",
          ),
        ),
        h(
          "div",
          { class: "diag-log" },
          ...(diagnostics.logs || []).slice().reverse().map((entry) =>
            h(
              "div",
              { class: `diag-line ${entry.level}`.trim() },
              h("span", { class: "dl-time" }, (entry.at || "").slice(11, 19)),
              h("span", { class: "dl-level" }, entry.level),
              h("span", { class: "dl-msg" }, entry.message + (entry.ms ? ` (${entry.ms} ms)` : "")),
            ),
          ),
        ),
      );
    }

    renderDiagnostics();
    return card({
      title: "Diagnostics",
      sub: "For when a model call misbehaves",
      iconName: "gauge",
      actions: [button],
      body: h("div", { class: "stack" }, diagHost),
    });
  }

  // ------------------------------------------------------------------- about
  function aboutCard() {
    return card({
      title: "About Frame Advantage",
      sub: "Version 1.0 · zero dependencies",
      iconName: "info",
      body: h(
        "div",
        { class: "stack", style: "gap:7px" },
        h(
          "div",
          { class: "hint", style: "line-height:1.7" },
          "Built with the Python standard library and vanilla browser modules: no pip packages, no npm packages, no CDNs, no telemetry. The only external network call is to the Ollama URL above. Your video never uploads: frames are read in the browser, sent only to that Ollama server for analysis, and saved in the local data folder. Sessions, scores and frames live on this machine.",
        ),
        h(
          "div",
          { class: "row", style: "gap:6px;flex-wrap:wrap" },
          tag("Python stdlib"),
          tag("vanilla ES modules"),
          tag("SQLite"),
          tag("Ollama"),
          tag("local-first", "good"),
        ),
      ),
    });
  }

  async function patch(values) {
    try {
      await saveSettings(values);
    } catch (error) {
      toast(error.message, { kind: "bad" });
    }
  }

  grid.append(
    connectionCard(),
    card({
      title: "Models",
      sub: "Detected from Ollama; vision capability is probed automatically",
      iconName: "cpu",
      actions: [
        h(
          "button",
          {
            class: "btn sm ghost",
            type: "button",
            onclick: async () => {
              const payload = await loadModels({ refresh: true, silent: true });
              renderModels();
              toast(payload?.reachable ? `${payload.models.length} models found.` : "Ollama is offline.", {
                kind: payload?.reachable ? "good" : "warn",
              });
            },
          },
          icon("refresh", 12),
          "Refresh",
        ),
      ],
      body: modelsHost,
    }),
    generationCard(),
    analysisCard(),
    appearanceCard(),
    dataCard(),
    diagnosticsCard(),
    aboutCard(),
  );

  renderModels();

  cleanups.push(
    on("models", () => renderModels()),
    on("health", () => renderModels()),
    on("settings", () => {
      localUrl = state.settings?.ollamaUrl || localUrl;
    }),
  );

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
