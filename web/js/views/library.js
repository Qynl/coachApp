import { api } from "../core/api.js";
import { clear, fmtScore, fmtTime, h, icon, relTime } from "../core/dom.js";
import { confirmDialog, openModal, promptDialog } from "../core/modal.js";
import { navigate } from "../core/nav.js";
import { emit, on, set, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { askCoach } from "../features/handoff.js";
import { DIMENSIONS } from "../features/analyze.js";
import { gameOf } from "../features/knowledge.js";
import { card, emptyState, pageHead, scorePill, tag } from "../ui/kit.js";

export const meta = {
  id: "library",
  title: "Library",
  sub: "Every session and breakdown, saved locally",
  icon: "library",
  key: "7",
};

export async function mount(root) {
  const cleanups = [];
  let tab = "sessions";
  let search = "";
  let gameFilter = "all";
  let sessions = [];
  let analyses = [];
  let compareIds = [];
  let loading = true;

  const content = h("div", { class: "stack" });
  const page = h("div");
  root.append(page);

  const tabsBar = h("div", { class: "tabs" });
  const searchInput = h("input", {
    class: "input",
    type: "search",
    placeholder: "Search by title or content…",
    style: "max-width:280px",
    oninput: (event) => {
      search = event.target.value.trim().toLowerCase();
      render();
    },
  });
  const filterBar = h("div", { class: "chips" });

  page.append(
    pageHead({
      title: meta.title,
      sub: "Sessions keep the conversation; breakdowns keep the scores and the frames. Nothing is synced anywhere.",
      iconName: "library",
      actions: [
        h(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: () => {
              state.activeSessionId = "";
              emit("session:new");
              navigate("coach");
            },
          },
          icon("plus", 14),
          "New session",
        ),
      ],
    }),
    h("div", { class: "row wrap", style: "gap:8px" }, tabsBar, h("div", { class: "spacer" }), searchInput),
    h("div", { style: "margin:10px 0 var(--gap)" }, filterBar),
    content,
  );

  async function load() {
    loading = true;
    render();
    try {
      const [sessionPayload, analysisPayload] = await Promise.all([
        api.sessions({ limit: 100 }),
        api.analyses({ limit: 100 }),
      ]);
      sessions = sessionPayload.sessions || [];
      analyses = analysisPayload.analyses || [];
      set({ sessions, analyses });
      emit("analyses", analyses);
    } catch (error) {
      toast("Could not load the library: " + error.message, { kind: "bad" });
    }
    loading = false;
    render();
  }

  function renderTabs() {
    searchInput.placeholder =
      tab === "sessions" ? "Search titles or previews…" : "Search breakdown titles or models…";
    clear(tabsBar);
    tabsBar.append(
      h(
        "button",
        {
          class: `tab ${tab === "sessions" ? "is-active" : ""}`.trim(),
          type: "button",
          onclick: () => {
            tab = "sessions";
            render();
          },
        },
        `Sessions · ${sessions.length}`,
      ),
      h(
        "button",
        {
          class: `tab ${tab === "analyses" ? "is-active" : ""}`.trim(),
          type: "button",
          onclick: () => {
            tab = "analyses";
            render();
          },
        },
        `Breakdowns · ${analyses.length}`,
      ),
    );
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
            class: `chip ${gameFilter === option.id ? "is-on" : ""}`.trim(),
            type: "button",
            onclick: () => {
              gameFilter = option.id;
              render();
            },
          },
          option.label,
        ),
      );
    }
    if (tab === "analyses" && compareIds.length) {
      filterBar.append(
        h(
          "button",
          {
            class: "chip is-on",
            type: "button",
            style: "margin-left:auto",
            onclick: openCompare,
          },
          icon("compare", 12),
          `Compare ${compareIds.length}/2`,
        ),
      );
    }
  }

  function matchesGame(item) {
    return gameFilter === "all" || item.game === gameFilter;
  }

  function matchesSearch(item, extra = "") {
    if (!search) return true;
    return `${item.title || ""} ${extra}`.toLowerCase().includes(search);
  }

  function render() {
    renderTabs();
    renderFilters();
    clear(content);
    if (loading) {
      content.append(h("div", { class: "hint" }, "Loading library…"));
      return;
    }
    if (tab === "sessions") renderSessions();
    else renderAnalyses();
  }

  function renderSessions() {
    const filtered = sessions.filter(
      (session) => matchesGame(session) && matchesSearch(session, session.preview || ""),
    );
    if (!filtered.length) {
      content.append(
        card({
          title: "Sessions",
          iconName: "coach",
          body: emptyState({
            iconName: "coach",
            title: sessions.length ? "No sessions match" : "No sessions saved",
            text: sessions.length
              ? "Try a different search or game filter."
              : "Start a coaching session and it will be saved here automatically after the first reply.",
            action: sessions.length
              ? null
              : h(
                  "button",
                  { class: "btn sm primary", type: "button", onclick: () => navigate("coach") },
                  "Start a session",
                ),
          }),
        }),
      );
      return;
    }
    const list = h("div");
    for (const session of filtered) {
      list.append(
        h(
          "div",
          { class: "list-row" },
          h("span", { class: "tag accent" }, session.game === "minecraft" ? "MC" : "RV"),
          h(
            "div",
            { class: "list-main" },
            h("div", { class: "list-title" }, session.title),
            h(
              "div",
              { class: "list-meta" },
              h("span", null, `${session.messageCount} message${session.messageCount === 1 ? "" : "s"}`),
              h("span", null, "·"),
              h("span", null, relTime(session.updatedAt)),
              session.preview ? h("span", null, `· ${session.preview.slice(0, 70)}`) : null,
            ),
          ),
          session.pinned ? tag("pinned", "accent") : null,
          h(
            "div",
            { class: "list-actions" },
            h(
              "button",
              {
                class: "btn-icon",
                type: "button",
                title: session.pinned ? "Unpin" : "Pin to the top",
                onclick: async () => {
                  try {
                    await api.patchSession(session.id, { pinned: !session.pinned });
                    await load();
                  } catch (error) {
                    toast(error.message, { kind: "bad" });
                  }
                },
              },
              icon("pin", 14),
            ),
            h(
              "button",
              {
                class: "btn-icon",
                type: "button",
                title: "Rename",
                onclick: async () => {
                  const value = await promptDialog({
                    title: "Rename session",
                    label: "Session title",
                    value: session.title,
                  });
                  if (!value) return;
                  try {
                    await api.patchSession(session.id, { title: value });
                    await load();
                  } catch (error) {
                    toast(error.message, { kind: "bad" });
                  }
                },
              },
              icon("edit", 14),
            ),
            h(
              "button",
              {
                class: "btn-icon",
                type: "button",
                title: "Open",
                onclick: () => {
                  state.activeSessionId = session.id;
                  navigate("coach", session.id);
                },
              },
              icon("arrowRight", 15),
            ),
            h(
              "button",
              {
                class: "btn-icon",
                type: "button",
                title: "Delete session",
                onclick: async () => {
                  const ok = await confirmDialog({
                    title: "Delete this session?",
                    message: `"${session.title}" and its messages will be removed from this machine.`,
                    confirmLabel: "Delete",
                    danger: true,
                  });
                  if (!ok) return;
                  try {
                    await api.deleteSession(session.id);
                    if (state.activeSessionId === session.id) state.activeSessionId = "";
                    toast("Session deleted.", { kind: "good" });
                    await load();
                  } catch (error) {
                    toast(error.message, { kind: "bad" });
                  }
                },
              },
              icon("trash", 14),
            ),
          ),
        ),
      );
    }
    content.append(card({ title: "Saved sessions", sub: `${filtered.length} shown`, iconName: "coach", body: list }));
  }

  function renderAnalyses() {
    const filtered = analyses.filter(
      (analysis) => matchesGame(analysis) && matchesSearch(analysis, `${analysis.model || ""} ${analysis.source || ""}`),
    );
    if (!filtered.length) {
      content.append(
        card({
          title: "Breakdowns",
          iconName: "film",
          body: emptyState({
            iconName: "film",
            title: analyses.length ? "No breakdowns match" : "No breakdowns saved",
            text: analyses.length
              ? "Try a different search or game filter."
              : "The Film Room turns a clip into a scorecard, a mistake reel and a checklist. Try it with any local gameplay recording.",
            action: h(
              "button",
              { class: "btn sm primary", type: "button", onclick: () => navigate("film") },
              "Open Film Room",
            ),
          }),
        }),
      );
      return;
    }
    const list = h("div");
    for (const analysis of filtered) {
      const selected = compareIds.includes(analysis.id);
      list.append(
        h(
          "div",
          { class: "list-row" },
          h(
            "button",
            {
              class: `check-box ${selected ? "is-on" : ""}`.trim(),
              type: "button",
              title: "Select for comparison (max 2)",
              style: selected
                ? "background:var(--accent);border-color:var(--accent);color:var(--accent-ink)"
                : "",
              onclick: () => {
                if (compareIds.includes(analysis.id)) {
                  compareIds = compareIds.filter((id) => id !== analysis.id);
                } else {
                  compareIds = [...compareIds.slice(-1), analysis.id];
                }
                render();
              },
            },
            selected ? icon("check", 11) : null,
          ),
          h("span", { class: "tag accent" }, analysis.game === "minecraft" ? "MC" : "RV"),
          h(
            "div",
            { class: "list-main" },
            h("div", { class: "list-title" }, analysis.title),
            h(
              "div",
              { class: "list-meta" },
              h("span", null, `${analysis.frameCount} frames`),
              h("span", null, "·"),
              h("span", null, fmtTime(analysis.duration || 0, 0)),
              h("span", null, "·"),
              h("span", null, relTime(analysis.createdAt)),
              analysis.model ? h("span", null, `· ${analysis.model}`) : null,
            ),
          ),
          scorePill(analysis.overall),
          h(
            "div",
            { class: "list-actions" },
            h(
              "button",
              {
                class: "btn sm ghost",
                type: "button",
                onclick: () => navigate("film", analysis.id),
              },
              "Open",
              icon("arrowRight", 12),
            ),
            h(
              "button",
              {
                class: "btn-icon",
                type: "button",
                title: "Delete breakdown",
                onclick: async () => {
                  const ok = await confirmDialog({
                    title: "Delete this breakdown?",
                    message: "The scorecard, checklist and extracted frames will be removed from this machine.",
                    confirmLabel: "Delete",
                    danger: true,
                  });
                  if (!ok) return;
                  try {
                    await api.deleteAnalysis(analysis.id);
                    toast("Breakdown deleted.", { kind: "good" });
                    await load();
                  } catch (error) {
                    toast(error.message, { kind: "bad" });
                  }
                },
              },
              icon("trash", 14),
            ),
          ),
        ),
      );
    }
    content.append(
      card({
        title: "Saved breakdowns",
        sub: `${filtered.length} shown · select two to compare`,
        iconName: "film",
        body: list,
      }),
    );
  }

  function shortTitle(title, limit = 26) {
    const clean = String(title || "Untitled breakdown");
    return clean.length > limit ? `${clean.slice(0, limit - 1).trimEnd()}…` : clean;
  }

  async function openCompare() {
    if (compareIds.length !== 2) {
      toast("Select exactly two breakdowns first.", { kind: "warn" });
      return;
    }
    try {
      const [first, second] = await Promise.all(compareIds.map((id) => api.analysis(id)));
      const left = first.analysis;
      const right = second.analysis;
      if (!left || !right) throw new Error("One of those breakdowns could not be loaded.");
      const rows = [
        ["Overall", Number(left.score?.overall) || 0, Number(right.score?.overall) || 0],
        ...DIMENSIONS.map((dimension) => [
          dimension.label,
          Number(left.score?.[dimension.key]) || 0,
          Number(right.score?.[dimension.key]) || 0,
        ]),
      ];
      const grid = h(
        "div",
        { class: "compare-grid" },
        h("div", { class: "cg-head" }, "Metric"),
        h("div", { class: "cg-head", title: left.title }, shortTitle(left.title)),
        h("div", { class: "cg-head", title: right.title }, shortTitle(right.title)),
        ...rows.flatMap(([label, leftValue, rightValue]) => [
          h("div", { class: "cg-head", style: "color:var(--text-2)" }, label),
          h(
            "div",
            { class: `cg-val ${leftValue > rightValue + 0.05 ? "cg-better" : leftValue < rightValue - 0.05 ? "cg-worse" : ""}`.trim() },
            fmtScore(leftValue),
          ),
          h(
            "div",
            { class: `cg-val ${rightValue > leftValue + 0.05 ? "cg-better" : rightValue < leftValue - 0.05 ? "cg-worse" : ""}`.trim() },
            fmtScore(rightValue),
          ),
        ]),
      );
      openModal({
        title: "Compare breakdowns",
        subtitle: "Green is better on that dimension.",
        width: "wide",
        content: h(
          "div",
          { class: "stack" },
          grid,
          h(
            "div",
            { class: "hint" },
            `${gameOf(left.game).name} vs ${gameOf(right.game).name} · ${relTime(left.createdAt)} vs ${relTime(
              right.createdAt,
            )}`,
          ),
          h(
            "button",
            {
              class: "btn sm",
              type: "button",
              style: "margin-top:4px;align-self:flex-start",
              onclick: () =>
                askCoach(
                  `Compare these two VOD reports and explain what changed between them.\n\nA (${left.title}, ${relTime(
                    left.createdAt,
                  )}): ${JSON.stringify(left.score)}\nB (${right.title}, ${relTime(right.createdAt)}): ${JSON.stringify(
                    right.score,
                  )}\n\nDiagnose the biggest delta and give me the next step.`,
                  { send: true },
                ),
            },
            icon("coach", 12),
            "Ask the coach about the difference",
          ),
        ),
      });
    } catch (error) {
      toast(error.message, { kind: "bad" });
    }
  }

  render();
  await load();

  cleanups.push(
    on("analyses", (value) => {
      if (Array.isArray(value) && value.length !== analyses.length) {
        analyses = value;
        render();
      }
    }),
    on("sessions", (value) => {
      if (Array.isArray(value) && value.length !== sessions.length) {
        sessions = value;
        render();
      }
    }),
  );

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
