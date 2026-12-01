import { clear, h, icon, isTyping } from "./dom.js";

let active = null;

export function openModal(options = {}) {
  const {
    title = "",
    subtitle = "",
    content = null,
    actions = [],
    width = "",
    dismissible = true,
    onClose = null,
    className = "",
  } = options;

  closeModal();

  const root = document.getElementById("modal-root");
  const previousFocus = document.activeElement;

  const head = h(
    "div",
    { class: "modal-head" },
    h(
      "div",
      { style: "min-width:0" },
      h("div", { class: "modal-title" }, title),
      subtitle ? h("div", { class: "modal-sub" }, subtitle) : null,
    ),
    dismissible
      ? h(
          "button",
          {
            class: "btn-icon",
            type: "button",
            "aria-label": "Close dialog",
            onclick: () => closeModal(),
          },
          icon("x", 17),
        )
      : null,
  );

  const foot = actions.length
    ? h(
        "div",
        { class: "modal-foot" },
        ...actions.map((action, index) => {
          const button = h(
            "button",
            {
              class: `btn ${action.variant || (index === actions.length - 1 ? "primary" : "quiet")}`,
              type: "button",
              disabled: action.disabled,
              onclick: () => action.onClick?.(closeModal),
            },
            action.icon ? icon(action.icon, 15) : null,
            action.label,
          );
          return button;
        }),
      )
    : null;

  const dialog = h(
    "div",
    {
      class: `modal ${width} ${className}`.trim(),
      role: "dialog",
      "aria-modal": "true",
      "aria-label": title || "Dialog",
      tabindex: "-1",
      onclick: (event) => event.stopPropagation(),
    },
    head,
    h(
      "div",
      { class: "modal-body" },
      content instanceof Node ? content : content ? h("p", { class: "muted" }, String(content)) : null,
    ),
    foot,
  );

  const backdrop = h(
    "div",
    {
      class: "modal-backdrop",
      onmousedown: (event) => {
        if (dismissible && event.target === backdrop) closeModal();
      },
    },
    dialog,
  );

  const onKeydown = (event) => {
    if (event.key === "Escape" && dismissible) {
      event.stopPropagation();
      closeModal();
    }
    if (event.key === "Tab") {
      const focusable = [...dialog.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((node) => node.offsetParent !== null);
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  document.getElementById("modal-root").append(backdrop);
  document.body.classList.add("no-scroll");
  document.addEventListener("keydown", onKeydown, true);

  active = {
    backdrop,
    onClose,
    onKeydown,
    previousFocus,
  };

  requestAnimationFrame(() => {
    const target = dialog.querySelector(
      "input, textarea, select, button.primary, button:not(.btn-icon)",
    );
    (target || dialog).focus?.();
  });

  return {
    close: () => closeModal(),
    dialog,
    body: dialog.querySelector(".modal-body"),
  };
}

export function closeModal() {
  if (!active) return;
  const { backdrop, onClose, onKeydown, previousFocus } = active;
  active = null;
  document.removeEventListener("keydown", onKeydown, true);
  backdrop.remove();
  if (!document.querySelector(".modal-backdrop")) document.body.classList.remove("no-scroll");
  if (previousFocus && typeof previousFocus.focus === "function") {
    try {
      previousFocus.focus();
    } catch (error) {
      /* ignore */
    }
  }
  onClose?.();
}

export function confirmDialog(options = {}) {
  const {
    title = "Are you sure?",
    message = "",
    confirmLabel = "Confirm",
    cancelLabel = "Cancel",
    danger = false,
  } = options;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    openModal({
      title,
      width: "narrow",
      content: h("p", { class: "muted", style: "font-size:13px;line-height:1.6" }, message),
      actions: [
        {
          label: cancelLabel,
          variant: "quiet",
          onClick: (close) => {
            finish(false);
            close();
          },
        },
        {
          label: confirmLabel,
          variant: danger ? "danger" : "primary",
          onClick: (close) => {
            finish(true);
            close();
          },
        },
      ],
      onClose: () => finish(false),
    });
  });
}

export function promptDialog(options = {}) {
  const {
    title = "Rename",
    label = "Name",
    value = "",
    placeholder = "",
    confirmLabel = "Save",
  } = options;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const input = h("input", {
      class: "input",
      value,
      placeholder,
      maxlength: "160",
      onkeydown: (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submit();
        }
      },
    });
    const modal = openModal({
      title,
      content: h("div", { class: "field" }, h("label", null, label), input),
      actions: [
        { label: "Cancel", variant: "quiet", onClick: (close) => { finish(null); close(); } },
        {
          label: confirmLabel,
          variant: "primary",
          onClick: (close) => {
            finish(input.value.trim());
            close();
          },
        },
      ],
      onClose: () => finish(null),
    });
    function submit() {
      finish(input.value.trim());
      modal.close();
    }
    setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  });
}
