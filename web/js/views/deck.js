import { api } from "../core/api.js";
import { average, fmtDuration, fmtScore, greeting, h, icon, relTime } from "../core/dom.js";
import { navigate } from "../core/nav.js";
import { on, removeInsight, set, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { renderMarkdown } from "../core/markdown.js";
import { gameOf, gameBrief } from "../features/knowledge.js";
import { dailyCircuit, modeById } from "../data/aim.js";
import { personaById } from "../data/personas.js";
import { visionModels } from "../features/ollama.js";
import {
  computeStreak,
  dimensionAverages,
  overallSeries,
  radarItems,
  recentOverall,
} from "../features/metrics.js";
import { callout, card, emptyState, pageHead, pill, ring, statBlock, tag } from "../ui/kit.js";
import { radarChart, observeResize } from "../ui/charts.js";

export const meta = {
  id: "deck",
  title: "Command Deck",
  sub: "Your training control room",
  icon: "deck",
  key: "1",
};

export async function mount(root) {
  const cleanups = [];
  let chartCleanup = null;
  let loading = true;

  const view = h("div");
  root.append(view);

  async function load({ silent = false } = {}) {
    if (!silent) {
      loading = true;
      render();
    }
    const [progress, sessions] = await Promise.all([
      api.progress().catch(() => null),
      api.sessions({ limit: 20 }).catch(() => ({ sessions: [] })),
    ]);
    if (progress) set({ progress });
    set({ sessions: sessions?.sessions || [] });
    loading = false;
    render();
  }

  function weakestGameScore() {
    const analyses = state.progress?.analyses || [];
    const averageScore = dimensionAverages(analyses, state.game);
    let weakest = null;
    for (const [key, value] of Object.entries(averageScore)) {
      if (!value) continue;
      if (!weakest || value < weakest.value) weakest = { key, value };
    }
    return weakest;
  }

  function nextMoves() {
    const moves = [];
    const analyses = (state.progress?.analyses || []).filter((analysis) => analysis.game === state.game);
    const sessions = (state.sessions || []).filter((session) => !session.game || session.game === state.game);
    const vision = visionModels();

    if (!state.modelsReachable) {
      moves.push({
        title: "Bring Ollama online",
        body: "The lab is ready, but no model server answered. Start `ollama serve`, then refresh models. Coaching needs a local brain.",
        label: "Open connection settings",
        icon: "cpu",
        action: () => navigate("settings"),
      });
    } else if (!vision.length) {
      moves.push({
        title: "Add a vision model for film review",
        body: "Text coaching works now. To break down clips frame by frame you need one vision-capable model such as gemma3:4b or llama3.2-vision:11b.",
        label: "Browse models",
        icon: "eye",
        action: () => navigate("settings"),
      });
    }

    if (!analyses.length) {
      moves.push({
        title: "Break down your first clip",
        body: "Drop in a gameplay video, trim it to the fights that matter, and let a vision model read the frames with you.",
        label: "Open Film Room",
        icon: "film",
        action: () => navigate("film"),
      });
    } else {
      const weak = weakestGameScore();
      moves.push({
        title: weak ? `Rebuild ${weak.key} next` : "Review your latest breakdown",
        body: weak
          ? `Your lowest rated dimension is ${weak.key} at ${fmtScore(weak.value)}/10 across ${analyses.length} breakdown${analyses.length === 1 ? "" : "s"}. One focused block beats a full rework.`
          : "You have breakdowns on file. Re-read the checklist before your next session.",
        label: weak ? "Open drills" : "Open progress",
        icon: weak ? "target" : "progress",
        action: () => navigate(weak ? "drills" : "progress"),
      });
    }

    if (!sessions.length) {
      moves.push({
        title: "Start a text coaching session",
        body: "Ask for a loadout, a matchup counter or a plan. Your coach keeps the game knowledge and your meta notes in context.",
        label: "Talk to your coach",
        icon: "coach",
        action: () => navigate("coach"),
      });
    } else {
      moves.push({
        title: "Run a 10-minute warm-up",
        body: "A short structured routine before you queue: aim, mechanics, then decisions. Keeps the first games from being your warm-up.",
        label: "Start warm-up",
        icon: "timer",
        action: () => navigate("drills"),
      });
    }

    return moves.slice(0, 3);
  }

  function render() {
    if (chartCleanup) {
      chartCleanup();
      chartCleanup = null;
    }
    view.textContent = "";
    const game = gameOf(state.game);
    const allAnalyses = state.progress?.analyses || [];
    const allDrills = state.progress?.drills || [];
    const analyses = allAnalyses.filter((analysis) => analysis.game === state.game);
    const drills = allDrills.filter((drill) => !drill.game || drill.game === state.game);
    const sessions = (state.sessions || []).filter((session) => !session.game || session.game === state.game);
    const footage = analyses.reduce((sum, analysis) => sum + (Number(analysis.duration) || 0), 0);
    const overall = recentOverall(allAnalyses, state.game, 5);
    const aimRunHistory = state.progress?.aimRuns || [];
    const streak = computeStreak(allDrills, allAnalyses, aimRunHistory);
    const persona = personaById(state.persona);
    const model = state.settings?.model || "";
    const daily = dailyCircuit();
    const aimRuns = (state.progress?.aimRuns || []).filter((run) => run.game === state.game);
    const aimBest = aimRuns.reduce((top, run) => Math.max(top, Number(run.score) || 0), 0);
    const aimMinutes = Math.round(state.progress?.aim?.minutes || 0);
    const lastAim = aimRuns[0];

    view.append(
      pageHead({
        title: meta.title,
        sub: `${game.name} · ${game.tagline} · local-first`,
        iconName: "deck",
        actions: [
          h(
            "button",
            { class: "btn", type: "button", onclick: () => navigate("film") },
            icon("upload", 15),
            "Break down a clip",
          ),
          h(
            "button",
            { class: "btn primary", type: "button", onclick: () => openCoach() },
            icon("coach", 15),
            "Start a session",
          ),
        ],
      }),
    );

    // Hero ------------------------------------------------------------
    const hero = h(
      "section",
      { class: "deck-hero" },
      h(
        "div",
        null,
        h(
          "div",
          { class: "eyebrow" },
          h("span", { class: "dot" }),
          `${greeting()} · ${game.short.toUpperCase()} LAB`,
        ),
        h(
          "h2",
          { class: "hero-title" },
          "Turn the last game into ",
          h("em", null, "the next win."),
        ),
        h(
          "p",
          { class: "hero-text" },
          analyses.length
            ? `${analyses.length} breakdown${analyses.length === 1 ? "" : "s"} on file, ${fmtDuration(
                footage,
              )} of footage reviewed, ${drills.length} drill${drills.length === 1 ? "" : "s"} logged. ${
                weakestGameScore()
                  ? `Next focus: ${weakestGameScore().key}.`
                  : "Keep stacking clean sessions."
              }`
            : `Nothing reviewed yet. Warm up with a text session or drop a clip into the Film Room — the lab trims it, extracts the key frames, and coaches you frame by frame with ${persona.name}.`,
        ),
        h(
          "div",
          { class: "hero-actions" },
          h(
            "button",
            { class: "btn primary lg", type: "button", onclick: () => openCoach() },
            icon("coach", 16),
            "Start a coaching session",
          ),
          h(
            "button",
            { class: "btn lg", type: "button", onclick: () => navigate("film") },
            icon("film", 16),
            "Review a clip",
          ),
        ),
      ),
      h(
        "div",
        { class: "hero-side" },
        h(
          "div",
          { class: "hero-meter" },
          ring(overall, { label: "readiness", size: "lg" }),
          h(
            "div",
            null,
            h("div", { class: "eyebrow" }, "Coach's read"),
            h(
              "div",
              { style: "font-size:13px;margin-top:4px;line-height:1.5;color:var(--text-2)" },
              overall
                ? overall >= 7.5
                  ? "Sharp. Protect the fundamentals and raise the difficulty."
                  : overall >= 5.5
                    ? "Solid base. One dimension is dragging the average down."
                    : "Mechanics are ahead of decisions. Slow the pre-fight down."
                : "No breakdowns yet — readiness appears after your first film session.",
            ),
            h(
              "div",
              { class: "chips", style: "margin-top:10px" },
              tag(`${streak} day streak`, streak > 1 ? "good" : ""),
              tag(model ? `${model}` : "no model", model ? "accent" : "warn"),
            ),
          ),
        ),
        h(
          "div",
          { class: "readiness" },
          h(
            "div",
            { class: "row", style: "gap:6px" },
            icon("shieldCheck", 14),
            h("span", null, state.modelsReachable ? "Ollama connected" : "Ollama offline"),
          ),
          h(
            "div",
            { class: "row", style: "gap:6px" },
            icon("eye", 14),
            h("span", null, visionModels().length ? `${visionModels().length} vision model${visionModels().length === 1 ? "" : "s"} ready` : "no vision model yet"),
          ),
        ),
      ),
    );
    view.append(hero);

    // Stats -----------------------------------------------------------
    const avgScore = analyses.length
      ? Math.round(average(analyses.map((analysis) => Number(analysis.overall || analysis.score?.overall) || 0).filter(Boolean)) * 10) / 10
      : 0;
    view.append(
      h(
        "div",
        { class: "grid grid-4", style: "margin-top:var(--gap)" },
        statBlock({
          value: analyses.length,
          label: "VOD breakdowns",
          note: analyses.length ? `Last ${relTime(analyses[analyses.length - 1]?.createdAt)}` : "Film Room is idle",
        }),
        statBlock({
          value: fmtScore(avgScore),
          suffix: "/ 10",
          label: "Average score",
          note: overall ? `Last five: ${fmtScore(overall)}` : "No scores yet",
          noteKind: overall >= 7 ? "good" : "",
        }),
        statBlock({
          value: streak,
          suffix: streak === 1 ? "day" : "days",
          label: "Practice streak",
          note: drills.length
            ? `${drills.length} drill${drills.length === 1 ? "" : "s"} logged`
            : "Start with a 10-minute block",
        }),
        statBlock({
          value: state.models.length,
          suffix: state.models.length === 1 ? "model" : "models",
          label: "Local models",
          note: state.modelsReachable ? (visionModels().length ? "Vision ready" : "Text only") : "Ollama offline",
          noteKind: state.modelsReachable ? "" : "warn",
        }),
      ),
    );

    // Main split ------------------------------------------------------
    const moves = nextMoves();
    const movesCard = card({
      title: "Coach's next move",
      sub: "Generated from your data, in priority order",
      iconName: "wand",
      body: h(
        "div",
        { class: "stack", style: "gap:10px" },
        ...moves.map((move, index) =>
          h(
            "div",
            {
              class: "row",
              style:
                "align-items:flex-start;gap:11px;padding:11px;border:1px solid var(--line);border-radius:11px;background:rgba(255,255,255,.02)",
            },
            h("span", { class: "focus-index" }, index + 1),
            h(
              "div",
              { style: "min-width:0;flex:1" },
              h("div", { style: "font-size:12.5px;font-weight:600" }, move.title),
              h("div", { class: "hint", style: "margin-top:2px" }, move.body),
              h(
                "button",
                {
                  class: "btn sm quiet",
                  style: "margin-top:7px",
                  type: "button",
                  onclick: move.action,
                },
                icon(move.icon, 13),
                move.label,
              ),
            ),
          ),
        ),
      ),
    });

    const recentCard = card({
      title: "Recent sessions",
      sub: sessions.length ? `${sessions.length} saved` : "Nothing saved yet",
      iconName: "coach",
      actions: [
        h(
          "button",
          { class: "btn sm ghost", type: "button", onclick: () => navigate("library") },
          "Library",
          icon("arrowRight", 13),
        ),
      ],
      body: sessions.length
        ? h(
            "div",
            null,
            ...sessions.slice(0, 5).map((session) =>
              h(
                "button",
                {
                  class: "recent-row",
                  type: "button",
                  onclick: () => {
                    state.activeSessionId = session.id;
                    navigate("coach", session.id);
                  },
                },
                h("span", { class: "tag accent" }, session.game === "minecraft" ? "MC" : "RV"),
                h(
                  "div",
                  { style: "min-width:0;flex:1" },
                  h("div", { class: "recent-title" }, session.title),
                  h(
                    "div",
                    { class: "recent-meta" },
                    `${session.messageCount} message${session.messageCount === 1 ? "" : "s"} · ${relTime(session.updatedAt)}`,
                  ),
                ),
                session.pinned ? icon("pin", 13) : null,
                h("span", { class: "recent-score" }, "open"),
              ),
            ),
          )
        : emptyState({
            iconName: "coach",
            title: "No sessions yet",
            text: "Ask about a loadout, a matchup, or ask the coach to watch you play.",
            action: h(
              "button",
              { class: "btn sm primary", type: "button", onclick: () => openCoach() },
              "Start the first one",
            ),
            compact: true,
          }),
    });

    const aimCard = card({
      title: "Aim Lab",
      sub: `${aimRuns.length} run${aimRuns.length === 1 ? "" : "s"} · ${aimMinutes} min trained`,
      iconName: "target",
      actions: [
        h(
          "button",
          { class: "btn sm ghost", type: "button", onclick: () => navigate("aim") },
          "Open",
          icon("arrowRight", 13),
        ),
      ],
      body: h(
        "div",
        { class: "stack", style: "gap:10px" },
        h(
          "div",
          { class: "aim-deck-score" },
          h(
            "div",
            null,
            h("div", { class: "aim-deck-label" }, "Personal best"),
            h(
              "div",
              { class: "aim-deck-value" },
              aimBest ? aimBest.toLocaleString("en-US") : "—",
            ),
          ),
          h(
            "div",
            { class: "aim-deck-mini" },
            lastAim ? `Last ${relTime(lastAim.createdAt)}` : "No runs yet",
          ),
        ),
        h(
          "div",
          null,
          h("div", { class: "label", style: "margin-bottom:6px" }, "Today's circuit"),
          h(
            "div",
            { class: "aim-deck-steps" },
            ...daily.steps.map((step) => h("span", { class: "tag" }, modeById(step.mode).name)),
          ),
        ),
        h(
          "button",
          { class: "btn sm primary block", type: "button", onclick: () => navigate("aim", "daily") },
          icon("play", 13),
          "Start today's circuit",
        ),
      ),
    });

    const modelCard = card({
      title: "Model bay",
      sub: "Auto-detected from Ollama",
      iconName: "cpu",
      actions: [
        h(
          "button",
          { class: "btn sm ghost", type: "button", onclick: () => navigate("settings") },
          "Manage",
          icon("arrowRight", 13),
        ),
      ],
      body: h(
        "div",
        { class: "stack", style: "gap:9px" },
        h(
          "div",
          { class: "row", style: "justify-content:space-between" },
          h("span", { class: "label" }, "Active model"),
          state.modelsReachable ? pill("good", "online") : pill("bad", "offline"),
        ),
        h(
          "div",
          { style: "font-family:var(--mono);font-size:12px;color:var(--text)" },
          model || "No model selected",
        ),
        h(
          "div",
          { class: "hint" },
          visionModels().length
            ? `Vision: ${state.settings?.visionModel || visionModels()[0].name}`
            : "Film analysis unlocks when a vision model is installed.",
        ),
        !state.modelsReachable
          ? callout({
              kind: "warn",
              iconName: "wifiOff",
              title: "Ollama isn't answering",
              text: "Start it with `ollama serve`, then press retry. Requests are proxied locally, so CORS is never an issue.",
              actions: [
                h(
                  "button",
                  {
                    class: "btn sm",
                    type: "button",
                    onclick: async (event) => {
                      const button = event.currentTarget;
                      button.disabled = true;
                      const payload = await import("../features/ollama.js").then((module) =>
                        module.loadModels({ refresh: true }),
                      );
                      button.disabled = false;
                      if (payload?.reachable) toast("Ollama connected.", { kind: "good" });
                      else toast("Still offline. Check that `ollama serve` is running.", { kind: "warn" });
                    },
                  },
                  "Retry",
                ),
                h(
                  "button",
                  { class: "btn sm ghost", type: "button", onclick: () => navigate("settings") },
                  "Setup help",
                ),
              ],
            })
          : null,
      ),
    });

    const trendPoints = overallSeries(analyses, state.game).slice(-8);
    const chartCanvas = h("canvas");
    const trendsCard = card({
      title: "Score trend",
      sub: trendPoints.length ? `${trendPoints.length} breakdowns` : "Waiting for data",
      iconName: "progress",
      body: h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "chart-wrap" },
          h(
            "div",
            { style: "height:190px;display:grid;place-items:center" },
            radarChartTarget(chartCanvas, radarItems(dimensionAverages(analyses, state.game))),
          ),
        ),
        trendPoints.length
          ? h(
              "div",
              { class: "row", style: "justify-content:space-between" },
              h("span", { class: "hint" }, "Latest"),
              h("span", { class: "mono", style: "color:var(--text)" }, `${fmtScore(trendPoints[trendPoints.length - 1].value)} / 10`),
            )
          : h("div", { class: "hint" }, "Radar appears after your first film breakdown."),
      ),
    });

    const insights = (state.insights || []).filter((entry) => !entry.game || entry.game === state.game);
    const insightsCard = card({
      title: "Coach insights",
      sub: insights.length ? `${insights.length} saved · kept on this machine` : "Pin an answer to keep it",
      iconName: "star",
      body: insights.length
        ? h(
            "div",
            { class: "insight-list" },
            ...insights.slice(0, 5).map((entry) =>
              h(
                "div",
                { class: "insight-item" },
                h(
                  "div",
                  { class: "insight-text" },
                  h("div", { class: "md", html: renderMarkdown(entry.text) }),
                  entry.label
                    ? h("div", { class: "insight-label" }, entry.label)
                    : null,
                ),
                h(
                  "button",
                  {
                    class: "btn-icon",
                    type: "button",
                    title: "Remove insight",
                    "aria-label": "Remove insight",
                    onclick: () => {
                      removeInsight(entry.id);
                      toast("Insight removed.", { kind: "info", timeout: 1800 });
                    },
                  },
                  icon("trash", 13),
                ),
              ),
            ),
          )
        : emptyState({
            iconName: "star",
            title: "No insights yet",
            text: "In any coach answer, press Save insight to pin the advice you want to keep. It lives in this browser, not the database.",
            compact: true,
          }),
    });

    view.append(
      h(
        "div",
        { class: "split-main", style: "margin-top:var(--gap)" },
        h("div", { class: "stack" }, movesCard, insightsCard, recentCard),
        h("div", { class: "stack" }, aimCard, modelCard, trendsCard),
      ),
    );

    // Quick actions ---------------------------------------------------
    view.append(
      h(
        "div",
        { style: "margin-top:var(--gap)" },
        card({
          title: "Quick actions",
          sub: "Shortcuts into the lab",
          iconName: "zap",
          body: h(
            "div",
            { class: "quick-grid" },
            quickTile("target", "Aim Lab", "Flick, track, react — measured", () => navigate("aim")),
            quickTile("coach", "Talk it through", "Loadouts, matchups and plans", () => openCoach()),
            quickTile("film", "Break down a clip", "Trim, extract frames, get a scorecard", () => navigate("film")),
            quickTile("timer", "Warm-up generator", "5–20 minute routines with a timer", () => navigate("drills")),
            quickTile("lab", "Meta Lab", "Build loadouts and tune your meta notes", () => navigate("lab")),
          ),
        }),
      ),
    );

    if (loading) {
      view.append(h("div", { class: "hint", style: "margin-top:12px" }, "Refreshing your training data…"));
    }

    // Draw the radar after layout.
    requestAnimationFrame(() => {
      if (!chartCanvas.isConnected) return;
      radarChart(chartCanvas, radarItems(dimensionAverages(allAnalyses, state.game)), { height: 190 });
      chartCleanup = observeResize(chartCanvas, () =>
        radarChart(chartCanvas, radarItems(dimensionAverages(allAnalyses, state.game)), { height: 190 }),
      );
    });
  }

  function radarChartTarget(canvas, items) {
    canvas.style.width = "100%";
    canvas.dataset.empty = items.every((item) => !item.value) ? "1" : "";
    return canvas;
  }

  function quickTile(iconName, title, sub, action) {
    return h(
      "button",
      { class: "quick-tile", type: "button", onclick: action },
      h("span", { class: "qt-icon" }, icon(iconName, 15)),
      h("span", { class: "qt-title" }, title),
      h("span", { class: "qt-sub" }, sub),
    );
  }

  function openCoach() {
    state.pendingPrompt = { text: "", send: false };
    state.activeSessionId = "";
    navigate("coach");
  }

  cleanups.push(
    on("models", () => render()),
    on("settings", () => render()),
    on("progress", () => render()),
    on("game", () => render()),
    on("sessions", () => render()),
    on("insights", () => render()),
  );

  render();
  load().catch((error) => {
    toast(error.message, { kind: "bad" });
    loading = false;
    render();
  });

  return () => {
    cleanups.forEach((fn) => fn());
    if (chartCleanup) chartCleanup();
  };
}
