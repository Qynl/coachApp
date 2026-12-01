import { api } from "../core/api.js";
import { clear, fmtDuration, h, icon, relTime } from "../core/dom.js";
import { confirmDialog } from "../core/modal.js";
import { navigate } from "../core/nav.js";
import { emit, on, set, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { DRILL_CATEGORIES, drillsFor } from "../data/drills.js";
import { gameOf } from "../features/knowledge.js";
import { askCoach } from "../features/handoff.js";
import { computeStreak } from "../features/metrics.js";
import { openDrillTimer } from "../ui/timer.js";
import { card, emptyState, pageHead, tag } from "../ui/kit.js";

export const meta = {
  id: "drills",
  title: "Drills",
  sub: "Short, measurable reps with a built-in timer",
  icon: "drills",
  key: "6",
};

export async function mount(root) {
  const cleanups = [];
  let log = [];
  let category = "All";
  let search = "";
  let routine = null;
  let warmupMinutes = 10;

  const routineHost = h("div");
  const grid = h("div", { class: "drill-grid" });
  const logHost = h("div");
  const statsHost = h("div", { class: "chips" });
  const filterBar = h("div", { class: "filter-bar" });
  const searchInput = h("input", {
    class: "input",
    type: "search",
    placeholder: "Search drills…",
    style: "max-width:240px",
    oninput: (event) => {
      search = event.target.value.trim().toLowerCase();
      renderGrid();
    },
  });

  const page = h("div");
  root.append(page);

  page.append(
    pageHead({
      title: meta.title,
      sub: "Every drill has a pass standard. Log it, and the rep counts toward your streak.",
      iconName: "drills",
      actions: [
        h(
          "button",
          { class: "btn", type: "button", onclick: () => navigate("film") },
          icon("film", 14),
          "Review a clip",
        ),
        h(
          "button",
          { class: "btn primary", type: "button", onclick: () => startRoutine() },
          icon("timer", 14),
          "Start warm-up",
        ),
      ],
    }),
    h("div", { class: "stack" }, routineHost, statsHost),
    h(
      "div",
      { class: "row wrap", style: "margin:var(--gap) 0 12px;gap:8px" },
      filterBar,
      searchInput,
    ),
    grid,
    h("div", { style: "margin-top:var(--gap)" }, logHost),
  );

  const game = () => gameOf(state.game);

  async function loadLog() {
    try {
      const payload = await api.drillLog();
      log = payload.entries || [];
      set({ progress: state.progress });
    } catch (error) {
      log = [];
    }
    renderLog();
    renderStats();
  }

  function renderStats() {
    const drills = drillsFor(state.game);
    const totalMinutes = log.reduce((sum, entry) => sum + (Number(entry.minutes) || 0), 0);
    const streak = computeStreak(log, state.progress?.analyses || []);
    clear(statsHost);
    statsHost.append(
      tag(`${drills.length} drills in ${game().short}`, "accent"),
      tag(`${log.length} logged`),
      tag(`${Math.round(totalMinutes)} minutes practiced`),
      tag(`${streak} day streak`, streak > 1 ? "good" : ""),
    );
  }

  function buildRoutine(minutes) {
    const pool = drillsFor(state.game);
    const groups = ["Aim", "Mechanics", "Game sense"].map((categoryName) =>
      pool.filter((drill) => drill.category === categoryName),
    );
    const picks = [];
    for (const group of groups) {
      if (!group.length) continue;
      const pick = group[Math.floor(Math.random() * group.length)];
      if (!picks.some((drill) => drill.id === pick.id)) picks.push(pick);
    }
    if (!picks.length) return [];
    while (picks.length > minutes) picks.pop();
    const base = Math.max(1, Math.floor(minutes / picks.length));
    let remainder = minutes - base * picks.length;
    return picks.map((drill, index) => ({
      drill,
      minutes: base + (index < remainder ? 1 : 0),
    }));
  }

  function renderRoutine() {
    clear(routineHost);
    const chips = h(
      "div",
      { class: "chips" },
      ...[5, 10, 15, 20].map((minutes) =>
        h(
          "button",
          {
            class: `chip ${warmupMinutes === minutes ? "is-on" : ""}`.trim(),
            type: "button",
            onclick: () => {
              warmupMinutes = minutes;
              routine = buildRoutine(minutes);
              renderRoutine();
            },
          },
          `${minutes} min`,
        ),
      ),
    );

    const preview = h("div", { class: "routine-list" });
    if (routine?.length) {
      routine.forEach((block) => {
        preview.append(
          h(
            "div",
            { class: "routine-item" },
            h("span", { class: "ri-time" }, `${block.minutes} min`),
            h("span", { style: "flex:1" }, block.drill.title),
            tag(block.drill.category),
          ),
        );
      });
    }

    routineHost.append(
      card({
        title: "Warm-up generator",
        sub: `${game().name} · aim → mechanics → decisions`,
        iconName: "flame",
        actions: [chips],
        body: routine?.length
          ? h(
              "div",
              { class: "row wrap", style: "align-items:flex-start;gap:16px" },
              h("div", { style: "flex:1;min-width:240px" }, preview),
              h(
                "div",
                { class: "stack", style: "gap:8px;min-width:190px" },
                h("div", { class: "hint" }, `Total: ${routine.reduce((sum, block) => sum + block.minutes, 0)} minutes`),
                h(
                  "button",
                  { class: "btn primary", type: "button", onclick: () => startRoutine() },
                  icon("play", 14),
                  "Start routine",
                ),
                h(
                  "button",
                  {
                    class: "btn quiet",
                    type: "button",
                    onclick: () => {
                      routine = buildRoutine(warmupMinutes);
                      renderRoutine();
                    },
                  },
                  icon("repeat", 13),
                  "Shuffle",
                ),
                h(
                  "button",
                  {
                    class: "btn ghost",
                    type: "button",
                    onclick: () =>
                      askCoach(
                        `Design a ${warmupMinutes}-minute warm-up for ${game().name}. I want the exact blocks, what to focus on in each, and the pass standard that tells me I'm ready to queue.`,
                        { send: true },
                      ),
                  },
                  icon("coach", 13),
                  "Ask the coach",
                ),
              ),
            )
          : h(
              "div",
              { class: "row wrap", style: "justify-content:space-between" },
              h("div", { class: "hint", style: "max-width:46ch" }, "Pick a length and the lab will compose a balanced routine from your drill library."),
              h(
                "button",
                {
                  class: "btn primary",
                  type: "button",
                  onclick: () => {
                    routine = buildRoutine(warmupMinutes);
                    renderRoutine();
                  },
                },
                icon("wand", 14),
                "Generate routine",
              ),
            ),
      }),
    );
  }

  function startRoutine() {
    if (!routine?.length) {
      routine = buildRoutine(warmupMinutes);
      renderRoutine();
    }
    if (!routine?.length) {
      toast("No drills available for this game yet.", { kind: "warn" });
      return;
    }
    openDrillTimer({
      blocks: routine,
      game: state.game,
      routineName: `${game().short} warm-up · ${warmupMinutes} min`,
      onLogged: async () => {
        await loadLog();
        try {
          const progress = await api.progress();
          set({ progress });
          emit("progress", progress);
        } catch (error) {
          /* non-fatal */
        }
      },
    });
  }

  function renderGrid() {
    clear(grid);
    const all = drillsFor(state.game);
    const filtered = all.filter((drill) => {
      const categoryMatch = category === "All" || drill.category === category;
      const searchMatch =
        !search ||
        `${drill.title} ${drill.why} ${drill.category}`.toLowerCase().includes(search);
      return categoryMatch && searchMatch;
    });
    if (!filtered.length) {
      grid.append(
        emptyState({
          iconName: "search",
          title: "No drills match",
          text: "Clear the search or switch category.",
        }),
      );
      return;
    }
    filtered.forEach((drill) => {
      grid.append(
        h(
          "div",
          { class: "drill-card" },
          h(
            "div",
            { class: "dc-head" },
            h(
              "div",
              { style: "flex:1;min-width:0" },
              h("div", { class: "dc-title" }, drill.title),
              h("div", { class: "row", style: "gap:5px;margin-top:5px" }, tag(drill.category, "accent"), tag(`${drill.minutes} min`)),
            ),
          ),
          h("div", { class: "dc-why" }, drill.why),
          h(
            "ol",
            { class: "dc-steps" },
            ...drill.steps.slice(0, 3).map((step) => h("li", null, step)),
          ),
          drill.metric ? h("div", { class: "hint" }, `Pass: ${drill.metric}`) : null,
          h(
            "div",
            { class: "dc-foot" },
            h(
              "button",
              {
                class: "btn sm primary",
                type: "button",
                onclick: () =>
                  openDrillTimer({
                    blocks: [{ drill, minutes: drill.minutes }],
                    game: state.game,
                    onLogged: async () => {
                      await loadLog();
                      try {
                        const progress = await api.progress();
                        set({ progress });
                        emit("progress", progress);
                      } catch (error) {
                        /* non-fatal */
                      }
                    },
                  }),
              },
              icon("play", 12),
              "Start",
            ),
            h(
              "button",
              {
                class: "btn sm ghost",
                type: "button",
                onclick: () =>
                  askCoach(
                    `I'm working on "${drill.title}" (${drill.category}) in ${game().name}. ${drill.why} Give me a progression: what to do when I can pass "${drill.metric || "the drill"}", and what mistake usually hides inside this drill.`,
                    { send: true },
                  ),
              },
              icon("coach", 12),
              "Coach",
            ),
            h(
              "button",
              {
                class: "btn sm ghost",
                type: "button",
                style: "margin-left:auto",
                onclick: async () => {
                  try {
                    await api.logDrill({
                      drillId: drill.id,
                      game: state.game,
                      title: drill.title,
                      reps: 1,
                      minutes: drill.minutes,
                    });
                    toast("Drill logged.", { kind: "good" });
                    await loadLog();
                  } catch (error) {
                    toast(error.message, { kind: "bad" });
                  }
                },
              },
              "Log",
            ),
          ),
        ),
      );
    });
  }

  function renderFilters() {
    clear(filterBar);
    for (const option of ["All", ...DRILL_CATEGORIES]) {
      filterBar.append(
        h(
          "button",
          {
            class: `chip ${category === option ? "is-on" : ""}`.trim(),
            type: "button",
            onclick: () => {
              category = option;
              renderFilters();
              renderGrid();
            },
          },
          option,
        ),
      );
    }
  }

  function renderLog() {
    clear(logHost);
    const entries = log.slice(0, 12);
    logHost.append(
      card({
        title: "Practice log",
        sub: entries.length
          ? `Last ${entries.length} entr${entries.length === 1 ? "y" : "ies"}`
          : "No drills logged yet",
        iconName: "list",
        body: entries.length
          ? h(
              "div",
              null,
              ...entries.map((entry) =>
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
                      h("span", null, `${entry.reps} rep${entry.reps === 1 ? "" : "s"}`),
                      h("span", null, "·"),
                      h("span", null, `${Math.round(entry.minutes)} min`),
                      h("span", null, "·"),
                      h("span", null, relTime(entry.createdAt)),
                      entry.note ? h("span", null, `· ${entry.note}`) : null,
                    ),
                  ),
                  h(
                    "button",
                    {
                      class: "btn-icon",
                      type: "button",
                      title: "Delete entry",
                      onclick: async () => {
                        const ok = await confirmDialog({
                          title: "Delete this log entry?",
                          message: "It will stop counting toward your streak.",
                          confirmLabel: "Delete",
                          danger: true,
                        });
                        if (!ok) return;
                        try {
                          await api.deleteDrill(entry.id);
                          await loadLog();
                        } catch (error) {
                          toast(error.message, { kind: "bad" });
                        }
                      },
                    },
                    icon("trash", 14),
                  ),
                ),
              ),
            )
          : emptyState({
              iconName: "timer",
              title: "Your log is empty",
              text: "Run a drill with the timer, or press Log on any drill card to record a rep you did on your own.",
              compact: true,
            }),
      }),
    );
  }

  renderRoutine();
  routine = buildRoutine(warmupMinutes);
  renderRoutine();
  renderFilters();
  renderGrid();
  renderLog();
  renderStats();
  loadLog();

  cleanups.push(
    on("game", () => {
      category = "All";
      routine = buildRoutine(warmupMinutes);
      renderRoutine();
      renderFilters();
      renderGrid();
      renderStats();
    }),
  );

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
