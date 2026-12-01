import { api } from "../core/api.js";
import { clear, fmtClock, h, icon } from "../core/dom.js";
import { toast } from "../core/toast.js";

function beep(frequency = 660, ms = 160) {
  try {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start();
    oscillator.stop(ctx.currentTime + ms / 1000 + 0.02);
    setTimeout(() => ctx.close().catch(() => {}), ms + 250);
  } catch (error) {
    /* audio is a nicety, never a requirement */
  }
}

/**
 * Full-screen drill timer. Accepts one or more blocks:
 *   { drill: {id, title, steps[], why}, minutes }
 */
export function openDrillTimer({ blocks, game, routineName = "", onLogged }) {
  if (!blocks?.length) return;
  const runName = routineName || blocks[0].drill.title;
  const totalMinutes = blocks.reduce((sum, block) => sum + block.minutes, 0);
  let index = 0;
  let remaining = blocks[0].minutes * 60;
  let running = true;
  let interval = null;
  let finished = false;

  const timeEl = h("div", { class: "timer-time" }, fmtClock(remaining));
  const phaseEl = h("div", { class: "timer-phase" }, blocks.length > 1 ? `Block 1 of ${blocks.length}` : "Focus block");
  const titleEl = h("div", { class: "timer-title" }, blocks[0].drill.title);
  const stepsEl = h("ol", { class: "timer-steps" });
  const routineEl = h("div", { class: "routine-list" });
  const pauseBtn = h(
    "button",
    { class: "btn", type: "button", onclick: () => toggle() },
    icon("pause", 15),
    "Pause",
  );
  const skipBtn = h(
    "button",
    { class: "btn quiet", type: "button", onclick: () => advance(true) },
    "Skip block",
  );
  const finishBtn = h(
    "button",
    { class: "btn primary", type: "button", onclick: () => complete() },
    icon("check", 15),
    "Finish drill",
  );
  const exitBtn = h(
    "button",
    { class: "btn ghost", type: "button", onclick: () => close() },
    "Exit",
  );

  const actions = h("div", { class: "timer-actions" }, pauseBtn, skipBtn, finishBtn, exitBtn);
  const card = h(
    "div",
    { class: "timer-card", role: "dialog", "aria-modal": "true", "aria-label": "Drill timer" },
    phaseEl,
    h("div", { class: "timer-ring" }, h("div", null, timeEl, h("div", { class: "muted tiny", style: "text-align:center" }, "remaining"))),
    titleEl,
    stepsEl,
    routineEl,
    actions,
  );
  const backdrop = h(
    "div",
    {
      class: "timer-backdrop",
      onmousedown: (event) => {
        if (event.target === backdrop) close();
      },
    },
    card,
  );

  function paint() {
    if (finished) return;
    const ringEl = card.querySelector(".timer-ring");
    const blockSeconds = Math.max(1, blocks[index].minutes * 60);
    const progress = Math.max(0, Math.min(1, remaining / blockSeconds));
    ringEl.style.setProperty("--value", String(Math.round(progress * 100)));
    timeEl.textContent = fmtClock(remaining);
    phaseEl.textContent =
      blocks.length > 1 ? `Block ${index + 1} of ${blocks.length} · ${fmtClock(totalMinutes * 60)} total` : "Focus block";
    titleEl.textContent = blocks[index].drill.title;
    clear(stepsEl);
    for (const step of blocks[index].drill.steps || []) {
      stepsEl.append(h("li", null, step));
    }
    clear(routineEl);
    if (blocks.length > 1) {
      blocks.forEach((block, blockIndex) => {
        routineEl.append(
          h(
            "div",
            {
              class: "routine-item",
              style:
                blockIndex === index
                  ? "border-color:rgba(var(--accent-rgb),.4);background:rgba(var(--accent-rgb),.07)"
                  : "",
            },
            h("span", { class: "ri-time" }, `${block.minutes} min`),
            h("span", { style: "flex:1" }, block.drill.title),
            blockIndex < index ? icon("check", 13) : null,
          ),
        );
      });
    }
    skipBtn.disabled = blocks.length === 1;
  }

  function tick() {
    if (!running || finished) return;
    remaining -= 1;
    if (remaining <= 0) {
      beep(780, 220);
      setTimeout(() => beep(980, 220), 260);
      advance(false);
      return;
    }
    paint();
  }

  function advance(skipped) {
    if (finished) return;
    if (index + 1 >= blocks.length) {
      complete();
      return;
    }
    if (!skipped) toast(`Block complete — ${blocks[index].drill.title}`, { kind: "good", timeout: 2600 });
    index += 1;
    remaining = blocks[index].minutes * 60;
    running = true;
    pauseBtn.innerHTML = "";
    pauseBtn.append(icon("pause", 15), document.createTextNode("Pause"));
    paint();
  }

  function toggle() {
    running = !running;
    pauseBtn.innerHTML = "";
    pauseBtn.append(
      icon(running ? "pause" : "play", 15),
      document.createTextNode(running ? "Pause" : "Resume"),
    );
    paint();
  }

  function complete() {
    if (finished) return;
    finished = true;
    running = false;
    if (interval) clearInterval(interval);
    beep(880, 240);
    exitBtn.remove();
    pauseBtn.remove();
    skipBtn.remove();
    finishBtn.remove();
    clear(stepsEl);
    clear(routineEl);
    phaseEl.textContent = "Session complete";
    titleEl.textContent = runName;
    timeEl.textContent = "00:00";
    const ringEl = card.querySelector(".timer-ring");
    ringEl?.style.setProperty("--value", "0");
    const repsInput = h("input", {
      class: "input",
      type: "number",
      min: "1",
      max: "99",
      value: "1",
      style: "width:78px",
    });
    const noteInput = h("input", {
      class: "input",
      type: "text",
      placeholder: "Optional note: what felt hard?",
      maxlength: "180",
    });
    const logBtn = h(
      "button",
      { class: "btn primary", type: "button" },
      icon("check", 15),
      "Log drill",
    );
    logBtn.addEventListener("click", async () => {
      logBtn.disabled = true;
      logBtn.innerHTML = "";
      logBtn.append(h("span", { class: "spin" }), document.createTextNode("Logging"));
      try {
        await api.logDrill({
          drillId: blocks[0].drill.id || "custom-routine",
          game: game || blocks[0].drill.game,
          title: runName,
          reps: Math.max(1, Number(repsInput.value) || 1),
          minutes: totalMinutes,
          note: noteInput.value.slice(0, 200),
        });
        toast("Drill logged — it now counts toward your streak.", { kind: "good" });
        close();
        onLogged?.();
      } catch (error) {
        logBtn.disabled = false;
        logBtn.textContent = "Log drill";
        toast(error.message, { kind: "bad" });
      }
    });
    actions.append(
      h("div", { class: "row wrap", style: "justify-content:center;width:100%" }, h("span", { class: "label" }, "Reps"), repsInput),
      noteInput,
      logBtn,
    );
  }

  const previousFocus = document.activeElement;

  function close() {
    running = false;
    if (interval) clearInterval(interval);
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    document.body.classList.remove("no-scroll");
    try {
      previousFocus?.focus?.();
    } catch (error) {
      /* focus target may be gone */
    }
  }

  function onKey(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      const focusable = [...backdrop.querySelectorAll('button:not([disabled]), input:not([disabled]), [href]')].filter(
        (node) => node.offsetParent !== null,
      );
      if (!focusable.length) {
        event.preventDefault();
        backdrop.focus?.();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!backdrop.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    } else if (event.code === "Space" && event.target === document.body) {
      event.preventDefault();
      toggle();
    }
  }

  document.getElementById("modal-root").append(backdrop);
  document.body.classList.add("no-scroll");
  document.addEventListener("keydown", onKey, true);
  interval = setInterval(tick, 1000);
  paint();
  requestAnimationFrame(() => backdrop.querySelector("button.primary, button")?.focus());

  return { close };
}
