/**
 * Aim Lab configuration and pure helpers.
 *
 * Everything here is static data plus a few deterministic functions — the
 * engine (features/aimEngine.js) and the view (views/aim.js) consume these
 * for mode metadata, grading, settings and the daily circuit.
 */

// -- modes -----------------------------------------------------------------
export const AIM_MODES = [
  {
    id: "flick",
    name: "Flick",
    tag: "snap · precision",
    icon: "crosshair",
    blurb: "One target at a time: snap, stop, click.",
    cue: "Snap the crosshair to the target and stop before you fire. Precision and first-shot speed.",
  },
  {
    id: "gridshot",
    name: "Gridshot",
    tag: "planning · multi",
    icon: "target",
    blurb: "Several live targets: plan the next click before the current one ends.",
    cue: "Always know which target you will hit next. Plan the order, then execute the plan.",
  },
  {
    id: "tracking",
    name: "Tracking",
    tag: "hold · smooth",
    icon: "gauge",
    blurb: "Hold and stay glued to a drifting target.",
    cue: "Keep the crosshair on the target while it moves. Smooth control beats fast correction.",
  },
  {
    id: "precision",
    name: "Micro",
    tag: "bullseye · small",
    icon: "target",
    blurb: "Tiny targets and bullseye scoring.",
    cue: "Aim for the centre. Bullseyes reward centre hits; near-misses score far less.",
  },
  {
    id: "reaction",
    name: "Reaction",
    tag: "speed · read",
    icon: "zap",
    blurb: "Random wait, then click the instant a target appears.",
    cue: "Wait for the target, then click immediately. Clicking early is penalised.",
  },
  {
    id: "strafe",
    name: "Strafe",
    tag: "meet · moving",
    icon: "repeat",
    blurb: "Moving targets. Meet the path instead of chasing it.",
    cue: "Lead the moving target and click where it will be, not where it is.",
  },
];

// -- difficulties ---------------------------------------------------------
export const DIFFICULTIES = [
  { id: "easy", label: "Easy", note: "Larger, slower targets — build the motion before the pace." },
  { id: "normal", label: "Normal", note: "Standard size and speed — the honest baseline." },
  { id: "hard", label: "Hard", note: "Smaller, faster targets — accuracy starts to cost speed." },
  { id: "expert", label: "Expert", note: "Tight and quick — only run this once the fundamentals are automatic." },
];

// -- durations (seconds) --------------------------------------------------
export const DURATIONS = [15, 30, 60];

// -- crosshair colours ---------------------------------------------------
export const CROSSHAIR_COLORS = [
  { id: "#8bf6ff", label: "Cyan" },
  { id: "#ff3d63", label: "Red" },
  { id: "#3ee5a4", label: "Green" },
  { id: "#ffd166", label: "Amber" },
  { id: "#b07cff", label: "Violet" },
  { id: "#eef1f8", label: "White" },
];

// -- circuits -------------------------------------------------------------
export const CIRCUITS = [
  {
    id: "combo",
    name: "Fundamentals combo",
    sub: "Three drills back to back, warm-up length",
    steps: [
      { mode: "flick", duration: 15 },
      { mode: "tracking", duration: 15 },
      { mode: "gridshot", duration: 15 },
    ],
  },
  {
    id: "speed",
    name: "Pace and reaction",
    sub: "Build speed without losing accuracy",
    steps: [
      { mode: "reaction", duration: 30 },
      { mode: "flick", duration: 30 },
      { mode: "strafe", duration: 30 },
    ],
  },
  {
    id: "precision",
    name: "Precision block",
    sub: "Tighten the centre, then apply it",
    steps: [
      { mode: "precision", duration: 30 },
      { mode: "flick", duration: 30 },
      { mode: "precision", duration: 30 },
    ],
  },
  {
    id: "full",
    name: "Full circuit",
    sub: "Every drill, one minute each",
    steps: [
      { mode: "flick", duration: 60 },
      { mode: "gridshot", duration: 60 },
      { mode: "tracking", duration: 60 },
      { mode: "precision", duration: 60 },
      { mode: "reaction", duration: 60 },
      { mode: "strafe", duration: 60 },
    ],
  },
];

const MODE_BY_ID = new Map(AIM_MODES.map((mode) => [mode.id, mode]));
const DIFFICULTY_BY_ID = new Map(DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]));
const CIRCUIT_BY_ID = new Map(CIRCUITS.map((circuit) => [circuit.id, circuit]));

export function modeById(id) {
  if (id && MODE_BY_ID.has(id)) return MODE_BY_ID.get(id);
  return AIM_MODES[0];
}

export function difficultyById(id) {
  if (id && DIFFICULTY_BY_ID.has(id)) return DIFFICULTY_BY_ID.get(id);
  return DIFFICULTIES[1];
}

