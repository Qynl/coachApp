/**
 * VideoLab: everything that touches the <video> element.
 *
 * Frame extraction runs entirely in the browser with canvas + video seeking, so
 * the app needs no ffmpeg, no Python video packages and no uploads. Formats are
 * limited only by what the browser can decode (MP4/H.264 and WebM everywhere).
 */

const SEEK_TIMEOUT = 9000;
const SUPPORTED_HINT = "MP4 (H.264) and WebM play everywhere; some browsers also read MOV and OGV.";

export class VideoLabError extends Error {
  constructor(message, detail = "") {
    super(message);
    this.name = "VideoLabError";
    this.detail = detail;
  }
}

function abortError() {
  try {
    return new DOMException("Aborted", "AbortError");
  } catch (error) {
    const fallback = new Error("Aborted");
    fallback.name = "AbortError";
    return fallback;
  }
}

function waitFor(target, event, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (handler, value) => {
      if (settled) return;
      settled = true;
      target.removeEventListener(event, onEvent);
      clearTimeout(timer);
      handler(value);
    };
    const onEvent = () => finish(resolve);
    const timer = setTimeout(
      () =>
        finish(
          reject,
          new VideoLabError(
            "The browser could not decode that point in the clip.",
            "Try exporting the clip as MP4 (H.264) or WebM. Long videos and variable-frame-rate captures can also stall seeking.",
          ),
        ),
      timeoutMs,
    );
    target.addEventListener(event, onEvent, { once: true });
  });
}

