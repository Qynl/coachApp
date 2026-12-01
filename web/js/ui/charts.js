/** Canvas charts with no dependencies, crisp on high-DPI screens. */

function colors() {
  const styles = getComputedStyle(document.documentElement);
  return {
    accent: styles.getPropertyValue("--accent").trim() || "#ff3d63",
    accent2: styles.getPropertyValue("--accent-2").trim() || "#ff8a3d",
    text: styles.getPropertyValue("--text").trim() || "#eef1f8",
    text2: styles.getPropertyValue("--text-2").trim() || "#a6aec2",
    text3: styles.getPropertyValue("--text-3").trim() || "#6d768c",
    line: "rgba(255,255,255,0.08)",
  };
}

function withAlpha(hex, alpha) {
  const value = hex.replace("#", "");
  if (value.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function setup(canvas, height) {
  const width = Math.max(160, canvas.clientWidth || canvas.parentElement?.clientWidth || 320);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

export function observeResize(canvas, redraw) {
  if (typeof ResizeObserver === "undefined") return () => {};
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      try {
        redraw();
      } catch (error) {
        console.error("[chart]", error);
      }
    });
  });
  observer.observe(canvas);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}

export function radarChart(canvas, items, options = {}) {
  const { max = 10, height = 210 } = options;
  const { ctx, width } = setup(canvas, height);
  const palette = colors();
  const count = Math.max(3, items.length);
  const centerX = width / 2;
  const centerY = height / 2 + 4;
  const radius = Math.min(width, height) / 2 - 34;
  if (radius <= 10) return;

  const angle = (index) => -Math.PI / 2 + (index * Math.PI * 2) / count;

  // Grid rings
  for (let ring = 1; ring <= 4; ring += 1) {
    const r = (radius * ring) / 4;
    ctx.beginPath();
    for (let index = 0; index < count; index += 1) {
      const x = centerX + Math.cos(angle(index)) * r;
      const y = centerY + Math.sin(angle(index)) * r;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = ring === 4 ? "rgba(255,255,255,0.14)" : palette.line;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Spokes
  for (let index = 0; index < count; index += 1) {
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.lineTo(centerX + Math.cos(angle(index)) * radius, centerY + Math.sin(angle(index)) * radius);
    ctx.strokeStyle = palette.line;
    ctx.stroke();
  }

  const values = items.map((item) => Math.max(0, Math.min(max, Number(item.value) || 0)));
  const gradient = ctx.createRadialGradient(centerX, centerY, 6, centerX, centerY, radius);
  gradient.addColorStop(0, withAlpha(palette.accent, 0.42));
  gradient.addColorStop(1, withAlpha(palette.accent, 0.08));

  ctx.beginPath();
  values.forEach((value, index) => {
    const r = (radius * value) / max;
    const x = centerX + Math.cos(angle(index)) * r;
    const y = centerY + Math.sin(angle(index)) * r;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  values.forEach((value, index) => {
    const r = (radius * value) / max;
    const x = centerX + Math.cos(angle(index)) * r;
    const y = centerY + Math.sin(angle(index)) * r;
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
  });

  // Labels
  ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  items.forEach((item, index) => {
    const labelAngle = angle(index);
    const x = centerX + Math.cos(labelAngle) * (radius + 17);
    const y = centerY + Math.sin(labelAngle) * (radius + 15);
    ctx.fillStyle = palette.text3;
    ctx.fillText(String(item.label).toUpperCase(), x, y);
    const value = Math.max(0, Math.min(max, Number(item.value) || 0));
    ctx.fillStyle = value ? palette.text : palette.text3;
    ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(value ? value.toFixed(1) : "—", x, y + 13);
    ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, monospace";
  });
}

export function lineChart(canvas, points, options = {}) {
  const { height = 170, max = 10, emptyText = "Run a breakdown to start the trend" } = options;
  const { ctx, width } = setup(canvas, height);
  const palette = colors();
  const padding = { left: 26, right: 12, top: 12, bottom: 22 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  // Horizontal guides
  for (let step = 0; step <= 4; step += 1) {
    const y = padding.top + (plotHeight * step) / 4;
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(width - padding.right, y);
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = palette.text3;
    ctx.font = "9px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(String(Math.round(((4 - step) * max) / 4)), padding.left - 6, y);
  }

  if (!points.length) {
    ctx.fillStyle = palette.text3;
    ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(emptyText, width / 2, height / 2);
    return;
  }

  const stepX = points.length > 1 ? plotWidth / (points.length - 1) : 0;
  const coords = points.map((point, index) => ({
    x: points.length > 1 ? padding.left + index * stepX : padding.left + plotWidth / 2,
    y: padding.top + plotHeight * (1 - Math.max(0, Math.min(max, Number(point.value) || 0)) / max),
    point,
  }));

  const fill = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
  fill.addColorStop(0, withAlpha(palette.accent, 0.32));
  fill.addColorStop(1, withAlpha(palette.accent, 0));

  ctx.beginPath();
  ctx.moveTo(coords[0].x, height - padding.bottom);
  for (const coord of coords) ctx.lineTo(coord.x, coord.y);
  ctx.lineTo(coords[coords.length - 1].x, height - padding.bottom);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.beginPath();
  coords.forEach((coord, index) => {
    if (index === 0) ctx.moveTo(coord.x, coord.y);
    else {
      const previous = coords[index - 1];
      const midX = (previous.x + coord.x) / 2;
      ctx.bezierCurveTo(midX, previous.y, midX, coord.y, coord.x, coord.y);
    }
  });
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  coords.forEach((coord, index) => {
    ctx.beginPath();
    ctx.arc(coord.x, coord.y, index === coords.length - 1 ? 3.2 : 2.2, 0, Math.PI * 2);
    ctx.fillStyle = index === coords.length - 1 ? palette.accent : "#0b0e15";
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });

  // X labels: first, middle, last
  const labels = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter(
    (value, index, array) => array.indexOf(value) === index,
  );
  ctx.fillStyle = palette.text3;
  ctx.font = "9px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textBaseline = "top";
  labels.forEach((index) => {
    const coord = coords[index];
    ctx.textAlign = index === 0 ? "left" : index === points.length - 1 ? "right" : "center";
    ctx.fillText(String(points[index].label || ""), coord.x, height - padding.bottom + 6);
  });
}

export function trendDelta(points) {
  if (!points.length) return null;
  if (points.length < 2) return 0;
  const recent = points.slice(-3).map((point) => Number(point.value) || 0);
  const earlier = points.slice(0, -3).map((point) => Number(point.value) || 0);
  if (!earlier.length) return 0;
  const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
  return Math.round((mean(recent) - mean(earlier)) * 10) / 10;
}
