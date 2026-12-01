import { clamp } from "../core/dom.js";
import { api } from "../core/api.js";
import { buildFramePrompt, buildSynthesisPrompt, buildSystemPrompt } from "./prompts.js";

export const DIMENSIONS = [
  { key: "aim", label: "Aim" },
  { key: "positioning", label: "Positioning" },
  { key: "movement", label: "Movement" },
  { key: "decisions", label: "Decisions" },
  { key: "consistency", label: "Consistency" },
];

function abortError() {
  try {
    return new DOMException("Aborted", "AbortError");
  } catch (error) {
    const fallback = new Error("Aborted");
    fallback.name = "AbortError";
    return fallback;
  }
}

function stripDataUrl(value) {
  return String(value || "").replace(/^data:image\/[a-zA-Z+]+;base64,/, "");
}

function asScore(value) {
  const raw = value && typeof value === "object" ? value.score : value;
  const number = Number(raw);
  if (!Number.isFinite(number) || number <= 0) return null;
  return clamp(Math.round(number), 1, 10);
}

function asDimension(value, fallbackNote = "") {
  if (value === null || value === undefined) return { score: null, note: "" };
  if (typeof value === "number" || typeof value === "string") {
    const score = asScore(value);
    return { score, note: "" };
  }
  return {
    score: asScore(value),
    note: String(value.note || value.detail || fallbackNote || "").slice(0, 260),
  };
}

function asList(value, limit) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => item !== null && item !== undefined).slice(0, limit);
}

function cleanMistakes(value) {
  return asList(value, 3).map((item) => {
    if (typeof item === "string") {
      return { title: item.slice(0, 90), detail: "", fix: "", severity: "medium" };
    }
    const severity = String(item.severity || "medium").toLowerCase();
    return {
      title: String(item.title || item.issue || "Issue").slice(0, 90),
      detail: String(item.detail || item.description || "").slice(0, 420),
      fix: String(item.fix || item.correction || "").slice(0, 320),
      severity: ["low", "medium", "high"].includes(severity) ? severity : "medium",
    };
  });
}

function cleanHighlights(value) {
  return asList(value, 2).map((item) => {
    if (typeof item === "string") return { title: item.slice(0, 90), detail: "" };
    return {
      title: String(item.title || "Highlight").slice(0, 90),
      detail: String(item.detail || item.description || "").slice(0, 320),
    };
  });
}

export function normalizeFrameAnalysis(raw) {
  if (!raw || typeof raw !== "object") {
    return {
      summary: "",
      tags: [],
      crosshair: { score: null, note: "" },
      positioning: { score: null, note: "" },
      movement: { score: null, note: "" },
      loadout: { score: null, note: "" },
      mistakes: [],
      highlights: [],
      drill: "",
    };
  }
  return {
    summary: String(raw.summary || raw.analysis || raw.overview || "").slice(0, 700),
    tags: asList(raw.tags, 6)
      .map((tag) => String(tag).toLowerCase().slice(0, 24))
      .filter(Boolean),
    crosshair: asDimension(raw.crosshair || raw.aim),
    positioning: asDimension(raw.positioning || raw.position),
    movement: asDimension(raw.movement),
    loadout: asDimension(raw.loadout || raw.inventory || raw.decisions),
    mistakes: cleanMistakes(raw.mistakes || raw.errors),
    highlights: cleanHighlights(raw.highlights || raw.wins),
    drill: String(raw.drill || raw.nextDrill || "").slice(0, 260),
  };
}

export function normalizeReport(raw, frames = [], gameId = "rivals") {
  const source = raw && typeof raw === "object" ? raw : {};
  const scoreIn = source.score && typeof source.score === "object" ? source.score : source;
  const score = {};
  for (const dimension of DIMENSIONS) {
    const value = Number(scoreIn[dimension.key]);
    score[dimension.key] = Number.isFinite(value) && value > 0 ? clamp(Math.round(value * 10) / 10, 1, 10) : null;
  }
  const provided = Number(scoreIn.overall);
  score.overall =
    Number.isFinite(provided) && provided > 0
      ? clamp(Math.round(provided * 10) / 10, 1, 10)
      : fallbackOverall(score);

  const checklistSource = Array.isArray(source.checklist) ? source.checklist.slice(0, 4) : [];
  const checklist = checklistSource
    .map((item, index) => {
      const label = typeof item === "string" ? item : item?.label || item?.text;
      if (!label) return null;
      return { id: `c${index + 1}`, label: String(label).slice(0, 220), done: Boolean(item?.done) };
    })
    .filter(Boolean);

  return {
    headline: String(source.headline || source.title || "VOD breakdown").slice(0, 160),
    verdict: String(source.verdict || source.summary || "").slice(0, 1400),
    score,
    strengths: asList(source.strengths, 3).map((item) => String(item).slice(0, 240)),
    weaknesses: asList(source.weaknesses, 3).map((item) => String(item).slice(0, 240)),
    mistakes: cleanMistakes(source.mistakes),
    highlights: cleanHighlights(source.highlights),
    checklist,
    focus: String(source.focus || source.nextFocus || "").slice(0, 400),
    drill: String(source.drill || "").slice(0, 320),
    fallback: Boolean(source.fallback),
  };
}

