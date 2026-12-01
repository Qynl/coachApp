import { api } from "../core/api.js";
import { copyText, download, fmtScore, fmtTime, h, icon, relTime } from "../core/dom.js";
import { confirmDialog, openModal } from "../core/modal.js";
import { navigate } from "../core/nav.js";
import { emit, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { gameOf } from "../features/knowledge.js";
import { buildCoachReportPrompt, reportToMarkdown } from "../features/prompts.js";
import { askCoach } from "../features/handoff.js";
import { DIMENSIONS } from "../features/analyze.js";
import { radarChart, observeResize } from "../ui/charts.js";
import { card, dimBars, emptyState, ring, tag } from "../ui/kit.js";

function severityKind(severity) {
  return severity === "high" ? "bad" : severity === "low" ? "" : "warn";
}

export function renderReport(analysis, handlers = {}) {
  const report = analysis.report || {};
  const game = gameOf(analysis.game);
  const root = h("div", { class: "stack" });
  let chartCleanup = null;

  const radarCanvas = h("canvas");

  function scoreValue(key) {
    const value = Number(analysis.score?.[key]);
    return Number.isFinite(value) ? value : 0;
  }

  // Hero ---------------------------------------------------------------
  const hero = h(
    "div",
    { class: "report-hero" },
    h(
      "div",
      { class: "report-score" },
      ring(scoreValue("overall"), { label: "overall", size: "lg" }),
      h("span", { class: "of" }, "out of 10"),
    ),
    h(
      "div",
      { style: "min-width:0" },
      h(
        "div",
        { class: "eyebrow" },
        h("span", { class: "dot" }),
        `${report.fallback ? "ASSEMBLED REPORT" : "VOD BREAKDOWN"} · ${game.name.toUpperCase()}`,
      ),
      h("h2", { class: "report-headline" }, report.headline || analysis.title),
      h("p", { class: "report-verdict" }, report.verdict || "No summary was generated for this report."),
      h(
        "div",
        { class: "chips", style: "margin-top:10px" },
        tag(`${analysis.frameCount || analysis.frames.length} frames`, "accent"),
        tag(analysis.model || "unknown model"),
        tag(fmtTime(analysis.duration || 0, 1)),
        tag(relTime(analysis.createdAt)),
        report.fallback ? tag("synthesis fallback", "warn") : null,
      ),
    ),
    h(
      "div",
      { class: "row", style: "gap:5px;flex-wrap:wrap;justify-content:flex-end" },
      h(
        "button",
        { class: "btn sm", type: "button", onclick: copySummary },
        icon("copy", 13),
        "Copy",
      ),
      h(
        "button",
        { class: "btn sm", type: "button", onclick: exportMarkdown },
        icon("download", 13),
        "Export",
      ),
      h(
        "button",
        {
          class: "btn sm primary",
          type: "button",
          style: "background:linear-gradient(145deg,var(--accent),var(--accent-2))",
          onclick: () => handlers.onPresent?.(analysis),
        },
        icon("film", 13),
        "Make a film",
      ),
      h(
        "button",
        { class: "btn sm", type: "button", onclick: () => askCoach(buildCoachReportPrompt(analysis), { send: true }) },
        icon("coach", 13),
        "Coach me",
      ),
    ),
  );

  async function copySummary() {
    const text = reportToMarkdown(analysis);
    const ok = await copyText(text);
    toast(ok ? "Report copied as Markdown." : "Clipboard unavailable.", { kind: ok ? "good" : "warn" });
  }

  function exportMarkdown() {
    download(
      `${(analysis.title || "vod-breakdown").replace(/[^\w-]+/g, "-").toLowerCase()}.md`,
      reportToMarkdown(analysis),
      "text/markdown",
    );
    toast("Report exported.", { kind: "good" });
  }

  async function removeReport() {
    const ok = await confirmDialog({
      title: "Delete this breakdown?",
      message: "The report, its scores and the extracted frame images will be removed from this machine.",
      confirmLabel: "Delete breakdown",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteAnalysis(analysis.id);
      toast("Breakdown deleted.", { kind: "good" });
      await refreshDerived();
      handlers.onDeleted?.(analysis);
    } catch (error) {
      toast(error.message, { kind: "bad" });
    }
  }

  // Detail cards -------------------------------------------------------
  const radarCard = card({
    title: "Scorecard",
    sub: "Aim, positioning, movement, decisions",
    iconName: "gauge",
    body: h(
      "div",
      { class: "stack" },
      h("div", { class: "chart-wrap" }, h("div", { style: "height:214px" }, radarCanvas)),
      h(
        "div",
        { class: "dims", style: "margin-top:2px" },
        ...DIMENSIONS.map((dimension) => {
          const value = scoreValue(dimension.key);
          return h(
            "div",
            { class: "dim-row" },
            h("span", { class: "dim-name" }, dimension.label),
            h(
              "div",
              { class: "dim-track" },
              h("div", { class: "dim-fill", style: `width:${Math.max(0, Math.min(100, value * 10))}%` }),
            ),
            h("span", { class: "dim-val" }, value ? fmtScore(value) : "—"),
          );
        }),
      ),
    ),
  });

  const readCard = card({
    title: "The read",
    sub: "What is working, what is costing rounds",
    iconName: "brain",
    body: h(
      "div",
      { class: "stack", style: "gap:12px" },
      h(
        "div",
        null,
        h("div", { class: "label", style: "color:var(--good)" }, "Strengths"),
        report.strengths?.length
          ? h(
              "ul",
              { style: "margin:6px 0 0;padding-left:17px;font-size:12px;color:var(--text-2);line-height:1.6" },
              ...report.strengths.map((item) => h("li", null, item)),
            )
          : h("div", { class: "hint" }, "No strengths were recorded."),
      ),
      h(
        "div",
        null,
        h("div", { class: "label", style: "color:#ff97a2" }, "Weaknesses"),
        report.weaknesses?.length
          ? h(
              "ul",
              { style: "margin:6px 0 0;padding-left:17px;font-size:12px;color:var(--text-2);line-height:1.6" },
              ...report.weaknesses.map((item) => h("li", null, item)),
            )
          : h("div", { class: "hint" }, "No weaknesses were recorded."),
      ),
      report.focus
        ? h(
            "div",
            { class: "callout callout--good", style: "margin-top:2px" },
            icon("target", 16),
            h(
              "div",
              { class: "callout-body" },
              h("div", { class: "callout-title" }, "Next-session focus"),
              h("div", null, report.focus),
            ),
          )
        : null,
    ),
    foot: [
      h(
        "button",
        { class: "btn sm quiet", type: "button", onclick: copySummary },
        icon("copy", 12),
        "Copy report",
      ),
      h(
        "button",
        { class: "btn sm ghost", type: "button", onclick: openCompare },
        icon("compare", 12),
        "Compare",
      ),
    ],
  });

  // Mistakes + highlights ------------------------------------------------
  const mistakesCard = card({
    title: "Mistake reel",
    sub: `${report.mistakes?.length || 0} patterns flagged`,
    iconName: "alert",
    body: report.mistakes?.length
      ? h(
          "div",
          { class: "stack", style: "gap:8px" },
          ...report.mistakes.map((mistake) =>
            h(
              "div",
              { class: "mistake" },
              h(
                "div",
                { class: "mistake-top" },
                h("span", { class: "mistake-title" }, mistake.title),
                tag(mistake.severity || "medium", severityKind(mistake.severity)),
              ),
              mistake.detail ? h("div", { class: "mistake-detail" }, mistake.detail) : null,
              mistake.fix
                ? h("div", { class: "mistake-fix" }, h("b", null, "Fix"), h("span", null, mistake.fix))
                : null,
            ),
          ),
        )
      : emptyState({
          iconName: "shieldCheck",
          title: "No mistakes flagged",
          text: "The model did not see a clear error in these frames. Review the frame notes anyway.",
          compact: true,
        }),
  });

  const highlightsCard = card({
    title: "Highlight reel",
    sub: `${report.highlights?.length || 0} winning patterns`,
    iconName: "trophy",
    body: report.highlights?.length
      ? h(
          "div",
          { class: "stack", style: "gap:8px" },
          ...report.highlights.map((highlight) =>
            h(
              "div",
              { class: "highlight" },
              h("div", { class: "mistake-title" }, highlight.title),
              highlight.detail ? h("div", { class: "mistake-detail" }, highlight.detail) : null,
            ),
          ),
        )
      : emptyState({
          iconName: "trophy",
          title: "No highlights flagged",
          text: "Extract more frames around your best fights next time.",
          compact: true,
        }),
    foot: [
      h(
        "button",
        {
          class: "btn sm",
          type: "button",
          onclick: () =>
            askCoach(
              `Review the strengths from this VOD report and tell me how to turn them into a repeatable round plan.\n\nHeadline: ${
                report.headline || analysis.title
              }\nStrengths: ${(report.strengths || []).join("; ") || "none recorded"}`,
              { send: true },
            ),
        },
        icon("sparkles", 12),
        "Turn into a plan",
      ),
    ],
  });

  // Checklist -----------------------------------------------------------
  const checklistBody = h("div");
  const checklistCard = card({
    title: "Next-session checklist",
    sub: "Tick these off as you land them",
    iconName: "list",
    body: checklistBody,
    foot: [
      h(
        "button",
        {
          class: "btn sm quiet",
          type: "button",
          onclick: () =>
            askCoach(
              `Turn this VOD checklist into a 3-block session plan for my next play session, with a pass standard for each block.\n\n${(
                analysis.checklist || []
              )
                .map((item, index) => `${index + 1}. ${item.label}`)
                .join("\n")}`,
              { send: true },
            ),
        },
        icon("coach", 12),
        "Turn into a session plan",
      ),
      h(
        "button",
        { class: "btn sm danger", style: "margin-left:auto", type: "button", onclick: removeReport },
        icon("trash", 12),
        "Delete",
      ),
    ],
  });

  function paintChecklist() {
    checklistBody.textContent = "";
    const items = analysis.checklist || [];
    if (!items.length) {
      checklistBody.append(
        emptyState({
          iconName: "list",
          title: "No checklist generated",
          text: "The model did not return concrete actions. Ask the coach to turn the mistakes into a checklist.",
          compact: true,
        }),
      );
      return;
    }
    const done = items.filter((item) => item.done).length;
    checklistBody.append(
      h(
        "div",
        { class: "row", style: "justify-content:space-between;margin-bottom:4px" },
        h("span", { class: "hint" }, `${done} of ${items.length} complete`),
        h("span", { class: "mono" }, `${Math.round((done / items.length) * 100)}%`),
      ),
    );
    items.forEach((item, index) => {
      const row = h(
        "div",
        { class: `check-item ${item.done ? "is-done" : ""}`.trim() },
        h(
          "button",
          {
            class: "check-box",
            type: "button",
            "aria-label": item.done ? "Mark incomplete" : "Mark complete",
            onclick: () => toggleChecklist(index),
          },
          icon("check", 11),
        ),
        h(
          "label",
          { class: "check-label", onclick: () => toggleChecklist(index) },
          item.label,
        ),
      );
      checklistBody.append(row);
    });
  }

  async function toggleChecklist(index) {
    const items = (analysis.checklist || []).map((item, itemIndex) =>
      itemIndex === index ? { ...item, done: !item.done } : item,
    );
    analysis.checklist = items;
    paintChecklist();
    try {
      await api.patchAnalysis(analysis.id, { checklist: items });
      handlers.onUpdate?.(analysis);
    } catch (error) {
      toast("Could not save the checklist state: " + error.message, { kind: "bad" });
    }
  }

  // Frames --------------------------------------------------------------
  const framesCard = card({
    title: "Frame-by-frame",
    sub: `${analysis.frames?.length || 0} extracted frames`,
    iconName: "image",
    body: h(
      "div",
      { class: "stack", style: "gap:10px" },
      ...(analysis.frames || []).map((frame, index) => frameRow(frame, index)),
    ),
  });

  function frameRow(frame, index) {
    const data = frame.analysis || {};
    const notes = h("div", { class: "stack", style: "gap:4px;margin-top:7px" });
    let open = false;
    const toggle = h(
      "button",
      { class: "btn sm ghost", type: "button", style: "margin-top:6px" },
      "Show frame notes",
      icon("chevronDown", 12),
    );
    toggle.addEventListener("click", () => {
      open = !open;
      notes.classList.toggle("hidden", !open);
      toggle.textContent = open ? "Hide frame notes" : "Show frame notes";
      toggle.append(icon("chevronDown", 12));
    });
    notes.classList.add("hidden");

    const image = h("img", {
      src: frame.url || "",
      alt: `Frame ${index + 1} at ${fmtTime(frame.time || 0, 1)}`,
      loading: "lazy",
      onclick: () => openLightbox(frame.url, index),
    });

    const scores = h(
      "div",
      { class: "fr-scores" },
      ...["crosshair", "positioning", "movement", "loadout"]
        .map((key) => {
          const dimension = data[key];
          if (!dimension || !Number(dimension.score)) return null;
          const label = key === "crosshair" ? "aim" : key === "loadout" ? "loadout" : key;
          return tag(`${label} ${dimension.score}`, Number(dimension.score) >= 7 ? "good" : Number(dimension.score) <= 4 ? "bad" : "");
        })
        .filter(Boolean),
    );

    if (data.mistakes?.length) {
      notes.append(
        h(
          "ul",
          { class: "fr-issues" },
          ...data.mistakes.map((mistake) =>
            h(
              "li",
              null,
              h("strong", { style: "color:var(--text)" }, mistake.title || "Issue"),
              mistake.detail ? ` — ${mistake.detail}` : "",
            ),
          ),
        ),
      );
    }
    if (data.highlights?.length) {
      notes.append(
        h(
          "div",
          { class: "hint", style: "color:var(--good)" },
          ...data.highlights.map((highlight) => h("div", null, `+ ${highlight.title}${highlight.detail ? ` — ${highlight.detail}` : ""}`)),
        ),
      );
    }
    if (data.drill) {
      notes.append(h("div", { class: "hint" }, `Drill: ${data.drill}`));
    }
    if (frame.error) {
      notes.append(h("div", { class: "hint error" }, `Frame error: ${frame.error}`));
    }

    return h(
      "div",
      { class: "frame-report" },
      h(
        "div",
        null,
        image,
        h("div", { class: "hint", style: "text-align:center;margin-top:4px" }, fmtTime(frame.time || 0, 1)),
      ),
      h(
        "div",
        { style: "min-width:0" },
        h(
          "div",
          { class: "fr-title" },
          `Frame ${index + 1}`,
          data.tags?.length ? tag(data.tags[0]) : null,
        ),
        h("div", { class: "fr-summary" }, data.summary || frame.error || "No observation recorded for this frame."),
        scores,
        toggle,
        notes,
      ),
    );
  }

  function openLightbox(url, index) {
    if (!url) return;
    const previousFocus = document.activeElement;
    let backdrop = null;
    const close = () => {
      document.removeEventListener("keydown", onKey, true);
      backdrop?.remove();
      try {
        previousFocus?.focus?.();
      } catch (error) {
        /* focus target may be gone */
      }
    };
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    backdrop = h(
      "div",
      {
        class: "lightbox",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": `Frame ${index + 1}`,
        tabindex: "-1",
        onclick: close,
      },
      h("img", { src: url, alt: `Frame ${index + 1}` }),
    );
    document.body.append(backdrop);
    document.addEventListener("keydown", onKey, true);
    backdrop.focus?.();
  }

  root.append(
    hero,
    h(
      "div",
      { class: "grid grid-2" },
      radarCard,
      readCard,
    ),
    h("div", { class: "grid grid-2" }, mistakesCard, highlightsCard),
    checklistCard,
    framesCard,
  );

  paintChecklist();

  requestAnimationFrame(() => {
    if (!radarCanvas.isConnected) return;
    const draw = () =>
      radarChart(
        radarCanvas,
        DIMENSIONS.map((dimension) => ({
          label: dimension.label,
          value: scoreValue(dimension.key),
        })),
        { height: 214 },
      );
    draw();
    chartCleanup = observeResize(radarCanvas, draw);
  });

  // Comparison ----------------------------------------------------------
  async function openCompare() {
    try {
      const payload = await api.analyses({ limit: 40 });
      const candidates = (payload.analyses || []).filter((item) => item.id !== analysis.id);
      const list = h("div", { class: "stack", style: "gap:6px" });
      if (!candidates.length) {
        list.append(
          emptyState({
            iconName: "compare",
            title: "Nothing to compare yet",
            text: "Run a second breakdown and compare the two scorecards side by side.",
            compact: true,
          }),
        );
      }
      for (const candidate of candidates) {
        list.append(
          h(
            "button",
            {
              class: "saved-item",
              type: "button",
              style: "text-align:left",
              onclick: async () => {
                modal.close();
                await showComparison(candidate.id);
              },
            },
            tag(candidate.game === "minecraft" ? "MC" : "RV"),
            h(
              "div",
              { class: "si-main" },
              h("div", { class: "si-title" }, candidate.title),
              h("div", { class: "si-meta" }, `${relTime(candidate.createdAt)} · score ${fmtScore(candidate.overall || 0)}`),
            ),
            icon("chevronRight", 14),
          ),
        );
      }
      const modal = openModal({
        title: "Compare with another breakdown",
        subtitle: "Same-game comparisons are the most useful.",
        content: list,
        width: "narrow",
      });
    } catch (error) {
      toast(error.message, { kind: "bad" });
    }
  }

  async function showComparison(otherId) {
    try {
      const payload = await api.analysis(otherId);
      const other = payload.analysis;
      if (!other) return;
      const rows = [
        ["Overall", Number(analysis.score?.overall) || 0, Number(other.score?.overall) || 0],
        ...DIMENSIONS.map((dimension) => [
          dimension.label,
          Number(analysis.score?.[dimension.key]) || 0,
          Number(other.score?.[dimension.key]) || 0,
        ]),
      ];
      const grid = h(
        "div",
        { class: "compare-grid" },
        h("div", { class: "cg-head" }, "Metric"),
        h("div", { class: "cg-head" }, "This report"),
        h("div", { class: "cg-head" }, other.title.slice(0, 30)),
        ...rows.flatMap(([label, left, right]) => [
          h("div", { class: "cg-head", style: "color:var(--text-2)" }, label),
          h("div", { class: `cg-val ${left >= right + 0.1 ? "cg-better" : left <= right - 0.1 ? "cg-worse" : ""}`.trim() }, fmtScore(left)),
          h("div", { class: `cg-val ${right >= left + 0.1 ? "cg-better" : right <= left - 0.1 ? "cg-worse" : ""}`.trim() }, fmtScore(right)),
        ]),
      );
      openModal({
        title: "Side-by-side comparison",
        subtitle: "Green is better on that dimension. Differences under 0.1 count as even.",
        content: h(
          "div",
          { class: "stack" },
          grid,
          h(
            "div",
            { class: "row", style: "margin-top:12px" },
            h(
              "button",
              {
                class: "btn sm",
                type: "button",
                onclick: () => {
                  askCoach(
                    `Compare these two VOD reports and tell me what changed between them.\n\nREPORT A (${analysis.title}): ${JSON.stringify(
                      analysis.score,
                    )}\nREPORT B (${other.title}): ${JSON.stringify(other.score)}\n\nExplain the deltas and what to change next.`,
                    { send: true },
                  );
                },
              },
              icon("coach", 13),
              "Ask the coach about the delta",
            ),
          ),
        ),
        width: "wide",
      });
    } catch (error) {
      toast(error.message, { kind: "bad" });
    }
  }

  return {
    el: root,
    destroy: () => chartCleanup?.(),
  };
}

export async function refreshDerived() {
  try {
    const [analyses, progress] = await Promise.all([api.analyses({ limit: 40 }), api.progress()]);
    if (analyses?.analyses) state.analyses = analyses.analyses;
    if (progress) state.progress = progress;
    emit("analyses", state.analyses);
    emit("progress", progress);
  } catch (error) {
    console.error("[refresh]", error);
  }
}
