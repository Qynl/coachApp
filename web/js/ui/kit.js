import { fmtScore, h, icon } from "../core/dom.js";

export function pageHead({ title, sub, iconName = "", actions = [] }) {
  return h(
    "div",
    { class: "view-head" },
    h(
      "div",
      { class: "view-head-main" },
      h(
        "h1",
        { class: "view-title" },
        iconName ? h("span", { class: "mark" }, icon(iconName, 18)) : null,
        h("span", null, title),
      ),
      sub ? h("p", { class: "view-sub" }, sub) : null,
    ),
    actions.length ? h("div", { class: "view-actions" }, ...actions) : null,
  );
}

export function card({ title = "", sub = "", iconName = "", actions = [], body = null, foot = null, className = "" }) {
  const head =
    title || actions.length
      ? h(
          "div",
          { class: "card-head" },
          h(
            "div",
            { class: "card-title", style: "min-width:0" },
            iconName ? icon(iconName, 16) : null,
            h("span", { style: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, title),
            sub ? h("span", { class: "card-sub" }, sub) : null,
          ),
          actions.length ? h("div", { class: "card-actions" }, ...actions) : null,
        )
      : null;
  return h(
    "section",
    { class: `card ${className}`.trim() },
    head,
    body ? h("div", { class: "card-body" }, body) : null,
    foot ? h("div", { class: "card-foot" }, ...foot) : null,
  );
}

export function emptyState({ iconName = "sparkles", title = "", text = "", action = null, compact = false }) {
  return h(
    "div",
    { class: `empty ${compact ? "compact" : ""}`.trim() },
    h("div", { class: "empty-art" }, icon(iconName, 24)),
    h("div", { class: "empty-title" }, title),
    text ? h("p", { class: "empty-text" }, text) : null,
    action || null,
  );
}

export function ring(value, { label = "score", size = "", max = 10 } = {}) {
  const percent = Math.max(0, Math.min(100, (Number(value) / max) * 100));
  return h(
    "div",
    { class: `ring ${size}`.trim(), style: `--value:${percent.toFixed(1)}` },
    h(
      "div",
      { class: "ring-inner" },
      h("div", { class: "ring-value" }, Number.isFinite(Number(value)) && Number(value) > 0 ? fmtScore(value) : "—"),
      h("div", { class: "ring-label" }, label),
    ),
  );
}

export function tag(text, kind = "") {
  return h("span", { class: `tag ${kind}`.trim() }, text);
}

export function pill(kind, text, extra = null) {
  return h("span", { class: `pill ${kind}`.trim() }, h("span", { class: "dot" }), text, extra);
}

export function field(label, control, hint = "") {
  return h(
    "div",
    { class: "field" },
    h("label", null, label),
    control,
    hint ? h("div", { class: "hint" }, hint) : null,
  );
}

export function sectionTitle(iconName, text) {
  return h("div", { class: "section-title" }, icon(iconName, 15), text);
}

export function dimBars(score, dimensions) {
  const wrapper = h("div", { class: "dims" });
  for (const dimension of dimensions) {
    const value = Number(score?.[dimension.key]);
    const width = Number.isFinite(value) ? Math.max(0, Math.min(100, value * 10)) : 0;
    wrapper.append(
      h(
        "div",
        { class: "dim-row" },
        h("span", { class: "dim-name" }, dimension.label),
        h("div", { class: "dim-track" }, h("div", { class: "dim-fill", style: `width:${width}%` })),
        h("span", { class: "dim-val" }, Number.isFinite(value) && value > 0 ? fmtScore(value) : "—"),
      ),
    );
  }
  return wrapper;
}

export function progressBar(percent) {
  return h(
    "div",
    { class: "progress-track" },
    h("div", { class: "progress-bar", style: `width:${Math.max(0, Math.min(100, percent))}%` }),
  );
}

export function skeleton(height = 14, width = "100%") {
  return h("div", { class: "skeleton", style: { height: `${height}px`, width } });
}

export function callout({ kind = "", iconName = "info", title = "", text = "", actions = [] }) {
  return h(
    "div",
    { class: `callout ${kind ? `callout--${kind}` : ""}`.trim() },
    icon(iconName, 16),
    h(
      "div",
      { class: "callout-body" },
      title ? h("div", { class: "callout-title" }, title) : null,
      h("div", null, text),
      actions.length ? h("div", { class: "row wrap", style: "margin-top:8px" }, ...actions) : null,
    ),
  );
}

export function switchControl({ checked, onChange, label }) {
  const input = h("input", {
    type: "checkbox",
    checked,
    onchange: (event) => onChange(event.target.checked),
  });
  return h(
    "label",
    { class: "switch" },
    input,
    h("span", { class: "switch-track" }),
    label ? h("span", { class: "switch-label" }, label) : null,
  );
}

export function segmented(options, value, onChange) {
  const wrapper = h("div", { class: "seg" });
  for (const option of options) {
    const node = h(
      "button",
      {
        type: "button",
        class: option.value === value ? "is-on" : "",
        onclick: () => onChange(option.value),
      },
      option.label,
    );
    wrapper.append(node);
  }
  return wrapper;
}

export function statBlock({ value, suffix = "", label, note = "", noteKind = "" }) {
  return h(
    "div",
    { class: "stat" },
    h("div", { class: "stat-value" }, value, suffix ? h("small", null, suffix) : null),
    h("div", { class: "stat-label" }, label),
    note ? h("div", { class: `stat-note ${noteKind}`.trim() }, note) : null,
  );
}

export function scorePill(value) {
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) return tag("unscored");
  const number = Number(value);
  const kind = number >= 7.5 ? "good" : number >= 5 ? "warn" : "bad";
  return tag(`${fmtScore(number)} / 10`, kind);
}