function nextFrames(count = 2) {
  return new Promise((resolve) => {
    let remaining = count;
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function drawCover(ctx, video, width, height) {
  const sourceWidth = video.videoWidth || width;
  const sourceHeight = video.videoHeight || height;
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  ctx.drawImage(
    video,
    (width - drawWidth) / 2,
    (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

export function describeVideoError(video, file) {
  const code = video?.error?.code;
  if (code === 1) return "Loading was aborted before the clip was ready. Try again.";
  if (code === 2) return "The browser could not read the file. Copy it to your local disk and retry.";
  if (code === 3) return "The clip decoded partway and then failed. Re-export it (H.264, constant frame rate).";
  if (code === 4) {
    const name = file?.name || "this file";
    return `${name} is not a format this browser can decode. ${SUPPORTED_HINT} A quick export to MP4/H.264 fixes it — free tools like HandBrake or OBS can do it locally.`;
  }
  return `This browser could not open ${file?.name || "the clip"}. ${SUPPORTED_HINT}`;
}

export class VideoLab {
  constructor(video, handlers = {}) {
    this.video = video;
    this.onStatus = handlers.onStatus || (() => {});
    this.objectUrl = "";
    this.duration = 0;
    this.width = 0;
    this.height = 0;
    this.filename = "";
    this.range = { start: 0, end: 0 };
    this.markers = [];
    this._canvas = document.createElement("canvas");
    this._small = document.createElement("canvas");
    this._small.width = 64;
    this._small.height = 36;
    this._loaded = false;
  }

  get loaded() {
    return this._loaded;
  }

  async loadFile(file) {
    if (!file) throw new VideoLabError("No file selected.");
    if (file.size === 0) throw new VideoLabError("That file is empty.");
    if (file.size > 2.5 * 1024 * 1024 * 1024) {
      throw new VideoLabError(
        "That clip is larger than 2.5 GB.",
        "Trim it first or export a smaller version — the browser holds the whole file in memory.",
      );
    }
    this.destroy();
    this.filename = file.name || "clip";
    this.objectUrl = URL.createObjectURL(file);
    const video = this.video;
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = this.objectUrl;
    video.load();
    this.onStatus({ phase: "loading", message: "Reading video metadata…" });

    try {
      await waitFor(video, "loadeddata", 20_000);
    } catch (error) {
      const detail = describeVideoError(video, file);
      throw new VideoLabError(detail, error.detail || "");
    }

    if (!video.videoWidth || !video.videoHeight) {
      throw new VideoLabError(
        "The clip loaded but reported no video track.",
        "Audio-only files and screen recordings without a video stream cannot be analysed.",
      );
    }
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      // WebM files produced by MediaRecorder (and some streamed exports) ship
      // without a duration in the container. Seeking past the end forces the
      // browser to scan the cluster timestamps and report the real length.
      this.onStatus({ phase: "loading", message: "Recovering clip duration…" });
      try {
        video.currentTime = 1e101;
        await waitFor(video, "durationchange", 6000);
        await waitFor(video, "seeked", 3000);
      } catch (error) {
        /* fall through to the clear error below */
      }
      try {
        video.currentTime = 0;
        await waitFor(video, "seeked", 2000);
      } catch (error) {
        /* playback still works from the current position */
      }
    }
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      throw new VideoLabError(
        "The clip has no readable duration.",
        "Streamed or corrupted files often report an infinite duration. Re-export the clip locally.",
      );
    }

    this.duration = video.duration;
    this.width = video.videoWidth;
    this.height = video.videoHeight;
    this.range = { start: 0, end: this.duration };
    this.markers = [];
    this._loaded = true;
    this.onStatus({
      phase: "ready",
      message: "Video ready",
      duration: this.duration,
      width: this.width,
      height: this.height,
    });
    return {
      duration: this.duration,
      width: this.width,
      height: this.height,
      filename: this.filename,
    };
  }

  async seek(time) {
    const video = this.video;
    const target = Math.max(0, Math.min(time, Math.max(0, this.duration - 0.05)));
    if (Math.abs(video.currentTime - target) < 0.02 && video.readyState >= 2) {
      await nextFrames(1);
      return;
    }
    video.currentTime = target;
    await waitFor(video, "seeked", SEEK_TIMEOUT);
    if (video.readyState < 2) {
      try {
        await waitFor(video, "loadeddata", 4000);
      } catch (error) {
        /* the frame may still be drawable */
      }
    }
    await nextFrames(2);
  }

  setRange(start, end) {
    const low = Math.max(0, Math.min(start, end));
    const high = Math.min(this.duration, Math.max(start, end));
    const minimum = Math.min(0.2, this.duration);
    if (high - low < minimum) {
      return this.range;
    }
    this.range = { start: low, end: high };
    return this.range;
  }

  setMarkers(markers) {
    this.markers = (markers || [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value))
      .map((value) => Math.max(0, Math.min(this.duration, value)))
      .sort((a, b) => a - b);
    return this.markers;
  }

  addMarker(time) {
    const value = Math.max(0, Math.min(this.duration, Number(time) || 0));
    if (!this.markers.some((marker) => Math.abs(marker - value) < 0.15)) {
      this.markers.push(value);
      this.markers.sort((a, b) => a - b);
    }
    return this.markers;
  }

  async buildFilmstrip(canvas, count = 14, onProgress) {
    if (!this._loaded) return;
    const width = Math.max(200, canvas.clientWidth || canvas.parentElement?.clientWidth || 640);
    const height = Math.max(48, canvas.clientHeight || 68);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0a0d13";
    ctx.fillRect(0, 0, width, height);

    const buffer = document.createElement("canvas");
    buffer.width = 192;
    buffer.height = 108;
    const bufferCtx = buffer.getContext("2d");
    const { start, end } = this.range;
    const span = Math.max(0.2, end - start);
    const cell = width / count;

    for (let index = 0; index < count; index += 1) {
      const at = start + ((index + 0.5) / count) * span;
      try {
        await this.seek(at);
      } catch (error) {
        this.onStatus({ phase: "warning", message: error.message });
        break;
      }
      bufferCtx.clearRect(0, 0, buffer.width, buffer.height);
      drawCover(bufferCtx, this.video, buffer.width, buffer.height);
      ctx.drawImage(buffer, index * cell, 0, cell + 0.6, height);
      onProgress?.((index + 1) / count);
    }
    this.onStatus({ phase: "filmstrip", message: "Filmstrip ready" });
  }

  async capture(time, options = {}) {
    const { maxEdge = 896, quality = 0.72 } = options;
    await this.seek(time);
    const scale = Math.min(1, maxEdge / Math.max(this.width, this.height));
    const width = Math.max(2, Math.round((this.width * scale) / 2) * 2);
    const height = Math.max(2, Math.round((this.height * scale) / 2) * 2);
    const canvas = this._canvas;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(this.video, 0, 0, width, height);
    let dataUrl = "";
    try {
      dataUrl = canvas.toDataURL("image/jpeg", Math.max(0.4, Math.min(0.95, quality)));
    } catch (error) {
      throw new VideoLabError(
        "The browser blocked frame capture for this video.",
        "This usually means a cross-origin or DRM-protected source. Local screen recordings work fine.",
      );
    }
    return { dataUrl, time, width, height };
  }

  async sampleLuma(time) {
    await this.seek(time);
    const canvas = this._small;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const luma = new Float32Array(canvas.width * canvas.height);
    let sum = 0;
    for (let index = 0, pixel = 0; index < data.length; index += 4, pixel += 1) {
      const value = data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
      luma[pixel] = value;
      sum += value;
    }
    return { luma, brightness: sum / (canvas.width * canvas.height) };
  }

  async pickSceneTimes(count, onProgress, signal) {
    const { start, end } = this.range;
    const span = end - start;
    const candidates = Math.max(count * 3, Math.min(36, count * 4));
    const times = [];
    for (let index = 0; index < candidates; index += 1) {
      times.push(start + ((index + 0.5) / candidates) * span);
    }
    const samples = [];
    for (let index = 0; index < times.length; index += 1) {
      if (signal?.aborted) throw abortError();
      const sample = await this.sampleLuma(times[index]);
      samples.push({ time: times[index], ...sample });
      onProgress?.({
        phase: "scan",
        index: index + 1,
        total: times.length,
        message: `Scanning for scene changes ${index + 1}/${times.length}`,
      });
    }

    const scored = samples.map((sample, index) => {
      if (index === 0) return { time: sample.time, score: sample.brightness < 8 ? 0 : 1 };
      const previous = samples[index - 1];
      let diff = 0;
      for (let pixel = 0; pixel < sample.luma.length; pixel += 1) {
        diff += Math.abs(sample.luma[pixel] - previous.luma[pixel]);
      }
      diff /= sample.luma.length;
      const brightnessPenalty = sample.brightness < 8 ? 0.2 : 1;
      return { time: sample.time, score: diff * brightnessPenalty };
    });

    const minimumGap = Math.max(0.18, span / (count * 2.2));
    const picked = [];
    for (const candidate of [...scored].sort((a, b) => b.score - a.score)) {
      if (picked.length >= count) break;
      if (picked.every((time) => Math.abs(time - candidate.time) >= minimumGap)) {
        picked.push(candidate.time);
      }
    }
    while (picked.length < count) {
      picked.push(start + ((picked.length + 0.5) / count) * span);
    }
    return picked.sort((a, b) => a - b);
  }

  spreadTimes(count) {
    const { start, end } = this.range;
    const span = end - start;
    const inset = Math.min(0.12, span / (count * 4));
    const usable = Math.max(0.1, span - inset * 2);
    return Array.from({ length: count }, (_, index) => start + inset + ((index + 0.5) / count) * usable);
  }

  async extractFrames(options = {}) {
    const {
      count = 8,
      strategy = "spread",
      maxEdge = 896,
      quality = 0.72,
      markers = [],
      onProgress,
      signal,
    } = options;
    if (!this._loaded) throw new VideoLabError("Load a clip first.");
    const { start, end } = this.range;
    if (end - start < 0.25) {
      throw new VideoLabError(
        "The trim window is too short.",
        "Drag the trim handles to select at least half a second of gameplay.",
      );
    }

    let times;
    if (strategy === "manual" && markers.length) {
      times = markers
        .filter((time) => time >= start - 0.05 && time <= end + 0.05)
        .map((time) => Math.max(start, Math.min(end, time)));
      if (!times.length) {
        times = this.spreadTimes(Math.min(count, 4));
      }
    } else if (strategy === "scene") {
      times = await this.pickSceneTimes(count, onProgress, signal);
    } else {
      times = this.spreadTimes(count);
    }

    const frames = [];
    for (let index = 0; index < times.length; index += 1) {
      if (signal?.aborted) throw abortError();
      onProgress?.({
        phase: "capture",
        index: index + 1,
        total: times.length,
        message: `Extracting frame ${index + 1} of ${times.length}`,
      });
      const frame = await this.capture(times[index], { maxEdge, quality });
      frames.push(frame);
    }
    return frames;
  }

  async play() {
    try {
      await this.video.play();
    } catch (error) {
      this.onStatus({ phase: "warning", message: "Playback was blocked. Press play again." });
    }
  }

  pause() {
    this.video.pause();
  }

  destroy() {
    const video = this.video;
    try {
      video.pause();
    } catch (error) {
      /* ignore */
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = "";
    }
    try {
      video.removeAttribute("src");
      video.load();
    } catch (error) {
      /* ignore */
    }
    this._loaded = false;
    this.duration = 0;
    this.markers = [];
  }
}
