import { average, fmtScore } from "../core/dom.js";
import { drillsFor } from "../data/drills.js";
import { DIMENSIONS } from "./analyze.js";

export function overallSeries(analyses, game = "") {
  return (analyses || [])
    .filter((analysis) => !game || analysis.game === game)
    .filter((analysis) => Number(analysis.overall || analysis.score?.overall) > 0)
    .slice()
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map((analysis) => ({
      label: new Date(analysis.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      value: Number(analysis.overall || analysis.score?.overall),
      id: analysis.id,
      title: analysis.title,
    }));
}

export function trendDelta(series) {
  if (!Array.isArray(series) || series.length < 2) return null;
  const first = Number(series[0]?.value);
  const last = Number(series[series.length - 1]?.value);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return null;
  return Math.round((last - first) * 10) / 10;
}

export function dimensionAverages(analyses, game = "") {
  const filtered = (analyses || []).filter((analysis) => !game || analysis.game === game);
  const result = {};
  for (const dimension of DIMENSIONS) {
    const values = filtered
      .map((analysis) => Number((analysis.score || {})[dimension.key]))
      .filter((value) => Number.isFinite(value) && value > 0);
    result[dimension.key] = values.length ? Math.round(average(values) * 10) / 10 : 0;
  }
  return result;
}

export function radarItems(score) {
  return DIMENSIONS.map((dimension) => ({
    key: dimension.key,
    label: dimension.label,
    value: Number(score?.[dimension.key]) || 0,
  }));
}

export function recentOverall(analyses, game = "", limit = 5) {
  const series = overallSeries(analyses, game);
  if (!series.length) return 0;
  return Math.round(average(series.slice(-limit).map((point) => point.value)) * 10) / 10;
}

export function dimensionDeltas(analyses, game = "") {
  const filtered = (analyses || [])
    .filter((analysis) => !game || analysis.game === game)
    .filter((analysis) => analysis.score)
    .slice()
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  if (filtered.length < 2) return {};
  const split = Math.max(1, Math.floor(filtered.length / 2));
  const earlier = filtered.slice(0, split);
  const recent = filtered.slice(split);
  const deltas = {};
  for (const dimension of DIMENSIONS) {
    const meanOf = (list) =>
      average(
        list
          .map((analysis) => Number((analysis.score || {})[dimension.key]))
          .filter((value) => Number.isFinite(value) && value > 0),
      );
    const before = meanOf(earlier);
    const after = meanOf(recent);
    if (before > 0 && after > 0) {
      deltas[dimension.key] = Math.round((after - before) * 10) / 10;
    }
  }
  return deltas;
}

function dayKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(
    value.getDate(),
  ).padStart(2, "0")}`;
}

export function activityByDay(drills = [], analyses = [], aimRuns = []) {
  const map = new Map();
  const bump = (iso, weight = 1) => {
    if (!iso) return;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return;
    const key = dayKey(date);
    map.set(key, (map.get(key) || 0) + weight);
  };
  for (const entry of drills || []) bump(entry.createdAt, 1);
  for (const analysis of analyses || []) bump(analysis.createdAt, 2);
  for (const run of aimRuns || []) bump(run.createdAt, 1);
  return map;
}

export function computeStreak(drills = [], analyses = [], aimRuns = []) {
  const active = activityByDay(drills, analyses, aimRuns);
  if (!active.size) return 0;
  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);
  if (!active.has(dayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!active.has(dayKey(cursor))) return 0;
  }
  let streak = 0;
  while (active.has(dayKey(cursor)) && streak < 400) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function heatmapCells(drills = [], analyses = [], days = 98, aimRuns = []) {
  const active = activityByDay(drills, analyses, aimRuns);
  const cells = [];
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(date.getDate() - offset);
    const key = dayKey(date);
    const count = active.get(key) || 0;
    cells.push({
      key,
      date,
      count,
      level: count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : 3,
    });
  }
  return cells;
}

export function weakestDimensions(score, limit = 2) {
  return DIMENSIONS.map((dimension) => ({
    ...dimension,
    value: Number(score?.[dimension.key]) || 0,
  }))
    .filter((dimension) => dimension.value > 0)
    .sort((a, b) => a.value - b.value)
    .slice(0, limit);
}

const DIMENSION_DRILL_HINTS = {
  aim: ["Aim"],
  positioning: ["Game sense"],
  movement: ["Movement"],
  decisions: ["Game sense"],
  consistency: ["Aim", "Mechanics"],
};

export function focusSuggestions(game, score, limit = 3) {
  const weak = weakestDimensions(score, limit);
  const pool = drillsFor(game);
  const suggestions = [];
  for (const dimension of weak) {
    const categories = DIMENSION_DRILL_HINTS[dimension.key] || ["Aim"];
    const drill = pool.find(
      (candidate) => categories.includes(candidate.category) && !suggestions.some((item) => item.id === candidate.id),
    );
    if (drill) {
      suggestions.push({
        ...drill,
        reason: `${dimension.label} is one of your weakest areas at ${fmtScore(dimension.value)}/10 — a focused block pays off.`,
      });
    }
  }
  while (suggestions.length < limit) {
    const fallback = pool.find((drill) => !suggestions.some((item) => item.id === drill.id));
    if (!fallback) break;
    suggestions.push({ ...fallback, reason: "Keeps the fundamentals sharp on a light day." });
  }
  return suggestions;
}

export function analysedMinutes(analyses = []) {
  const seconds = analyses.reduce((sum, analysis) => sum + (Number(analysis.duration) || 0), 0);
  return Math.round(seconds / 60);
}
