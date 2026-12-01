import { api } from "../core/api.js";
import { average, clear, fmtDuration, fmtScore, h, icon, relTime } from "../core/dom.js";
import { navigate } from "../core/nav.js";
import { on, set, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { drillsFor } from "../data/drills.js";
import { AIM_MODES, gradeRun } from "../data/aim.js";
import { gameOf } from "../features/knowledge.js";
import { DIMENSIONS } from "../features/analyze.js";
import {
  computeStreak,
  dimensionAverages,
  dimensionDeltas,
  focusSuggestions,
  heatmapCells,
  overallSeries,
  recentOverall,
  trendDelta,
} from "../features/metrics.js";
import { openDrillTimer } from "../ui/timer.js";
import { card, dimBars, emptyState, pageHead, ring, statBlock, tag } from "../ui/kit.js";
import { lineChart, observeResize, radarChart } from "../ui/charts.js";

export const meta = {
  id: "progress",
  title: "Progress",
  sub: "Evidence over vibes: scores, streaks and what to fix next",
  icon: "progress",
  key: "7",
};

export async function mount(root) {
  const cleanups = [];
  let filter = state.game;
  let progress = state.progress || { analyses: [], drills: [], stats: {} };
  let chartCleanups = [];

  const content = h("div", { class: "stack" });
  const page = h("div");
  root.append(page);

  const filterBar = h("div", { class: "chips" });

  page.append(
    pageHead({
      title: meta.title,
      sub: "Every breakdown and logged rep feeds this page. No scores are invented — if it is empty, go run a session.",
      iconName: "progress",
      actions: [
        h(
          "button",
          { class: "btn", type: "button", onclick: () => navigate("film") },
          icon("film", 14),
          "New breakdown",
        ),
      ],
    }),
    filterBar,
    h("div", { style: "margin-top:var(--gap)" }, content),
  );

  function filteredAnalyses() {
    return (progress.analyses || []).filter((analysis) => filter === "all" || analysis.game === filter);
  }

  function filteredDrills() {
    return (progress.drills || []).filter((entry) => filter === "all" || entry.game === filter);
  }

  function filteredAim() {
    return (progress.aimRuns || []).filter((run) => filter === "all" || run.game === filter);
  }

  function renderFilters() {
    clear(filterBar);
    for (const option of [
      { id: "all", label: "All games" },
      { id: "rivals", label: "Rivals" },
      { id: "minecraft", label: "Minecraft" },
    ]) {
      filterBar.append(
        h(
          "button",
          {
            class: `chip ${filter === option.id ? "is-on" : ""}`.trim(),
            type: "button",
            onclick: () => {
              filter = option.id;
              renderFilters();
              render();
            },
          },
          option.label,
        ),
      );
    }
  }

  async function load() {
    try {
      const payload = await api.progress();
      progress = payload;
      set({ progress: payload });
      render();
    } catch (error) {
      toast("Could not load progress: " + error.message, { kind: "bad" });
      render();
    }
  }

  function render() {
    chartCleanups.forEach((fn) => fn());
    chartCleanups = [];
    clear(content);

    const analyses = filteredAnalyses();
    const drills = filteredDrills();
    const aimRuns = filteredAim();
    const stats = progress.stats || {};
    const series = overallSeries(analyses, "");
    const overall = recentOverall(analyses, "", 5);
    const dims = dimensionAverages(analyses, "");
    const deltas = dimensionDeltas(analyses, "");
    const streak = computeStreak(drills, analyses, aimRuns);
    const focus = focusSuggestions(state.game, dims, 3);

    if (!analyses.length && !drills.length && !aimRuns.length) {
      content.append(
        card({
          title: "No data yet",
          sub: "The charts fill in after your first session",
          iconName: "progress",
          body: emptyState({
            iconName: "progress",
            title: "Your training history starts empty",
            text: "Run an aim drill, break down a clip, or log a timed drill. Scores, streaks and the heatmap appear here automatically and are saved locally.",
            action: h(
              "div",
              { class: "row wrap", style: "gap:6px" },
              h(
                "button",
                { class: "btn sm primary", type: "button", onclick: () => navigate("aim") },
                "Open Aim Lab",
              ),
              h(
                "button",
                { class: "btn sm", type: "button", onclick: () => navigate("film") },
                "Break down a clip",
              ),
              h(
                "button",
                { class: "btn sm", type: "button", onclick: () => navigate("drills") },
                "Run a drill",
              ),
            ),
          }),
        }),
      );
      return;
    }

    const trend = trendDelta(series);
    content.append(
      h(
        "div",
        { class: "grid grid-4" },
        statBlock({
          value: fmtScore(overall),
          suffix: "/ 10",
          label: "Recent average",
          note: series.length ? `${series.length} scored breakdowns` : "No scores",
          noteKind: overall >= 7 ? "good" : "",
        }),
        statBlock({
          value: trend == null ? "—" : `${trend > 0 ? "+" : ""}${fmtScore(trend)}`,
          label: "Trend",
          note: trend == null ? "Needs a second breakdown" : trend > 0 ? "Moving in the right direction" : trend < 0 ? "Recent sessions dipped" : "Holding steady",
          noteKind: trend > 0 ? "good" : trend < 0 ? "warn" : "",
        }),
        statBlock({
          value: drills.length,
          suffix: "reps",
          label: "Drills logged",
          note: `${Math.round(drills.reduce((sum, entry) => sum + (Number(entry.minutes) || 0), 0))} minutes practiced`,
        }),
        statBlock({
          value: streak,
          suffix: streak === 1 ? "day" : "days",
          label: "Current streak",
          note: `${fmtDuration(stats.analyzedSeconds || 0)} of footage reviewed`,
        }),
      ),
    );

    // Charts
    const radarCanvas = h("canvas");
    const lineCanvas = h("canvas");
    const radarCard = card({
      title: "Skill shape",
      sub: `Averages across ${analyses.length} breakdown${analyses.length === 1 ? "" : "s"}`,
      iconName: "gauge",
      body: h(
        "div",
        null,
        h("div", { style: "height:220px" }, radarCanvas),
        h("div", { style: "margin-top:10px" }, dimBars(dims, DIMENSIONS)),
      ),
    });
    const trendCard = card({
      title: "Score trend",
      sub: series.length ? "Overall score per breakdown" : "Waiting for scored breakdowns",
      iconName: "progress",
      body: h(
        "div",
        { class: "stack" },
        h("div", { style: "height:190px" }, lineCanvas),
        h(
          "div",
          { class: "row", style: "justify-content:space-between" },
          h("span", { class: "hint" }, "Scale 0–10"),
          series.length
            ? h("span", { class: "mono" }, `latest ${fmtScore(series[series.length - 1].value)}`)
            : null,
        ),
      ),
    });

    const heat = heatmapCells(drills, analyses, 98, aimRuns);
    const heatCard = card({
      title: "Practice heatmap",
      sub: "Last 14 weeks of activity",
      iconName: "flame",
      body: h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "heatmap" },
          ...heat.map((cell) =>
            h("div", {
              class: `heat-cell ${cell.level ? `l${cell.level}` : ""}`.trim(),
              title: `${cell.date.toLocaleDateString()} · ${cell.count} action${cell.count === 1 ? "" : "s"}`,
            }),
          ),
        ),
        h(
          "div",
          { class: "row", style: "justify-content:space-between;margin-top:4px" },
          h("span", { class: "hint" }, "Faint = rest day"),
          h(
            "div",
            { class: "row", style: "gap:3px" },
            h("span", { class: "hint" }, "Less"),
            h("span", { class: "heat-cell", style: "width:11px;height:11px;min-height:11px" }),
            h("span", { class: "heat-cell l1", style: "width:11px;height:11px;min-height:11px" }),
            h("span", { class: "heat-cell l2", style: "width:11px;height:11px;min-height:11px" }),
            h("span", { class: "heat-cell l3", style: "width:11px;height:11px;min-height:11px" }),
            h("span", { class: "hint" }, "More"),
          ),
        ),
      ),
    });

    const focusCard = card({
      title: "What to fix next",
      sub: "Derived from your lowest-rated dimensions",
      iconName: "target",
      body: focus.length
        ? h(
            "div",
            null,
            ...focus.map((drill, index) =>
              h(
                "div",
                { class: "focus-item" },
                h("span", { class: "focus-index" }, index + 1),
                h(
                  "div",
                  { style: "min-width:0;flex:1" },
                  h("div", { style: "font-size:12.5px;font-weight:600;color:var(--text)" }, drill.title),
                  h("div", { class: "hint", style: "margin-top:2px" }, drill.reason),
                  h(
                    "div",
                    { class: "row", style: "gap:5px;margin-top:6px" },
                    h(
                      "button",
                      {
                        class: "btn sm primary",
                        type: "button",
                        onclick: () =>
                          openDrillTimer({
                            blocks: [{ drill, minutes: drill.minutes }],
                            game: state.game,
                            onLogged: load,
                          }),
                      },
                      icon("play", 11),
                      "Start",
                    ),
                    h(
                      "button",
                      {
                        class: "btn sm ghost",
                        type: "button",
                        onclick: () => navigate("drills"),
                      },
                      "All drills",
                    ),
                  ),
                ),
                tag(drill.category),
              ),
            ),
          )
        : emptyState({
            iconName: "target",
            title: "Not enough scores",
            text: "A VOD breakdown gives the coach enough signal to rank your dimensions and suggest a focus.",
            compact: true,
          }),
    });

    const deltaCard = card({
      title: "Dimension deltas",
      sub: deltas && Object.keys(deltas).length ? "Recent half vs earlier half" : "Needs two or more breakdowns",
      iconName: "compare",
      body: h(
        "div",
        { class: "stack", style: "gap:8px" },
        ...DIMENSIONS.map((dimension) => {
          const delta = deltas[dimension.key];
          return h(
            "div",
            { class: "kv" },
            h("span", null, dimension.label),
            delta === undefined
              ? h("b", null, "—")
              : h(
                  "b",
                  { style: `color:${delta > 0 ? "var(--good)" : delta < 0 ? "var(--bad)" : "var(--text-2)"}` },
                  `${delta > 0 ? "+" : ""}${fmtScore(delta)}`,
                ),
          );
        }),
      ),
    });

    const aimBests = {};
    for (const run of aimRuns) {
      if (!aimBests[run.mode] || run.score > aimBests[run.mode].score) aimBests[run.mode] = run;
    }
    const aimMinutes = Math.round(aimRuns.reduce((sum, run) => sum + (Number(run.duration) || 0), 0) / 60);
    const aimAccuracy = aimRuns.length
      ? aimRuns.reduce((sum, run) => sum + (Number(run.accuracy) || 0), 0) / aimRuns.length
      : 0;
    const aimBest = aimRuns.reduce((top, run) => Math.max(top, Number(run.score) || 0), 0);
    const aimCard = card({
      title: "Aim performance",
      sub: aimRuns.length
        ? `${aimRuns.length} measured run${aimRuns.length === 1 ? "" : "s"} · ${aimMinutes} min`
        : "Six drills, measured and saved locally",
      iconName: "target",
      actions: [
        h(
          "button",
          { class: "btn sm primary", type: "button", onclick: () => navigate("aim") },
          icon("crosshair", 13),
          "Open Aim Lab",
        ),
      ],
      body: aimRuns.length
        ? h(
            "div",
            { class: "stack" },
            h(
              "div",
              { class: "grid grid-4" },
              statBlock({
                value: aimBest.toLocaleString("en-US"),
                label: "Top score",
                note: "Across all drills",
                noteKind: "good",
              }),
              statBlock({
                value: `${Math.round(aimAccuracy * 100)}%`,
                label: "Average accuracy",
                note: "All aim runs in filter",
              }),
              statBlock({
                value: aimRuns.length,
                label: "Runs logged",
                note: `${aimMinutes} minutes of aim reps`,
              }),
              statBlock({
                value: Object.keys(aimBests).length,
                suffix: "/ 6",
                label: "Drills covered",
                note: "Run the rest to compare",
              }),
            ),
            h(
              "div",
              { class: "aim-pb-grid" },
              ...AIM_MODES.map((mode) => {
                const best = aimBests[mode.id];
                const grade = best ? gradeRun(best) : null;
                return h(
                  "button",
                  {
                    class: "aim-pb",
                    type: "button",
                    title: best ? `${mode.name}: ${best.score} points` : `Run the ${mode.name} drill`,
                    onclick: () => navigate("aim"),
                  },
                  h("span", { class: `aim-grade aim-grade-sm aim-grade-${grade?.tone || "c"}` }, grade?.letter || "·"),
                  h("span", { class: "aim-pb-name" }, mode.name),
                  h("span", { class: "aim-pb-score" }, best ? best.score.toLocaleString("en-US") : "—"),
                );
              }),
            ),
          )
        : emptyState({
            iconName: "crosshair",
            title: "No aim runs yet",
            text: "Fifteen seconds is enough to set a baseline. The Aim Lab records accuracy, speed and reaction time, then tracks every personal best.",
            action: h(
              "button",
              { class: "btn sm primary", type: "button", onclick: () => navigate("aim") },
              "Run the first drill",
            ),
          }),
    });

    content.append(
      h("div", { class: "progress-grid" }, radarCard, h("div", { class: "stack" }, focusCard, heatCard)),
      trendCard,
      deltaCard,
      aimCard,
    );

    const logCard = card({
      title: "Recent drill log",
      sub: drills.length ? `${drills.length} entries` : "Nothing logged in this filter",
      iconName: "list",
      body: drills.length
        ? h(
            "div",
            null,
            ...drills.slice(0, 10).map((entry) =>
              h(
                "div",
                { class: "list-row" },
                h("span", { class: "tag accent" }, entry.game === "minecraft" ? "MC" : "RV"),
                h(
                  "div",
                  { class: "list-main" },
                  h("div", { class: "list-title" }, entry.title || entry.drillId),
                  h(
                    "div",
                    { class: "list-meta" },
                    `${entry.reps} rep${entry.reps === 1 ? "" : "s"} · ${Math.round(entry.minutes)} min · ${relTime(entry.createdAt)}`,
                  ),
                ),
              ),
            ),
          )
        : emptyState({
            iconName: "list",
            title: "No drills logged",
            text: "Run a drill with the timer and it shows up here.",
            compact: true,
          }),
    });
    content.append(logCard);

    requestAnimationFrame(() => {
      if (!radarCanvas.isConnected) return;
      const drawRadar = () =>
        radarChart(
          radarCanvas,
          DIMENSIONS.map((dimension) => ({
            label: dimension.label,
            value: dims[dimension.key] || 0,
          })),
          { height: 220 },
        );
      drawRadar();
      chartCleanups.push(observeResize(radarCanvas, drawRadar));

      const drawLine = () =>
        lineChart(
          lineCanvas,
          series.map((point) => ({ label: point.label, value: point.value })),
          { height: 190 },
        );
      drawLine();
      chartCleanups.push(observeResize(lineCanvas, drawLine));
    });
  }

  renderFilters();
  render();
  await load();

  cleanups.push(
    on("progress", () => {
      progress = state.progress || progress;
      render();
    }),
    on("game", () => {
      filter = state.game;
      renderFilters();
      render();
    }),
  );

  return () => {
    cleanups.forEach((fn) => fn());
    chartCleanups.forEach((fn) => fn());
  };
}
