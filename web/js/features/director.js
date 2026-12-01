/**
 * Director: turns a saved VOD breakdown into a short, spoken video plan.
 *
 * The local model writes the beats; everything is validated against the real
 * clip length and the frame timestamps before it reaches the renderer. When the
 * model is offline, a deterministic cut is assembled from the report notes so
 * the studio never dead-ends.
 */

import { api } from "../core/api.js";
import { clamp } from "../core/dom.js";
import { state } from "../core/store.js";
import { extractJson } from "./analyze.js";
import { gameOf } from "./knowledge.js";
import { personaById } from "../data/personas.js";

const MAX_SEGMENTS = 7;
const MIN_SEGMENT = 1.6;
const MAX_SEGMENT = 9;

function coachOf() {
  const persona = personaById(state.persona);
  return {
    name: persona.name,
    role: persona.role,
    color: persona.color,
    initials: persona.initials,
  };
}

function sentences(text, limit = 2) {
  const clean = String(text || "")
    .replace(/[`*_#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  const parts = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [clean];
  return parts
    .slice(0, limit)
    .join(" ")
    .trim()
    .slice(0, 460);
}

function oneLine(value, max = 90) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/[`*_#>]/g, "")
    .trim()
    .slice(0, max);
}

function spoken(value, max = 420) {
  const text = String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_#>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(narration|voiceover|vo)\s*:\s*/i, "");
  return text.slice(0, max);
}

function parseTime(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (raw.includes(":")) {
    const parts = raw.split(":").map(Number);
    if (parts.some((part) => !Number.isFinite(part))) return null;
    return parts.reduce((total, part) => total * 60 + part, 0);
  }
  const number = Number(raw.replace(/s$/i, ""));
  return Number.isFinite(number) ? number : null;
}

function frameLabel(time) {
  const total = Math.max(0, Number(time) || 0);
  const minutes = Math.floor(total / 60);
  const seconds = (total % 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

function pickFrame(frames, time, fallbackIndex = 0) {
  if (!frames.length) return "";
  const usable = frames.filter((frame) => frame && frame.url);
  if (!usable.length) return "";
  if (!Number.isFinite(Number(time))) {
    return usable[Math.min(fallbackIndex, usable.length - 1)]?.url || usable[0].url;
  }
  let best = usable[0];
  let bestDistance = Infinity;
  for (const frame of usable) {
    const distance = Math.abs(Number(frame.time || 0) - Number(time));
    if (distance < bestDistance) {
      best = frame;
      bestDistance = distance;
    }
  }
  return best.url;
}

function clipBounds(analysis, source) {
  if (source && Number.isFinite(source.start) && Number.isFinite(source.end) && source.end > source.start) {
    return { start: Math.max(0, source.start), end: source.end };
  }
  const length = Math.max(2, Number(analysis.duration) || 0);
  return { start: 0, end: length };
}

function timelineFromFrames(frames, bounds, count) {
  const outputs = [];
  const width = Math.max(MIN_SEGMENT * 2, (bounds.end - bounds.start) / Math.max(1, count));
  for (let index = 0; index < count; index += 1) {
    const frame = frames[index % Math.max(1, frames.length)];
    const center = frame && Number.isFinite(Number(frame.time)) ? Number(frame.time) : bounds.start + width * (index + 0.5);
    let start = center - width * 0.35;
    let end = center + width * 0.65;
    start = clamp(start, bounds.start, Math.max(bounds.start, bounds.end - MIN_SEGMENT));
    end = clamp(end, start + MIN_SEGMENT, bounds.end);
    outputs.push({ start, end });
  }
  return outputs;
}

function fallbackPlan(analysis, source) {
  const report = analysis.report || {};
  const frames = Array.isArray(analysis.frames) ? analysis.frames : [];
  const bounds = clipBounds(analysis, source);
  const game = gameOf(analysis.game);
  const beats = [];
  const verdict = sentences(report.verdict, 2);

  const firstMistake = report.mistakes?.[0];
  const secondMistake = report.mistakes?.[1];
  const highlight = report.highlights?.[0];
  const focus = oneLine(report.focus, 220);
  const drill = oneLine(report.drill, 160);

  if (firstMistake) {
    beats.push({
      title: oneLine(firstMistake.title || "The leak", 58),
      callout: oneLine(firstMistake.fix || firstMistake.title || "Fix this", 70),
      narration: spoken(
        `${firstMistake.title || "This is the leak"}. ${sentences(
          firstMistake.detail,
          1,
        )} ${firstMistake.fix ? `The correction is simple: ${firstMistake.fix}` : ""}`,
      ),
      frameHint: 0,
    });
  }
  if (secondMistake) {
    beats.push({
      title: oneLine(secondMistake.title || "The second leak", 58),
      callout: oneLine(secondMistake.fix || secondMistake.title || "Correct it", 70),
      narration: spoken(
        `${secondMistake.title || "The next pattern"}. ${sentences(
          secondMistake.detail,
          1,
        )} ${secondMistake.fix ? `Do this instead: ${secondMistake.fix}` : ""}`,
      ),
      frameHint: 1,
    });
  }
  if (highlight) {
    beats.push({
      title: oneLine(highlight.title || "What worked", 58),
      callout: "Repeat this",
      narration: spoken(`Keep this. ${sentences(highlight.detail, 2) || highlight.title || ""}`),
      frameHint: 2,
    });
  }
  if (focus || drill) {
    beats.push({
      title: "The fix",
      callout: focus ? oneLine(focus, 70) : "One rule next queue",
      narration: spoken(
        `${focus ? `Your focus is ${focus.replace(/\.$/, "")}.` : ""} ${
          drill ? `Run this before you queue: ${drill}` : "Run today's circuit, then queue one focused match."
        }`,
      ),
      frameHint: beats.length,
    });
  }
  if (!beats.length) {
    for (const frame of frames.slice(0, 3)) {
      const note = frame.analysis || {};
      beats.push({
        title: oneLine(note.summary ? sentences(note.summary, 1) : "Frame read", 58),
        callout: oneLine(note.drill || "Review this moment", 70),
        narration: spoken(sentences(note.summary || "", 2) || "Look at where the crosshair sits before the fight starts."),
        frameHint: beats.length,
      });
    }
  }
  while (beats.length < 3) {
    const fallback = [
      {
        title: "The setup",
        callout: "Read the room",
        narration: "Start with the setup, not the shot. Find cover, count the angles, and make the first peek deliberate.",
      },
      {
        title: "The habit",
        callout: "Slow the first peek",
        narration: "Your mechanics are not the bottleneck here. The habit that decides these fights is how early you commit.",
      },
      {
        title: "The fix",
        callout: "One rule, one queue",
        narration: "Take one rule into the next match, review the first fight, and only change something after the evidence repeats.",
      },
    ];
    const item = fallback[(beats.length - 1) % fallback.length];
    beats.push({ ...item, frameHint: beats.length });
  }

  const trimmed = beats.slice(0, Math.min(MAX_SEGMENTS, 6));
  const times = timelineFromFrames(frames, bounds, trimmed.length);
  const segments = trimmed.map((beat, index) => {
    const time = times[index] || times[times.length - 1] || bounds;
    const frame =
      frames[beat.frameHint] || frames[index] || null;
    return {
      start: Number(time.start.toFixed(2)),
      end: Number(time.end.toFixed(2)),
      title: beat.title,
      callout: beat.callout,
      narration: beat.narration,
      chapter: oneLine(beat.title, 40),
      frame: frame?.url || pickFrame(frames, time.start + 0.2, index),
    };
  });

  return {
    title: oneLine(report.headline || analysis.title || "VOD breakdown", 90),
    subtitle: `${game.name} · a ${Math.round(bounds.end - bounds.start)}s cut`,
    hook: spoken(
      verdict ||
        `Here is the short version of this ${game.name} clip: the fight was decided before the first shot.`,
      280,
    ),
    segments,
    takeaway: spoken(
      focus || sentences(report.weaknesses?.[0], 1) || "Make the first peek deliberate and keep your escape route open.",
      220,
    ),
    cta: spoken(
      drill || "Run today's circuit for ten minutes, then queue one match with this rule.",
      180,
    ),
    source: "fallback",
    game: analysis.game,
    coach: coachOf(),
  };
}

function normalizePlan(raw, analysis, source) {
  const frames = Array.isArray(analysis.frames) ? analysis.frames : [];
  const bounds = clipBounds(analysis, source);
  const game = gameOf(analysis.game);
  const base = fallbackPlan(analysis, source);
  if (!raw || typeof raw !== "object") return base;

  const rawSegments = Array.isArray(raw.segments)
    ? raw.segments
    : Array.isArray(raw.beats)
      ? raw.beats
      : [];
  const clean = [];
  for (const item of rawSegments.slice(0, MAX_SEGMENTS)) {
    if (!item || typeof item !== "object") continue;
    const narration = spoken(item.narration || item.voiceover || item.script, 420);
    if (!narration) continue;
    let start = parseTime(item.start);
    let end = parseTime(item.end);
    if (!Number.isFinite(start)) start = null;
    if (!Number.isFinite(end)) end = null;
    if (start !== null && end !== null) {
      start = clamp(start, bounds.start, Math.max(bounds.start, bounds.end - MIN_SEGMENT));
      end = clamp(end, start + MIN_SEGMENT, bounds.end);
    } else if (frames.length) {
      const frame = frames[clean.length % frames.length];
      const center = Number.isFinite(Number(frame?.time)) ? Number(frame.time) : bounds.start + 2;
      start = clamp(center - 1.2, bounds.start, Math.max(bounds.start, bounds.end - MIN_SEGMENT));
      end = clamp(center + 2.4, start + MIN_SEGMENT, bounds.end);
    } else {
      const slot = (bounds.end - bounds.start) / Math.max(1, rawSegments.length);
      start = bounds.start + slot * clean.length;
      end = Math.min(bounds.end, start + Math.max(MIN_SEGMENT, slot));
    }
    clean.push({
      start: Number(start.toFixed(2)),
      end: Number(Math.min(bounds.end, Math.max(start + MIN_SEGMENT, end)).toFixed(2)),
      title: oneLine(item.title || item.label || `Beat ${clean.length + 1}`, 58),
      callout: oneLine(item.callout || item.lesson || item.focus || "", 76),
      narration,
      chapter: oneLine(item.chapter || item.title || item.label || `Beat ${clean.length + 1}`, 40),
      frame: pickFrame(frames, start + 0.2, clean.length),
    });
  }

  if (!clean.length) return base;
  if (clean.length < 3) {
    const filler = base.segments.filter((segment) => !clean.some((item) => item.narration === segment.narration));
    for (const segment of filler) {
      if (clean.length >= 3) break;
      clean.push({ ...segment, frame: segment.frame || pickFrame(frames, segment.start, clean.length) });
    }
  }

  // Keep the cut chronological and non-overlapping. A beat can be shorter
  // than the source window only if the narration is short too; the renderer
  // extends a frozen frame when the voice needs more room.
  clean.sort((a, b) => a.start - b.start);
  for (let index = 0; index < clean.length; index += 1) {
    const current = clean[index];
    if (index > 0 && current.start < clean[index - 1].end + 0.15) {
      current.start = Number((clean[index - 1].end + 0.15).toFixed(2));
    }
    if (current.start >= bounds.end - MIN_SEGMENT) {
      current.start = Math.max(bounds.start, bounds.end - MIN_SEGMENT);
    }
    current.end = clamp(
      Math.max(current.end, current.start + MIN_SEGMENT),
      current.start + MIN_SEGMENT,
      Math.min(bounds.end, current.start + MAX_SEGMENT),
    );
    if (!current.frame) current.frame = pickFrame(frames, current.start, index);
  }

  const title = oneLine(raw.title || base.title, 90);
  const hook = spoken(raw.hook || raw.intro || raw.opening || base.hook, 300);
  const takeaway = spoken(raw.takeaway || raw.lesson || raw.ending || base.takeaway, 260);
  const cta = spoken(raw.cta || raw.callToAction || base.cta, 200);
  return {
    title,
    subtitle: oneLine(raw.subtitle || `${game.name} · a ${Math.round(bounds.end - bounds.start)}s cut`, 80),
    hook,
    segments: clean.slice(0, MAX_SEGMENTS),
    takeaway,
    cta,
    source: "ai",
    game: analysis.game,
    coach: coachOf(),
  };
}

function promptFor(analysis, source) {
  const report = analysis.report || {};
  const frames = (analysis.frames || []).slice(0, 8).map((frame) => ({
    time: frameLabel(frame.time),
    seconds: Number(Number(frame.time || 0).toFixed(1)),
    summary: oneLine(frame.analysis?.summary || "", 220),
    mistakes: (frame.analysis?.mistakes || []).slice(0, 2).map((item) => oneLine(item.title || "", 80)),
    highlights: (frame.analysis?.highlights || []).slice(0, 2).map((item) => oneLine(item.title || "", 80)),
    drill: oneLine(frame.analysis?.drill || "", 120),
  }));
  const bounds = clipBounds(analysis, source);
  const evidence = {
    game: gameOf(analysis.game).name,
    clip: {
      start: Number(bounds.start.toFixed(1)),
      end: Number(bounds.end.toFixed(1)),
      hasVideo: Boolean(source),
    },
    report: {
      headline: oneLine(report.headline || analysis.title || "", 160),
      verdict: sentences(report.verdict, 4),
      strengths: (report.strengths || []).slice(0, 3),
      weaknesses: (report.weaknesses || []).slice(0, 3),
      mistakes: (report.mistakes || []).slice(0, 3),
      highlights: (report.highlights || []).slice(0, 2),
      focus: oneLine(report.focus || "", 260),
      drill: oneLine(report.drill || "", 180),
    },
    frames,
  };
  const system = [
    "You are the director of a short coaching film inside Frame Advantage, a private local gaming lab.",
    "You write a tight voiceover cut that explains one clip better than a raw VOD review.",
    "Return ONLY one JSON object. No markdown, no commentary.",
    "The voice is calm, specific and second person. Never invent kills, ranks, round scores, opponents or events that are not in the evidence.",
    "The film should teach one repeatable habit. Each beat references what is visible or what the report already established. Frame it like a coach presenting to the player: a clear chapter opens each beat, the correction lands by the end, and the tone is direct, confident and second person.",
  ].join(" ");
  const user = `EVIDENCE\n${JSON.stringify(evidence, null, 2)}\n\nWrite the cut.\nJSON shape:\n{\n  "title": "short film title, max 9 words",\n  "subtitle": "game and clip length",\n  "hook": "one spoken sentence that makes the viewer lean in, 18-30 words",\n  "segments": [\n    {\n      "start": ${bounds.start.toFixed(1)},\n      "end": ${Math.min(bounds.end, bounds.start + 4).toFixed(1)},\n      "title": "3-6 word on-screen label",\n      "chapter": "short chapter name, max 6 words",\n      "callout": "short correction, max 8 words",\n      "narration": "spoken explanation, 12-24 words"\n    }\n  ],\n  "takeaway": "one sentence the viewer should remember",\n  "cta": "one concrete drill or next action"\n}\nRules:\n- 4 to 6 segments, in chronological order. Cover more of the clip, not just the peak moment.\n- start and end are absolute seconds in the source clip, inside ${bounds.start.toFixed(1)}-${bounds.end.toFixed(1)}.\n- Each segment should cover 2-5 seconds of source. Do not overlap.\n- narration should sound natural out loud, 12 to 24 words. No bullet lists, no stage directions, no quotes around it.\n- The last segment is the correction.\n- If the clip has no video, still write 3-4 beats that can play over the saved frames; times are ignored.`;
  return { system, user };
}

export function estimateNarrationSeconds(text, rate = 1) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.4, (words / 2.45 + 0.5) / Math.max(0.5, rate));
}

export async function buildPlan({
  analysis,
  source = null,
  signal,
  onStatus,
  preferAI = true,
}) {
  const fallback = fallbackPlan(analysis, source);
  if (!preferAI) return fallback;
  const model = state.settings?.model || analysis.model || "";
  if (!model) {
    onStatus?.("No text model selected — assembling the cut from the report.");
    return { ...fallback, note: "No text model is selected, so this cut uses the report notes." };
  }
  const { system, user } = promptFor(analysis, source);
  let text = "";
  onStatus?.("The director is writing the cut…");
  try {
    await api.chat(
      {
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        format: "json",
        options: {
          temperature: 0.7,
          num_ctx: Math.max(4096, Number(state.settings?.numCtx) || 4096),
          num_predict: 1200,
          top_p: 0.9,
        },
      },
      {
        signal,
        onEvent: (event) => {
          if (event.message?.content) text += event.message.content;
        },
      },
    );
    const parsed = extractJson(text);
    if (!parsed) throw new Error("The model returned prose instead of a cut.");
    const plan = normalizePlan(parsed, analysis, source);
    if (plan.segments.length < 3) throw new Error("The model returned too few beats.");
    onStatus?.("Cut ready.");
    return plan;
  } catch (error) {
    if (error.name === "AbortError") throw error;
    onStatus?.("AI cut unavailable — using the report notes.");
    return {
      ...fallback,
      note: `AI director unavailable: ${error.message || "the model did not return a usable cut."}`,
    };
  }
}

export function planScript(plan) {
  const lines = [];
  lines.push(plan.title);
  if (plan.subtitle) lines.push(plan.subtitle);
  lines.push("");
  lines.push("HOOK");
  lines.push(plan.hook);
  lines.push("");
  plan.segments.forEach((segment, index) => {
    lines.push(`BEAT ${index + 1} · ${segment.title}${segment.start != null ? ` · ${frameLabel(segment.start)}–${frameLabel(segment.end)}` : ""}`);
    if (segment.callout) lines.push(`On screen: ${segment.callout}`);
    lines.push(segment.narration);
    lines.push("");
  });
  lines.push("TAKEAWAY");
  lines.push(plan.takeaway);
  if (plan.cta) {
    lines.push("");
    lines.push("NEXT");
    lines.push(plan.cta);
  }
  return lines.join("\n");
}
