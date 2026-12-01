import { api } from "../core/api.js";
import { clear, h, icon, relTime } from "../core/dom.js";
import { openModal } from "../core/modal.js";
import { navigate } from "../core/nav.js";
import { on, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { AimTrainer } from "../features/aimEngine.js";
import {
  AIM_MODES,
  CIRCUITS,
  CROSSHAIR_COLORS,
  circuitById,
  DIFFICULTIES,
  DURATIONS,
  cmPer360,
  dailyCircuit,
  difficultyById,
  gradeRun,
  loadAimSettings,
  modeById,
  saveAimSettings,
} from "../data/aim.js";
import { card, emptyState, pageHead, tag } from "../ui/kit.js";
import { lineChart, observeResize } from "../ui/charts.js";

export const meta = {
  id: "aim",
  title: "Aim Lab",
  sub: "Six measured drills: flick, switch, track, micro, react, strafe",
  icon: "target",
  key: "2",
};

const SENS_KEY = "fa.sensitivity";

function fmtScore(value) {
  const number = Number(value) || 0;
  return number.toLocaleString("en-US");
}

function pct(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}

function ms(value) {
  const number = Number(value) || 0;
  return number > 0 ? `${Math.round(number)} ms` : "—";
}

function loadSensitivity() {
  try {
    const raw = JSON.parse(localStorage.getItem(SENS_KEY) || "null");
    if (!raw || typeof raw !== "object") return { dpi: 800, sens: 1, yaw: 0.022 };
    return {
      dpi: Math.max(50, Math.min(32000, Number(raw.dpi) || 800)),
      sens: Math.max(0.01, Math.min(100, Number(raw.sens) || 1)),
      yaw: Math.max(0.0001, Math.min(1, Number(raw.yaw) || 0.022)),
    };
  } catch (error) {
    return { dpi: 800, sens: 1, yaw: 0.022 };
  }
}

export async function mount(root, { param = "" } = {}) {
  const settings = loadAimSettings();
  const sensitivity = loadSensitivity();
  const cleanups = [];
  let runs = [];
  let summary = { bests: {}, runs: 0, minutes: 0, seconds: 0 };
  let engine = null;
  let phase = "idle";
  let lastSnapshot = null;
  let lastResult = null;
  let circuit = null;
  let chartMode = settings.mode;
  let chartCleanup = null;
  let alive = true;
  let saving = false;

  const view = h("div", { class: "aim-view" });
  root.append(view);

  const daily = dailyCircuit();

  // -- chrome -------------------------------------------------------
  const modeTitle = h("div", { class: "aim-mode-title" }, modeById(settings.mode).name);
  const modeTag = h("span", { class: "tag" }, modeById(settings.mode).tag);
  const scoreEl = h("div", { class: "aim-hud-value" }, "0");
  const timeEl = h("div", { class: "aim-hud-value" }, `${settings.duration}s`);
  const accEl = h("div", { class: "aim-hud-value" }, "—");
  const accLabel = h("span", { class: "aim-hud-label" }, "Accuracy");
  const streakEl = h("div", { class: "aim-hud-value" }, "0");
  const pbEl = h("span", { class: "aim-pb" }, "Best —");

  const hud = h(
    "div",
    { class: "aim-hud" },
    h(
      "div",
      { class: "aim-hud-brand" },
      h("span", { class: "aim-hud-dot" }),
      h("span", null, "AIM LAB"),
    ),
    h(
      "div",
      { class: "aim-hud-stats" },
      h("div", { class: "aim-hud-block" }, h("span", { class: "aim-hud-label" }, "Score"), scoreEl),
      h(
        "div",
        { class: "aim-hud-block" },
        h("span", { class: "aim-hud-label" }, "Time"),
        timeEl,
      ),
      h("div", { class: "aim-hud-block" }, accLabel, accEl),
      h(
        "div",
        { class: "aim-hud-block" },
        h("span", { class: "aim-hud-label" }, "Best streak"),
        streakEl,
      ),
    ),
    pbEl,
  );

  const overlay = h("div", { class: "aim-overlay" });
  const canvas = h("canvas", {
    class: "aim-canvas",
    "aria-label": "Aim training arena. Move the pointer and click the targets.",
    role: "img",
  });
  const arena = h(
    "div",
    { class: "aim-arena" },
    canvas,
    hud,
    overlay,
    h("div", { class: "aim-scanline" }),
  );
  const barFill = h("div", { class: "aim-bar-fill" });

  const startBtn = h(
    "button",
    { class: "btn primary", type: "button", onclick: () => startDrill() },
    icon("play", 14),
    h("span", null, "Start drill"),
  );
  const pauseBtn = h(
    "button",
    { class: "btn", type: "button", hidden: true, onclick: () => togglePause() },
    icon("pause", 14),
    h("span", null, "Pause"),
  );
  const restartBtn = h(
    "button",
    { class: "btn quiet", type: "button", title: "Restart (R)", onclick: () => restartDrill() },
    icon("refresh", 14),
    "Restart",
  );
  const soundBtn = h(
    "button",
    {
      class: "btn quiet",
      type: "button",
      title: "Toggle sound (M)",
      onclick: () => toggleSound(),
    },
    icon(settings.sound ? "zap" : "wifiOff", 14),
    h("span", null, settings.sound ? "Sound on" : "Muted"),
  );
  const fullBtn = h(
    "button",
    {
      class: "btn quiet",
      type: "button",
      title: "Fullscreen arena",
      onclick: () => toggleFullscreen(),
    },
    icon("maximize", 14),
    "Fullscreen",
  );

  const stage = h(
    "section",
    { class: "card aim-stage" },
    h(
      "div",
      { class: "aim-stage-head" },
      h(
        "div",
        { class: "aim-stage-id" },
        h("span", { class: "aim-stage-icon" }, icon(modeById(settings.mode).icon, 18)),
        h("div", null, modeTitle, h("div", { class: "aim-stage-sub" }, modeTag)),
      ),
      h(
        "div",
        { class: "aim-stage-meta" },
        h("span", { class: "aim-kbd" }, h("kbd", null, "Space"), " start · ", h("kbd", null, "R"), " restart"),
      ),
    ),
    arena,
    h("div", { class: "aim-bar" }, barFill),
    h(
      "div",
      { class: "aim-controls" },
      h("div", { class: "row wrap", style: "gap:8px" }, startBtn, pauseBtn, restartBtn),
      h("div", { class: "row wrap", style: "gap:8px" }, soundBtn, fullBtn),
    ),
  );

  // -- side: modes --------------------------------------------------
  const modeGrid = h("div", { class: "aim-mode-grid" });
  const modeCard = card({
    title: "Drill",
    sub: "Pick the skill you want to measure",
    iconName: "target",
    body: modeGrid,
  });

  function paintModes() {
    clear(modeGrid);
    for (const mode of AIM_MODES) {
      const best = bestFor(mode.id);
      modeGrid.append(
        h(
          "button",
          {
            class: `aim-mode ${settings.mode === mode.id ? "is-active" : ""}`.trim(),
            type: "button",
            onclick: () => selectMode(mode.id),
            "aria-pressed": settings.mode === mode.id ? "true" : "false",
          },
          h("span", { class: "aim-mode-icon" }, icon(mode.icon, 16)),
          h(
            "span",
            { class: "aim-mode-body" },
            h("span", { class: "aim-mode-name" }, mode.name, h("span", { class: "aim-mode-tag" }, mode.tag)),
            h("span", { class: "aim-mode-best" }, best ? `Best ${fmtScore(best)}` : "No runs yet"),
          ),
        ),
      );
    }
  }

  // -- side: settings ----------------------------------------------
  const durationRow = h("div", { class: "seg" });
  const difficultyRow = h("div", { class: "seg" });
  const crosshairSwatches = h("div", { class: "aim-swatches" });
  const crosshairStyles = h("div", { class: "seg" });
  const crosshairSize = h("input", {
    type: "range",
    min: "2",
    max: "12",
    step: "1",
    value: String(settings.crosshair.size),
    "aria-label": "Crosshair size",
    oninput: (event) => {
      settings.crosshair.size = Number(event.target.value);
      applySettings();
    },
  });
  const crosshairDot = h("input", {
    type: "checkbox",
    checked: settings.crosshair.dot,
    onchange: (event) => {
      settings.crosshair.dot = event.target.checked;
      applySettings();
    },
  });

  const settingsCard = card({
    title: "Setup",
    sub: "Applies to your next drill",
    iconName: "settings",
    body: h(
      "div",
      { class: "stack", style: "gap:13px" },
      h(
        "div",
        { class: "field" },
        h("label", null, "Round length"),
        durationRow,
      ),
      h(
        "div",
        { class: "field" },
        h("label", null, "Target size and speed"),
        difficultyRow,
      ),
      h(
        "div",
        { class: "field" },
        h("label", null, "Crosshair"),
        crosshairSwatches,
        h(
          "div",
          { class: "row", style: "gap:10px;margin-top:9px" },
          h(
            "div",
            { style: "flex:1;min-width:0" },
            crosshairStyles,
          ),
          h(
            "label",
            { class: "aim-mini-check" },
            crosshairDot,
            "dot",
          ),
        ),
        h(
          "div",
          { class: "aim-range-row" },
          h("span", { class: "hint" }, "Size"),
          crosshairSize,
        ),
      ),
    ),
  });

  function paintSettings() {
    clear(durationRow);
    for (const duration of DURATIONS) {
      durationRow.append(
        h(
          "button",
          {
            type: "button",
            class: duration === settings.duration ? "is-on" : "",
            onclick: () => {
              settings.duration = duration;
              paintSettings();
              applySettings();
            },
          },
          `${duration}s`,
        ),
      );
    }
    clear(difficultyRow);
    for (const difficulty of DIFFICULTIES) {
      difficultyRow.append(
        h(
          "button",
          {
            type: "button",
            class: difficulty.id === settings.difficulty ? "is-on" : "",
            title: difficulty.note,
            onclick: () => {
              settings.difficulty = difficulty.id;
              paintSettings();
              applySettings();
            },
          },
          difficulty.label,
        ),
      );
    }
    clear(crosshairSwatches);
    for (const color of CROSSHAIR_COLORS) {
      crosshairSwatches.append(
        h("button", {
          type: "button",
          class: `aim-swatch ${settings.crosshair.color === color.id ? "is-on" : ""}`.trim(),
          style: `--swatch:${color.id};background:${color.id}`,
          title: `${color.label} crosshair`,
          "aria-label": `${color.label} crosshair`,
          onclick: () => {
            settings.crosshair.color = color.id;
            paintSettings();
            applySettings();
          },
        }),
      );
    }
    clear(crosshairStyles);
    for (const style of [
      { id: "cross", label: "Cross" },
      { id: "dot", label: "Dot" },
      { id: "x", label: "X" },
      { id: "circle", label: "Ring" },
    ]) {
      crosshairStyles.append(
        h(
          "button",
          {
            type: "button",
            class: settings.crosshair.style === style.id ? "is-on" : "",
            onclick: () => {
              settings.crosshair.style = style.id;
              paintSettings();
              applySettings();
            },
          },
          style.label,
        ),
      );
    }
    crosshairSize.value = String(settings.crosshair.size);
    crosshairDot.checked = settings.crosshair.dot;
  }

  // -- side: circuit ------------------------------------------------
  const circuitList = h("div", { class: "aim-circuits" });
  const circuitState = h("div", { class: "aim-circuit-state" });

  const circuitCard = card({
    title: "Training circuits",
    sub: "Back-to-back blocks, one click",
    iconName: "flame",
    body: circuitList,
    foot: [circuitState],
  });

  function paintCircuits() {
    clear(circuitList);
    const entries = [daily, ...CIRCUITS];
    for (const entry of entries) {
      const isActive = circuit?.id === entry.id;
      circuitList.append(
        h(
          "button",
          {
            class: `aim-circuit ${isActive ? "is-active" : ""} ${entry.id === "daily" ? "is-daily" : ""}`.trim(),
            type: "button",
            onclick: () => startCircuit(entry),
          },
          h(
            "span",
            { class: "aim-circuit-top" },
            h("span", { class: "aim-circuit-name" }, entry.id === "daily" ? "Today's circuit" : entry.name),
            h("span", { class: "aim-circuit-min" }, `${entry.steps.reduce((sum, step) => sum + step.duration, 0)}s`),
          ),
          h("span", { class: "aim-circuit-sub" }, entry.sub),
        ),
      );
    }
    clear(circuitState);
    if (circuit) {
      circuitState.append(
        h(
          "div",
          { class: "row", style: "gap:7px" },
          icon("repeat", 13),
          h(
            "span",
            null,
            `Step ${Math.min(circuit.index + 1, circuit.steps.length)} of ${circuit.steps.length} · ${
              modeById(circuit.steps[Math.min(circuit.index, circuit.steps.length - 1)]?.mode || settings.mode).name
            }`,
          ),
        ),
      );
    } else {
      circuitState.append(h("span", { class: "hint" }, "Circuits chain three drills and keep every score."));
    }
  }

  // -- lower: summary, history, chart -------------------------------
  const metrics = h("div", { class: "grid grid-4 aim-metrics" });
  const historyBody = h("div", { class: "aim-history" });
  const chartCanvas = h("canvas");
  const chartCard = card({
    title: "Score history",
    sub: "Selected drill · this game",
    iconName: "progress",
    actions: [h("span", { class: "aim-chart-mode" }, modeById(chartMode).name)],
    body: h(
      "div",
      { class: "stack", style: "gap:8px" },
      h("div", { class: "aim-chart" }, chartCanvas),
      h("div", { class: "hint" }, "Scores are only comparable inside the same drill and difficulty."),
    ),
  });

  const historyCard = card({
    title: "Run log",
    sub: "Every completed drill, saved locally",
    iconName: "clock",
    actions: [
      h(
        "button",
        { class: "btn sm ghost", type: "button", onclick: () => load() },
        icon("refresh", 13),
        "Refresh",
      ),
    ],
    body: historyBody,
  });

  // -- lower: sensitivity + protocol --------------------------------
  const dpiInput = h("input", {
    class: "input",
    type: "number",
    min: "50",
    max: "32000",
    step: "50",
    value: String(sensitivity.dpi),
    "aria-label": "Mouse DPI",
    oninput: (event) => {
      sensitivity.dpi = Number(event.target.value) || 0;
      saveSensitivity();
      paintSensitivity();
    },
  });
  const sensInput = h("input", {
    class: "input",
    type: "number",
    min: "0.01",
    max: "100",
    step: "any",
    value: String(sensitivity.sens),
    "aria-label": "In-game sensitivity",
    oninput: (event) => {
      sensitivity.sens = Number(event.target.value) || 0;
      saveSensitivity();
      paintSensitivity();
    },
  });
  const yawInput = h("input", {
    class: "input",
    type: "number",
    min: "0.0001",
    max: "1",
    step: "any",
    value: String(sensitivity.yaw),
    "aria-label": "Yaw factor",
    oninput: (event) => {
      sensitivity.yaw = Number(event.target.value) || 0;
      saveSensitivity();
      paintSensitivity();
    },
  });
  const edpiEl = h("div", { class: "aim-math-value" }, "—");
  const cmEl = h("div", { class: "aim-math-value" }, "—");

  function saveSensitivity() {
    try {
      localStorage.setItem(SENS_KEY, JSON.stringify(sensitivity));
    } catch (error) {
      /* ignore */
    }
  }

  function paintSensitivity() {
    const dpi = Math.max(1, sensitivity.dpi || 0);
    const sens = Math.max(0.001, sensitivity.sens || 0);
    edpiEl.textContent = fmtScore(Math.round(dpi * sens));
    const cm = cmPer360({ dpi, sensitivity: sens, yaw: sensitivity.yaw || 0.022 });
    cmEl.textContent = cm > 0 && cm < 1000 ? `${cm.toFixed(1)} cm` : "—";
  }

  const sensitivityCard = card({
    title: "Sensitivity math",
    sub: "Know your numbers before you change them",
    iconName: "crosshair",
    body: h(
      "div",
      { class: "stack", style: "gap:11px" },
      h(
        "div",
        { class: "aim-input-grid" },
        h("label", { class: "field" }, h("span", { class: "label" }, "DPI"), dpiInput),
        h("label", { class: "field" }, h("span", { class: "label" }, "In-game sens"), sensInput),
        h("label", { class: "field" }, h("span", { class: "label" }, "Yaw / count"), yawInput),
      ),
      h(
        "div",
        { class: "aim-math" },
        h("div", null, h("span", { class: "aim-math-label" }, "eDPI"), edpiEl),
        h("div", null, h("span", { class: "aim-math-label" }, "cm / 360°"), cmEl),
      ),
      h(
        "p",
        { class: "hint" },
        "eDPI = DPI × in-game sensitivity. cm/360° also needs the game's yaw (degrees per mouse count): 0.022 is the classic Source-engine value. Use this as a baseline and change one variable at a time.",
      ),
    ),
  });

  const protocolCard = card({
    title: "A training block that works",
    sub: "20–30 minutes, no heroics",
    iconName: "brain",
    body: h(
      "div",
      { class: "aim-protocol" },
      protocolStep("1", "Warm up the hand", "Five minutes of Flick at Normal. Stop when the motion feels smooth, not when you get a good score."),
      protocolStep("2", "One weakness, two drills", "Pick the lowest grade on this page. Run it twice, then review the numbers, not your ego."),
      protocolStep("3", "Close the loop", "Log a drill in the training log and bring one clip to the Film Room. Aim without decisions is just clicking."),
      h(
        "div",
        { class: "row wrap", style: "gap:7px;margin-top:4px" },
        h(
          "button",
          { class: "btn sm", type: "button", onclick: () => navigate("drills") },
          icon("timer", 13),
          "Open drills",
        ),
        h(
          "button",
          { class: "btn sm", type: "button", onclick: () => navigate("film") },
          icon("film", 13),
          "Open Film Room",
        ),
      ),
    ),
  });

  function protocolStep(index, title, text) {
    return h(
      "div",
      { class: "aim-protocol-step" },
      h("span", { class: "focus-index" }, index),
      h("div", null, h("div", { class: "aim-protocol-title" }, title), h("p", { class: "hint" }, text)),
    );
  }

  // -- layout -------------------------------------------------------
  view.append(
    pageHead({
      title: meta.title,
      sub: "Measured mechanical practice, saved locally · no accounts, no cloud",
      iconName: "target",
      actions: [
        h(
          "button",
          { class: "btn primary", type: "button", onclick: () => startCircuit(daily) },
          icon("flame", 14),
          "Today's circuit",
        ),
        h(
          "button",
          { class: "btn quiet", type: "button", onclick: () => openGuide() },
          icon("info", 14),
          "How it works",
        ),
      ],
    }),
    h(
      "div",
      { class: "aim-shell" },
      h("div", { class: "aim-main" }, stage, metrics),
      h("aside", { class: "aim-side" }, modeCard, settingsCard, circuitCard),
    ),
    h(
      "div",
      { class: "aim-lower" },
      h("div", { class: "aim-data" }, historyCard, chartCard),
      h("div", { class: "aim-notes" }, sensitivityCard, protocolCard),
    ),
  );

  // ---------------------------------------------------------------
  // Engine
  // ---------------------------------------------------------------
  try {
    engine = new AimTrainer(
      canvas,
      {
        game: state.game,
        mode: settings.mode,
        duration: settings.duration,
        difficulty: settings.difficulty,
        crosshair: settings.crosshair,
        sound: settings.sound,
      },
      {
        onState: (next, snapshot) => {
          phase = next;
          lastSnapshot = snapshot;
          paintArenaState();
          paintHud(snapshot);
        },
        onTick: (snapshot) => {
          lastSnapshot = snapshot;
          paintHud(snapshot);
        },
        onFinish: (result) => {
          handleFinish(result);
        },
      },
    );
  } catch (error) {
    overlay.append(
      emptyState({
        iconName: "alert",
        title: "This browser cannot draw the arena",
        text: error.message,
      }),
    );
  }

  function applySettings() {
    saveAimSettings(settings);
    engine?.configure({
      mode: settings.mode,
      duration: settings.duration,
      difficulty: settings.difficulty,
      crosshair: settings.crosshair,
      sound: settings.sound,
    });
    paintStageLabels();
    if (phase === "idle") paintOverlay();
  }

  function paintStageLabels() {
    const mode = modeById(settings.mode);
    const pb = bestFor(settings.mode);
    modeTitle.textContent = mode.name;
    clear(modeTag);
    modeTag.append(`${mode.tag} · ${difficultyById(settings.difficulty).label} · ${settings.duration}s`);
    pbEl.textContent = pb ? `Best ${fmtScore(pb)}` : "Best —";
    if (!lastSnapshot) {
      timeEl.textContent = `${settings.duration}s`;
    }
  }

  function selectMode(modeId) {
    if (phase === "running" || phase === "countdown" || phase === "paused") {
      toast("Finish the current drill before switching modes.", { kind: "warn" });
      return;
    }
    settings.mode = modeId;
    chartMode = modeId;
    circuit = null;
    saveAimSettings(settings);
    applySettings();
    paintModes();
    paintCircuits();
    paintStageLabels();
    paintChart();
    paintOverlay();
  }

  function bestFor(modeId) {
    const best = summary?.bests?.[modeId];
    return best ? best.score : 0;
  }

  function startDrill(step = null) {
    if (!engine) return;
    if (step) {
      settings.mode = step.mode;
      if (DURATIONS.includes(Number(step.duration))) settings.duration = Number(step.duration);
      chartMode = step.mode;
      saveAimSettings(settings);
      applySettings();
      paintModes();
      paintSettings();
      paintStageLabels();
      paintChart();
    }
    lastResult = null;
    startBtn.disabled = true;
    startBtn.classList.add("is-busy");
    engine.start({
      mode: settings.mode,
      duration: settings.duration,
      difficulty: settings.difficulty,
      game: state.game,
    });
  }

  function togglePause() {
    if (phase === "running") engine?.pause();
    else if (phase === "paused") engine?.resume();
    else if (phase === "finished" || phase === "idle") startDrill();
  }

  function restartDrill() {
    if (!engine) return;
    if (phase === "countdown" || phase === "running" || phase === "paused" || phase === "finished") {
      if (circuit) circuit = { ...circuit };
      engine.start({
        mode: settings.mode,
        duration: settings.duration,
        difficulty: settings.difficulty,
        game: state.game,
      });
      lastResult = null;
    } else {
      startDrill();
    }
  }

  function toggleSound() {
    settings.sound = !settings.sound;
    saveAimSettings(settings);
    engine?.configure({ sound: settings.sound });
    clear(soundBtn);
    soundBtn.append(icon(settings.sound ? "zap" : "wifiOff", 14), h("span", null, settings.sound ? "Sound on" : "Muted"));
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await arena.requestFullscreen();
    } catch (error) {
      toast("Fullscreen was blocked by the browser.", { kind: "warn" });
    }
  }

  function startCircuit(definition) {
    if (phase === "running" || phase === "paused" || phase === "countdown") {
      toast("Finish the current drill before starting a circuit.", { kind: "warn" });
      return;
    }
    circuit = { ...definition, index: 0 };
    paintCircuits();
    startDrill(circuit.steps[0]);
  }

  function nextCircuitStep() {
    if (!circuit) return;
    circuit.index += 1;
    if (circuit.index >= circuit.steps.length) {
      const finished = circuit;
      circuit = null;
      paintCircuits();
      toast(`${finished.name} complete. Every run is in the log.`, { kind: "good", timeout: 5000 });
      paintOverlay();
      return;
    }
    paintCircuits();
    startDrill(circuit.steps[circuit.index]);
  }

  function closeResults() {
    overlay.classList.remove("is-visible");
    overlay.innerHTML = "";
    engine?.abort();
    paintOverlay();
  }

  // ---------------------------------------------------------------
  // Overlays
  // ---------------------------------------------------------------
  function paintOverlay() {
    if (!engine) return;
    clear(overlay);
    if (phase === "running" || phase === "countdown") {
      overlay.classList.remove("is-visible");
      return;
    }
    if (phase === "finished" && !lastResult) {
      overlay.classList.remove("is-visible");
      return;
    }
    overlay.classList.add("is-visible");

    if (phase === "paused") {
      overlay.append(
        h(
          "div",
          { class: "aim-modal" },
          h("div", { class: "aim-modal-kicker" }, "Drill paused"),
          h("div", { class: "aim-modal-title" }, "Take a breath."),
          h(
            "p",
            { class: "aim-modal-text" },
            "The clock is stopped. Your streak survives, but the run stays exactly as it was.",
          ),
          h(
            "div",
            { class: "row wrap", style: "justify-content:center;gap:8px" },
            h(
              "button",
              { class: "btn primary lg", type: "button", onclick: () => engine?.resume() },
              icon("play", 15),
              "Resume",
            ),
            h(
              "button",
              { class: "btn lg", type: "button", onclick: () => restartDrill() },
              icon("refresh", 15),
              "Restart",
            ),
            h(
              "button",
              { class: "btn quiet lg", type: "button", onclick: () => closeResults() },
              "End run",
            ),
          ),
          h("div", { class: "aim-modal-hint" }, h("kbd", null, "Esc"), " to resume · ", h("kbd", null, "Space"), " to pause"),
        ),
      );
      return;
    }

    if (phase === "finished" && lastResult) {
      overlay.append(buildResults());
      return;
    }

    // Idle / start.
    const mode = modeById(settings.mode);
    overlay.append(
      h(
        "div",
        { class: "aim-modal aim-modal-start" },
        h("div", { class: "aim-start-icon" }, icon(mode.icon, 26)),
        h("div", { class: "aim-modal-kicker" }, `${difficultyById(settings.difficulty).label} · ${settings.duration} seconds`),
        h("div", { class: "aim-modal-title" }, mode.name),
        h("p", { class: "aim-modal-text" }, mode.blurb),
        h(
          "div",
          { class: "aim-cue" },
          icon("info", 14),
          h("span", null, mode.cue),
        ),
        h(
          "button",
          { class: "btn primary lg aim-start-btn", type: "button", onclick: () => startDrill() },
          icon("play", 16),
          `Start ${settings.duration}s drill`,
        ),
        h("div", { class: "aim-modal-hint" }, h("kbd", null, "Space"), " to start · the arena uses your real cursor position"),
      ),
    );
  }

  function buildResults() {
    const result = lastResult;
    const mode = modeById(result.mode);
    const grade = gradeRun(result);
    const isPb = Boolean(result.isPb);
    const previous = result.previousBest || 0;
    const next = circuit && circuit.index + 1 < circuit.steps.length ? circuit.steps[circuit.index + 1] : null;

    const stats = [
      { label: "Accuracy", value: pct(result.accuracy) },
      {
        label: result.mode === "reaction" ? "Avg reaction" : result.mode === "tracking" ? "On target" : "Avg time",
        value:
          result.mode === "reaction"
            ? ms(result.avgReaction)
            : result.mode === "tracking"
              ? `${result.detail?.onTargetSeconds || 0}s`
              : ms(result.avgTime),
      },
      { label: "Hits", value: result.mode === "tracking" ? `${result.detail?.holdSeconds || 0}s held` : fmtScore(result.hits) },
      { label: "Best streak", value: result.mode === "tracking" ? "—" : fmtScore(result.bestStreak) },
    ];

    return h(
      "div",
      { class: "aim-modal aim-modal-results" },
      h(
        "div",
        { class: `aim-grade aim-grade-${grade.tone}` },
        h("span", { class: "aim-grade-letter" }, grade.letter),
        h("span", { class: "aim-grade-label" }, grade.label),
      ),
      h(
        "div",
        { class: "aim-result-head" },
        h("div", { class: "aim-modal-kicker" }, `${mode.name} · ${difficultyById(result.difficulty).label} · ${result.duration}s`),
        h("div", { class: "aim-result-score" }, fmtScore(result.score)),
        h(
          "div",
          { class: `aim-result-pb ${isPb ? "is-new" : ""}`.trim() },
          isPb
            ? `New personal best${previous ? ` · +${fmtScore(result.score - previous)} over ${fmtScore(previous)}` : ""}`
            : previous
              ? `${fmtScore(previous - result.score)} short of your ${fmtScore(previous)} best`
              : "First recorded run for this drill",
        ),
      ),
      h(
        "div",
        { class: "aim-result-stats" },
        ...stats.map((stat) =>
          h(
            "div",
            { class: "aim-result-stat" },
            h("span", { class: "aim-result-stat-value" }, stat.value),
            h("span", { class: "aim-result-stat-label" }, stat.label),
          ),
        ),
      ),
      h(
        "div",
        { class: "row wrap", style: "justify-content:center;gap:8px" },
        h(
          "button",
          { class: "btn primary lg", type: "button", onclick: () => startDrill() },
          icon("repeat", 15),
          "Run it again",
        ),
        next
          ? h(
              "button",
              { class: "btn lg", type: "button", onclick: () => nextCircuitStep() },
              icon("arrowRight", 15),
              `Next: ${modeById(next.mode).name}`,
            )
          : circuit
            ? h(
                "button",
                { class: "btn lg", type: "button", onclick: () => nextCircuitStep() },
                icon("check", 15),
                "Finish circuit",
              )
            : h(
                "button",
                { class: "btn lg", type: "button", onclick: () => selectMode(settings.mode) },
                icon("list", 15),
                "Keep training",
              ),
        h(
          "button",
          { class: "btn quiet lg", type: "button", onclick: () => closeResults() },
          "Done",
        ),
      ),
      h(
        "div",
        { class: "aim-modal-hint" },
        saving ? "Saving run…" : "Saved to your local run log",
        " · ",
        h("kbd", null, "Space"),
        " to retry",
      ),
    );
  }

  // ---------------------------------------------------------------
  // HUD + history
  // ---------------------------------------------------------------
  function paintHud(snapshot) {
    if (!snapshot) return;
    scoreEl.textContent = fmtScore(snapshot.score);
    const remaining = Math.ceil(snapshot.remaining);
    timeEl.textContent = snapshot.state === "countdown" ? `${settings.duration}s` : `${Math.max(0, remaining)}s`;
    accEl.textContent = snapshot.state === "idle" ? "—" : pct(snapshot.accuracy);
    accLabel.textContent = snapshot.mode === "tracking" ? "On target" : "Accuracy";
    streakEl.textContent = fmtScore(snapshot.bestStreak);
    barFill.style.width = `${snapshot.progress * 100}%`;
    barFill.dataset.state = snapshot.state;
    const running = snapshot.state === "running" || snapshot.state === "countdown";
    startBtn.disabled = running;
    startBtn.classList.toggle("is-busy", running);
    pauseBtn.hidden = !(snapshot.state === "running" || snapshot.state === "paused");
    clear(pauseBtn);
    pauseBtn.append(
      icon(snapshot.state === "paused" ? "play" : "pause", 14),
      h("span", null, snapshot.state === "paused" ? "Resume" : "Pause"),
    );
  }

  function paintArenaState() {
    arena.dataset.phase = phase;
    document.body.classList.toggle("aim-running", phase === "running" || phase === "countdown");
    overlay.classList.toggle("is-visible", !(phase === "running" || phase === "countdown"));
    if (phase === "running" || phase === "countdown") {
      clear(overlay);
    }
    paintOverlay();
  }

  function paintSummary() {
    clear(metrics);
    const totalRuns = summary?.runs || 0;
    const minutes = summary?.minutes || 0;
    const scored = runs.filter((run) => run.game === state.game);
    const accuracy = scored.length
      ? scored.reduce((sum, run) => sum + Number(run.accuracy || 0), 0) / scored.length
      : 0;
    const bests = Object.values(summary?.bests || {});
    const best = bests.reduce((top, entry) => Math.max(top, Number(entry.score) || 0), 0);
    const tiles = [
      { value: totalRuns, label: "Runs logged", note: totalRuns ? `Last ${relTime(summary.lastAt)}` : "Start with 30 seconds" },
      { value: minutes ? minutes.toFixed(0) : 0, suffix: "min", label: "Time trained", note: "Aim reps only" },
      { value: best ? fmtScore(best) : "—", label: "Top score", note: best ? "Across all drills" : "No scores yet" },
      { value: pct(accuracy), label: "Average accuracy", note: `${scored.length} run${scored.length === 1 ? "" : "s"} this game` },
    ];
    for (const tile of tiles) {
      metrics.append(
        h(
          "div",
          { class: "stat aim-stat" },
          h("div", { class: "stat-value" }, tile.value, tile.suffix ? h("small", null, tile.suffix) : null),
          h("div", { class: "stat-label" }, tile.label),
          h("div", { class: "stat-note" }, tile.note),
        ),
      );
    }
  }

  function paintHistory() {
    clear(historyBody);
    if (!runs.length) {
      historyBody.append(
        emptyState({
          iconName: "target",
          title: "No runs saved yet",
          text: "Run any drill for 15 seconds. The result is stored in your local database and appears here immediately.",
          compact: true,
        }),
      );
      return;
    }
    const list = h("div", { class: "aim-run-list" });
    for (const run of runs.slice(0, 24)) {
      const mode = modeById(run.mode);
      const grade = gradeRun(run);
      list.append(
        h(
          "div",
          { class: "aim-run" },
          h("span", { class: `aim-grade aim-grade-sm aim-grade-${grade.tone}` }, grade.letter),
          h(
            "div",
            { class: "aim-run-main" },
            h(
              "div",
              { class: "aim-run-title" },
              mode.name,
              h("span", { class: "aim-run-meta" }, `${run.difficulty} · ${Math.round(run.duration)}s · ${relTime(run.createdAt)}`),
            ),
            h(
              "div",
              { class: "aim-run-sub" },
              `${pct(run.accuracy)} accuracy${run.bestStreak ? ` · ${run.bestStreak} streak` : ""}${run.avgTime ? ` · ${ms(run.avgTime)}` : ""}${
                run.avgReaction ? ` · ${ms(run.avgReaction)} reaction` : ""
              }`,
            ),
          ),
          h("span", { class: "aim-run-score" }, fmtScore(run.score)),
          h(
            "button",
            {
              class: "icon-btn",
              type: "button",
              title: "Delete this run",
              "aria-label": "Delete this run",
              onclick: () => confirmDelete(run),
            },
            icon("trash", 13),
          ),
        ),
      );
    }
    historyBody.append(list);
  }

  function confirmDelete(run) {
    openModal({
      title: "Delete this run?",
      subtitle: "The score disappears from your bests and history.",
      width: "narrow",
      content: h(
        "p",
        { class: "hint" },
        `${modeById(run.mode).name} · ${fmtScore(run.score)} points · ${relTime(run.createdAt)}. This cannot be undone.`,
      ),
      actions: [
        { label: "Cancel", variant: "quiet" },
        {
          label: "Delete run",
          variant: "danger",
          onClick: async (close) => {
            close();
            try {
              await api.deleteAimRun(run.id);
              toast("Run deleted.", { kind: "info" });
              await load();
            } catch (error) {
              toast(error.message, { kind: "bad" });
            }
          },
        },
      ],
    });
  }

  function paintChart() {
    if (chartCleanup) {
      chartCleanup();
      chartCleanup = null;
    }
    if (!chartCanvas.isConnected) return;
    const points = runs
      .filter((run) => run.game === state.game && run.mode === chartMode)
      .slice(0, 24)
      .reverse()
      .map((run) => ({ value: run.score, label: relTime(run.createdAt) }));
    const max = Math.max(100, Math.ceil((Math.max(0, ...points.map((point) => point.value)) * 1.15) / 100) * 100);
    const draw = () =>
      lineChart(chartCanvas, points, {
        height: 168,
        max,
        emptyText: `No ${modeById(chartMode).name} runs yet — start a drill`,
      });
    draw();
    chartCleanup = observeResize(chartCanvas, draw);
  }

  function paintAll() {
    paintModes();
    paintSettings();
    paintCircuits();
    paintSummary();
    paintHistory();
    paintChart();
    paintStageLabels();
  }

  // ---------------------------------------------------------------
  // Saving
  // ---------------------------------------------------------------
  async function handleFinish(result) {
    const previousBest = bestFor(result.mode);
    lastResult = {
      ...result,
      game: state.game,
      previousBest,
      isPb: result.score > previousBest,
    };
    saving = true;
    paintOverlay();
    paintHud(engine?.snapshot());
    try {
      const payload = await api.logAimRun({ ...result, game: state.game });
      if (!alive) return;
      runs = [payload.run, ...runs].slice(0, 120);
      summary = payload.summary;
      if (lastResult?.isPb) {
        toast(`New ${modeById(result.mode).name} personal best: ${fmtScore(result.score)}.`, {
          kind: "good",
          timeout: 4200,
        });
      }
      paintAll();
      paintOverlay();
    } catch (error) {
      if (alive) toast(`Run finished but could not be saved: ${error.message}`, { kind: "bad", timeout: 6000 });
    } finally {
      saving = false;
      if (alive) paintOverlay();
    }
  }

  async function load() {
    try {
      const payload = await api.aimRuns({ game: state.game, limit: 80 });
      if (!alive) return;
      runs = payload.runs || [];
      summary = payload.summary || summary;
      paintAll();
    } catch (error) {
      if (!alive) return;
      toast(`Could not load aim history: ${error.message}`, { kind: "bad" });
      paintAll();
    }
  }

  // ---------------------------------------------------------------
  // Guide
  // ---------------------------------------------------------------
  function openGuide() {
    openModal({
      title: "How the Aim Lab works",
      subtitle: "Honest measurement, not a highlight reel",
      width: "wide",
      content: h(
        "div",
        { class: "stack", style: "gap:14px" },
        h(
          "div",
          { class: "aim-guide-grid" },
          ...AIM_MODES.map((mode) =>
            h(
              "div",
              { class: "aim-guide-item" },
              h("span", { class: "aim-mode-icon" }, icon(mode.icon, 16)),
              h(
                "div",
                null,
                h("div", { class: "aim-guide-title" }, mode.name),
                h("p", { class: "hint" }, mode.blurb),
                h("p", { class: "hint", style: "color:var(--text-2);margin-top:4px" }, mode.cue),
              ),
            ),
          ),
        ),
        h("div", { class: "divider" }),
        h("div", { class: "aim-guide-title" }, "How scoring works"),
        h(
          "p",
          { class: "hint" },
          "Flick, Gridshot, Micro and Strafe reward hits, accuracy, speed and streaks together. Tracking scores the share of held time spent on target. Reaction scores each response speed, minus penalties for clicking before the target appears. Cross-drill scores are not comparable, and difficulty changes the target size and speed — compare like with like.",
        ),
        h("div", { class: "aim-guide-title" }, "Grades"),
        h(
          "p",
          { class: "hint" },
          "S is clean accuracy with real pace. A is sharp. B is solid. C means the mechanics are still forming. D means slow down and rebuild. The grade never looks at your other drills.",
        ),
        h("div", { class: "aim-guide-title" }, "Controls"),
        h(
          "div",
          { class: "chips" },
          tag("Space start / pause", "accent"),
          tag("R restart"),
          tag("Esc pause / resume"),
          tag("M mute"),
          tag("Mouse only"),
        ),
        h(
          "p",
          { class: "hint" },
          "Everything is local. Runs are stored in your Frame Advantage database, included in JSON exports, and never leave this machine.",
        ),
      ),
      actions: [
        { label: "Start today's circuit", variant: "primary", onClick: (close) => { close(); startCircuit(daily); } },
        { label: "Close", variant: "ghost" },
      ],
    });
  }

  // ---------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------
  function isTypingTarget(target) {
    return Boolean(target?.closest?.("input, textarea, select, [contenteditable='true']"));
  }

  const onKeyDown = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.querySelector(".modal-backdrop, .lightbox, .timer-backdrop")) return;
    if (event.key === "Escape") {
      if (phase === "running") {
        event.preventDefault();
        engine?.pause();
      } else if (phase === "paused") {
        event.preventDefault();
        engine?.resume();
      } else if (phase === "finished") {
        event.preventDefault();
        closeResults();
      }
      return;
    }
    if (isTypingTarget(event.target)) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (phase === "running") engine?.pause();
      else if (phase === "paused") engine?.resume();
      else startDrill();
      return;
    }
    if (event.key === "r" || event.key === "R") {
      event.preventDefault();
      restartDrill();
      return;
    }
    if (event.key === "m" || event.key === "M") {
      event.preventDefault();
      toggleSound();
    }
  };
  window.addEventListener("keydown", onKeyDown);

  const onFullscreen = () => {
    arena.classList.toggle("is-fullscreen", Boolean(document.fullscreenElement));
    clear(fullBtn);
    fullBtn.append(
      icon("maximize", 14),
      document.fullscreenElement ? "Exit fullscreen" : "Fullscreen",
    );
  };
  document.addEventListener("fullscreenchange", onFullscreen);

  cleanups.push(
    () => window.removeEventListener("keydown", onKeyDown),
    () => document.removeEventListener("fullscreenchange", onFullscreen),
    () => {
      document.body.classList.remove("aim-running");
    },
    on("game", () => {
      if (!alive) return;
      if (phase === "running" || phase === "paused" || phase === "countdown") {
        engine?.abort();
        lastResult = null;
        phase = "idle";
        toast("Game switched — the unfinished drill was dropped.", { kind: "info" });
      }
      engine?.configure({ game: state.game });
      engine?.refreshTheme();
      paintOverlay();
      load();
    }),
  );

  // Initial paint + data.
  paintModes();
  paintSettings();
  paintCircuits();
  paintSummary();
  paintHistory();
  paintStageLabels();
  paintSensitivity();
  paintOverlay();

  load().catch(() => {});
  requestAnimationFrame(() => {
    if (alive) paintChart();
  });

  // Deep links: #/aim/daily or #/aim/warmup start that circuit immediately.
  if (param) {
    const requested = param === "daily" ? daily : circuitById(param);
    if (requested) {
      history.replaceState(null, "", "#/aim");
      setTimeout(() => {
        if (alive && phase === "idle") startCircuit(requested);
      }, 140);
    }
  }

  return () => {
    alive = false;
    cleanups.forEach((fn) => {
      try {
        fn();
      } catch (error) {
        /* ignore */
      }
    });
    if (chartCleanup) chartCleanup();
    engine?.destroy();
    engine = null;
    document.body.classList.remove("aim-running");
  };
}