export function circuitById(id) {
  if (!id) return null;
  if (id === "daily") return dailyCircuit();
  return CIRCUIT_BY_ID.get(id) || null;
}

/** Deterministic daily circuit: same workout for everyone on the same date. */
export function dailyCircuit() {
  const now = new Date();
  const seed =
    (now.getFullYear() * 372) +
    (now.getMonth() + 1) * 31 +
    now.getDate();
  const pool = AIM_MODES.map((mode) => mode.id);
  const pick = (offset) => pool[(seed + offset) % pool.length];
  return {
    id: "daily",
    name: "Today's circuit",
    sub: `Seeded for ${now.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
    steps: [
      { mode: pick(0), duration: 30 },
      { mode: pick(1), duration: 30 },
      { mode: pick(2), duration: 30 },
    ],
  };
}

// -- grading --------------------------------------------------------------
function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Grade a finished run. Requires both accuracy and pace — a slow, accurate
 * round should not earn an S. Returns { letter, label, tone } where tone maps
 * to the aim-grade-* CSS class.
 */
export function gradeRun(run) {
  const accuracy = clamp01(Number(run.accuracy) || 0);
  const mode = run.mode;

  // Pace factor 0..1, derived per mode so the grade stays meaningful.
  let pace = 0.5;
  if (mode === "reaction") {
    const reaction = Number(run.avgReaction) || 999;
    pace = reaction < 220 ? 1 : reaction < 300 ? 0.78 : reaction < 420 ? 0.55 : 0.3;
  } else if (mode === "tracking") {
    pace = accuracy;
  } else {
    const ttk = Number(run.avgTime) || 999;
    pace = ttk < 180 ? 1 : ttk < 360 ? 0.8 : ttk < 550 ? 0.55 : 0.3;
  }

  const quality = accuracy * 0.6 + pace * 0.4;
  if (quality >= 0.93) return { letter: "S", label: "Sharp", tone: "s" };
  if (quality >= 0.82) return { letter: "A", label: "Strong", tone: "a" };
  if (quality >= 0.68) return { letter: "B", label: "Solid", tone: "b" };
  if (quality >= 0.5) return { letter: "C", label: "Forming", tone: "c" };
  return { letter: "D", label: "Rebuild", tone: "d" };
}

// -- sensitivity math -----------------------------------------------------
/**
 * Centimetres per 360° of mouse movement.
 *   cm/360 = (360 / (yaw × dpi × sensitivity)) × 2.54
 * `yaw` is the game's degrees per mouse count (0.022 is the classic
 * Source-engine value). Higher sensitivity yields a smaller cm/360.
 */
export function cmPer360({ dpi = 800, sensitivity = 1, yaw = 0.022 } = {}) {
  const d = Math.max(1, Number(dpi) || 0);
  const s = Math.max(0.0001, Number(sensitivity) || 0);
  const y = Math.max(0.0001, Number(yaw) || 0);
  const degreesPerInch = y * d * s;
  if (degreesPerInch <= 0) return 0;
  return (360 / degreesPerInch) * 2.54;
}

// -- aim settings ---------------------------------------------------------
const AIM_SETTINGS_KEY = "fa.aimSettings";

const DEFAULT_AIM_SETTINGS = {
  mode: "flick",
  duration: 30,
  difficulty: "normal",
  crosshair: { color: "#8bf6ff", size: 6, style: "cross", dot: true },
  sound: true,
};

function deepMerge(base, patch) {
  const out = { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === "object" && !Array.isArray(value) && typeof base[key] === "object") {
      out[key] = deepMerge(base[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

export function loadAimSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(AIM_SETTINGS_KEY) || "null");
    if (!raw || typeof raw !== "object") return structuredClone(DEFAULT_AIM_SETTINGS);
    const merged = deepMerge(DEFAULT_AIM_SETTINGS, raw);
    // Validate enums so a corrupted store never breaks the lab.
    if (!MODE_BY_ID.has(merged.mode)) merged.mode = DEFAULT_AIM_SETTINGS.mode;
    if (!DIFFICULTY_BY_ID.has(merged.difficulty)) merged.difficulty = DEFAULT_AIM_SETTINGS.difficulty;
    if (!DURATIONS.includes(Number(merged.duration))) merged.duration = DEFAULT_AIM_SETTINGS.duration;
    if (!merged.crosshair || typeof merged.crosshair !== "object") {
      merged.crosshair = structuredClone(DEFAULT_AIM_SETTINGS.crosshair);
    }
    return merged;
  } catch (error) {
    return structuredClone(DEFAULT_AIM_SETTINGS);
  }
}

export function saveAimSettings(settings) {
  try {
    localStorage.setItem(AIM_SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    /* storage can be blocked; the in-memory settings still apply */
  }
}
