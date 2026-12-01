import { clamp, fmtTime, h } from "../core/dom.js";

/**
 * Interactive timeline trimmer: filmstrip canvas, dual handles, draggable
 * selection, playhead and extracted-frame markers.
 */
export function createTrimmer({ lab, onChange, onSeek }) {
  const canvas = h("canvas");
  const shadeLeft = h("div", { class: "trim-shade", style: "left:0;width:0" });
  const shadeRight = h("div", { class: "trim-shade", style: "right:0;width:0" });
  const windowEl = h("div", { class: "trim-window" });
  const handleIn = h("div", { class: "trim-handle", dataset: { handle: "in" }, tabindex: "0", role: "slider", "aria-label": "Trim start" });
  const handleOut = h("div", { class: "trim-handle", dataset: { handle: "out" }, tabindex: "0", role: "slider", "aria-label": "Trim end" });
  const playhead = h("div", { class: "trim-playhead" });
  const markersLayer = h("div", { style: "position:absolute;inset:0;pointer-events:none" });
  const inLabel = h("span", null, "0:00.0");
  const outLabel = h("span", null, "0:00.0");
  const lengthLabel = h("span", { class: "muted tiny" }, "0s selected");

  const root = h(
    "div",
    {
      class: "trim",
      tabindex: "0",
      "aria-label": "Trim range. Press I and O to set the in and out points.",
    },
    canvas,
    shadeLeft,
    shadeRight,
    windowEl,
    handleIn,
    handleOut,
    playhead,
    markersLayer,
  );

  const times = h(
    "div",
    { class: "trim-times" },
    h("span", { class: "timecode" }, h("b", null, "IN"), inLabel),
    h("span", { class: "timecode" }, h("b", null, "OUT"), outLabel),
    lengthLabel,
    h(
      "div",
      { class: "spacer" },
    ),
    h(
      "button",
      {
        class: "btn sm quiet",
        type: "button",
        title: "Set the in point at the playhead (I)",
        onclick: () => setIn(lab.video.currentTime),
      },
      "Set in",
    ),
    h(
      "button",
      {
        class: "btn sm quiet",
        type: "button",
        title: "Set the out point at the playhead (O)",
        onclick: () => setOut(lab.video.currentTime),
      },
      "Set out",
    ),
  );

  const wrapper = h("div", null, root, times);

  let dragging = null;
  let dragStartX = 0;
  let dragRange = null;

  const duration = () => lab.duration || 1;
  const toPercent = (time) => clamp((time / duration()) * 100, 0, 100);
  const fromClientX = (clientX) => {
    const rect = root.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return ratio * duration();
  };

  function paint() {
    const { start, end } = lab.range;
    const startPct = toPercent(start);
    const endPct = toPercent(end);
    shadeLeft.style.width = `${startPct}%`;
    shadeRight.style.width = `${Math.max(0, 100 - endPct)}%`;
    windowEl.style.left = `${startPct}%`;
    windowEl.style.width = `${Math.max(0, endPct - startPct)}%`;
    handleIn.style.left = `${startPct}%`;
    handleOut.style.left = `${endPct}%`;
    playhead.style.left = `${toPercent(lab.video.currentTime || 0)}%`;
    inLabel.textContent = fmtTime(start, 1);
    outLabel.textContent = fmtTime(end, 1);
    const seconds = Math.max(0, end - start);
    lengthLabel.textContent = `${seconds.toFixed(1)}s selected`;
    handleIn.setAttribute("aria-valuenow", start.toFixed(1));
    handleIn.setAttribute("aria-valuemax", duration().toFixed(1));
    handleOut.setAttribute("aria-valuenow", end.toFixed(1));
    handleOut.setAttribute("aria-valuemax", duration().toFixed(1));

    markersLayer.textContent = "";
    for (const marker of lab.markers) {
      markersLayer.append(
        h("div", { class: "trim-marker", style: { left: `${toPercent(marker)}%` } }),
      );
    }
  }

  function commit() {
    paint();
    onChange?.(lab.range);
  }

  function setIn(time) {
    const value = clamp(time, 0, lab.range.end - 0.2);
    lab.setRange(value, lab.range.end);
    lab.seek(value);
    commit();
  }

  function setOut(time) {
    const value = clamp(time, lab.range.start + 0.2, duration());
    lab.setRange(lab.range.start, value);
    lab.seek(value);
    commit();
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    const handle = event.target.closest("[data-handle]")?.dataset.handle;
    if (handle === "in") dragging = "in";
    else if (handle === "out") dragging = "out";
    else if (event.target.closest(".trim-window")) dragging = "window";
    else {
      const at = fromClientX(event.clientX);
      lab.seek(at);
      onSeek?.(at);
      paint();
      return;
    }
    dragStartX = event.clientX;
    dragRange = { ...lab.range };
    event.preventDefault();
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp, { once: true });
  }

  function onPointerMove(event) {
    if (!dragging) return;
    const rect = root.getBoundingClientRect();
    const delta = ((event.clientX - dragStartX) / Math.max(1, rect.width)) * duration();
    if (dragging === "in") {
      const next = clamp(dragRange.start + delta, 0, lab.range.end - 0.2);
      lab.setRange(next, lab.range.end);
    } else if (dragging === "out") {
      const next = clamp(dragRange.end + delta, lab.range.start + 0.2, duration());
      lab.setRange(lab.range.start, next);
    } else {
      const span = dragRange.end - dragRange.start;
      let start = dragRange.start + delta;
      start = clamp(start, 0, Math.max(0, duration() - span));
      lab.setRange(start, start + span);
    }
    paint();
  }

  function onPointerUp() {
    if (!dragging) return;
    dragging = null;
    document.removeEventListener("pointermove", onPointerMove);
    commit();
  }

  function onKeyDown(event) {
    const step = event.shiftKey ? 0.1 : 1;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      lab.seek(lab.video.currentTime - step);
      paint();
      onSeek?.(lab.video.currentTime);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      lab.seek(lab.video.currentTime + step);
      paint();
      onSeek?.(lab.video.currentTime);
    } else if (event.key === "i" || event.key === "I") {
      event.preventDefault();
      setIn(lab.video.currentTime);
    } else if (event.key === "o" || event.key === "O") {
      event.preventDefault();
      setOut(lab.video.currentTime);
    }
  }

  root.addEventListener("pointerdown", onPointerDown);
  root.addEventListener("keydown", onKeyDown);
  lab.video.addEventListener("timeupdate", paint);

  paint();

  return {
    el: wrapper,
    canvas,
    refresh: paint,
    setIn,
    setOut,
    destroy() {
      lab.video.removeEventListener("timeupdate", paint);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerup", onPointerUp);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("keydown", onKeyDown);
    },
  };
}
