import { h, icon } from "./dom.js";

const ICONS = { good: "check", bad: "alert", warn: "alert", info: "info" };

export function toast(message, options = {}) {
  const { kind = "info", title = "", timeout = 4200 } = options;
  const root = document.getElementById("toast-root");
  if (!root) return () => {};
  const node = h(
    "div",
    { class: `toast ${kind}`, role: "status" },
    icon(ICONS[kind] || ICONS.info, 16),
    h(
      "div",
      null,
      title ? h("strong", null, title) : null,
      h("div", null, String(message)),
    ),
  );
  root.append(node);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    node.classList.add("leaving");
    setTimeout(() => node.remove(), 200);
  };
  node.addEventListener("click", close);
  if (timeout > 0) setTimeout(close, timeout);
  return close;
}

export function toastError(message, title = "Something went wrong") {
  return toast(message, { kind: "bad", title, timeout: 7000 });
}