function fallbackOverall(score) {
  const values = DIMENSIONS.map((dimension) => score[dimension.key]).filter(
    (value) => Number.isFinite(value) && value > 0,
  );
  if (!values.length) return null;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
}

export function extractJson(text) {
  if (!text) return null;
  let cleaned = String(text).trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    /* fall through to brace extraction */
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch (error) {
      return null;
    }
  }
  return null;
}

async function chatOnce({ model, messages, format, temperature, numCtx, signal, onToken, numPredict }) {
  let text = "";
  let evalCount = null;
  await api.chat(
    {
      model,
      messages,
      format,
      options: {
        temperature,
        num_ctx: numCtx,
        num_predict: numPredict || 1400,
        top_p: 0.9,
      },
    },
    {
      signal,
      onEvent: (event) => {
        if (event.error) return;
        const piece = event.message?.content;
        if (piece) {
          text += piece;
          onToken?.(piece, text);
        }
        if (event.done && Number.isFinite(event.eval_count)) evalCount = event.eval_count;
      },
    },
  );
  return { text, evalCount };
}

async function analyzeFrame({
  frame,
  index,
  total,
  gameId,
  personaId,
  model,
  metaNotes,
  numCtx,
  signal,
  onToken,
}) {
  const system = buildSystemPrompt({ gameId, personaId, metaNotes, mode: "vision" });
  const user = buildFramePrompt({
    gameId,
    personaId,
    index,
    total,
    timeLabel: formatSeconds(frame.time),
  });
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user, images: [stripDataUrl(frame.dataUrl)] },
  ];

  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { text } = await chatOnce({
        model,
        messages,
        format: attempt === 0 ? "json" : undefined,
        temperature: attempt === 0 ? 0.15 : 0.3,
        numCtx,
        signal,
        onToken,
        numPredict: 1100,
      });
      const parsed = extractJson(text);
      if (parsed) {
        return { analysis: normalizeFrameAnalysis(parsed), raw: text, parsed: true };
      }
      if (attempt === 1) {
        return {
          analysis: normalizeFrameAnalysis({ summary: String(text || "").slice(0, 600) }),
          raw: text,
          parsed: false,
        };
      }
    } catch (error) {
      if (error.name === "AbortError") throw error;
      lastError = error;
      const message = String(error.message || "");
      if (/does not support images|vision|mmproj|image input/i.test(message)) {
        const friendly = new Error(
          "This model cannot read images. Choose a vision model in Settings — llama3.2-vision:11b, qwen2.5vl:7b, gemma3:4b or llava:7b all work.",
        );
        friendly.name = "VisionUnsupportedError";
        throw friendly;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw lastError || new Error("The model did not return an analysis for this frame.");
}

async function synthesize({ results, gameId, personaId, metaNotes, model, numCtx, signal, onToken }) {
  const system = buildSystemPrompt({ gameId, personaId, metaNotes, mode: "vision" });
  const user = buildSynthesisPrompt({ gameId, personaId, frames: results, metaNotes });
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { text } = await chatOnce({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        format: attempt === 0 ? "json" : undefined,
        temperature: attempt === 0 ? 0.25 : 0.4,
        numCtx,
        signal,
        onToken,
        numPredict: 1400,
      });
      const parsed = extractJson(text);
      if (parsed) return normalizeReport(parsed, results, gameId);
      if (attempt === 1 && text.trim()) {
        return buildFallbackReport(results, gameId, text.trim());
      }
    } catch (error) {
      if (error.name === "AbortError") throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  if (lastError) console.warn("[synthesis]", lastError);
  return buildFallbackReport(results, gameId, "");
}

export function buildFallbackReport(results, gameId = "rivals", note = "") {
  const buckets = { aim: [], positioning: [], movement: [], decisions: [] };
  const mistakes = [];
  const highlights = [];
  const drills = [];
  const summaries = [];

  for (const frame of results) {
    const analysis = frame.analysis || {};
    const mapping = [
      ["aim", analysis.crosshair],
      ["positioning", analysis.positioning],
      ["movement", analysis.movement],
      ["decisions", analysis.loadout],
    ];
    for (const [key, dimension] of mapping) {
      const value = Number(dimension?.score);
      if (Number.isFinite(value) && value > 0) buckets[key].push(value);
    }
    mistakes.push(...(analysis.mistakes || []));
    highlights.push(...(analysis.highlights || []));
    if (analysis.drill) drills.push(analysis.drill);
    if (analysis.summary) summaries.push(analysis.summary);
  }

  const average = (list) =>
    list.length ? Math.round((list.reduce((sum, value) => sum + value, 0) / list.length) * 10) / 10 : null;
  const score = {
    aim: average(buckets.aim),
    positioning: average(buckets.positioning),
    movement: average(buckets.movement),
    decisions: average(buckets.decisions),
    consistency: null,
    overall: null,
  };
  const values = ["aim", "positioning", "movement", "decisions"]
    .map((key) => score[key])
    .filter((value) => Number.isFinite(value));
  if (values.length > 1) {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    score.consistency = Math.round(Math.max(2, 10 - Math.sqrt(variance) * 1.8) * 10) / 10;
  }
  score.overall = average(values.filter((value) => Number.isFinite(value)));

  const seen = new Set();
  const uniqueMistakes = mistakes
    .filter((mistake) => {
      const key = String(mistake.title || "").toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);

  const checklist = uniqueMistakes
    .filter((mistake) => mistake.fix)
    .slice(0, 4)
    .map((mistake, index) => ({
      id: `c${index + 1}`,
      label: mistake.fix,
      done: false,
    }));

  return normalizeReport(
    {
      headline: uniqueMistakes[0]?.title || "Frame-by-frame breakdown",
      verdict:
        note ||
        summaries.slice(0, 3).join(" ") ||
        "The model returned observations without a full synthesis, so this report was assembled from the individual frames. Review the frame cards below for the detail.",
      score,
      strengths: highlights.slice(0, 3).map((item) => item.title),
      weaknesses: uniqueMistakes.slice(0, 3).map((item) => item.title),
      mistakes: uniqueMistakes,
      highlights: highlights.slice(0, 2),
      checklist,
      focus: uniqueMistakes[0]?.title || "",
      drill: drills[0] || "",
      fallback: true,
    },
    results,
    gameId,
  );
}

export async function analyzeFrames({
  frames,
  gameId,
  personaId,
  model,
  metaNotes = "",
  numCtx = 4096,
  signal,
  onProgress,
}) {
  if (!frames?.length) throw new Error("Extract at least one frame first.");
  if (!model) throw new Error("Pick a vision model before running the analysis.");

  const results = [];
  const errors = [];
  const total = frames.length;

  for (let index = 0; index < total; index += 1) {
    if (signal?.aborted) throw abortError();
    const frame = frames[index];
    onProgress?.({ type: "frame:start", index, total, time: frame.time });
    try {
      let preview = "";
      const analyzed = await analyzeFrame({
        frame,
        index,
        total,
        gameId,
        personaId,
        model,
        metaNotes,
        numCtx,
        signal,
        onToken: (piece, text) => {
          preview = text;
          onProgress?.({ type: "frame:token", index, total, previewLength: text.length });
        },
      });
      results.push({
        dataUrl: frame.dataUrl,
        time: frame.time,
        width: frame.width,
        height: frame.height,
        analysis: analyzed.analysis,
        raw: analyzed.raw,
        parsed: analyzed.parsed,
        error: "",
      });
      onProgress?.({ type: "frame:done", index, total, result: results[index] });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      if (error.name === "VisionUnsupportedError") throw error;
      errors.push(error.message);
      results.push({
        dataUrl: frame.dataUrl,
        time: frame.time,
        width: frame.width,
        height: frame.height,
        analysis: {},
        raw: "",
        parsed: false,
        error: error.message,
      });
      onProgress?.({ type: "frame:error", index, total, error: error.message });
    }
  }

  const usable = results.filter((result) => Object.keys(result.analysis || {}).length > 0);
  if (!usable.length) {
    throw new Error(
      errors[0] ||
        "No frame produced a usable analysis. Check the model, then try fewer frames or a shorter trim.",
    );
  }

  onProgress?.({ type: "synthesis:start", total });
  let report;
  try {
    report = await synthesize({
      results,
      gameId,
      personaId,
      metaNotes,
      model,
      numCtx,
      signal,
      onToken: (piece, text) => onProgress?.({ type: "synthesis:token", previewLength: text.length }),
    });
    onProgress?.({ type: "synthesis:done", report });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    report = buildFallbackReport(results, gameId, "");
    onProgress?.({ type: "synthesis:fallback", report, error: error.message });
  }

  return { frames: results, report, score: report.score, errors };
}

export function formatSeconds(value) {
  const total = Math.max(0, Number(value) || 0);
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}

export async function persistAnalysis(payload) {
  return api.createAnalysis(payload);
}
