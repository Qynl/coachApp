import { h } from "../core/dom.js";
import { openModal } from "../core/modal.js";

export const SHORTCUTS = [
  { keys: ["⌘", "K"], label: "Command palette" },
  { keys: ["Alt", "1–8"], label: "Jump to a view" },
  { keys: ["?"], label: "Open this sheet" },
  { keys: ["/"], label: "Focus the coach composer" },
  { keys: ["Enter"], label: "Send a message" },
  { keys: ["Shift", "Enter"], label: "New line in the composer" },
  { keys: ["Space"], label: "Play / pause footage (Film Room)" },
  { keys: ["F"], label: "Add a frame marker (Film Room)" },
  { keys: ["A"], label: "Run the AI breakdown (Film Room)" },
  { keys: ["I"], label: "Set the trim in point" },
  { keys: ["O"], label: "Set the trim out point" },
  { keys: ["Esc"], label: "Close a dialog or the slash menu" },
];

export function shortcutGrid() {
  return h(
    "div",
    { class: "shortcuts-grid" },
    ...SHORTCUTS.map((shortcut) =>
      h(
        "div",
        { class: "shortcut" },
        h("span", null, shortcut.label),
        h("span", { class: "sc-keys" }, ...shortcut.keys.map((key) => h("kbd", null, key))),
      ),
    ),
  );
}

export function openShortcutsModal() {
  openModal({
    title: "Keyboard workflow",
    subtitle: "Built for people who play with their hands on the keys.",
    content: h(
      "div",
      { class: "stack" },
      shortcutGrid(),
      h(
        "div",
        { class: "hint", style: "margin-top:6px" },
        "Shortcuts are ignored while you are typing in a field, so they never eat a message.",
      ),
    ),
  });
}
