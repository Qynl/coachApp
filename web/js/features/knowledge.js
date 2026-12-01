import { RIVALS } from "../data/rivals.js";
import { MINECRAFT } from "../data/minecraft.js";
import { DRILLS, drillById, drillsFor } from "../data/drills.js";

export const GAMES = { rivals: RIVALS, minecraft: MINECRAFT };

export function gameOf(id) {
  return GAMES[id] || RIVALS;
}

export function gamesList() {
  return [RIVALS, MINECRAFT];
}

export function drillFor(id) {
  return drillById(id);
}

export function gameDrills(id) {
  return drillsFor(id);
}

export function allDrills() {
  return DRILLS;
}

/** Compact, prompt-ready game knowledge. `compact` trims it for vision calls. */
export function gameBrief(gameId, metaNotes = "", compact = false) {
  const game = gameOf(gameId);
  const lines = [game.brief];

  lines.push("CORE PRINCIPLES:");
  for (const principle of game.principles.slice(0, compact ? 3 : 6)) {
    lines.push(`- ${principle.title}: ${principle.detail}`);
  }

  if (gameId === "rivals") {
    lines.push("WEAPON ARCHETYPES (coaching archetypes — exact stats vary by patch):");
    for (const weapon of game.weapons.slice(0, compact ? 4 : 7)) {
      lines.push(
        `- ${weapon.name} (${weapon.range}): ${weapon.role}. Strength: ${weapon.strength} Weakness: ${weapon.weakness} Counter: ${weapon.counter}`,
      );
    }
    lines.push("MAP CATEGORIES: " + game.maps.map((map) => `${map.name} — ${map.detail}`).join(" "));
  } else {
    lines.push("VERSIONS: " + game.versions.map((version) => `${version.name}: ${version.detail}`).join(" "));
    lines.push(
      "VANILLA NUMBERS (Java Edition): " +
        game.numbers.map((entry) => `${entry.label} — ${entry.value}`).join("; "),
    );
    if (!compact) {
      lines.push("KITS:");
      for (const kit of game.kits) {
        lines.push(`- ${kit.name}: ${kit.gear} Win condition: ${kit.win} Avoid: ${kit.avoid}`);
      }
    }
  }

  if (metaNotes && metaNotes.trim()) {
    lines.push("PLAYER META NOTES (authoritative — they override the above when they conflict):");
    lines.push(metaNotes.trim().slice(0, 2400));
  }

  return lines.join("\n");
}

export function matchupList(gameId) {
  return gameOf(gameId).matchups || [];
}

export function weaponList(gameId) {
  return gameOf(gameId).weapons || [];
}

export function kitList(gameId) {
  return gameId === "minecraft" ? gameOf(gameId).kits : [];
}

export function factsList(gameId) {
  return gameId === "minecraft" ? gameOf(gameId).numbers : [];
}

export function buildScaffoldPlan(gameId, options = {}) {
  const { days = 7, minutes = 30, focus = [] } = options;
  const game = gameOf(gameId);
  const picks = gameDrills(gameId);
  const rotation = picks.length ? picks : allDrills();
  const focuses = focus.length ? focus : ["fundamentals"];
  const plan = [];
  const totalDays = Math.max(1, Math.min(14, Number(days) || 7));
  for (let index = 0; index < totalDays; index += 1) {
    const drill = rotation[index % rotation.length];
    const area = focuses[index % focuses.length];
    plan.push({
      day: index + 1,
      focus: `${area} — ${drill?.title || "review"}`,
      minutes: Math.max(10, Number(minutes) || 30),
      drillId: drill?.id || "",
      detail: drill?.why || "",
    });
  }
  return { plan, totalMinutes: plan.reduce((sum, day) => sum + day.minutes, 0), game: game.name };
}
