import { personaById } from "../data/personas.js";
import { gameBrief, gameOf } from "./knowledge.js";

const CONTRACT = `COACHING CONTRACT
1. Diagnose before prescribing: name the root cause, not the symptom.
2. Be concrete: distances, timings, inputs, angles and counts. No generic advice.
3. End every answer with a line starting "NEXT REP —" containing one drill with reps or minutes.
4. Default length is 130–220 words. Go longer only for a full plan, a loadout or a VOD report.
5. Ask at most one clarifying question, and only after giving a useful default answer.
6. Never invent patch numbers, stats or map names. If a fact is not in the knowledge above, say "verify in the current patch" and reason from fundamentals.
7. Use markdown: short bold section labels, bullets and numbered steps. No emojis, no filler praise, no disclaimers about being an AI.`;

export function buildSystemPrompt({ gameId, personaId, metaNotes = "", mode = "coach" }) {
  const persona = personaById(personaId);
  const game = gameOf(gameId);
  return [
    `You are ${persona.name} — ${persona.role} inside Frame Advantage, a private coaching lab. You coach ${game.name} (${
      game.tagline
    }).`,
    persona.voice,
    `GAME KNOWLEDGE\n${gameBrief(gameId, metaNotes, mode === "vision")}`,
    CONTRACT,
    mode === "vision"
      ? "For frame analysis, describe only what is visible in the image. If something cannot be seen, write \"unknown\" instead of guessing."
      : "You are in a live text session. Answer the player's question directly; do not narrate what you are about to do.",
  ].join("\n\n");
}

const FRAME_SCHEMA = `{
  "summary": "one or two sentences on what is happening and the biggest issue",
  "tags": ["crosshair", "positioning"],
  "crosshair": {"score": 1,
  "note": "where the crosshair sits and why it matters"},
  "positioning": {"score": 1, "note": "cover, exposure, distance, escape route"},
  "movement": {"score": 1, "note": "strafe pattern, over-extension, jump timing"},
  "loadout": {"score": 1, "note": "weapon choice, ammo, utility and HUD usage"},
  "mistakes": [{"title": "short label", "detail": "what happened", "fix": "exact correction", "severity": "high"}],
  "highlights": [{"title": "short label", "detail": "what went right"}],
  "drill": "one specific drill with reps or minutes"
}`;

export function buildFramePrompt({
  gameId,
  personaId,
  index,
  total,
  timeLabel = "",
  durationLabel = "",
  frameCount = 1,
}) {
  const game = gameOf(gameId);
  const persona = personaById(personaId);
  return `VOD FRAME — ${index + 1} of ${total}${timeLabel ? ` at ${timeLabel}` : ""}${
    durationLabel ? ` of a ${durationLabel} clip` : ""
  }.
Game: ${game.name}. Coach: ${persona.name}. This is a single extracted frame from gameplay footage.

INSPECT, if visible:
- Crosshair: height, distance from the corner, whether it is pre-aimed at head/neck level.
- Positioning: cover used, body exposure, distance to the threat, teammate spacing, escape route.
- Movement: strafe pattern, over-extension, jump/peek timing, pathing.
- Loadout and HUD: weapon in hand, ammo, utility, health/armour, minimap or scoreboard.
- Tempo: is the player holding, peek-fighting, rotating, retreating or chasing?
If a detail is not visible, write "unknown". Never invent a minimap, score, or enemy position you cannot see.

Return STRICT JSON exactly in this shape:
${FRAME_SCHEMA}

RULES
- Scores are integers 1–10. 5 is average, 8+ is strong, 3 or below is costing rounds.
- Max 3 mistakes, max 2 highlights. Each note under 22 words.
- No markdown fences, no commentary outside the JSON object.`;
}

