import { copyText, h, icon } from "../core/dom.js";
import { confirmDialog } from "../core/modal.js";
import { toast } from "../core/toast.js";
import { buildPlan, planScript } from "../features/director.js";
import { Presenter } from "../features/presenter.js";
import {
  chooseFolder,
  downloadBlob,
  downloadText,
  filePickerSupported,
  folderPickingSupported,
  prepareDestination,
  readDestination,
  rememberDestination,
  rememberedFolder,
  sanitizeFilename,
  saveFilm,
} from "../features/presentationStore.js";
import { gameOf } from "../features/knowledge.js";

function clock(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(total / 60);
  const rest = Math.floor(total % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function formatBytes(bytes) {
  if (!bytes) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

function defaultFilename(plan) {
  const date = new Date().toISOString().slice(0, 10);
  return `${sanitizeFilename(plan?.title || "frame-advantage-film")}-${date}`;
}

export function renderStudio(analysis, { source = null, onBack } = {}) {
  const game = gameOf(analysis.game);
  const report = analysis.report || {};
  const root = h("div", { class: "studio" });
  let plan = null;
  let presenter = null;
  let presenterToken = 0;
  let planAbort = null;
  let planTimer = null;
  let renderAbort = null;
  let rendering = false;
  let ready = false;
  let isPlaying = false;
  let voiceInfo = { mode: "none", label: "Checking local voice…", hint: "" };
  let activeScene = 0;
  let activeElapsed = 0;
  let destination = readDestination();
  let filenameTouched = false;
  let lastRenderUrl = "";
  let lastRenderBlob = null;
  let lastRenderName = "";
  let destroyed = false;
  const baseWarning = source
    ? ""
    : "No source video is loaded in this tab. This cut uses the saved frames as a visual essay. Open the clip again to cut real footage.";

  // ------------------------------------------------------------- headline
  const sourceLabel = source
    ? `${source.filename || "source clip"} · ${clock(source.start)}–${clock(source.end)}`
    : "Saved frames only";
  const sourceBadge = h("span", { class: "studio-badge" }, icon("film", 13), sourceLabel);
  const voiceBadge = h("span", { class: "studio-badge is-muted" }, icon("message", 13), "Checking local voice…");
  const lengthBadge = h("span", { class: "studio-badge" }, icon("clock", 13), "Building cut…");

  const backButton = h(
    "button",
    { class: "btn ghost", type: "button", onclick: () => close() },
    icon("arrowLeft", 15),
    "Breakdown",
  );
  const rewriteButton = h(
    "button",
    { class: "btn", type: "button", onclick: () => regenerate() },
    icon("wand", 15),
    "Rewrite with AI",
  );

  const hero = h(
    "div",
    { class: "studio-hero" },
    h(
      "div",
      { class: "studio-hero-copy" },
      h("div", { class: "eyebrow" }, h("span", { class: "dot" }), "DIRECTOR · LOCAL FILM"),
      h("h2", { class: "studio-title" }, "Your coach turns this read into a film."),
      h(
        "p",
        { class: "studio-sub", id: "studio-sub" },
        `The coach presents a chaptered breakdown of ${game.name} — AI writes the cut, the canvas cuts the clip, and every second stays on this machine.`,
      ),
      h("div", { class: "studio-badges" }, sourceBadge, voiceBadge, lengthBadge),
    ),
    h("div", { class: "studio-hero-actions" }, backButton, rewriteButton),
  );

  // ---------------------------------------------------------------- stage
  const canvas = h("canvas", {
    class: "studio-canvas",
    width: 1280,
    height: 720,
    "aria-label": "Film preview canvas",
  });
  const mediaHost = h("div", { class: "studio-media-host" });
  const loadingText = h("div", { class: "studio-loading-text" }, "Writing the cut…");
  const loadingHint = h("div", { class: "studio-loading-hint" }, "The local model is reading the report.");
  const loading = h(
    "div",
    { class: "studio-loading" },
    h("div", { class: "studio-spinner" }),
    loadingText,
    loadingHint,
  );
  const warning = h("div", { class: "studio-warning hidden" });
  const canvasWrap = h("div", { class: "studio-canvas-wrap" }, canvas, loading);

  const playIcon = h("span", { class: "studio-play-icon" }, icon("play", 16));
  const playLabel = h("span", null, "Play film");
  const playButton = h(
    "button",
    { class: "btn primary studio-play", type: "button", onclick: () => togglePlay() },
    playIcon,
    playLabel,
  );
  const restartButton = h(
    "button",
    { class: "btn quiet", type: "button", onclick: () => restart() },
    icon("refresh", 14),
    "Restart",
  );
  const timeLabel = h("span", { class: "studio-time mono" }, "0:00 / 0:00");
  const progressFill = h("div", { class: "studio-progress-fill" });
  const sceneLabel = h("span", { class: "studio-scene-label" }, "Opening");
  const controls = h(
    "div",
    { class: "studio-controls" },
    playButton,
    restartButton,
    h(
      "div",
      { class: "studio-progress" },
      h("div", { class: "studio-progress-track" }, progressFill),
      h("div", { class: "studio-progress-meta" }, sceneLabel, timeLabel),
    ),
  );

  const stageCard = h(
    "div",
    { class: "card studio-stage-card" },
    h(
      "div",
      { class: "studio-stage-head" },
      h("div", { class: "studio-stage-title" }, icon("film", 16), h("span", null, "The cut")),
      h("span", { class: "studio-live-pill" }, h("span", { class: "studio-live-dot" }), "PREVIEW"),
    ),
    canvasWrap,
    warning,
    controls,
    mediaHost,
  );

  // ----------------------------------------------------------- storyboard
  const beats = h("div", { class: "studio-beats" });
  const storyboard = h(
    "div",
    { class: "studio-storyboard" },
    h(
      "div",
      { class: "studio-section-head" },
      h("div", null, h("div", { class: "label" }, "Storyboard"), h("div", { class: "hint" }, "Click a beat to jump there.")),
      h("span", { class: "studio-beat-count mono" }, "—"),
    ),
    beats,
  );

  const left = h("div", { class: "studio-left stack" }, stageCard, storyboard);

  // -------------------------------------------------------------- release
  const titleInput = h("input", {
    class: "input",
    type: "text",
    maxlength: "100",
    placeholder: "Film title",
    oninput: () => {
      if (!plan) return;
      plan.title = titleInput.value.trim() || "VOD breakdown";
      if (!filenameTouched && plan) filenameInput.value = defaultFilename(plan);
      if (presenter) {
        presenter.plan = plan;
        presenter.drawAt(activeScene, activeElapsed);
      }
    },
  });
  const filenameInput = h("input", {
    class: "input",
    type: "text",
    maxlength: "120",
    placeholder: "frame-advantage-film",
    oninput: () => {
      filenameTouched = true;
    },
  });
  const extensionHint = h("span", { class: "studio-file-ext mono" }, ".webm");
  const filenameRow = h("div", { class: "studio-file-row" }, filenameInput, extensionHint);

  const narrToggle = h("input", {
    type: "checkbox",
    checked: true,
    onchange: () => applyNarration(),
  });
  const musicToggle = h("input", {
    type: "checkbox",
    checked: true,
    onchange: () => {
      if (presenter) presenter.options.music = musicToggle.checked;
    },
  });
  const gameToggle = h("input", {
    type: "checkbox",
    checked: true,
    onchange: () => {
      if (presenter) presenter.options.gameAudio = gameToggle.checked;
    },
  });
  const voiceHint = h("div", { class: "studio-voice-hint" });
  const voiceRow = h(
    "div",
    { class: "studio-voice" },
    h("div", { class: "studio-voice-icon" }, icon("message", 17)),
    h(
      "div",
      { class: "studio-voice-copy" },
      h("div", { class: "studio-voice-label" }, "Voiceover"),
      h("div", { class: "studio-voice-name" }, "Checking local voice…"),
      voiceHint,
    ),
  );

  const destinationSelect = h("select", { class: "select", onchange: () => changeDestination() });
  destinationSelect.append(
    ...(filePickerSupported()
      ? [h("option", { value: "ask" }, "Ask every render")]
      : []),
    ...(folderPickingSupported()
      ? [h("option", { value: "folder" }, "Saved folder")]
      : []),
    h("option", { value: "download" }, "Downloads folder"),
  );
  destinationSelect.value = ["ask", "folder", "download"].includes(destination) ? destination : "download";
  const folderButton = h(
    "button",
    { class: "btn sm quiet", type: "button", onclick: () => pickFolder() },
    icon("folderOpen", 14),
    "Choose folder",
  );
  const destinationLabel = h("div", { class: "studio-dest-note" }, "Where the finished file goes.");
  const destinationRow = h(
    "div",
    { class: "studio-destination" },
    h("div", { class: "studio-field" }, h("label", { class: "label" }, "Save to"), destinationSelect),
    folderButton,
  );

  const resolutionSelect = h(
    "select",
    { class: "select", onchange: () => changeResolution() },
    h("option", { value: "720" }, "1280 × 720 · fast"),
    h("option", { value: "1080" }, "1920 × 1080 · crisp"),
  );

  const renderLabel = h("span", null, "Render the film");
  const renderButton = h(
    "button",
    { class: "btn primary studio-render", type: "button", onclick: () => renderFilm() },
    icon("save", 16),
    renderLabel,
  );
  const renderProgress = h("div", { class: "studio-render-progress hidden" });
  const renderProgressFill = h("div", { class: "studio-render-progress-fill" });
  const renderStatus = h("div", { class: "studio-render-status" }, "HD video · local render · about the length of the cut");
  renderProgress.append(renderProgressFill);

  const scriptButton = h(
    "button",
    { class: "btn quiet", type: "button", onclick: () => saveScript() },
    icon("download", 14),
    "Script .txt",
  );
  const copyScriptButton = h(
    "button",
    { class: "btn quiet", type: "button", onclick: () => copyScript() },
    icon("copy", 14),
    "Copy",
  );

  const exportNote = h("div", { class: "studio-export-note" });
  const planNote = h("div", { class: "studio-plan-note hidden" });
  const lengthStatic = h("div", { class: "studio-static" }, "Building cut…");

  const releaseCard = h(
    "div",
    { class: "card studio-release" },
    h(
      "div",
      { class: "card-head" },
      h("div", null, h("div", { class: "card-title" }, "Release"), h("div", { class: "card-sub" }, "One click from read to film.")),
    ),
    h("div", { class: "studio-field" }, h("label", { class: "label" }, "Title"), titleInput),
    h("div", { class: "studio-field" }, h("label", { class: "label" }, "File name"), filenameRow),
    voiceRow,
    h(
      "div",
      { class: "studio-toggles" },
      h("label", { class: "studio-check" }, musicToggle, h("span", null, "Music bed")),
      h("label", { class: "studio-check" }, gameToggle, h("span", null, "Game audio")),
      h("label", { class: "studio-check" }, narrToggle, h("span", null, "Voiceover")),
    ),
    h(
      "div",
      { class: "studio-settings-grid" },
      h("div", { class: "studio-field" }, h("label", { class: "label" }, "Picture"), resolutionSelect),
      h("div", { class: "studio-field" }, h("label", { class: "label" }, "Length"), lengthStatic),
    ),
    h("div", { class: "studio-field" }, h("label", { class: "label" }, "Storage"), destinationRow, destinationLabel),
    exportNote,
    renderProgress,
    renderStatus,
    h("div", { class: "studio-release-actions" }, renderButton),
    h("div", { class: "studio-script-actions" }, scriptButton, copyScriptButton),
  );

  const lastRenderCard = h("div", { class: "card studio-last hidden" });

  const right = h(
    "div",
    { class: "studio-right stack" },
    releaseCard,
    planNote,
    lastRenderCard,
    h(
      "div",
      { class: "card studio-privacy" },
      h("div", { class: "studio-privacy-icon" }, icon("lock", 16)),
      h(
        "div",
        null,
        h("div", { class: "card-title" }, "Local by design"),
        h(
          "p",
          { class: "hint" },
          "Your clip is read in this tab. Frames go to your own Ollama server; narration is generated by a voice already installed on this computer. Nothing is uploaded.",
        ),
      ),
    ),
  );

  root.append(hero, h("div", { class: "studio-grid" }, left, right));

  // ------------------------------------------------------------- helpers
  function setLoading(visible, text, hint) {
    loading.classList.toggle("hidden", !visible);
    if (text) loadingText.textContent = text;
    if (hint !== undefined) loadingHint.textContent = hint;
    canvasWrap.setAttribute("aria-busy", visible ? "true" : "false");
  }

  function setWarning(text) {
    warning.textContent = text || "";
    warning.classList.toggle("hidden", !text);
  }

  function setBadge(mode) {
    voiceBadge.classList.remove("is-ready", "is-browser", "is-muted", "is-off");
    if (!narrToggle.checked) {
      voiceBadge.classList.add("is-muted");
      voiceBadge.lastChild.textContent = "Narration off";
      return;
    }
    if (mode === "system") {
      voiceBadge.classList.add("is-ready");
      voiceBadge.lastChild.textContent = "Local voice ready";
    } else if (mode === "browser") {
      voiceBadge.classList.add("is-browser");
      voiceBadge.lastChild.textContent = "Browser voice · export is captioned";
    } else {
      voiceBadge.classList.add("is-muted");
      voiceBadge.lastChild.textContent = "Checking local voice…";
    }
  }

  function updateVoice(info) {
    voiceInfo = { ...voiceInfo, ...info };
    const label = voiceInfo.label || "Local voice";
    voiceRow.querySelector(".studio-voice-name").textContent = narrToggle.checked
      ? label
      : "Captions only";
    voiceBadge.lastChild.textContent = narrToggle.checked
      ? voiceInfo.mode === "system"
        ? "Local voice ready"
        : voiceInfo.mode === "browser"
          ? "Browser voice · export is captioned"
          : "Checking local voice…"
      : "Narration off";
    setBadge(voiceInfo.mode);
    const hint =
      voiceInfo.hint ||
      (voiceInfo.mode === "system"
        ? "The coach speaks using the voice already on this computer — no install needed. Music, game audio and captions are mixed underneath for the render."
        : voiceInfo.mode === "browser"
          ? "Previews speak through your browser right now. To get that voice inside the exported video, install a free local voice once: eSpeak NG on Linux, or use the built-in voice on macOS/Windows. No account, no cloud."
          : "");
    voiceHint.textContent = hint;
    voiceHint.classList.toggle("hidden", !hint);
    updateExportNote();
  }

  function updateExportNote() {
    if (!narrToggle.checked) {
      exportNote.textContent = "Voiceover is off. The film will have music, game audio and burned-in captions.";
      exportNote.className = "studio-export-note is-warn";
      return;
    }
    if (voiceInfo.mode === "system") {
      exportNote.textContent = `Voiceover will be recorded with ${voiceInfo.label || "the local voice"}. Music, game audio and captions are mixed in.`;
      exportNote.className = "studio-export-note is-good";
    } else if (voiceInfo.mode === "browser") {
      exportNote.textContent =
        "This machine has no system voice, so the exported file will have music, game audio and captions — no spoken voice. Live preview still speaks with the browser. macOS and Windows include a voice; Linux can add eSpeak NG.";
      exportNote.className = "studio-export-note is-warn";
    } else {
      exportNote.textContent = "Checking which local voice is available…";
      exportNote.className = "studio-export-note";
    }
  }

  function updateDestinationNote(name) {
    destinationLabel.textContent = name
      ? `Writes straight to ${name}.`
      : destination === "ask"
        ? "The picker opens before recording starts."
        : destination === "folder"
          ? "Choose a folder once; later renders reuse it."
          : "Your browser sends the file to its Downloads folder.";
  }

  function updateDuration(total) {
    lengthBadge.lastChild.textContent = total ? `${clock(total)} cut` : "Building cut…";
    lengthStatic.textContent = total ? `${clock(total)} at 30 fps` : "Building cut…";
    timeLabel.textContent = `0:00 / ${clock(total)}`;
  }

  function updatePlayState(status) {
    if (status === "playing") {
      isPlaying = true;
      playIcon.replaceChildren(icon("pause", 15));
      playLabel.textContent = "Pause film";
      playButton.classList.add("is-playing");
    } else {
      isPlaying = false;
      playIcon.replaceChildren(icon("play", 15));
      playLabel.textContent = status === "ended" ? "Replay film" : "Play film";
      playButton.classList.remove("is-playing");
    }
  }

  function markBeat(sceneIndex) {
    const cards = [...beats.querySelectorAll(".studio-beat")];
    cards.forEach((card, index) => card.classList.toggle("is-active", index === sceneIndex - 1 && sceneIndex > 0));
    const scene = presenter?.scenes?.[sceneIndex];
    if (!scene) return;
    sceneLabel.textContent =
      scene.kind === "intro"
        ? "Opening"
        : scene.kind === "outro"
          ? "Takeaway"
          : `Beat ${scene.index + 1}`;
  }

  function buildBeats() {
    beats.textContent = "";
    const segments = plan?.segments || [];
    const count = beats.parentElement?.querySelector(".studio-beat-count");
    if (count) count.textContent = `${segments.length} beats`;
    segments.forEach((segment, index) => {
      const time = source && Number.isFinite(segment.start) ? `${clock(segment.start)}` : `Beat ${index + 1}`;
      const card = h(
        "button",
        {
          class: "studio-beat",
          type: "button",
          onclick: () => jumpTo(index + 1),
        },
        h(
          "div",
          { class: "studio-beat-thumb" },
          segment.frame ? h("img", { src: segment.frame, alt: "", loading: "lazy" }) : null,
          h("span", { class: "studio-beat-index mono" }, String(index + 1).padStart(2, "0")),
        ),
        h(
          "div",
          { class: "studio-beat-copy" },
          h("div", { class: "studio-beat-kicker mono" }, `${time}${segment.end && source ? ` – ${clock(segment.end)}` : ""}`),
          h("div", { class: "studio-beat-chapter mono" }, `CHAPTER ${String(index + 1).padStart(2, "0")} · ${segment.chapter || segment.title || `Beat ${index + 1}`}`),
          h("div", { class: "studio-beat-title" }, segment.title || `Beat ${index + 1}`),
          segment.callout ? h("div", { class: "studio-beat-callout" }, segment.callout) : null,
          h("div", { class: "studio-beat-narration" }, segment.narration),
        ),
      );
      beats.append(card);
    });
  }

  function applyPlan(nextPlan) {
    plan = nextPlan;
    const sub = document.getElementById("studio-sub");
    if (sub && plan?.coach?.name) {
      sub.textContent = `${plan.coach.name} presents a chaptered breakdown of ${game.name} — AI writes the cut, the canvas cuts the clip, and every second stays on this machine.`;
    }
    titleInput.value = plan.title || "";
    filenameInput.value = defaultFilename(plan);
    filenameTouched = false;
    buildBeats();
    planNote.classList.toggle("hidden", !plan.note);
    planNote.textContent = plan.note || "";
    createPresenter();
  }

  async function createPresenter() {
    if (!plan) return;
    presenterToken += 1;
    const token = presenterToken;
    presenter?.destroy();
    presenter = null;
    ready = false;
    setLoading(true, "Preparing the stage…", "Loading frames and voice.");
    const next = new Presenter({
      canvas,
      host: mediaHost,
      plan,
      analysis,
      source,
      resolution: resolutionSelect.value === "1080" ? { width: 1920, height: 1080 } : { width: 1280, height: 720 },
      options: {
        narration: narrToggle.checked,
        music: musicToggle.checked,
        gameAudio: gameToggle.checked,
      },
      onTick: (tick) => {
        activeScene = tick.sceneIndex;
        activeElapsed = tick.elapsed;
        progressFill.style.width = `${Math.round(tick.progress * 100)}%`;
        timeLabel.textContent = `${clock(tick.elapsed + (presenter?.scenes?.[tick.sceneIndex]?.offset || 0))} / ${clock(tick.total)}`;
        const scene = presenter?.scenes?.[tick.sceneIndex];
        if (scene) {
          const local = tick.elapsed;
          const display = scene.kind === "clip" ? (scene.offset || 0) + local : (scene.offset || 0) + local;
          timeLabel.textContent = `${clock(display)} / ${clock(tick.total)}`;
        }
        markBeat(tick.sceneIndex);
      },
      onState: (info) => {
        if (token !== presenterToken) return;
        if (info.status === "voicing") {
          setLoading(true, info.message || "Voicing the script…", "The local voice writes each line to disk once.");
        } else if (info.status === "ready") {
          setLoading(false);
          updateDuration(info.duration || presenter?.duration || 0);
          extensionHint.textContent = `.${next.extension}`;
          updatePlayState("paused");
        } else if (info.status === "playing") {
          setLoading(false);
          updatePlayState("playing");
        } else if (info.status === "paused" || info.status === "ended") {
          updatePlayState(info.status);
        }
      },
      onVoice: (info) => {
        if (token !== presenterToken) return;
        updateVoice(info);
      },
      onWarning: (text) => {
        if (token !== presenterToken) return;
        setWarning(text);
        toast(text, { kind: "warn", timeout: 7000 });
      },
    });
    presenter = next;
    try {
      await next.init();
      if (token !== presenterToken || destroyed) {
        next.destroy();
        return;
      }
      ready = true;
      setLoading(false);
      updateDuration(next.duration);
      updateExportNote();
      updatePlayState("paused");
      next.drawAt(0, 0);
      renderButton.disabled = false;
    } catch (error) {
      if (token !== presenterToken || destroyed) return;
      setLoading(false);
      setWarning(error.message || "The stage could not be prepared.");
      renderButton.disabled = true;
    }
  }

  async function generate() {
    if (destroyed) return;
    planAbort?.abort();
    clearTimeout(planTimer);
    planAbort = new AbortController();
    ready = false;
    renderButton.disabled = true;
    setWarning("");
    setLoading(true, "Writing the cut…", "The director is reading the report and the frame notes.");
    updateDuration(0);
    const controller = planAbort;
    setWarning(baseWarning);
    planTimer = setTimeout(() => {
      if (!destroyed && controller === planAbort) controller.abort();
    }, 65000);
    try {
      const next = await buildPlan({
        analysis,
        source,
        signal: controller.signal,
        onStatus: (text) => {
          if (controller !== planAbort) return;
          loadingText.textContent = text;
        },
      });
      clearTimeout(planTimer);
      if (destroyed || controller !== planAbort) return;
      applyPlan(next);
    } catch (error) {
      if (error.name === "AbortError") {
        if (destroyed) return;
        setLoading(true, "The director took too long.", "Falling back to the report notes so you still get a film.");
        try {
          const fallback = await buildPlan({ analysis, source, preferAI: false, signal: null });
          if (!destroyed) applyPlan(fallback);
        } catch (fallbackError) {
          setLoading(false);
          setWarning(fallbackError.message || "The cut could not be prepared.");
        }
        return;
      }
      setLoading(false);
      setWarning(error.message || "The cut could not be prepared.");
    }
  }

  async function regenerate() {
    if (rendering || !plan) return;
    presenter?.destroy();
    presenter = null;
    ready = false;
    beats.textContent = "";
    await generate();
  }

  async function togglePlay() {
    if (!presenter || !ready || rendering) return;
    if (isPlaying) {
      presenter.pause();
      return;
    }
    try {
      await presenter.play();
    } catch (error) {
      toast(error.message || "Playback stopped.", { kind: "bad" });
    }
  }

  async function restart() {
    if (!presenter || !ready || rendering) return;
    isPlaying = false;
    await presenter.restart();
  }

  async function jumpTo(sceneIndex) {
    if (!presenter || !ready || rendering) return;
    isPlaying = false;
    await presenter.seek(sceneIndex);
  }

  async function applyNarration() {
    if (!presenter) return;
    const wasScene = activeScene;
    presenter.pause();
    presenter.options.narration = narrToggle.checked;
    updateVoice(voiceInfo);
    setBadge(voiceInfo.mode);
    if (narrToggle.checked) {
      setLoading(true, "Voicing the new cut…", "The local voice is writing the script.");
      await presenter.prepareVoice();
      if (destroyed) return;
      presenter.setPlan(plan);
      setLoading(false);
    } else {
      presenter.setPlan(plan);
    }
    updateExportNote();
    await presenter.seek(wasScene, 0);
  }

  function changeResolution() {
    if (!presenter) return;
    presenter.setResolution(
      resolutionSelect.value === "1080" ? 1920 : 1280,
      resolutionSelect.value === "1080" ? 1080 : 720,
    );
  }

  async function pickFolder() {
    try {
      const name = await chooseFolder();
      destination = "folder";
      destinationSelect.value = "folder";
      rememberDestination("folder");
      updateDestinationNote(name);
      toast(`Films will save to ${name}.`, { kind: "good" });
    } catch (error) {
      if (error.name === "AbortError") return;
      toast(error.message || "The folder could not be opened.", { kind: "bad" });
    }
  }

  async function changeDestination() {
    destination = destinationSelect.value;
    rememberDestination(destination);
    if (destination === "folder") {
      const handle = await rememberedFolder({ request: true });
      if (!handle) {
        try {
          const name = await chooseFolder();
          updateDestinationNote(name);
        } catch (error) {
          if (error.name !== "AbortError") toast(error.message || "No folder selected.", { kind: "warn" });
          destination = filePickerSupported() ? "ask" : "download";
          destinationSelect.value = destination;
          rememberDestination(destination);
          updateDestinationNote();
          return;
        }
      } else {
        updateDestinationNote(handle.name);
      }
    } else {
      updateDestinationNote();
    }
  }

  async function renderFilm() {
    if (rendering) {
      renderAbort?.abort();
      return;
    }
    if (!presenter || !ready) {
      toast("The cut is still preparing.", { kind: "warn" });
      return;
    }
    const base = sanitizeFilename(filenameInput.value || plan.title || "frame-advantage-film");
    const filename = `${base}.${presenter.extension}`;
    let prepared;
    try {
      prepared = await prepareDestination(
        filename,
        destination,
        presenter.extension === "mp4" ? "video/mp4" : "video/webm",
      );
    } catch (error) {
      if (error.name === "AbortError" || error.name === "NotAllowedError") return;
      toast(error.message || "The save location could not be opened.", { kind: "bad" });
      return;
    }

    rendering = true;
    renderAbort = new AbortController();
    const controller = renderAbort;
    renderButton.classList.add("is-recording");
    renderButton.querySelector("span").textContent = "Cancel render";
    renderButton.replaceChildren(icon("x", 16), h("span", null, "Cancel render"));
    restartButton.disabled = true;
    rewriteButton.disabled = true;
    backButton.disabled = true;
    renderProgress.classList.remove("hidden");
    renderProgressFill.style.width = "0%";
    renderStatus.textContent = "Recording in real time — keep this tab visible.";
    updatePlayState("paused");
    let result = null;
    try {
      result = await presenter.render({
        signal: controller.signal,
        onProgress: (info) => {
          if (info.phase === "recording") {
            renderProgressFill.style.width = `${Math.round(info.progress * 100)}%`;
            renderStatus.textContent = `Recording ${Math.round(info.progress * 100)}% · ${clock(
              info.elapsed,
            )} elapsed · ${clock(info.total)} film`;
          } else if (info.phase === "done") {
            renderProgressFill.style.width = "100%";
            renderStatus.textContent = "Recording finished. Writing the file…";
          }
        },
      });
      if (destroyed) return;
      setLoading(true, "Writing the film…", "Saving the finished file to the location you chose.");
      await prepared.write(result.blob);
      if (destroyed) return;
      setLoading(false);
      showLastRender(result, filename, prepared, null);
      toast(`Film saved — ${prepared.label} · ${formatBytes(result.blob.size)}`, {
        kind: "good",
        timeout: 6000,
      });
      renderStatus.textContent = `${prepared.label} · ${formatBytes(result.blob.size)}`;
    } catch (error) {
      setLoading(false);
      if (error.name === "AbortError") {
        renderStatus.textContent = "Render cancelled. Nothing was saved.";
        toast("Render cancelled.", { kind: "info" });
      } else {
        renderStatus.textContent = error.message || "The render failed.";
        toast(error.message || "The film could not be rendered.", { kind: "bad", timeout: 7000 });
        if (result?.blob) showLastRender(result, filename, null, error);
      }
    } finally {
      rendering = false;
      renderAbort = null;
      renderButton.classList.remove("is-recording");
      renderButton.replaceChildren(icon("save", 16), h("span", null, "Render the film"));
      restartButton.disabled = false;
      rewriteButton.disabled = false;
      backButton.disabled = false;
      renderProgress.classList.add("hidden");
      updatePlayState("paused");
      if (!destroyed) presenter?.drawAt(0, 0);
    }
  }

  function showLastRender(result, filename, prepared, error) {
    lastRenderBlob = result.blob;
    lastRenderName = filename;
    if (lastRenderUrl) URL.revokeObjectURL(lastRenderUrl);
    lastRenderUrl = URL.createObjectURL(result.blob);
    lastRenderCard.classList.remove("hidden");
    lastRenderCard.textContent = "";
    const copy = h(
      "button",
      {
        class: "btn sm",
        type: "button",
        onclick: async () => {
          try {
            const saved = await saveFilm(lastRenderBlob, lastRenderName, destination);
            toast(`Saved — ${saved.label}`, { kind: "good" });
          } catch (saveError) {
            if (saveError.name !== "AbortError") toast(saveError.message || "Could not save the copy.", { kind: "bad" });
          }
        },
      },
      icon("save", 13),
      "Save a copy",
    );
    const downloadButton = h(
      "button",
      {
        class: "btn sm quiet",
        type: "button",
        onclick: () => downloadBlob(lastRenderBlob, lastRenderName),
      },
      icon("download", 13),
      "Download",
    );
    lastRenderCard.append(
      h(
        "div",
        { class: "studio-section-head" },
        h("div", null, h("div", { class: "label" }, "The finished film"), h("div", { class: "hint" }, `${filename} · ${formatBytes(result.blob.size)}`)),
        h("span", { class: "studio-badge is-ready" }, icon("check", 12), prepared ? "SAVED" : "UNSAVED"),
      ),
      prepared
        ? h("div", { class: "studio-saved-line" }, icon("folderOpen", 14), prepared.label)
        : h("div", { class: "studio-saved-line is-warn" }, icon("alert", 14), error?.message || "The file could not be written."),
      h("video", { class: "studio-result-video", src: lastRenderUrl, controls: true, playsinline: true, preload: "metadata" }),
      h("div", { class: "studio-result-actions" }, copy, downloadButton),
    );
    lastRenderCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function saveScript() {
    if (!plan) return;
    downloadText(planScript(plan), `${sanitizeFilename(plan.title)}-script.txt`);
    toast("Narration script saved.", { kind: "good" });
  }

  async function copyScript() {
    if (!plan) return;
    const ok = await copyText(planScript(plan));
    toast(ok ? "Script copied." : "Clipboard unavailable.", { kind: ok ? "good" : "warn" });
  }

  async function close() {
    if (rendering) {
      const leave = await confirmDialog({
        title: "Cancel this render?",
        message: "The film is still recording in real time. Leaving now cancels it and nothing is saved.",
        confirmLabel: "Cancel render",
        cancelLabel: "Keep rendering",
        danger: true,
      });
      if (!leave) return;
      renderAbort?.abort();
    }
    destroy();
    onBack?.();
  }

  function destroy() {
    destroyed = true;
    planAbort?.abort();
    clearTimeout(planTimer);
    renderAbort?.abort();
    presenterToken += 1;
    presenter?.destroy();
    presenter = null;
    if (lastRenderUrl) URL.revokeObjectURL(lastRenderUrl);
    lastRenderUrl = "";
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    document.removeEventListener("keydown", onKeyDown);
  }

  function onKeyDown(event) {
    if (event.target && /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
    if (event.code === "Space" && !rendering) {
      event.preventDefault();
      togglePlay();
    }
  }
  document.addEventListener("keydown", onKeyDown);

  // --------------------------------------------------------------- startup
  updateVoice(voiceInfo);
  updateDestinationNote();
  extensionHint.textContent = presenter?.extension ? `.${presenter.extension}` : ".webm";
  if (destination === "folder") {
    rememberedFolder().then((handle) => {
      if (handle) updateDestinationNote(handle.name);
      else updateDestinationNote();
    });
  }
  if (source) {
    sourceBadge.lastChild.textContent = `${sourceLabel}`;
  } else {
    sourceBadge.lastChild.textContent = "Saved frames only";
    setWarning(baseWarning);
  }
  if (!window.MediaRecorder) {
    renderStatus.textContent = "This browser cannot record video. Preview still works; use Chrome or Edge to render.";
  }
  if (!filePickerSupported() && !folderPickingSupported()) {
    destinationLabel.textContent = "This browser only downloads files to its own Downloads folder.";
  }
  generate();

  return { el: root, destroy };
}
