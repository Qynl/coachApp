/**
 * Presenter: plays and records the director's cut.
 *
 * The video stays in the browser. Frames are drawn to a canvas, the game audio
 * is taken from the local video element, narration comes from the local OS
 * voice through the Frame Advantage server, and MediaRecorder writes the
 * finished WebM. No ffmpeg, no cloud, no uploads.
 */

import { api } from "../core/api.js";
import { clamp } from "../core/dom.js";
import { estimateNarrationSeconds } from "./director.js";

const ACCENT = "#ff5b57";
const ACCENT_2 = "#ff9d4d";
const INK = "#f6f4ef";
const MUTED = "rgba(235,232,225,0.66)";
const FONT = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

function abortError() {
  try {
    return new DOMException("Aborted", "AbortError");
  } catch (error) {
    const fallback = new Error("Aborted");
    fallback.name = "AbortError";
    return fallback;
  }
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

function waitEvent(target, event, timeout = 12000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      target.removeEventListener(event, onEvent);
      target.removeEventListener("error", onError);
      clearTimeout(timer);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onEvent = () => finish(resolve);
    const onError = () => finish(reject, new Error("The browser could not decode the source video."));
    const timer = setTimeout(
      () => finish(reject, new Error("The source video did not respond in time.")),
      timeout,
    );
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function formatClock(seconds) {
  const total = Math.max(0, seconds || 0);
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function drawCover(ctx, media, width, height, zoom = 1, panX = 0, panY = 0) {
  const sourceWidth = media.videoWidth || media.naturalWidth || width;
  const sourceHeight = media.videoHeight || media.naturalHeight || height;
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.max(width / sourceWidth, height / sourceHeight) * zoom;
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  ctx.drawImage(
    media,
    (width - drawWidth) / 2 + panX,
    (height - drawHeight) / 2 + panY,
    drawWidth,
    drawHeight,
  );
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapAll(ctx, text, maxWidth) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !current) {
      current = next;
      continue;
    }
    lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  return lines;
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const all = wrapAll(ctx, text, maxWidth);
  if (all.length <= maxLines) return all;
  const lines = all.slice(0, maxLines);
  const consumed = lines.join(" ").split(/\s+/).filter(Boolean).length;
  if (consumed < words.length) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/[.,;:!?]?$/, "…");
  }
  return lines;
}

function fitFont(ctx, text, maxWidth, start, minimum, weight, maxLines = 1) {
  let size = start;
  while (size > minimum) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if (wrapAll(ctx, text, maxWidth).length <= maxLines) return size;
    size -= 2;
  }
  return minimum;
}