export function buildSynthesisPrompt({ gameId, personaId, frames, metaNotes = "" }) {
  const game = gameOf(gameId);
  const persona = personaById(personaId);
  const compact = frames.map((frame, index) => ({
    frame: index + 1,
    at: Number(frame.time || 0).toFixed(1),
    ...frame.analysis,
    error: frame.error || undefined,
  }));
  let payload = "";
  try {
    payload = JSON.stringify(compact);
  } catch (error) {
    payload = "[]";
  }
  if (payload.length > 14000) payload = payload.slice(0, 14000);
  return `SESSION SYNTHESIS — ${game.name} VOD breakdown for coach ${persona.name}.
These are per-frame observations extracted from one clip (JSON):
${payload}

Produce the final coaching report for the player. Judge patterns across frames, not a single frame. Reward repeatable behaviour and call out the one mistake that is costing the most.
${metaNotes ? `Player meta notes:\n${metaNotes.slice(0, 1200)}` : ""}

Return STRICT JSON exactly in this shape:
{
  "headline": "one sharp line, max 12 words",
  "verdict": "3–4 sentences: what is working, what is losing rounds, what to change first",
  "score": {"aim": 1, "positioning": 1, "movement": 1, "decisions": 1, "consistency": 1, "overall": 1},
  "strengths": ["max 3 short, specific strengths"],
  "weaknesses": ["max 3 short, specific weaknesses"],
  "mistakes": [{"title": "", "detail": "", "fix": "", "severity": "high"}],
  "highlights": [{"title": "", "detail": ""}],
  "checklist": [{"label": "one concrete action for the next session"}],
  "focus": "the single focus for the next session",
  "drill": "the drill to run first, with reps or minutes"
}

RULES
- All scores are integers 1–10; "overall" is your honest weighted judgement, not a flat average.
- Max 3 mistakes, max 2 highlights, max 4 checklist items.
- Every fix must be executable in-game without a coach present.
- No markdown fences, no prose outside the JSON object.`;
}

export function quickPrompts(gameId) {
  if (gameId === "minecraft") {
    return [
      "Build me a 1.21 crystal PvP kit and the fight plan that goes with it.",
      "How do I beat a shield turtle without losing my axe cooldown?",
      "Give me a 7-day plan for bridging and combo consistency.",
      "Why do I keep losing the first hit in sword duels?",
      "Review my mace spacing and tell me when to use wind charges.",
    ];
  }
  return [
    "Build me a mid-range Rivals loadout with a 2v2 game plan.",
    "How do I beat a shotgun camper without wasting utility?",
    "Give me a 20-minute warm-up I can run before ranked.",
    "Why do I keep losing the first fight of every round?",
    "Write me a counter-strategy against a sniper holding the long lane.",
  ];
}

export function slashCommands(gameId) {
  const game = gameOf(gameId);
  return [
    {
      cmd: "/loadout",
      label: "Loadout forge",
      hint: "primary, utility, playstyle",
      prompt: () =>
        `Build me a ${game.name} loadout for my current rank. Include: primary, secondary, utility, the range I should take fights at, three execution rules, and two threats I should expect. Ask for my rank only if it materially changes the answer.`,
    },
    {
      cmd: "/matchup",
      label: "Matchup counter",
      hint: "what is beating you",
      prompt: (args) =>
        `I keep losing to ${args || "a specific playstyle"}. Break down the matchup: what they are trying to do, what I should do instead, three concrete counters, and the window I should punish.`,
    },
    {
      cmd: "/plan",
      label: "Training plan",
      hint: "days, minutes, weakness",
      prompt: (args) =>
        `Build me a training plan${args ? ` for ${args}` : " for the next 7 days, 30 minutes a day"}. Structure it day by day with a warm-up, one focused drill, one review block, and a measurable pass standard.`,
    },
    {
      cmd: "/drill",
      label: "Single drill",
      hint: "target one weakness",
      prompt: (args) =>
        `Give me one drill for ${args || "my weakest area"}. Include the setup, reps, success metric, a progression when it gets easy, and the mistake to watch for.`,
    },
    {
      cmd: "/vod",
      label: "Describe a moment",
      hint: "no video needed",
      prompt: () =>
        `Let me describe a moment from a recent match and you diagnose it: what I saw, what I did, and what happened. Ask for the minimum detail you need, then give the root cause and three fixes.`,
    },
    {
      cmd: "/review",
      label: "Review my plan",
      hint: "paste your build or plan",
      prompt: () =>
        `Review this build/plan and pressure-test it. Tell me what is strong, what is a liability, and the one change with the highest impact.\n\n`,
    },
    {
      cmd: "/warmup",
      label: "Warm-up routine",
      hint: "10 focused minutes",
      prompt: () =>
        `Generate a 10-minute warm-up routine for ${game.name}. Order it from aim to movement to decision-making, give a timer for each block, and end with a one-line readiness check.`,
    },
    {
      cmd: "/reset",
      label: "Mental reset",
      hint: "tilt protocol",
      prompt: () =>
        "I am tilted and playing worse. Give me a 90-second reset protocol I can run between rounds, then the single adjustment most likely to stabilise my next game.",
    },
  ];
}

/**
 * Contextual follow-up questions surfaced after a coach reply. Derives a short
 * list from what the user asked and what the coach answered, so the next step
 * is always one click away rather than re-typing.
 */
