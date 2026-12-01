import { clear, h, icon, isTyping } from "./dom.js";

let commands = [];
let overlay = null;
let filtered = [];
let activeIndex = 0;
let input = null;
let results = null;
let previousFocus = null;

export function setCommands(list) {
  commands = list.filter((command) => command && command.label);
}

function fuzzyScore(query, text) {
  if (!query) return 1;
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  let cursor = 0;
  let score = 0;
  let streak = 0;
  for (const char of needle) {
    const found = haystack.indexOf(char, cursor);
    if (found < 0) return 0;
    score += found === cursor ? 3 : 1;
    streak = found === cursor ? streak + 1 : 0;
    score += streak;
    cursor = found + 1;
  }
  return score - haystack.length * 0.01;
}

function filterCommands(query) {
  const scored = [];
  for (const command of commands) {
    const haystack = `${command.label} ${command.group || ""} ${command.hint || ""} ${(command.keywords || []).join(" ")}`;
    const score = fuzzyScore(query, haystack);
    if (score > 0) scored.push({ command, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 24).map((entry) => entry.command);
}

function render() {
  if (!results) return;
  clear(results);
  if (!filtered.length) {
    results.append(h("div", { class: "empty compact" }, h("div", { class: "empty-text" }, "No commands match that.")));
    return;
  }
  let group = "";
  filtered.forEach((command, index) => {
    if (command.group && command.group !== group) {
      group = command.group;
      results.append(h("div", { class: "palette-group" }, group));
    }
    const node = h(
      "button",
      {
        class: `palette-item ${index === activeIndex ? "is-on" : ""}`,
        type: "button",
        onmousemove: () => {
          if (activeIndex !== index) {
            activeIndex = index;
            render();
          }
        },
        onclick: () => run(command),
      },
      icon(command.icon || "sparkles", 15),
      h("span", null, command.label),
      command.hint ? h("span", { class: "palette-hint" }, command.hint) : null,
    );
    results.append(node);
  });
  const active = results.querySelector(".palette-item.is-on");
  if (active) active.scrollIntoView({ block: "nearest" });
}

function run(command) {
  closePalette();
  setTimeout(() => {
    try {
      command.run?.();
    } catch (error) {
      console.error("[palette]", error);
    }
  }, 20);
}

function onKeydown(event) {
  if (!overlay) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closePalette();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    activeIndex = Math.min(filtered.length - 1, activeIndex + 1);
    render();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    activeIndex = Math.max(0, activeIndex - 1);
    render();
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (filtered[activeIndex]) run(filtered[activeIndex]);
  }
}

export function openPalette(initialQuery = "") {
  if (overlay) {
    closePalette();
  }
  previousFocus = document.activeElement;
  input = h("input", {
    type: "text",
    placeholder: "Search views, actions, drills…",
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": "Command palette search",
    oninput: () => {
      filtered = filterCommands(input.value.trim());
      activeIndex = 0;
      render();
    },
  });
  results = h("div", { class: "palette-results", role: "listbox" });

  const palette = h(
    "div",
    { class: "palette", role: "dialog", "aria-modal": "true", "aria-label": "Command palette" },
    h("div", { class: "palette-search" }, icon("search", 17), input, h("kbd", null, "esc")),
    results,
    h(
      "div",
      { class: "palette-foot" },
      h("span", { class: "kbd-row" }, h("kbd", null, "↑"), h("kbd", null, "↓"), "navigate"),
      h("span", { class: "kbd-row" }, h("kbd", null, "↵"), "run"),
      h("span", { style: "margin-left:auto" }, `${commands.length} commands`),
    ),
  );

  overlay = h(
    "div",
    {
      class: "modal-backdrop",
      onmousedown: (event) => {
        if (event.target === overlay) closePalette();
      },
    },
    palette,
  );
  document.getElementById("modal-root").append(overlay);
  document.addEventListener("keydown", onKeydown, true);

  filtered = filterCommands(initialQuery);
  activeIndex = 0;
  render();
  input.value = initialQuery;
  requestAnimationFrame(() => input?.focus());
}

export function closePalette() {
  if (!overlay) return;
  document.removeEventListener("keydown", onKeydown, true);
  overlay.remove();
  overlay = null;
  input = null;
  results = null;
  if (previousFocus && typeof previousFocus.focus === "function") {
    try {
      previousFocus.focus();
    } catch (error) {
      /* ignore */
    }
  }
}

export function paletteOpen() {
  return Boolean(overlay);
}
