import { api } from "../core/api.js";
import { clear, fmtTime, h, icon, uid } from "../core/dom.js";
import { navigate } from "../core/nav.js";
import { on, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { VideoLab } from "../features/video.js";
import { analyzeFrames } from "../features/analyze.js";
import { setVisionModel, visionModels } from "../features/ollama.js";
import { gameOf } from "../features/knowledge.js";
import { createTrimmer } from "../ui/trimmer.js";
import { callout, card, emptyState, pageHead, tag } from "../ui/kit.js";
import { renderReport, refreshDerived } from "./filmReport.js";
import { renderStudio } from "./studio.js";

export const meta = {
  id: "film",
  title: "Film Room",
  sub: "Trim the moment. Read the frame. Fix the habit.",
  icon: "film",
  key: "4",
};

const QUALITY_OPTIONS = [
  { value: 0.62, label: "Fast · smaller images" },
  { value: 0.78, label: "Balanced (recommended)" },
  { value: 0.9, label: "Sharp · slower upload" },
];

const EDGE_OPTIONS = [640, 896, 1152];

export async function mount(root, options = {}) {
  let lab = null;
  let trimmer = null;
  let frames = [];
  let busy = null;
  let phase = "idle";
  let reportView = null;
  let studioView = null;
  let showSavedReport = false;
  let stripToken = 0;
  let visionChoice = state.settings?.visionModel || "";

  // ------------------------------------------------------------------ head
  const headActions = h("div", { class: "view-actions" });
  const page = h("div");
  root.append(page);

  const head = pageHead({
    title: "Film Room",
    sub: "Drop a clip, trim the fight, extract frames, and let a local vision model read the moment with you.",
    iconName: "film",
    actions: [headActions],
  });

  const fileInput = h("input", {
    type: "file",
    accept: "video/mp4,video/webm,video/quicktime,video/ogg,video/*",
    class: "hidden",
    onchange: (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) handleFile(file);
    },
  });

  const openButton = h(
    "button",
    { class: "btn", type: "button", onclick: () => fileInput.click() },
    icon("upload", 15),
    "Open clip",
  );
  const resetButton = h(
    "button",
    { class: "btn ghost", type: "button", onclick: () => resetAll() },
    icon("refresh", 14),
    "Reset",
  );

  function renderHeadActions() {
    clear(headActions);
    if (showSavedReport) {
      headActions.append(
        h(
          "button",
          {
            class: "btn ghost",
            type: "button",
            onclick: () => {
              showSavedReport = false;
              history.replaceState(null, "", "#/film");
              navigate("film");
            },
          },
          icon("arrowLeft", 14),
          "Back to footage",
        ),
      );
    }
    headActions.append(openButton, resetButton);
  }

  // --------------------------------------------------------------- dropzone
  const dropStatus = h("div", { class: "hint", style: "min-height:16px" });
  const dropzone = h(
    "div",
    {
      class: "dropzone",
      role: "button",
      tabindex: "0",
      onclick: () => fileInput.click(),
      onkeydown: (event) => {
        if (event.key === "Enter" || event.code === "Space") {
          event.preventDefault();
          fileInput.click();
        }
      },
      ondragover: (event) => {
        event.preventDefault();
        dropzone.classList.add("is-over");
      },
      ondragleave: () => dropzone.classList.remove("is-over"),
      ondrop: (event) => {
        event.preventDefault();
        dropzone.classList.remove("is-over");
        const file = event.dataTransfer?.files?.[0];
        if (file) handleFile(file);
      },
    },
    h("div", { class: "dropzone-art" }, icon("upload", 26)),
    h("h3", null, "Drop a gameplay clip here"),
    h(
      "p",
      null,
      "MP4 (H.264) and WebM work in every browser. MOV and OGV usually work too. The video never uploads — frames are read in this tab, sent only to your configured Ollama server, and saved in your local data folder.",
    ),
    h(
      "div",
      { class: "chips", style: "justify-content:center" },
      tag("no ffmpeg required"),
      tag("timeline trimmer"),
      tag("scene-change detection"),
      tag("frame-by-frame AI"),
    ),
    dropStatus,
    h(
      "button",
      { class: "btn primary", type: "button", style: "margin-top:4px", onclick: (event) => { event.stopPropagation(); fileInput.click(); } },
      icon("film", 15),
      "Choose a video",
    ),
  );

  const errorRoot = h("div");
  const landingVisionNote = h("div");

  const dropCard = card({
    title: "Load footage",
    sub: "Your clip stays in this tab",
    iconName: "upload",
    body: h("div", { class: "stack" }, errorRoot, landingVisionNote, dropzone),
  });

  // -------------------------------------------------------------- workspace
  const video = h("video", {
    playsinline: true,
    muted: true,
    preload: "metadata",
    "aria-label": "Uploaded gameplay clip",
  });

  const timeNow = h("span", null, "0:00.0");
  const timeTotal = h("span", { class: "dim" }, " / 0:00.0");
  const playIconHost = h("span", null, icon("play", 16));
  const playButton = h(
    "button",
    { class: "btn-icon", type: "button", "aria-label": "Play or pause", onclick: () => togglePlay() },
    playIconHost,
  );
  const speedSelect = h(
    "select",
    {
      class: "select",
      style: "width:auto;height:26px;min-height:26px;padding:0 26px 0 8px;font-size:11px",
      "aria-label": "Playback speed",
      onchange: (event) => {
        video.playbackRate = Number(event.target.value);
      },
    },
    ...[0.25, 0.5, 1, 1.5, 2].map((speed) =>
      h("option", { value: String(speed), selected: speed === 1 }, `${speed}×`),
    ),
  );
  const loopButton = h(
    "button",
    {
      class: "btn sm quiet is-on",
      type: "button",
      title: "Loop the trimmed window",
      onclick: () => {
        loopButton.classList.toggle("is-on");
        if (!loopButton.classList.contains("is-on")) video.pause();
      },
    },
    icon("repeat", 12),
    "Loop",
  );
  const fullscreenButton = h(
    "button",
    {
      class: "btn-icon",
      type: "button",
      title: "Fullscreen",
      "aria-label": "Fullscreen",
      onclick: () => {
        if (document.fullscreenElement) document.exitFullscreen?.();
        else playerShell.requestFullscreen?.().catch(() => {});
      },
    },
    icon("maximize", 15),
  );

  const playerShell = h(
    "div",
    { class: "player-shell" },
    video,
  );

  const playerCard = card({
    title: "Footage",
    sub: "Playback follows the trim window",
    iconName: "film",
    body: h(
      "div",
      null,
      playerShell,
      h(
        "div",
        { class: "player-bar" },
        playButton,
        h("span", { class: "player-time" }, timeNow, timeTotal),
        h("div", { class: "spacer" }),
        speedSelect,
        loopButton,
        fullscreenButton,
      ),
    ),
  });

  // Pipeline controls
  const visionSelect = h("select", {
    class: "select",
    "aria-label": "Vision model",
    onchange: async (event) => {
      visionChoice = event.target.value;
      updateAnalyzeState();
      try {
        await setVisionModel(visionChoice);
      } catch (error) {
        toast(error.message, { kind: "bad" });
      }
    },
  });
  const noVisionNote = h("div");

  const countValue = h("span", { class: "mono" }, "8");
  const countRange = h("input", {
    class: "range",
    type: "range",
    min: "4",
    max: "16",
    value: "8",
    "aria-label": "Number of frames",
    oninput: (event) => {
      const value = Number(event.target.value);
      countValue.textContent = String(value);
      paintRangeFill(event.target);
    },
  });
  paintRangeFill(countRange);

  const strategyRow = h(
    "div",
    { class: "seg full", role: "group", "aria-label": "Frame selection strategy" },
    ...[
      { id: "spread", label: "Spread" },
      { id: "scene", label: "Scene change" },
      { id: "manual", label: "Markers" },
    ].map((option) =>
      h(
        "button",
        {
          class: option.id === "spread" ? "is-on" : "",
          type: "button",
          dataset: { strategy: option.id },
          onclick: (event) => {
            strategy = option.id;
            for (const button of strategyRow.children) button.classList.toggle("is-on", button === event.currentTarget);
            updateStrategyNote();
          },
        },
        option.label,
      ),
    ),
  );

  let strategy = "spread";
  const strategyNote = h("div", { class: "hint" }, "Even coverage across the trim window.");

  function updateStrategyNote() {
    if (strategy === "scene") {
      strategyNote.textContent = "Scans the clip for the biggest visual changes — usually fights, peeks and rotations.";
    } else if (strategy === "manual") {
      strategyNote.textContent = "Uses your timeline markers. Add markers with the button below or the F key.";
    } else {
      strategyNote.textContent = "Even coverage across the trim window.";
    }
  }

  const preferredQuality = Number(state.settings?.frameQuality ?? QUALITY_OPTIONS[1].value);
  const closestQuality = QUALITY_OPTIONS.reduce((best, option) =>
    Math.abs(option.value - preferredQuality) < Math.abs(best.value - preferredQuality) ? option : best,
  );
  const qualitySelect = h(
    "select",
    { class: "select", "aria-label": "Frame quality" },
    ...QUALITY_OPTIONS.map((option) =>
      h("option", { value: String(option.value), selected: option.value === closestQuality.value }, option.label),
    ),
  );
  const edgeSelect = h(
    "select",
    { class: "select", "aria-label": "Frame resolution" },
    ...EDGE_OPTIONS.map((value) =>
      h("option", { value: String(value), selected: value === (state.settings?.frameMaxEdge || 896) }, `${value} px`),
    ),
  );

  const extractButton = h(
    "button",
    { class: "btn", type: "button", onclick: () => extractFrames() },
    icon("image", 15),
    "Extract frames",
  );
  const markerButton = h(
    "button",
    { class: "btn quiet", type: "button", onclick: () => addMarker() },
    icon("plus", 14),
    "Add marker at playhead",
  );
  const analyzeLabel = h("span", null, "Run AI breakdown");
  const analyzeButton = h(
    "button",
    { class: "btn primary block", type: "button", onclick: () => runAnalysis() },
    icon("sparkles", 15),
    analyzeLabel,
  );
  const cancelButton = h(
    "button",
    { class: "btn danger block hidden", type: "button", onclick: () => abortBusy() },
    icon("x", 15),
    "Cancel",
  );

  const pipelineCard = card({
    title: "Analysis pipeline",
    sub: "Vision model required for AI reading",
    iconName: "cpu",
    body: h(
      "div",
      { class: "stack", style: "gap:12px" },
      h(
        "div",
        { class: "field" },
        h("label", null, "Vision model"),
        visionSelect,
        noVisionNote,
      ),
      h(
        "div",
        { class: "field" },
        h(
          "div",
          { class: "row", style: "justify-content:space-between" },
          h("label", null, "Frames"),
          countValue,
        ),
        countRange,
      ),
      h("div", { class: "field" }, h("label", null, "Selection"), strategyRow, strategyNote),
      h(
        "div",
        { class: "form-grid" },
        h("div", { class: "field" }, h("label", null, "Quality"), qualitySelect),
        h("div", { class: "field" }, h("label", null, "Max edge"), edgeSelect),
      ),
      h(
        "div",
        { class: "row", style: "gap:6px;flex-wrap:wrap" },
        extractButton,
        markerButton,
      ),
      h("hr", { class: "divider" }),
      analyzeButton,
      cancelButton,
      h(
        "div",
        { class: "hint" },
        "Each frame is read separately, then synthesised into one scorecard. Local models can take 30–120 seconds per frame.",
      ),
    ),
  });

  // Trimmer
  const trimmerMount = h("div");
  const filmstripStatus = h("span", { class: "hint" }, "Filmstrip builds after loading.");
  const trimmerCard = card({
    title: "Timeline",
    sub: "Drag the handles to isolate the fight",
    iconName: "scissors",
    actions: [filmstripStatus],
    body: h(
      "div",
      null,
      trimmerMount,
      h(
        "div",
        { class: "hint", style: "margin-top:4px" },
        "Click the strip to scrub. Drag the window to move it. Press I and O while the timeline is focused to set in and out.",
      ),
    ),
  });

  // Frames
  const framesGrid = h("div", { class: "frame-grid" });
  const framesCount = h("span", { class: "hint" }, "0 frames");
  const clearFramesButton = h(
    "button",
    {
      class: "btn sm ghost",
      type: "button",
      onclick: () => {
        frames = [];
        renderFrames();
      },
    },
    icon("trash", 12),
    "Clear",
  );
  const framesCard = card({
    title: "Extracted frames",
    sub: "These are the images the model will read",
    iconName: "image",
    actions: [clearFramesButton],
    body: framesGrid,
    foot: [framesCount, h("div", { class: "spacer" }), h("span", { class: "hint" }, "Click a frame to review it with the coach")],
  });

  // Progress
  const progressTitle = h("div", { class: "card-title" }, "Working…");
  const progressLabel = h("div", { class: "hint" }, "");
  const progressFill = h("div", { class: "progress-bar", style: "width:0%" });
  const progressSteps = h("div", { class: "pipeline-steps" });
  const progressCard = card({
    title: "Progress",
    iconName: "gauge",
    className: "accent hidden",
    body: h(
      "div",
      { class: "stack" },
      progressTitle,
      h("div", { class: "progress-track", style: "margin:2px 0 8px" }, progressFill),
      progressLabel,
      progressSteps,
    ),
  });

  const reportRoot = h("div");

  const workspace = h(
    "div",
    { class: "hidden stack" },
    h("div", { class: "film-top" }, playerCard, pipelineCard),
    trimmerCard,
    progressCard,
    framesCard,
  );

  page.append(head, fileInput, dropCard, workspace, reportRoot);

  // ------------------------------------------------------------------ state
  function paintRangeFill(input) {
    const min = Number(input.min);
    const max = Number(input.max);
    const value = Number(input.value);
    const percent = ((value - min) / (max - min)) * 100;
    input.style.setProperty("--fill", `${percent}%`);
  }

  function currentSettings() {
    return {
      count: Number(countRange.value),
      strategy,
      quality: Number(qualitySelect.value),
      maxEdge: Number(edgeSelect.value),
      markers: lab?.markers || [],
    };
  }

  function renderLandingVisionNote() {
    clear(landingVisionNote);
    if (visionModels().length) return;
    if (state.modelsLoading && !state.models.length) return;
    landingVisionNote.append(
      callout({
        kind: "warn",
        iconName: "eye",
        title: "Vision mode is locked",
        text: "No vision model is installed. You can still load a clip, trim it and extract frames; install a vision model to run the AI frame read. Text coaching works without one.",
        actions: [
          h(
            "button",
            { class: "btn sm", type: "button", onclick: () => navigate("settings") },
            "Open model settings",
          ),
        ],
      }),
    );
  }

  function updateVisionSelect() {
    const previous = visionChoice;
    clear(visionSelect);
    const models = visionModels();
    if (!models.length) {
      visionSelect.append(h("option", { value: "" }, "No vision model installed"));
      visionSelect.disabled = true;
      noVisionNote.textContent = "";
      noVisionNote.append(
        callout({
          kind: "warn",
          iconName: "eye",
          title: "Vision mode is locked",
          text: "Install a vision model with `ollama pull gemma3:4b` (small) or `llama3.2-vision:11b` (strong). Text coaching already works without one.",
          actions: [
            h(
              "button",
              { class: "btn sm", type: "button", onclick: () => navigate("settings") },
              "Open model settings",
            ),
          ],
        }),
      );
    } else {
      visionSelect.disabled = false;
      for (const model of models) {
        visionSelect.append(
          h("option", { value: model.name, selected: model.name === (previous || state.settings?.visionModel) }, model.name),
        );
      }
      visionChoice = visionSelect.value;
      noVisionNote.textContent = "";
      noVisionNote.append(
        h("div", { class: "hint" }, "Vision models read pixels, not the game engine. Screenshot clarity matters more than model size."),
      );
    }
    updateAnalyzeState();
  }

  function updateAnalyzeState() {
    const ready = Boolean(frames.length) && visionModels().length > 0 && !busy;
    analyzeButton.disabled = !ready;
    analyzeLabel.textContent = frames.length ? `Run AI breakdown · ${frames.length} frames` : "Run AI breakdown";
    extractButton.disabled = Boolean(busy) || !lab?.loaded;
    markerButton.disabled = Boolean(busy) || !lab?.loaded;
    cancelButton.classList.toggle("hidden", !busy);
    clearFramesButton.disabled = Boolean(busy) || !frames.length;
  }

  function setPhase(next) {
    phase = next;
    updateAnalyzeState();
  }

  function abortBusy() {
    if (busy) {
      busy.abort();
      busy = null;
      toast("Stopped.", { kind: "info" });
    }
    setPhase("idle");
    hideProgress();
  }

  function showProgress(title, steps = []) {
    progressCard.classList.remove("hidden");
    progressTitle.textContent = title;
    progressFill.style.width = "2%";
    progressSteps.textContent = "";
    for (const step of steps) {
      progressSteps.append(
        h(
          "div",
          { class: `pipeline-step ${step.state || ""}`.trim(), dataset: { step: step.id } },
          h("span", { class: "ps-dot" }, step.state === "is-done" ? icon("check", 10) : step.index || ""),
          h("span", null, step.label),
        ),
      );
    }
  }

  function updateProgress(label, percent) {
    if (label) progressLabel.textContent = label;
    if (Number.isFinite(percent)) progressFill.style.width = `${Math.max(2, Math.min(100, percent))}%`;
  }

  function setStep(stepId, state, label = "") {
    const node = progressSteps.querySelector(`[data-step="${stepId}"]`);
    if (!node) return;
    node.className = `pipeline-step ${state}`.trim();
    if (label) node.querySelector("span:last-child").textContent = label;
    if (state === "is-done") {
      node.querySelector(".ps-dot").textContent = "";
      node.querySelector(".ps-dot").append(icon("check", 10));
    }
  }

  function hideProgress() {
    progressCard.classList.add("hidden");
    progressLabel.textContent = "";
    progressFill.style.width = "0%";
  }

  function showError(message, detail = "") {
    errorRoot.textContent = "";
    errorRoot.append(
      callout({
        kind: "bad",
        iconName: "alert",
        title: "That clip could not be opened",
        text: message,
        actions: detail
          ? [
              h(
                "button",
                {
                  class: "btn sm",
                  type: "button",
                  onclick: () => {
                    const more = document.getElementById("film-error-detail");
                    if (more) more.classList.toggle("hidden");
                  },
                },
                "Details",
              ),
            ]
          : [],
      }),
    );
    if (detail) {
      errorRoot.append(
        h(
          "div",
          { class: "hint hidden", id: "film-error-detail", style: "margin-top:6px;padding:8px 10px;border-left:2px solid var(--bad)" },
          detail,
        ),
      );
    }
  }

  function clearError() {
    errorRoot.textContent = "";
  }

  function showDropzone() {
    clearError();
    dropCard.classList.remove("hidden");
    workspace.classList.add("hidden");
  }

  function showWorkspace() {
    dropCard.classList.add("hidden");
    workspace.classList.remove("hidden");
  }

  function updateTimeLabels() {
    timeNow.textContent = fmtTime(video.currentTime || 0, 1);
    timeTotal.textContent = ` / ${fmtTime(lab?.duration || 0, 1)}`;
  }

  async function togglePlay() {
    if (!lab?.loaded) return;
    if (video.paused) {
      if (video.currentTime < lab.range.start - 0.05 || video.currentTime > lab.range.end + 0.05) {
        await lab.seek(lab.range.start);
      }
      await lab.play();
    } else {
      video.pause();
    }
  }

  function syncPlayIcon() {
    playIconHost.textContent = "";
    playIconHost.append(icon(video.paused ? "play" : "pause", 16));
  }
  video.addEventListener("play", syncPlayIcon);
  video.addEventListener("pause", syncPlayIcon);

  video.addEventListener("timeupdate", () => {
    updateTimeLabels();
    if (
      loopButton.classList.contains("is-on") &&
      !video.paused &&
      lab?.range &&
      video.currentTime >= lab.range.end - 0.04
    ) {
      video.currentTime = lab.range.start;
      lab.play();
    }
    trimmer?.refresh();
  });
  video.addEventListener("loadedmetadata", updateTimeLabels);
  video.addEventListener("ended", () => {
    if (loopButton.classList.contains("is-on")) {
      video.currentTime = lab?.range.start || 0;
      lab?.play();
    }
  });

  // ------------------------------------------------------------------- load
  async function handleFile(file) {
    clearError();
    if (!file) return;
    const looksVideo = /^video\//.test(file.type) || /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(file.name);
    if (!looksVideo) {
      showError(
        `${file.name} does not look like a video. Frame extraction needs a video file — screenshots can be added by asking the coach in a text session.`,
      );
      return;
    }
    if (busy) abortBusy();
    showWorkspace();
    dropStatus.textContent = "Loading clip…";
    setPhase("load");
    try {
      if (!lab) lab = new VideoLab(video, { onStatus });
      const info = await lab.loadFile(file);
      trimmer?.refresh();
      frames = [];
      renderFrames();
      updateTimeLabels();
      showWorkspace();
      video.currentTime = 0;
      if (!trimmer) {
        trimmer = createTrimmer({
          lab,
          onChange: () => {
            updateTimeLabels();
          },
          onSeek: () => updateTimeLabels(),
        });
        trimmerMount.append(trimmer.el);
      }
      trimmer.refresh();
      trimmerMount.querySelector(".trim")?.focus({ preventScroll: true });
      await buildFilmstrip();
      // The filmstrip pass parks the decoder on the last sampled frame, so
      // return the playhead to the start of the trim window afterwards.
      try {
        await lab.seek(trimmer?.range?.start || 0);
      } catch (error) {
        /* keep the current frame if the seek is interrupted */
      }
      updateTimeLabels();
      trimmer?.refresh();
      toast(`${info.filename} loaded · ${fmtTime(info.duration, 0)}`, { kind: "good" });
      updateAnalyzeState();
    } catch (error) {
      showDropzone();
      showError(error.message || "The clip could not be opened.", error.detail || "");
      toast("Could not load that video.", { kind: "bad" });
    } finally {
      dropStatus.textContent = "";
      setPhase("idle");
    }
  }

  function onStatus(status) {
    if (status?.message) filmstripStatus.textContent = status.message;
  }

  async function buildFilmstrip() {
    if (!lab?.loaded || !trimmer) return;
    const token = ++stripToken;
    filmstripStatus.textContent = "Building filmstrip…";
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    try {
      await lab.buildFilmstrip(trimmer.canvas, 18, (progress) => {
        if (token !== stripToken) return;
        filmstripStatus.textContent = `Filmstrip ${Math.round(progress * 100)}%`;
      });
      if (token !== stripToken) return;
      filmstripStatus.textContent = "Filmstrip ready";
      trimmer.refresh();
    } catch (error) {
      if (token === stripToken) filmstripStatus.textContent = "Filmstrip unavailable";
    }
  }

  // -------------------------------------------------------------- extraction
  async function extractFrames() {
    if (!lab?.loaded || busy) return;
    const settings = currentSettings();
    if (settings.strategy === "manual" && !lab.markers.length) {
      toast("Add at least one marker, or switch to Spread / Scene change.", { kind: "warn" });
      return;
    }
    busy = new AbortController();
    setPhase("extract");
    showProgress("Extracting frames", [
      { id: "extract", label: "Read frames from the trimmed window", state: "is-active", index: "1" },
      { id: "save", label: "Review and keep the sharpest frames", state: "", index: "2" },
    ]);
    try {
      const result = await lab.extractFrames({
        count: settings.count,
        strategy: settings.strategy,
        maxEdge: settings.maxEdge,
        quality: settings.quality,
        markers: settings.markers,
        signal: busy.signal,
        onProgress: (progress) => {
          if (progress.phase === "scan") {
            updateProgress(progress.message || "Scanning for scene changes…", (progress.index / progress.total) * 60);
          } else if (progress.phase === "capture") {
            updateProgress(progress.message || "Capturing…", 60 + (progress.index / progress.total) * 38);
          }
        },
      });
      frames = result.map((frame) => ({ ...frame, id: uid("frame"), selected: true }));
      setStep("extract", "is-done", `Frames extracted (${frames.length})`);
      setStep("save", "is-done", "Ready for the model");
      updateProgress("Frames ready.", 100);
      renderFrames();
      toast(`${frames.length} frames extracted.`, { kind: "good" });
      setTimeout(() => {
        if (!busy) hideProgress();
      }, 900);
    } catch (error) {
      if (error.name === "AbortError") {
        hideProgress();
      } else {
        hideProgress();
        toast(error.message || "Frame extraction failed.", { kind: "bad" });
      }
    } finally {
      busy = null;
      setPhase("idle");
    }
  }

  function renderFrames() {
    clear(framesGrid);
    if (!frames.length) {
      framesGrid.append(
        emptyState({
          iconName: "image",
          title: "No frames yet",
          text: "Trim the clip, then press Extract frames. Spread gives even coverage; Scene change hunts for the fights.",
          compact: true,
        }),
      );
    } else {
      frames.forEach((frame, index) => {
        framesGrid.append(
          h(
            "div",
            { class: "frame-card" },
            h("img", { src: frame.dataUrl, alt: `Extracted frame ${index + 1} at ${fmtTime(frame.time, 1)}` }),
            h(
              "button",
              {
                class: "frame-x",
                type: "button",
                title: "Remove frame",
                "aria-label": "Remove frame",
                onclick: () => {
                  frames.splice(index, 1);
                  renderFrames();
                },
              },
              icon("x", 12),
            ),
            h(
              "div",
              { class: "frame-body" },
              h(
                "div",
                { class: "frame-meta" },
                icon("clock", 10),
                fmtTime(frame.time, 1),
                h("span", { style: "margin-left:auto" }, `${frame.width}×${frame.height}`),
              ),
            ),
          ),
        );
      });
    }
    framesCount.textContent = `${frames.length} frame${frames.length === 1 ? "" : "s"}`;
    updateAnalyzeState();
  }

  function addMarker() {
    if (!lab?.loaded) return;
    lab.addMarker(video.currentTime);
    trimmer?.refresh();
    toast(`Marker at ${fmtTime(video.currentTime, 1)} — switch Selection to Markers to use it.`, {
      kind: "info",
      timeout: 3200,
    });
  }

  // ------------------------------------------------------------------- AI
  async function runAnalysis() {
    if (!lab?.loaded || !frames.length || busy) return;
    const model = visionSelect.value || state.settings?.visionModel;
    if (!model) {
      toast("Install and select a vision model first.", { kind: "warn" });
      navigate("settings");
      return;
    }
    const job = new AbortController();
    busy = job;
    setPhase("analyze");
    showProgress("Reading your frames", [
      { id: "frames", label: "Analyse each frame", state: "is-active", index: "1" },
      { id: "synthesise", label: "Synthesise the scorecard", state: "", index: "2" },
      { id: "save", label: "Save the report and frames", state: "", index: "3" },
    ]);
    updateProgress("Waiting for the first token — local models can take a while to load.", 3);

    let completed = 0;
    const total = frames.length;
    try {
      const result = await analyzeFrames({
        frames,
        gameId: state.game,
        personaId: state.persona,
        model,
        metaNotes: state.metaNotes[state.game] || "",
        numCtx: Math.max(4096, state.settings?.numCtx || 4096),
        signal: job.signal,
        onProgress: (progress) => {
          if (progress.type === "frame:start") {
            updateProgress(
              `Frame ${progress.index + 1} of ${progress.total} · reading the image (${Math.round(
                3 + (progress.index / progress.total) * 70,
              )}%)`,
              3 + (progress.index / progress.total) * 70,
            );
          } else if (progress.type === "frame:token") {
            updateProgress(
              `Frame ${progress.index + 1} of ${progress.total} · streaming observations…`,
              3 + ((progress.index + 0.4) / progress.total) * 70,
            );
          } else if (progress.type === "frame:done") {
            completed += 1;
            updateProgress(
              `Frame ${completed} of ${progress.total} analysed`,
              3 + (completed / progress.total) * 70,
            );
          } else if (progress.type === "frame:error") {
            completed += 1;
            toast(`Frame ${progress.index + 1} failed: ${progress.error}`, { kind: "warn", timeout: 5200 });
          } else if (progress.type === "synthesis:start") {
            setStep("frames", "is-done", `${completed} frames analysed`);
            setStep("synthesise", "is-active");
            updateProgress("Frames read. Synthesising the report…", 76);
          } else if (progress.type === "synthesis:fallback") {
            toast("Synthesis failed; assembling a report from the frame notes instead.", { kind: "warn" });
          }
        },
      });

      if (job.signal.aborted) return;
      setStep("synthesise", "is-done", "Report synthesised");
      setStep("save", "is-active");

      updateProgress("Saving frames to this machine…", 80);
      const savedFrames = [];
      for (let index = 0; index < result.frames.length; index += 1) {
        if (job.signal.aborted) return;
        const frame = result.frames[index];
        updateProgress(`Saving frame ${index + 1} of ${result.frames.length}…`, 80 + (index / result.frames.length) * 16);
        try {
          const asset = await api.saveAsset(frame.dataUrl);
          savedFrames.push({
            url: asset.url,
            time: frame.time,
            width: frame.width,
            height: frame.height,
            analysis: frame.analysis || {},
            error: frame.error || "",
          });
        } catch (error) {
          toast(`Frame ${index + 1} could not be saved: ${error.message}`, { kind: "warn" });
        }
      }
      if (!savedFrames.length) throw new Error("None of the frames could be saved. Check that the data folder is writable.");

      if (job.signal.aborted) return;
      const title = defaultTitle();
      updateProgress("Writing the report…", 98);
      const payload = await api.createAnalysis({
        title,
        game: state.game,
        model,
        persona: state.persona,
        source: lab.filename,
        duration: Math.max(0, lab.range.end - lab.range.start),
        frameCount: savedFrames.length,
        score: result.score,
        report: result.report,
        frames: savedFrames,
        checklist: result.report.checklist || [],
      });
      setStep("save", "is-done", "Saved");
      updateProgress("Saved.", 100);
      await refreshDerived();
      history.replaceState(null, "", `#/film/${payload.analysis.id}`);
      showReport(payload.analysis, { fromParam: false });
      toast("Breakdown saved to your library.", { kind: "good" });
      setTimeout(() => {
        if (!busy) hideProgress();
      }, 700);
    } catch (error) {
      hideProgress();
      if (error.name === "AbortError") {
        toast("Analysis cancelled. Nothing was saved.", { kind: "info" });
      } else {
        showError(error.message || "The analysis failed.", "Try fewer frames, a smaller model, or a shorter trim window.");
        toast("AI breakdown failed. See the error above the dropzone.", { kind: "bad", timeout: 6000 });
        dropCard.classList.remove("hidden");
      }
    } finally {
      busy = null;
      setPhase("idle");
    }
  }

  function defaultTitle() {
    const game = gameOf(state.game).short;
    const date = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const clip = (lab?.filename || "clip").replace(/\.[a-z0-9]+$/i, "").slice(0, 40);
    return `${game} · ${clip || "clip"} · ${date}`;
  }

  function openStudio(analysis) {
    reportView?.destroy?.();
    reportView = null;
    studioView?.destroy();
    studioView = null;
    reportRoot.textContent = "";
    head.classList.add("hidden");
    dropCard.classList.add("hidden");
    workspace.classList.add("hidden");
    hideProgress();
    const media = lab?.loaded
      ? {
          src: video.currentSrc || video.src,
          start: lab.range.start,
          end: lab.range.end,
          duration: lab.duration,
          filename: lab.filename,
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
        }
      : null;
    studioView = renderStudio(analysis, {
      source: media,
      onBack: () => {
        if (!studioView) return;
        studioView.destroy();
        studioView = null;
        reportRoot.textContent = "";
        showReport(analysis, { fromParam: showSavedReport });
        reportRoot.scrollIntoView({ block: "start" });
      },
    });
    reportRoot.append(studioView.el);
    studioView.el.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  function showReport(analysis, { fromParam }) {
    studioView?.destroy();
    studioView = null;
    head.classList.remove("hidden");
    reportView?.destroy?.();
    reportRoot.textContent = "";
    showSavedReport = Boolean(fromParam);
    renderHeadActions();
    reportView = renderReport(analysis, {
      onDeleted: () => {
        reportRoot.textContent = "";
        showSavedReport = false;
        if (fromParam) navigate("film");
        else {
          renderHeadActions();
          showWorkspace();
        }
      },
      onUpdate: () => {},
      onPresent: () => openStudio(analysis),
    });
    reportRoot.append(reportView.el);
    if (fromParam) {
      dropCard.classList.add("hidden");
      workspace.classList.add("hidden");
      reportRoot.scrollIntoView({ block: "start" });
    } else {
      showWorkspace();
      requestAnimationFrame(() => reportRoot.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
    progressCard.scrollIntoView({ block: "nearest" });
  }

  function resetAll() {
    if (busy) abortBusy();
    stripToken += 1;
    lab?.destroy();
    lab = null;
    if (trimmer) trimmer.destroy();
    trimmer = null;
    trimmerMount.textContent = "";
    frames = [];
    renderFrames();
    studioView?.destroy();
    studioView = null;
    reportView?.destroy?.();
    reportView = null;
    reportRoot.textContent = "";
    showSavedReport = false;
    head.classList.remove("hidden");
    renderHeadActions();
    history.replaceState(null, "", "#/film");
    hideProgress();
    syncPlayIcon();
    updateTimeLabels();
    showDropzone();
    filmstripStatus.textContent = "Filmstrip builds after loading.";
    updateAnalyzeState();
    toast("Film Room reset.", { kind: "info", timeout: 2200 });
  }

  // Keyboard workflow: space, F, A, I/O (trimmer handles I/O when focused).
  function onKeyDown(event) {
    if (document.querySelector(".modal-backdrop, .timer-backdrop, .lightbox")) return;
    const target = event.target;
    const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
    if (typing) return;
    if (event.code === "Space" && !reportRoot.firstChild && !reportRoot.contains(target)) {
      event.preventDefault();
      togglePlay();
    } else if (event.key.toLowerCase() === "f" && lab?.loaded) {
      event.preventDefault();
      addMarker();
    } else if (event.key.toLowerCase() === "a" && frames.length && !busy) {
      event.preventDefault();
      runAnalysis();
    }
  }
  document.addEventListener("keydown", onKeyDown);

  // ---------------------------------------------------------------- startup
  renderHeadActions();
  renderFrames();
  renderLandingVisionNote();
  updateVisionSelect();
  updateTimeLabels();
  renderFrames();
  updateAnalyzeState();

  const unsubscribeModels = on("models", () => {
    renderLandingVisionNote();
    updateVisionSelect();
  });

  try {
    const payload = await api.analyses({ limit: 40 });
    state.analyses = payload.analyses || [];
  } catch (error) {
    /* comparison data is optional */
  }

  if (options.param) {
    try {
      const payload = await api.analysis(options.param);
      if (payload.analysis) {
        showReport(payload.analysis, { fromParam: true });
      } else {
        toast("That breakdown no longer exists.", { kind: "warn" });
        showDropzone();
      }
    } catch (error) {
      toast(error.message, { kind: "bad" });
      showDropzone();
    }
  }

  return () => {
    document.removeEventListener("keydown", onKeyDown);
    unsubscribeModels();
    if (busy) busy.abort();
    stripToken += 1;
    if (trimmer) trimmer.destroy();
    studioView?.destroy();
    reportView?.destroy?.();
    if (lab) lab.destroy();
  };
}