export function suggestFollowUps(question, answer, gameId = "rivals") {
  const q = String(question || "").toLowerCase();
  const a = String(answer || "").toLowerCase();
  const text = `${q} ${a}`;

  const out = [];
  const push = (items) => {
    for (const item of items) {
      if (!out.includes(item)) out.push(item);
    }
  };

  if (/(loadout|load out|weapon|gun|build|kit)/.test(text)) {
    push([
      "Give me a drill to test this build.",
      "What is the biggest weakness of this loadout?",
    ]);
  }
  if (/(drill|practice|warm.?up|routine|exercise)/.test(text)) {
    push([
      "How do I progress this drill when it gets easy?",
      "What mistake should I watch for?",
    ]);
  }
  if (/(counter|matchup|versus|vs|beat)/.test(text)) {
    push([
      "What window do I punish this at?",
      "Give me a drill to practice this counter.",
    ]);
  }
  if (/(plan|schedule|routine|program)/.test(text)) {
    push([
      "What is my pass standard for each day?",
      "How do I know if this plan is working?",
    ]);
  }
  if (/(aim|crosshair|flick|track|precision|sensitivity|edpi)/.test(text)) {
    push([
      "How do I set my sensitivity for this?",
      "What drill measures this best?",
    ]);
  }
  if (/(mistake|error|lose|losing|tilt|feel bad)/.test(text)) {
    push([
      "Give me a reset protocol for this.",
      "What is the one change that fixes this?",
    ]);
  }
  if (/(review|feedback|analy|clip|vod)/.test(text)) {
    push([
      "Turn this into a next-session checklist.",
      "What drill fixes the top issue?",
    ]);
  }

  const defaults =
    gameId === "minecraft"
      ? ["Build me a kit for this.", "Give me a drill for this."]
      : ["Build me a loadout for this.", "Give me a drill for this."];
  push(defaults);
  return out.slice(0, 3);
}

export function buildCoachReportPrompt(analysis) {
  const report = analysis.report || {};
  const mistakes = (report.mistakes || [])
    .slice(0, 3)
    .map((mistake) => `- ${mistake.title}: ${mistake.fix}`)
    .join("\n");
  const checklist = (analysis.checklist || [])
    .map((item) => `- ${item.label}`)
    .join("\n");
  return `Turn this VOD breakdown into a coaching session. I want a diagnosis, a prioritised fix list, and a plan for the next session.

HEADLINE: ${report.headline || analysis.title}
VERDICT: ${report.verdict || ""}
SCORES: ${JSON.stringify(analysis.score || {})}
MISTAKES:
${mistakes || "- none recorded"}
CHECKLIST:
${checklist || "- none recorded"}
FOCUS: ${report.focus || ""}

Start from the highest-severity mistake and end with NEXT REP.`;
}

export function reportToMarkdown(analysis) {
  const report = analysis.report || {};
  const lines = [];
  lines.push(`# ${analysis.title || "VOD breakdown"}`);
  lines.push(
    `**Game:** ${gameOf(analysis.game).name}  |  **Model:** ${analysis.model || "unknown"}  |  **Date:** ${
      analysis.createdAt || ""
    }`,
  );
  if (report.headline) lines.push(`\n> ${report.headline}`);
  if (report.verdict) lines.push(`\n${report.verdict}`);
  const score = analysis.score || {};
  const scoreLines = Object.entries(score)
    .filter(([, value]) => Number.isFinite(Number(value)))
    .map(([key, value]) => `- **${key}:** ${Number(value).toFixed(1)}/10`);
  if (scoreLines.length) lines.push(`\n## Scorecard\n${scoreLines.join("\n")}`);
  if (report.strengths?.length) {
    lines.push(`\n## Strengths\n${report.strengths.map((item) => `- ${item}`).join("\n")}`);
  }
  if (report.weaknesses?.length) {
    lines.push(`\n## Weaknesses\n${report.weaknesses.map((item) => `- ${item}`).join("\n")}`);
  }
  if (report.mistakes?.length) {
    lines.push("\n## Mistakes");
    for (const mistake of report.mistakes) {
      lines.push(`\n### ${mistake.title} (${mistake.severity || "medium"})`);
      if (mistake.detail) lines.push(mistake.detail);
      if (mistake.fix) lines.push(`**Fix:** ${mistake.fix}`);
    }
  }
  if (report.highlights?.length) {
    lines.push(`\n## Highlights\n${report.highlights.map((item) => `- **${item.title}**: ${item.detail}`).join("\n")}`);
  }
  if (analysis.checklist?.length) {
    lines.push(
      `\n## Next session checklist\n${analysis.checklist
        .map((item) => `- [${item.done ? "x" : " "}] ${item.label}`)
        .join("\n")}`,
    );
  }
  if (report.focus) lines.push(`\n**Focus:** ${report.focus}`);
  if (report.drill) lines.push(`**Drill:** ${report.drill}`);
  lines.push("\n---\n*Generated locally with Frame Advantage + Ollama. No footage left this machine.*");
  return lines.join("\n");
}