function truncate(text, max) {
  const clean = String(text || "").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trim()}…` : clean;
}

function mimeChoice() {
  if (typeof MediaRecorder === "undefined") return "";
  // MediaRecorder's WebM is a live stream without a duration header. We add
  // that header after recording, so WebM is the reliable default. Safari, which
  // does not record WebM, falls through to MP4.
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

function extensionFor(mime) {
  return mime.includes("mp4") ? "mp4" : "webm";
}

// -- WebM duration ----------------------------------------------------------
// MediaRecorder writes an unknown Segment size and no Duration in Segment Info.
// Browsers then report Infinity and cannot seek until the whole file is buffered.
// The fix is small: append a Duration float to Info and update Info's size.
// MediaRecorder writes no SeekHead or Cues, so no offsets need rewriting.

function readEbmlId(bytes, pos) {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  let length = 1;
  let mask = 0x80;
  while (!(first & mask)) {
    mask >>= 1;
    length += 1;
  }
  if (length > 4 || pos + length > bytes.length) return null;
  let value = 0;
  for (let index = 0; index < length; index += 1) value = value * 256 + bytes[pos + index];
  return { value, length };
}

function readEbmlSize(bytes, pos) {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  let length = 1;
  let mask = 0x80;
  while (!(first & mask)) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || pos + length > bytes.length) return null;
  let value = first & (mask - 1);
  for (let index = 1; index < length; index += 1) value = value * 256 + bytes[pos + index];
  const unknown = value === 2 ** (7 * length) - 1;
  return { value, length, unknown };
}

function encodeEbmlSize(value, minLength = 1) {
  let length = 1;
  while (value >= 2 ** (7 * length) - 1 && length < 8) length += 1;
  length = Math.max(length, minLength);
  const out = new Uint8Array(length);
  let rest = value;
  for (let index = length - 1; index >= 0; index -= 1) {
    out[index] = rest & 0xff;
    rest = Math.floor(rest / 256);
  }
  out[0] |= 0x80 << (8 - length);
  return out;
}

async function withWebmDuration(blob, seconds) {
  if (!blob.type.includes("webm") || !Number.isFinite(seconds) || seconds <= 0) return blob;
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length < 64) return blob;
    const header = readEbmlId(bytes, 0);
    if (!header || header.value !== 0x1a45dfa3) return blob;
    const headerSize = readEbmlSize(bytes, header.length);
    if (!headerSize || headerSize.unknown) return blob;
    let pos = header.length + headerSize.length + headerSize.value;
    const segment = readEbmlId(bytes, pos);
    if (!segment || segment.value !== 0x18538067) return blob;
    const segmentSizePos = pos + segment.length;
    const segmentSize = readEbmlSize(bytes, segmentSizePos);
    if (!segmentSize) return blob;
    const segmentPayload = segmentSizePos + segmentSize.length;

    let cursor = segmentPayload;
    let info = null;
    while (cursor < bytes.length) {
      const id = readEbmlId(bytes, cursor);
      if (!id) break;
      const size = readEbmlSize(bytes, cursor + id.length);
      if (!size || size.unknown) break;
      if (id.value === 0x114d9b74 || id.value === 0x1c53bb6b) return blob; // SeekHead / Cues: leave untouched.
      if (id.value === 0x1549a966) {
        info = { id, size, start: cursor, sizePos: cursor + id.length, payload: cursor + id.length + size.length };
        break;
      }
      cursor = cursor + id.length + size.length + size.value;
    }
    if (!info) return blob;

    // Already has a Duration?
    let infoCursor = info.payload;
    const infoEnd = info.payload + info.size.value;
    let scale = 1_000_000;
    while (infoCursor < infoEnd) {
      const id = readEbmlId(bytes, infoCursor);
      if (!id) break;
      const size = readEbmlSize(bytes, infoCursor + id.length);
      if (!size || size.unknown) break;
      const payload = infoCursor + id.length + size.length;
      if (id.value === 0x4489) return blob;
      if (id.value === 0x2ad7b1 && size.value <= 8) {
        let value = 0;
        for (let index = 0; index < size.value; index += 1) value = value * 256 + bytes[payload + index];
        if (value > 0) scale = value;
      }
      infoCursor = payload + size.value;
    }

    const duration = new Uint8Array(11);
    duration[0] = 0x44;
    duration[1] = 0x89;
    duration[2] = 0x88;
    new DataView(duration.buffer).setFloat64(3, (seconds * 1e9) / scale, false);
    const newInfoSize = encodeEbmlSize(info.size.value + duration.length, info.size.length);
    const delta = newInfoSize.length - info.size.length + duration.length;
    const out = new Uint8Array(bytes.length + delta);
    out.set(bytes.subarray(0, info.sizePos), 0);
    out.set(newInfoSize, info.sizePos);
    out.set(bytes.subarray(info.payload, infoEnd), info.sizePos + newInfoSize.length);
    out.set(duration, info.sizePos + newInfoSize.length + info.size.value);
    out.set(bytes.subarray(infoEnd), info.sizePos + newInfoSize.length + info.size.value + duration.length);

    if (!segmentSize.unknown) {
      const nextSegmentSize = encodeEbmlSize(segmentSize.value + delta, segmentSize.length);
      if (nextSegmentSize.length === segmentSize.length) out.set(nextSegmentSize, segmentSizePos);
    }
    return new Blob([out], { type: blob.type });
  } catch (error) {
    return blob;
  }
}

function createVideoElement(src) {
  const video = document.createElement("video");
  video.src = src;
  video.preload = "auto";
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.setAttribute("aria-hidden", "true");
  video.className = "presenter-video";
  return video;
}

export class Presenter {
  constructor({
    canvas,
    host,
    plan,
    analysis,
    source = null,
    resolution = { width: 1280, height: 720 },
    options = {},
    onTick,
    onState,
    onVoice,
    onWarning,
  }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.host = host;
    this.plan = plan;
    this.analysis = analysis;
    this.source = source;
    this.resolution = { ...resolution };
    this.options = { music: true, gameAudio: true, narration: true, ...options };
    this.onTick = onTick || (() => {});
    this.onState = onState || (() => {});
    this.onVoice = onVoice || (() => {});
    this.onWarning = onWarning || (() => {});
    this.video = null;
    this.images = new Map();
    this.scenes = [];
    this.total = 0;
    this.voiceMode = "none";
    this.voiceBuffers = new Map();
    this.voiceError = "";
    this._token = 0;
    this._playing = false;
    this._lastTick = { sceneIndex: 0, elapsed: 0 };
    this._paused = { scene: 0, offset: 0 };
    this._previewCtx = null;
    this._previewVoice = null;
    this._destroyed = false;
    this._renderContext = null;
    this._mime = mimeChoice();
    this.extension = extensionFor(this._mime);
    this.canvas.width = this.resolution.width;
    this.canvas.height = this.resolution.height;
  }

  // ---------------------------------------------------------------- setup
  async init() {
    await this._loadImages();
    await this._loadVideo();
    if (this.options.narration) await this.prepareVoice();
    this._buildTimeline();
    this.drawAt(0, 0);
    this.onState({ status: "ready", duration: this.total });
    return this;
  }

  async _loadImages() {
    const urls = new Set();
    for (const segment of this.plan.segments || []) {
      if (segment.frame) urls.add(segment.frame);
    }
    for (const frame of (this.analysis.frames || []).slice(0, 6)) {
      if (frame?.url) urls.add(frame.url);
    }
    await Promise.all(
      Array.from(urls).map(async (url) => {
        const image = await loadImage(url);
        if (image) this.images.set(url, image);
      }),
    );
  }

  async _loadVideo() {
    if (!this.source?.src) return;
    const video = createVideoElement(this.source.src);
    this.host.append(video);
    this.video = video;
    try {
      await waitEvent(video, "loadedmetadata");
      if (!video.videoWidth) await waitEvent(video, "loadeddata");
      video.pause();
      this.source.duration = video.duration || this.source.duration;
    } catch (error) {
      this.video = null;
      video.remove();
      this.source = null;
      this.onWarning?.(
        "The source clip could not be reopened here, so the film will use the saved frames. Re-open the clip in Film Room to cut real footage.",
      );
    }
  }

  async prepareVoice() {
    if (this.voiceMode === "system" && this.voiceBuffers.size) return this.voiceMode;
    let status = null;
    try {
      status = await api.ttsStatus();
    } catch (error) {
      status = { available: false, mode: "browser", label: "Browser voice" };
    }
    if (this._destroyed) return "none";
    if (!status?.available) {
      this.voiceMode = "browser";
      this.voiceError = status?.hint || "";
      this.onVoice({ mode: "browser", label: status?.label || "Browser voice", hint: status?.hint || "" });
      return this.voiceMode;
    }

    this.voiceMode = "system";
    this.onVoice({ mode: "system", label: status.label || "Local voice", hint: "" });
    const OfflineCtor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineCtor) {
      this.voiceMode = "browser";
      this.onVoice({ mode: "browser", label: "Browser voice", hint: "This browser cannot decode narration clips." });
      return this.voiceMode;
    }
    const decoder = new OfflineCtor(1, 1, 44100);
    const lines = this._narrationLines();
    let done = 0;
    try {
      for (const line of lines) {
        if (this._destroyed) return this.voiceMode;
        this.onState?.({
          status: "voicing",
          progress: done / lines.length,
          message: `Voicing line ${done + 1} of ${lines.length}…`,
        });
        if (!line.text.trim()) {
          done += 1;
          continue;
        }
        if (this.voiceBuffers.has(line.text)) {
          done += 1;
          continue;
        }
        const result = await api.speak(line.text);
        if (!result?.url) throw new Error("The voice service returned no audio.");
        const response = await fetch(result.url);
        if (!response.ok) throw new Error("The voice clip could not be read.");
        const bytes = await response.arrayBuffer();
        const buffer = await decoder.decodeAudioData(bytes.slice(0));
        this.voiceBuffers.set(line.text, buffer);
        done += 1;
      }
      this.onVoice({
        mode: "system",
        label: status.label || "Local voice",
        hint: "",
        ready: true,
      });
      return this.voiceMode;
    } catch (error) {
      if (error.name === "AbortError") return this.voiceMode;
      this.voiceError = error.message || "Narration is unavailable.";
      this.voiceMode = "browser";
      this.voiceBuffers.clear();
      this.onVoice({
        mode: "browser",
        label: "Browser voice",
        hint: `${this.voiceError} Live previews can still speak with the browser voice; exports will use music, game audio and captions.`,
      });
      return this.voiceMode;
    }
  }

  _narrationLines() {
    return [
      { key: "intro", text: this.plan.hook },
      ...(this.plan.segments || []).map((segment, index) => ({
        key: `seg-${index}`,
        text: segment.narration,
      })),
      { key: "outro", text: `${this.plan.takeaway} ${this.plan.cta || ""}`.trim() },
    ];
  }

  _bufferFor(key, text) {
    return this.voiceBuffers.get(text) || null;
  }

  _buildTimeline() {
    const scenes = [];
    const hookBuffer = this._bufferFor("intro", this.plan.hook);
    const hookEstimate = hookBuffer?.duration || estimateNarrationSeconds(this.plan.hook) * 0.85;
    const introDuration = clamp(Math.max(2.8, hookEstimate + 0.8), 2.8, hookBuffer ? 12 : 6.5);
    scenes.push({
      kind: "intro",
      duration: introDuration,
      text: this.plan.hook,
      image: this._fallbackImage(),
      audio: hookBuffer,
    });

    let offset = introDuration;
    (this.plan.segments || []).forEach((segment, index) => {
      const hasClip =
        Boolean(this.video) &&
        Number.isFinite(segment.start) &&
        Number.isFinite(segment.end) &&
        segment.end > segment.start + 0.3;
      const clipLength = hasClip ? clamp(segment.end - segment.start, 1.4, 9) : 0;
      const buffer = this._bufferFor(`seg-${index}`, segment.narration);
      const narrationLength =
        buffer?.duration ||
        estimateNarrationSeconds(segment.narration) * 0.88;
      // The chapter card holds for the first CHAPTER_HOLD seconds, so the scene
      // needs room for the card plus the clip and narration that follow it.
      const chapterHold = 1.5;
      const base = hasClip ? Math.max(clipLength + chapterHold, 3) : 3.4;
      const duration = clamp(Math.max(base, narrationLength + chapterHold + 0.55), 3.6, buffer ? 16 : 9.4);
      const image =
        this.images.get(segment.frame) ||
        this._imageForTime(segment.start) ||
        this._fallbackImage();
      scenes.push({
        kind: "clip",
        index,
        duration,
        start: hasClip ? segment.start : null,
        end: hasClip ? segment.end : null,
        clipLength,
        narrationLength,
        title: segment.title,
        chapter: segment.chapter,
        chapterHold,
        callout: segment.callout,
        text: segment.narration,
        image,
        frame: segment.frame,
        audio: buffer,
        offset,
      });
      offset += duration;
    });

    const outroText = `${this.plan.takeaway} ${this.plan.cta || ""}`.trim();
    const outroBuffer = this._bufferFor("outro", outroText);
    const outroEstimate = outroBuffer?.duration || estimateNarrationSeconds(outroText) * 0.88;
    const outroDuration = clamp(Math.max(3.6, outroEstimate + 0.8), 3.6, outroBuffer ? 14 : 8);
    scenes.push({
      kind: "outro",
      duration: outroDuration,
      text: outroText,
      audio: outroBuffer,
      image: this._fallbackImage(),
      offset,
    });
    this.scenes = scenes;
    this.total = scenes.reduce((sum, scene) => sum + scene.duration, 0);
  }

  _fallbackImage() {
    const segments = this.plan.segments || [];
    for (const segment of segments) {
      const image = this.images.get(segment.frame);
      if (image) return image;
    }
    for (const frame of this.analysis.frames || []) {
      const image = this.images.get(frame.url);
      if (image) return image;
    }
    return null;
  }

  _imageForTime(time) {
    let best = null;
    let distance = Infinity;
    for (const frame of this.analysis.frames || []) {
      if (!frame?.url) continue;
      const image = this.images.get(frame.url);
      if (!image) continue;
      const delta = Math.abs(Number(frame.time || 0) - Number(time || 0));
      if (delta < distance) {
        best = image;
        distance = delta;
      }
    }
    return best;
  }

  // -------------------------------------------------------------- drawing
  _sceneAt(index) {
    return this.scenes[index] || null;
  }

  _overallAt(sceneIndex, elapsed) {
    const scene = this.scenes[sceneIndex];
    const before = scene?.offset || 0;
    return this.total ? clamp((before + elapsed) / this.total, 0, 1) : 0;
  }

  _background(ctx, width, height, image, strength = 0.26) {
    ctx.fillStyle = "#07080d";
    ctx.fillRect(0, 0, width, height);
    if (image) {
      ctx.save();
      ctx.globalAlpha = strength;
      drawCover(ctx, image, width, height, 1.08);
      ctx.restore();
    }
    const wash = ctx.createLinearGradient(0, 0, width, height);
    wash.addColorStop(0, "rgba(255,91,87,0.16)");
    wash.addColorStop(0.45, "rgba(7,8,13,0.3)");
    wash.addColorStop(1, "rgba(7,8,13,0.94)");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);
    const vignette = ctx.createRadialGradient(
      width / 2,
      height * 0.42,
      height * 0.2,
      width / 2,
      height * 0.5,
      width * 0.72,
    );
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.62)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.strokeStyle = "#cfd6e6";
    ctx.lineWidth = 1;
    for (let x = 80; x < width; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 80; y < height; y += 80) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _brand(ctx, width, x = 56, y = 46, compact = false) {
    const size = 38;
    if (compact) {
      ctx.save();
      ctx.fillStyle = "rgba(5,7,12,0.84)";
      roundRect(ctx, x - 10, y - 8, 206, 54, 12);
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    const gradient = ctx.createLinearGradient(x, y, x + size, y + size);
    gradient.addColorStop(0, ACCENT);
    gradient.addColorStop(1, ACCENT_2);
    ctx.fillStyle = gradient;
    roundRect(ctx, x, y, size, size, 10);
    ctx.fill();
    ctx.fillStyle = "#130d12";
    ctx.font = `800 16px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("FA", x + size / 2, y + size / 2 + 1);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = MUTED;
    ctx.font = `700 11px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.letterSpacing = "2px";
    ctx.fillText("FRAME ADVANTAGE", x + size + 14, y + size / 2 - 1);
    ctx.restore();

    if (!compact) {
      ctx.save();
      ctx.fillStyle = "rgba(235,232,225,0.38)";
      ctx.font = `600 11px ${FONT}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText("FILM BREAKDOWN", width - 56, y + size / 2);
      ctx.restore();
    }
  }

  _progress(ctx, width, height, progress) {
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(0, height - 5, width, 5);
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, ACCENT);
    gradient.addColorStop(1, ACCENT_2);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, height - 5, width * progress, 5);
    ctx.restore();
  }

  _coach() {
    return this.plan?.coach || { name: "Coach", role: "coach", color: ACCENT, initials: "FA" };
  }

  // The coach host badge — a floating avatar disc with the presenter's
  // initials, name and role. Pulsing rings while narration is playing so the
  // film always reads as a presenter, not a bare caption overlay.
  _drawCoachBadge(ctx, width, height, elapsed, talking) {
    const coach = this._coach();
    const cx = width - 152;
    const cy = height - 168;
    const r = 46;
    ctx.save();
    const lift = talking ? 1 + Math.abs(Math.sin(elapsed * 9)) * 0.03 : 1;
    // backing plate
    ctx.fillStyle = "rgba(5,7,12,0.72)";
    roundRect(ctx, cx - r - 14, cy - r - 14, (r + 14) * 2, (r + 14) * 2, 18);
    ctx.fill();
    // talking pulse rings
    if (talking) {
      for (let i = 0; i < 3; i += 1) {
        const phase = (elapsed * 1.6 + i * 0.33) % 1;
        const ringR = r + 6 + phase * 34;
        ctx.globalAlpha = (1 - phase) * 0.45;
        ctx.strokeStyle = coach.color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR * lift, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // avatar disc
    const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    grad.addColorStop(0, coach.color);
    grad.addColorStop(1, ACCENT_2);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r * lift, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(10,8,14,0.85)";
    ctx.font = `800 ${Math.round(r * 0.62)}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(coach.initials || "FA", cx, cy + 1);
    // name + role
    ctx.fillStyle = INK;
    ctx.font = `700 16px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(coach.name, cx, cy - r - 28);
    ctx.fillStyle = MUTED;
    ctx.font = `600 11px ${FONT}`;
    ctx.letterSpacing = "1.5px";
    ctx.fillText(String(coach.role || "coach").toUpperCase(), cx, cy - r - 12);
    ctx.restore();
  }

  // A full-screen chapter title card that wipes in at the start of each beat,
  // framing the clip as a chapter in a coach presentation rather than a raw clip.
  _drawChapterCard(ctx, scene, elapsed, width, height, progress) {
    const coach = this._coach();
    const total = Math.max(1, (this.plan.segments || []).length);
    const hold = clamp(elapsed / 0.42, 0, 1);
    this._background(ctx, width, height, scene.image, 0.42);
    ctx.save();
    ctx.globalAlpha = hold;
    ctx.fillStyle = coach.color;
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.letterSpacing = "3px";
    ctx.fillText("CHAPTER", 60, height * 0.33);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = hold;
    const maxWidth = Math.min(1020, width - 120);
    ctx.fillStyle = INK;
    const size = fitFont(ctx, scene.chapter || scene.title, maxWidth, 72, 44, 800, 2);
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    let y = height * 0.36;
    for (const line of wrapLines(ctx, scene.chapter || scene.title, maxWidth, 2)) {
      ctx.fillText(line, 60, y);
      y += size * 1.06;
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = hold;
    ctx.fillStyle = "rgba(7,8,13,0.6)";
    roundRect(ctx, 60, height - 96, 260, 40, 20);
    ctx.fill();
    ctx.fillStyle = ACCENT_2;
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.letterSpacing = "1.5px";
    ctx.fillText(
      `${String(scene.index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}  ·  ${String(coach.name).toUpperCase()}`,
      190,
      height - 76,
    );
    ctx.restore();
    this._brand(ctx, width, 56, 46, true);
    this._progress(ctx, width, height, progress);
  }

  _sceneAlpha(elapsed, duration) {
    const fadeIn = clamp(elapsed / 0.36, 0, 1);
    const fadeOut = clamp((duration - elapsed) / 0.24, 0, 1);
    return Math.min(fadeIn, fadeOut);
  }

  _drawIntro(ctx, scene, elapsed, width, height, progress) {
    this._background(ctx, width, height, scene.image, 0.3);
    this._brand(ctx, width);
    const maxWidth = Math.min(980, width - 120);
    ctx.save();
    ctx.fillStyle = ACCENT_2;
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.letterSpacing = "3px";
    ctx.fillText("THE FILM", 60, height * 0.34);
    ctx.restore();

    // Coach presenter line — names the host so the film reads as a presentation.
    const coach = this._coach();
    ctx.save();
    ctx.fillStyle = coach.color;
    ctx.font = `700 14px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.letterSpacing = "2px";
    ctx.fillText(`PRESENTED BY ${String(coach.name).toUpperCase()}`, 60, height * 0.4);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = INK;
    const size = fitFont(ctx, this.plan.title, maxWidth, 76, 46, 800, 2);
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const titleLines = wrapLines(ctx, this.plan.title, maxWidth, 2);
    let y = height * 0.31;
    for (const line of titleLines) {
      ctx.fillText(line, 60, y);
      y += size * 1.05;
    }
    ctx.restore();

    ctx.save();
    ctx.fillStyle = "rgba(246,244,239,0.76)";
    ctx.font = `400 24px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const hookLines = wrapLines(ctx, scene.text, Math.min(880, width - 120), 2);
    y += 14;
    for (const line of hookLines) {
      ctx.fillText(line, 60, y);
      y += 32;
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(60, height - 92);
    ctx.lineTo(width - 60, height - 92);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(
      `${this.plan.subtitle || "VOD breakdown"}   ·   ${formatClock(this.total)}   ·   VOICEOVER CUT`,
      60,
      height - 62,
    );
    ctx.restore();
    this._progress(ctx, width, height, progress);
  }

  // Renders the actual clip footage at reduced opacity behind the chapter card,
  // so the card wipes in over live footage rather than a static field.
  _drawChapterClipPreview(ctx, scene, elapsed, width, height, hold) {
    const t = clamp(elapsed / hold, 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.26 * t;
    if (this.video && scene.start != null) {
      drawCover(ctx, this.video, width, height, 1.04);
    } else if (scene.image) {
      drawCover(ctx, scene.image, width, height, 1.06);
    }
    ctx.restore();
  }

  _drawClip(ctx, scene, elapsed, width, height, progress) {
    // Chapter card: each beat opens on a title card that holds briefly, then
    // wipes into the actual clip, mirroring how a coach presentation lays out
    // each chapter before showing the footage.
    const chapterHold = scene.chapterHold ?? 1.5;
    if (elapsed < chapterHold) {
      this._drawChapterCard(ctx, scene, elapsed, width, height, progress);
      this._drawChapterClipPreview(ctx, scene, elapsed, width, height, chapterHold);
      return;
    }
    ctx.fillStyle = "#07080d";
    ctx.fillRect(0, 0, width, height);
    const motion = scene.duration ? elapsed / scene.duration : 0;
    if (this.video && scene.start != null) {
      const zoom = 1.015 + motion * 0.035;
      drawCover(ctx, this.video, width, height, zoom);
    } else if (scene.image) {
      const zoom = 1.06 + motion * 0.07;
      const pan = Math.sin(motion * Math.PI) * (scene.index % 2 === 0 ? -12 : 12);
      drawCover(ctx, scene.image, width, height, zoom, pan, 0);
    } else {
      this._background(ctx, width, height, null, 0);
    }

    const topShade = ctx.createLinearGradient(0, 0, 0, height * 0.32);
    topShade.addColorStop(0, "rgba(3,4,8,0.72)");
    topShade.addColorStop(1, "rgba(3,4,8,0)");
    ctx.fillStyle = topShade;
    ctx.fillRect(0, 0, width, height * 0.32);
    const bottom = ctx.createLinearGradient(0, height * 0.42, 0, height);
    bottom.addColorStop(0, "rgba(3,4,8,0)");
    bottom.addColorStop(0.55, "rgba(3,4,8,0.72)");
    bottom.addColorStop(1, "rgba(3,4,8,0.96)");
    ctx.fillStyle = bottom;
    ctx.fillRect(0, height * 0.38, width, height * 0.62);

    this._brand(ctx, width, 56, 46, true);

    const totalSegments = Math.max(1, (this.plan.segments || []).length);
    ctx.save();
    ctx.fillStyle = "rgba(7,8,13,0.58)";
    roundRect(ctx, 56, 108, 122, 30, 15);
    ctx.fill();
    ctx.fillStyle = ACCENT_2;
    ctx.font = `700 11px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.letterSpacing = "1.5px";
    ctx.fillText(
      `${String(scene.index + 1).padStart(2, "0")} / ${String(totalSegments).padStart(2, "0")}`,
      117,
      124,
    );
    ctx.restore();

    ctx.save();
    const panelWidth = width - 112;
    ctx.fillStyle = "rgba(7,8,13,0.66)";
    roundRect(ctx, 56, height - 272, panelWidth, 196, 18);
    ctx.fill();
    const edge = ctx.createLinearGradient(56, 0, 60, 0);
    edge.addColorStop(0, ACCENT);
    edge.addColorStop(1, ACCENT_2);
    ctx.fillStyle = edge;
    roundRect(ctx, 56, height - 272, 5, 196, 3);
    ctx.fill();

    ctx.fillStyle = ACCENT_2;
    ctx.font = `700 11px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.letterSpacing = "2.5px";
    ctx.fillText(scene.index === totalSegments - 1 ? "THE CORRECTION" : "THE READ", 86, height - 246);

    ctx.fillStyle = INK;
    const titleSize = fitFont(ctx, scene.title, panelWidth - 64, 38, 22, 800, 1);
    ctx.font = `800 ${titleSize}px ${FONT}`;
    ctx.fillText(truncate(scene.title, 80), 86, height - 222);

    if (scene.callout) {
      ctx.fillStyle = ACCENT_2;
      const calloutSize = fitFont(ctx, scene.callout, panelWidth - 64, 21, 14, 700, 1);
      ctx.font = `700 ${calloutSize}px ${FONT}`;
      ctx.fillText(truncate(scene.callout, 90), 86, height - 171);
    }

    ctx.fillStyle = "rgba(246,244,239,0.82)";
    ctx.font = `400 20px ${FONT}`;
    const captionLines = wrapLines(ctx, scene.text, panelWidth - 64, 2);
    let captionY = height - 138;
    for (const line of captionLines) {
      ctx.fillText(line, 86, captionY);
      captionY += 27;
    }
    ctx.restore();

    if (this.options.narration && (this.voiceMode === "system" || this.voiceMode === "browser")) {
      this._voiceBars(ctx, width - 80, height - 302, elapsed, Boolean(scene.audio));
    }
    this._progress(ctx, width, height, progress);
  }

  _drawOutro(ctx, scene, elapsed, width, height, progress) {
    this._background(ctx, width, height, scene.image, 0.2);
    this._brand(ctx, width);
    ctx.save();
    ctx.fillStyle = ACCENT_2;
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.letterSpacing = "3px";
    ctx.fillText("THE TAKEAWAY", 60, height * 0.29);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = INK;
    const maxWidth = Math.min(1040, width - 120);
    const size = fitFont(ctx, this.plan.takeaway, maxWidth, 52, 28, 700, 3);
    ctx.font = `700 ${size}px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    let y = height * 0.32;
    for (const line of wrapLines(ctx, this.plan.takeaway, maxWidth, 3)) {
      ctx.fillText(line, 60, y);
      y += size * 1.16;
    }
    ctx.restore();

    if (this.plan.cta) {
      ctx.save();
      const maxWidth = Math.min(1000, width - 120);
      ctx.font = `400 22px ${FONT}`;
      const ctaLines = wrapLines(ctx, this.plan.cta, maxWidth, 2);
      ctx.fillStyle = "rgba(246,244,239,0.7)";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      let ctaY = Math.min(height - 122, y + 26);
      for (const line of ctaLines) {
        ctx.fillText(line, 60, ctaY);
        ctaY += 30;
      }
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(60, height - 62, width - 120, 1);
    ctx.fillStyle = MUTED;
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.letterSpacing = "1.5px";
    ctx.fillText("FRAME ADVANTAGE  ·  TRAIN THE DECISION, NOT JUST THE AIM", 60, height - 34);
    ctx.restore();

    const outCoach = this._coach();
    ctx.save();
    ctx.fillStyle = "rgba(235,232,225,0.5)";
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.letterSpacing = "1.5px";
    ctx.fillText(`— ${outCoach.name}, ${outCoach.role || "coach"}`, width - 60, height - 34);
    ctx.restore();
    this._progress(ctx, width, height, progress);
  }

  _voiceBars(ctx, x, y, elapsed, hasAudio) {
    ctx.save();
    for (let index = 0; index < 5; index += 1) {
      const phase = elapsed * 6 + index * 1.7;
      const level = hasAudio ? 0.35 + Math.abs(Math.sin(phase)) * 0.65 : 0.25;
      const height = 6 + level * 19;
      ctx.fillStyle = index === 2 ? ACCENT_2 : "rgba(246,244,239,0.42)";
      roundRect(ctx, x + index * 7, y - height, 4, height, 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawScene(scene, elapsed, fade = true) {
    const { width, height } = this.canvas;
    const ctx = this.ctx;
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    const progress = this._overallAt(this.scenes.indexOf(scene), elapsed);
    if (scene.kind === "intro") this._drawIntro(ctx, scene, elapsed, width, height, progress);
    else if (scene.kind === "outro") this._drawOutro(ctx, scene, elapsed, width, height, progress);
    else this._drawClip(ctx, scene, elapsed, width, height, progress);

    const alpha = fade ? this._sceneAlpha(elapsed, scene.duration) : 1;
    if (alpha < 1) {
      ctx.globalAlpha = 1 - alpha;
      ctx.fillStyle = "#07080d";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();

    // The coach host badge is drawn on every scene so the film always reads as
    // a presenter talking to the viewer, not a bare caption overlay. It pulses
    // while narration is actually playing.
    const talking =
      this.options.narration &&
      (this.voiceMode === "system" || this.voiceMode === "browser") &&
      scene.audio;
    ctx.save();
    ctx.globalAlpha = alpha;
    this._drawCoachBadge(ctx, width, height, elapsed, Boolean(talking));
    ctx.restore();
  }

  drawAt(sceneIndex, elapsed) {
    const scene = this._sceneAt(sceneIndex);
    if (!scene) return;
    this.drawScene(scene, clamp(elapsed, 0, scene.duration), false);
    this._tick(sceneIndex, elapsed);
  }

  _tick(sceneIndex, elapsed) {
    const scene = this._sceneAt(sceneIndex);
    if (!scene) return;
    this._lastTick = { sceneIndex, elapsed: clamp(elapsed, 0, scene.duration) };
    this.onTick({
      sceneIndex,
      elapsed: clamp(elapsed, 0, scene.duration),
      sceneDuration: scene.duration,
      progress: this._overallAt(sceneIndex, elapsed),
      total: this.total,
      playing: this._playing,
      scene,
    });
  }

  setPlan(plan) {
    this.plan = plan;
    this._buildTimeline();
    this.drawAt(this._paused.scene || 0, this._paused.offset || 0);
  }

  setOptions(options) {
    this.options = { ...this.options, ...options };
    if (this.options.narration && this.voiceMode === "none") this.prepareVoice();
    this.drawAt(this._paused.scene || 0, this._paused.offset || 0);
  }

  setResolution(width, height) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.resolution = { width, height };
    this.drawAt(this._paused.scene || 0, this._paused.offset || 0);
  }

  // ------------------------------------------------------------- preview
  _ensurePreviewAudio() {
    if (!this._previewCtx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      this._previewCtx = new Ctor();
    }
    if (this._previewCtx.state === "suspended") this._previewCtx.resume().catch(() => {});
    return this._previewCtx;
  }

  _stopPreviewVoice() {
    if (this._previewVoice) {
      try {
        this._previewVoice.stop();
      } catch (error) {
        /* already stopped */
      }
      this._previewVoice = null;
    }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }

  _speakBrowser(text) {
    if (!this.options.narration || this.voiceMode !== "browser") return;
    if (!("speechSynthesis" in window)) return;
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      // A measured, coach-like delivery: slightly measured pace, steady tone.
      utterance.rate = 0.96;
      utterance.pitch = 1.0;
      utterance.volume = 1;
      const voices = window.speechSynthesis.getVoices?.() || [];
      if (!voices.length) {
        // Voices often load async; queue the utterance and let the engine
        // pick the default rather than failing.
        window.speechSynthesis.speak(utterance);
        return;
      }
      const preferred =
        voices.find(
          (voice) => /en-(US|GB)/i.test(voice.lang) && /natural|samantha|daniel|aria|google|libby|amy|guy/i.test(voice.name),
        ) ||
        voices.find((voice) => /^en/i.test(voice.lang) && voice.localService) ||
        voices.find((voice) => /^en/i.test(voice.lang));
      if (preferred) utterance.voice = preferred;
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      /* voice is a progressive enhancement */
    }
  }

  async _enterScene(scene, offset = 0, withAudio = true) {
    this._stopPreviewVoice();
    this._chapterHoldRemaining = null;
    if (this.video) {
      if (scene.kind === "clip" && scene.start != null) {
        const target = clamp(scene.start + offset, 0, Math.max(0, this.video.duration - 0.05));
        if (Math.abs((this.video.currentTime || 0) - target) > 0.12) {
          try {
            this.video.currentTime = target;
            await waitEvent(this.video, "seeked", 6000);
          } catch (error) {
            /* draw the closest frame */
          }
        }
        // Park the clip at its start frame while the chapter card holds; the
        // play loop releases it after the hold so the full clip is shown.
        this.video.muted = false;
        this.video.volume = 0.62;
        this.video.pause();
        this._chapterHoldRemaining = Math.max(0, Math.min(scene.clipLength, (scene.chapterHold ?? 1.5) - offset));
      } else {
        this.video.pause();
      }
    }
    if (withAudio && this.options.narration) {
      if (this.voiceMode === "system" && scene.audio) {
        const ctx = this._ensurePreviewAudio();
        if (ctx) {
          const source = ctx.createBufferSource();
          source.buffer = scene.audio;
          const gain = ctx.createGain();
          gain.gain.value = 0.95;
          source.connect(gain).connect(ctx.destination);
          const startAt = Math.min(offset, Math.max(0, scene.audio.duration - 0.06));
          source.start(0, startAt);
          this._previewVoice = source;
        }
      } else if (this.voiceMode === "browser") {
        this._speakBrowser(scene.text);
      }
    }
  }

  async play() {
    if (this._destroyed) return;
    if (this._playing) return;
    this._ensurePreviewAudio();
    if (this.options.narration && this.voiceMode === "none") await this.prepareVoice();
    this._playing = true;
    const resume = this._paused || { scene: 0, offset: 0 };
    const token = ++this._token;
    this.onState({ status: "playing" });
    try {
      await this._run(token, resume.scene, resume.offset);
    } finally {
      if (token === this._token) {
        this._playing = false;
        this._stopPreviewVoice();
        if (this.video) this.video.pause();
        this.onState({ status: "ended" });
        this._paused = { scene: 0, offset: 0 };
      }
    }
  }

  async _run(token, startScene, startOffset) {
    for (let sceneIndex = startScene; sceneIndex < this.scenes.length; sceneIndex += 1) {
      if (token !== this._token || this._destroyed) return;
      const scene = this.scenes[sceneIndex];
      const offset = sceneIndex === startScene ? startOffset : 0;
      await this._enterScene(scene, offset, true);
      if (token !== this._token || this._destroyed) return;
      const wallStart = performance.now() - offset * 1000;
      await new Promise((resolve) => {
        const frame = () => {
          if (token !== this._token || this._destroyed) {
            resolve();
            return;
          }
          const elapsed = (performance.now() - wallStart) / 1000;
          const shown = Math.min(elapsed, scene.duration);
          this.drawScene(scene, shown);
          this._tick(sceneIndex, shown);
          if (scene.kind === "clip" && this.video) {
            const hold = scene.chapterHold ?? 1.5;
            if (this._chapterHoldRemaining != null && elapsed >= hold) {
              this._chapterHoldRemaining = null;
              try { this.video.play(); } catch (error) { /* autoplay may be blocked */ }
            }
            if (elapsed >= hold + scene.clipLength && !this.video.paused) {
              this.video.pause();
            }
          }
          if (elapsed >= scene.duration) {
            resolve();
            return;
          }
          requestAnimationFrame(frame);
        };
        frame();
      });
      if (token !== this._token) return;
    }
    if (token === this._token) {
      this._paused = { scene: 0, offset: 0 };
      this.drawAt(0, 0);
      this._tick(0, 0);
    }
  }

  pause() {
    if (!this._playing) {
      return;
    }
    const token = this._token;
    this._token += 1;
    this._playing = false;
    const paused = this._lastTick || { sceneIndex: 0, elapsed: 0 };
    this._paused = { scene: paused.sceneIndex, offset: paused.elapsed };
    this._stopPreviewVoice();
    if (this.video) this.video.pause();
    this.onState({ status: "paused" });
    this._tick(paused.sceneIndex, paused.elapsed);
    return token;
  }

  async seek(sceneIndex, offset = 0) {
    this._token += 1;
    this._playing = false;
    this._stopPreviewVoice();
    if (this.video) this.video.pause();
    const index = clamp(Math.floor(sceneIndex), 0, Math.max(0, this.scenes.length - 1));
    this._paused = { scene: index, offset };
    this.onState({ status: "paused" });
    await this._enterScene(this.scenes[index], offset, false);
    if (this.video) this.video.pause();
    this.drawAt(index, offset);
    // A paused clip still needs one decoded frame behind the lower third.
    if (this.video && this.scenes[index]?.kind === "clip" && this.scenes[index].start != null) {
      await nextFrames(2);
      this.drawAt(index, offset);
    }
  }

  restart() {
    return this.seek(0, 0);
  }

  // -------------------------------------------------------------- render
  async render({ onProgress, signal } = {}) {
    if (typeof MediaRecorder === "undefined" || !this._mime) {
      throw new Error("This browser cannot record video. Chrome, Edge or a recent Safari can render the film.");
    }
    if (this._destroyed) throw abortError();
    this._token += 1;
    this._playing = false;
    this._stopPreviewVoice();
    if (this.video) this.video.pause();
    if (!this.scenes.length) throw new Error("The cut has no scenes to render.");
    if (this.options.narration && this.voiceMode === "none") await this.prepareVoice();
    if (signal?.aborted) throw abortError();

    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) throw new Error("Web Audio is unavailable in this browser.");
    const audioCtx = new AudioCtor();
    await audioCtx.resume().catch(() => {});
    const destination = audioCtx.createMediaStreamDestination();
    const master = audioCtx.createGain();
    master.gain.value = 1;
    master.connect(destination);

    let renderVideo = null;
    let sourceNode = null;
    let sourceGain = null;
    if (this.source?.src) {
      renderVideo = createVideoElement(this.source.src);
      renderVideo.muted = false;
      renderVideo.volume = 1;
      this.host.append(renderVideo);
      try {
        await waitEvent(renderVideo, "loadedmetadata");
      } catch (error) {
        renderVideo.remove();
        renderVideo = null;
      }
      if (renderVideo) {
        try {
          sourceNode = audioCtx.createMediaElementSource(renderVideo);
          sourceGain = audioCtx.createGain();
          sourceGain.gain.value = 0;
          sourceNode.connect(sourceGain).connect(master);
        } catch (error) {
          sourceNode = null;
          sourceGain = null;
        }
      }
    }

    this._scheduleMusic(audioCtx, master, this.total);
    const canvasStream = this.canvas.captureStream(30);
    const audioTrack = destination.stream.getAudioTracks()[0];
    if (!audioTrack) {
      audioCtx.close().catch(() => {});
      renderVideo?.remove();
      throw new Error("Could not start the audio track for the film.");
    }
    const stream = new MediaStream([...canvasStream.getVideoTracks(), audioTrack]);
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: this._mime, videoBitsPerSecond: 6_000_000 });
    } catch (error) {
      canvasStream.getTracks().forEach((track) => track.stop());
      destination.stream.getTracks().forEach((track) => track.stop());
      renderVideo?.remove();
      audioCtx.close().catch(() => {});
      throw new Error("This browser advertised a film format it could not start. Try Chrome or Edge, or update the browser.");
    }
    const chunks = [];
    const done = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size) chunks.push(event.data);
      };
      recorder.onerror = (event) => reject(event.error || new Error("The recorder stopped unexpectedly."));
      recorder.onstop = () => resolve();
    });
    let stopped = false;
    const cleanup = async () => {
      if (stopped) return;
      stopped = true;
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch (error) {
        /* already inactive */
      }
      try {
        renderVideo?.pause();
      } catch (error) {
        /* no-op */
      }
      renderVideo?.remove();
      canvasStream.getTracks().forEach((track) => track.stop());
      destination.stream.getTracks().forEach((track) => track.stop());
      try {
        await done;
      } catch (error) {
        /* surfaced below */
      }
      audioCtx.close().catch(() => {});
    };

    try {
      recorder.start(400);
      onProgress?.({ phase: "recording", progress: 0, total: this.total });
      const startedAt = performance.now();
      for (let index = 0; index < this.scenes.length; index += 1) {
        if (signal?.aborted) throw abortError();
        const scene = this.scenes[index];
        if (!scene) continue;
        if (renderVideo && scene.kind === "clip" && scene.start != null) {
          // The chapter card holds for the first moments of the beat; keep the
          // clip parked at its start frame until the card has wiped in, so the
          // full clip is shown to the viewer after the title.
          renderVideo.currentTime = clamp(scene.start, 0, Math.max(0, renderVideo.duration - 0.05));
          try {
            await waitEvent(renderVideo, "seeked", 7000);
          } catch (error) {
            /* freeze on the nearest decodable frame */
          }
          renderVideo.pause();
        } else if (renderVideo) {
          renderVideo.pause();
        }
        if (sourceGain) {
          try {
            const at = audioCtx.currentTime + 0.03;
            sourceGain.gain.cancelScheduledValues(at);
            sourceGain.gain.setValueAtTime(scene.kind === "clip" ? (this.options.gameAudio ? (scene.audio ? 0.16 : 0.36) : 0) : 0, at);
          } catch (error) {
            /* gain automation is best-effort */
          }
        }
        if (this.options.narration && scene.audio) {
          const at = audioCtx.currentTime + 0.05;
          const source = audioCtx.createBufferSource();
          source.buffer = scene.audio;
          const gain = audioCtx.createGain();
          gain.gain.value = 0.95;
          source.connect(gain).connect(master);
          source.start(at);
        }
        const wallStart = performance.now();
        const sceneDuration = scene.duration;
        await new Promise((resolve) => {
          const frame = () => {
            if (signal?.aborted) {
              resolve();
              return;
            }
            const elapsed = (performance.now() - wallStart) / 1000;
            const shown = Math.min(elapsed, sceneDuration);
            this.drawScene(scene, shown);
            if (scene.kind === "clip" && renderVideo) {
              const hold = scene.chapterHold ?? 1.5;
              if (elapsed >= hold && renderVideo.paused && renderVideo.readyState > 1) {
                try { renderVideo.play(); } catch (error) { /* capture the seeked frame */ }
              }
              if (elapsed >= hold + scene.clipLength && !renderVideo.paused) {
                renderVideo.pause();
              }
            }
            const overall = clamp((scene.offset + shown) / this.total, 0, 1);
            onProgress?.({
              phase: "recording",
              progress: overall,
              scene: index,
              scenes: this.scenes.length,
              elapsed: (performance.now() - startedAt) / 1000,
              total: this.total,
            });
            if (elapsed >= sceneDuration) {
              resolve();
              return;
            }
            requestAnimationFrame(frame);
          };
          frame();
        });
        if (renderVideo) renderVideo.pause();
      }
      if (signal?.aborted) throw abortError();
      await new Promise((resolve) => setTimeout(resolve, 260));
      const recordedDuration = (performance.now() - startedAt) / 1000;
      recorder.stop();
      await done;
      const raw = new Blob(chunks, { type: this._mime });
      if (!raw.size) throw new Error("The recorder produced an empty file.");
      const blob = this._mime.includes("webm")
        ? await withWebmDuration(raw, recordedDuration)
        : raw;
      onProgress?.({ phase: "done", progress: 1, total: this.total });
      return {
        blob,
        mime: this._mime,
        extension: this.extension,
        duration: recordedDuration,
      };
    } catch (error) {
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch (stopError) {
          /* no-op */
        }
      }
      if (error.name === "AbortError") throw error;
      throw error;
    } finally {
      await cleanup();
      this.drawAt(0, 0);
    }
  }

  _scheduleMusic(ctx, output, duration) {
    if (!this.options.music) return;
    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0, now);
    bus.gain.linearRampToValueAtTime(0.2, now + 1.2);
    bus.gain.setValueAtTime(0.2, now + Math.max(1.2, duration - 1.6));
    bus.gain.linearRampToValueAtTime(0, now + duration + 0.4);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1400;
    filter.Q.value = 0.4;
    bus.connect(filter).connect(output);

    const chords = [
      [110, 164.81, 220, 261.63],
      [87.31, 130.81, 174.61, 220],
      [130.81, 196, 261.63, 329.63],
      [98, 146.83, 196, 246.94],
    ];
    const bar = 3.8;
    for (let start = 0; start < duration + 1; start += bar) {
      const chord = chords[Math.floor(start / bar) % chords.length];
      for (let voice = 0; voice < chord.length; voice += 1) {
        const frequency = chord[voice];
        const osc = ctx.createOscillator();
        osc.type = voice === 0 ? "sine" : "triangle";
        osc.frequency.value = frequency;
        osc.detune.value = voice % 2 ? 4 : -3;
        const gain = ctx.createGain();
        const level = voice === 0 ? 0.11 : 0.038;
        gain.gain.setValueAtTime(0, now + start);
        gain.gain.linearRampToValueAtTime(level, now + start + 1.1);
        gain.gain.setValueAtTime(level, now + start + bar * 0.72);
        gain.gain.linearRampToValueAtTime(0, now + start + bar * 1.15);
        osc.connect(gain).connect(bus);
        osc.start(now + start);
        osc.stop(now + start + bar * 1.2);
      }
    }

    // Air / texture, very low so the voice stays in front.
    try {
      const length = Math.floor(ctx.sampleRate * 2);
      const noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let index = 0; index < length; index += 1) data[index] = (Math.random() * 2 - 1) * 0.25;
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.value = 520;
      noiseFilter.Q.value = 0.5;
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.018;
      source.connect(noiseFilter).connect(noiseGain).connect(bus);
      source.start(now);
      source.stop(now + duration + 0.5);
    } catch (error) {
      /* texture is optional */
    }

    // A soft downbeat on each scene change.
    this.scenes.forEach((scene, index) => {
      if (index === 0) return;
      const at = now + scene.offset + 0.02;
      if (at > now + duration) return;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(220, at);
      osc.frequency.exponentialRampToValueAtTime(110, at + 0.22);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.035, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
      osc.connect(gain).connect(output);
      osc.start(at);
      osc.stop(at + 0.32);
    });
  }

  get duration() {
    return this.total;
  }

  destroy() {
    this._destroyed = true;
    this._token += 1;
    this._playing = false;
    this._stopPreviewVoice();
    if (this._previewCtx) {
      this._previewCtx.close().catch(() => {});
      this._previewCtx = null;
    }
    if (this.video) {
      try {
        this.video.pause();
        this.video.removeAttribute("src");
        this.video.load();
        this.video.remove();
      } catch (error) {
        /* no-op */
      }
      this.video = null;
    }
  }
}
