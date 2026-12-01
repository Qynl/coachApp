import { api } from "../core/api.js";
import { copyText, h, icon } from "../core/dom.js";
import { promptDialog } from "../core/modal.js";
import { navigate } from "../core/nav.js";
import { emit, on, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { askCoach } from "../features/handoff.js";
import {
  buildScaffoldPlan,
  gameOf,
  kitList,
  matchupList,
  weaponList,
} from "../features/knowledge.js";
import { card, emptyState, pageHead, sectionTitle, tag } from "../ui/kit.js";

export const meta = {
  id: "lab",
  title: "Meta Lab",
  sub: "Loadouts, matchups, plans and your own patch notes",
  icon: "lab",
  key: "5",
};

const SAVED_KEY = "fa.builds";

function readBuilds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function writeBuilds(builds) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(builds.slice(0, 40)));
  } catch (error) {
    /* storage may be full */
  }
}

function rivalFields(values) {
  return [
    {
      key: "primary",
      label: "Primary",
      type: "select",
      options: weaponList("rivals").map((weapon) => weapon.name),
    },
    {
      key: "secondary",
      label: "Secondary",
      type: "select",
      options: ["None — commit to primary", ...weaponList("rivals").map((weapon) => weapon.name)],
    },
    {
      key: "utility",
      label: "Utility",
      type: "select",
      options: ["Frag", "Smoke", "Flash", "Frag + smoke", "Frag + flash", "Smoke + flash", "Mixed utility"],
    },
    {
      key: "playstyle",
      label: "Playstyle",
      type: "select",
      options: ["Aggressive entry", "Angle anchor", "Support / trade", "Tempo / rotate", "Sniper / lane control"],
    },
    {
      key: "map",
      label: "Map type",
      type: "select",
      options: gameOf("rivals").maps.map((map) => map.name).concat("Mixed / all maps"),
    },
    { key: "rank", label: "Rank", type: "text", placeholder: "e.g. Gold II", value: "" },
    {
      key: "goal",
      label: "What is losing you rounds?",
      type: "textarea",
      placeholder: "e.g. I keep dying first when I entry, and I never use utility.",
      value: "",
    },
  ];
}

function minecraftFields(values) {
  const kits = kitList("minecraft");
  return [
    {
      key: "version",
      label: "Version",
      type: "select",
      options: gameOf("minecraft").versions.map((version) => version.name),
    },
    {
      key: "kit",
      label: "Kit",
      type: "select",
      options: kits.map((kit) => kit.name),
    },
    { key: "weapon", label: "Weapon + enchants", type: "text", value: "Netherite sword · Sharpness V" },
    { key: "armor", label: "Armour + enchants", type: "text", value: "Full Protection IV" },
    {
      key: "consumables",
      label: "Consumables",
      type: "text",
      value: "Golden apples · Speed II · Totem of undying",
    },
    {
      key: "goal",
      label: "Win condition / problem",
      type: "textarea",
      placeholder: "e.g. I lose shield fights and panic when my cooldown is down.",
      value: "",
    },
  ];
}

function defaultBuild(gameId) {
  if (gameId === "minecraft") {
    const kits = kitList("minecraft");
    return {
      version: gameOf("minecraft").versions[1]?.name || gameOf("minecraft").versions[0]?.name || "",
      kit: kits[0]?.name || "Sword duel",
      weapon: "Netherite sword · Sharpness V",
      armor: "Full Protection IV",
      consumables: "Golden apples · Speed II · Totem of undying",
      goal: "",
    };
  }
  const weapons = weaponList("rivals");
  return {
    primary: weapons[0]?.name || "Assault rifle",
    secondary: weapons[1]?.name || "SMG",
    utility: "Frag + smoke",
    playstyle: "Tempo / rotate",
    map: gameOf("rivals").maps[0]?.name || "Tight corridors",
    rank: "",
    goal: "",
  };
}

function buildPromptFor(gameId, values) {
  const game = gameOf(gameId);
  const lines = [];
  if (gameId === "minecraft") {
    lines.push(
      `Review this Minecraft kit and fight plan as a competitive coach.`,
      `Version: ${values.version || "unspecified"}`,
      `Kit: ${values.kit || "unspecified"}`,
      `Weapon + enchants: ${values.weapon || "unspecified"}`,
      `Armour + enchants: ${values.armor || "unspecified"}`,
      `Consumables: ${values.consumables || "unspecified"}`,
      `Problem: ${values.goal || "no specific problem given"}`,
    );
  } else {
    lines.push(
      `Review this Roblox Rivals loadout as a competitive coach.`,
      `Primary: ${values.primary || "unspecified"}`,
      `Secondary: ${values.secondary || "unspecified"}`,
      `Utility: ${values.utility || "unspecified"}`,
      `Playstyle: ${values.playstyle || "unspecified"}`,
      `Map type: ${values.map || "unspecified"}`,
      `Rank: ${values.rank || "unspecified"}`,
      `Problem: ${values.goal || "no specific problem given"}`,
    );
  }
  lines.push(
    `Give me: 1) what is strong about this build, 2) the single biggest liability, 3) one swap that raises the ceiling without changing my role, 4) the range and tempo I should play at, 5) the first drill to prove the build works.`,
    `Keep it concrete for ${game.name}.`,
  );
  return lines.join("\n");
}

export async function mount(root) {
  const cleanups = [];
  let activeTab = "loadout";
  let values = {
    rivals: defaultBuild("rivals"),
    minecraft: defaultBuild("minecraft"),
  };
  let saved = readBuilds();
  let planOptions = { days: 7, minutes: 30, focus: ["Aim", "Game sense"] };
  let planResult = null;
  let planGoal = "Rank up in my next 10 games";

  const tabs = [
    { id: "loadout", label: "Loadout forge", icon: "sword" },
    { id: "matchups", label: "Matchups", icon: "shield" },
    { id: "plan", label: "Training plan", icon: "clock" },
    { id: "meta", label: "Meta notes", icon: "edit" },
  ];

  const tabBar = h("div", { class: "tabs", role: "tablist" });
  const content = h("div", { class: "stack" });
  const page = h("div");
  root.append(page);

  page.append(
    pageHead({
      title: meta.title,
      sub: "The coach reads everything here. Keep your patch notes current and every answer gets sharper.",
      iconName: "lab",
      actions: [
        h(
          "button",
          { class: "btn", type: "button", onclick: () => navigate("drills") },
          icon("target", 14),
          "Open drills",
        ),
      ],
    }),
    tabBar,
    h("div", { style: "margin-top:var(--gap)" }, content),
  );

  function renderTabs() {
    tabBar.textContent = "";
    for (const tab of tabs) {
      tabBar.append(
        h(
          "button",
          {
            class: `tab ${activeTab === tab.id ? "is-active" : ""}`.trim(),
            type: "button",
            role: "tab",
            "aria-selected": activeTab === tab.id ? "true" : "false",
            onclick: () => {
              activeTab = tab.id;
              renderTabs();
              renderContent();
            },
          },
          tab.label,
        ),
      );
    }
  }

  function renderContent() {
    content.textContent = "";
    if (activeTab === "loadout") content.append(renderLoadout());
    else if (activeTab === "matchups") content.append(renderMatchups());
    else if (activeTab === "plan") content.append(renderPlan());
    else content.append(renderMeta());
  }

  // ------------------------------------------------------------- loadout
  function renderLoadout() {
    const gameId = state.game;
    const game = gameOf(gameId);
    const fields = gameId === "minecraft" ? minecraftFields(values.minecraft) : rivalFields(values.rivals);
    if (!values[gameId]) values[gameId] = defaultBuild(gameId);

    const form = h("div", { class: "loadout-grid" });
    for (const field of fields) {
      let control;
      if (field.type === "select") {
        control = h(
          "select",
          {
            class: "select",
            onchange: (event) => {
              values[gameId][field.key] = event.target.value;
              updatePreview();
            },
          },
          ...field.options.map((option) =>
            h("option", { value: option, selected: values[gameId][field.key] === option }, option),
          ),
        );
      } else if (field.type === "textarea") {
        control = h("textarea", {
          class: "textarea",
          rows: "3",
          placeholder: field.placeholder || "",
          value: values[gameId][field.key] || "",
          oninput: (event) => {
            values[gameId][field.key] = event.target.value;
            updatePreview();
          },
        });
      } else {
        control = h("input", {
          class: "input",
          type: "text",
          placeholder: field.placeholder || "",
          value: values[gameId][field.key] || "",
          oninput: (event) => {
            values[gameId][field.key] = event.target.value;
            updatePreview();
          },
        });
      }
      form.append(
        h(
          "div",
          { class: "slot", style: field.type === "textarea" ? "grid-column:1/-1" : "" },
          h("label", { class: "label" }, field.label),
          control,
        ),
      );
    }

    const preview = h("div", { class: "build-preview" });
    function updatePreview() {
      preview.textContent = buildPromptFor(gameId, values[gameId])
        .split("\n")
        .slice(0, 8)
        .join("\n");
    }
    updatePreview();

    const reference = h(
      "div",
      { class: "stack", style: "gap:6px" },
      ...(gameId === "rivals"
        ? weaponList("rivals").slice(0, 5).map((weapon) =>
            h(
              "div",
              { class: "kv" },
              h("span", null, weapon.name),
              h("b", null, weapon.range),
            ),
          )
        : kitList("minecraft").slice(0, 5).map((kit) =>
            h(
              "div",
              { class: "kv" },
              h("span", null, kit.name),
              h("b", null, kit.win.split(".")[0]),
            ),
          )),
    );

    const forgeCard = card({
      title: `${game.name} build`,
      sub: "Draft it here, then pressure-test it with the coach",
      iconName: "sword",
      body: form,
      foot: [
        h(
          "button",
          {
            class: "btn primary",
            type: "button",
            onclick: () => {
              const prompt = buildPromptFor(gameId, values[gameId]);
              if (!prompt) return;
              askCoach(prompt, { send: true });
            },
          },
          icon("sparkles", 14),
          "Coach review",
        ),
        h(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: async () => {
              const ok = await copyText(buildPromptFor(gameId, values[gameId]));
              toast(ok ? "Build prompt copied." : "Clipboard unavailable.", { kind: ok ? "good" : "warn" });
            },
          },
          icon("copy", 13),
          "Copy prompt",
        ),
        h(
          "button",
          {
            class: "btn quiet",
            type: "button",
            onclick: async () => {
              const name = await promptDialog({
                title: "Save this build",
                label: "Build name",
                value: `${game.short} · ${values[gameId].playstyle || values[gameId].kit || "build"}`,
                confirmLabel: "Save build",
              });
              if (!name) return;
              saved.unshift({
                id: `b_${Date.now().toString(36)}`,
                game: gameId,
                name,
                values: { ...values[gameId] },
                createdAt: new Date().toISOString(),
              });
              writeBuilds(saved);
              toast("Build saved to this browser.", { kind: "good" });
              renderContent();
            },
          },
          icon("save", 13),
          "Save build",
        ),
        h(
          "button",
          {
            class: "btn ghost",
            type: "button",
            style: "margin-left:auto",
            onclick: () => {
              values[gameId] = defaultBuild(gameId);
              renderContent();
            },
          },
          "Reset",
        ),
      ],
    });

    const savedList = saved.filter((build) => build.game === gameId);
    const savedCard = card({
      title: "Saved builds",
      sub: "Kept in this browser",
      iconName: "save",
      body: savedList.length
        ? h(
            "div",
            { class: "stack", style: "gap:6px" },
            ...savedList.map((build) =>
              h(
                "div",
                { class: "saved-item" },
                h(
                  "div",
                  { class: "si-main" },
                  h("div", { class: "si-title" }, build.name),
                  h(
                    "div",
                    { class: "si-meta" },
                    `${build.values.primary || build.values.kit || "build"} · ${new Date(build.createdAt).toLocaleDateString()}`,
                  ),
                ),
                h(
                  "button",
                  {
                    class: "btn sm ghost",
                    type: "button",
                    onclick: () => {
                      values[gameId] = { ...build.values };
                      renderContent();
                      toast("Build loaded into the forge.", { kind: "good" });
                    },
                  },
                  "Load",
                ),
                h(
                  "button",
                  {
                    class: "btn-icon",
                    type: "button",
                    title: "Delete build",
                    onclick: () => {
                      saved = saved.filter((entry) => entry.id !== build.id);
                      writeBuilds(saved);
                      renderContent();
                    },
                  },
                  icon("trash", 14),
                ),
              ),
            ),
          )
        : emptyState({
            iconName: "save",
            title: "Nothing saved",
            text: "Save a build to compare versions later without re-typing it.",
            compact: true,
          }),
    });

    return h(
      "div",
      { class: "split-main" },
      forgeCard,
      h(
        "div",
        { class: "stack" },
        card({
          title: "Prompt preview",
          sub: "Exactly what the coach receives",
          iconName: "message",
          body: preview,
        }),
        card({
          title: "Reference",
          sub: gameId === "rivals" ? "Archetype ranges" : "Kit win conditions",
          iconName: "shield",
          body: reference,
        }),
        savedCard,
      ),
    );
  }

  // ------------------------------------------------------------ matchups
  function renderMatchups() {
    const rows = matchupList(state.game);
    const list = h("div");
    rows.forEach((row) => {
      const detail = h("div", { class: "matrix-detail hidden" });
      detail.append(
        h(
          "div",
          { class: "md-row" },
          h("b", null, "What they want"),
          h("div", null, row.plan.split(".").slice(0, 1).join(".")),
        ),
        h(
          "div",
          { class: "md-row" },
          h("b", null, "Your answer"),
          h("div", null, row.plan),
        ),
        h(
          "div",
          { class: "md-row" },
          h("b", null, "Punish window"),
          h("div", null, row.window || "Not specified"),
        ),
        h(
          "div",
          { class: "row" },
          h(
            "button",
            {
              class: "btn sm",
              type: "button",
              onclick: () =>
                askCoach(
                  `Break down this matchup in depth for ${gameOf(state.game).name}.\n\nThreat: ${row.threat}\nSuggested answer: ${row.beatWith}\nPlan on file: ${row.plan}\nPunish window: ${row.window}\n\nGive me a round-by-round plan, three specific counters and a drill.`,
                  { send: true },
                ),
            },
            icon("coach", 12),
            "Ask the coach",
          ),
        ),
      );

      const toggle = h(
        "button",
        { class: "matrix-toggle", type: "button" },
        tag(row.beatWith, "accent"),
        h("div", { style: "min-width:0;flex:1" },
          h("div", { style: "font-size:12.5px;font-weight:600;color:var(--text)" }, row.threat),
          h("div", { class: "hint" }, row.plan.split(".")[0] + "."),
        ),
        h("span", { class: "mono", style: "color:var(--text-3)" }, row.window || "—"),
        icon("chevronDown", 14),
      );
      toggle.addEventListener("click", () => {
        detail.classList.toggle("hidden");
      });
      list.append(h("div", { style: "border-bottom:1px solid var(--line)" }, toggle, detail));
    });

    return h(
      "div",
      { class: "stack" },
      card({
        title: "Matchup matrix",
        sub: `${gameOf(state.game).name} · tap a row for the plan`,
        iconName: "shield",
        actions: [
          h(
            "button",
            {
              class: "btn sm ghost",
              type: "button",
              onclick: () =>
                askCoach(
                  `Build me a matchup cheat sheet for ${gameOf(state.game).name} against the five playstyles I am most likely to face. For each: what they want, my counter, and the window to punish.`,
                  { send: true },
                ),
            },
            icon("sparkles", 12),
            "Generate a cheat sheet",
          ),
        ],
        body: list,
      }),
      card({
        title: "Counter-building rule",
        sub: "Before you blame aim",
        iconName: "brain",
        body: h(
          "div",
          { class: "hint", style: "line-height:1.7" },
          "If you die to the same playstyle three times in a session, the problem is your answer, not your aim. Change one variable: the distance you take the fight at, the angle you hold, or the utility you spend before it. Then check the result across five fights before changing something else.",
        ),
      }),
    );
  }

  // ---------------------------------------------------------------- plan
  function renderPlan() {
    const focusOptions = ["Aim", "Movement", "Mechanics", "Game sense"];
    const goalInput = h("input", {
      class: "input",
      type: "text",
      value: planGoal,
      oninput: (event) => {
        planGoal = event.target.value;
      },
    });
    const daysRange = h("input", {
      class: "range",
      type: "range",
      min: "3",
      max: "14",
      value: String(planOptions.days),
      oninput: (event) => {
        planOptions.days = Number(event.target.value);
        daysValue.textContent = `${planOptions.days} days`;
        paintFill(event.target);
        planResult = null;
        planOutput.textContent = "";
      },
    });
    const daysValue = h("span", { class: "mono" }, `${planOptions.days} days`);
    const minutesRange = h("input", {
      class: "range",
      type: "range",
      min: "15",
      max: "90",
      step: "5",
      value: String(planOptions.minutes),
      oninput: (event) => {
        planOptions.minutes = Number(event.target.value);
        minutesValue.textContent = `${planOptions.minutes} min / day`;
        paintFill(event.target);
        planResult = null;
        planOutput.textContent = "";
      },
    });
    const minutesValue = h("span", { class: "mono" }, `${planOptions.minutes} min / day`);
    paintFill(daysRange);
    paintFill(minutesRange);

    const focusChips = h("div", { class: "chips" });
    focusOptions.forEach((focus) => {
      focusChips.append(
        h(
          "button",
          {
            class: `chip ${planOptions.focus.includes(focus) ? "is-on" : ""}`.trim(),
            type: "button",
            onclick: (event) => {
              if (planOptions.focus.includes(focus)) {
                planOptions.focus = planOptions.focus.filter((item) => item !== focus);
              } else {
                planOptions.focus = [...planOptions.focus, focus];
              }
              event.currentTarget.classList.toggle("is-on");
            },
          },
          focus,
        ),
      );
    });

    const planOutput = h("div", { class: "plan-weeks" });

    function generate() {
      planResult = buildScaffoldPlan(state.game, {
        days: planOptions.days,
        minutes: planOptions.minutes,
        focus: planOptions.focus,
      });
      planOutput.textContent = "";
      planResult.plan.forEach((day) => {
        planOutput.append(
          h(
            "div",
            { class: "plan-day" },
            h("span", { class: "pd-day" }, `Day ${day.day}`),
            h(
              "div",
              null,
              h("div", { class: "pd-focus" }, day.focus),
              day.detail ? h("div", { class: "hint" }, day.detail) : null,
            ),
            h("span", { class: "pd-min" }, `${day.minutes}m`),
          ),
        );
      });
    }

    const builder = card({
      title: "Plan forge",
      sub: "A local scaffold now, a full coaching plan in one click",
      iconName: "clock",
      body: h(
        "div",
        { class: "stack", style: "gap:12px" },
        h("div", { class: "field" }, h("label", null, "Goal"), goalInput),
        h(
          "div",
          { class: "form-grid" },
          h("div", { class: "field" }, h("div", { class: "row", style: "justify-content:space-between" }, h("label", null, "Length"), daysValue), daysRange),
          h("div", { class: "field" }, h("div", { class: "row", style: "justify-content:space-between" }, h("label", null, "Daily time"), minutesValue), minutesRange),
        ),
        h("div", { class: "field" }, h("label", null, "Focus areas"), focusChips),
        h(
          "div",
          { class: "row", style: "gap:6px;flex-wrap:wrap" },
          h(
            "button",
            { class: "btn", type: "button", onclick: generate },
            icon("wand", 14),
            "Generate scaffold",
          ),
          h(
            "button",
            {
              class: "btn primary",
              type: "button",
              onclick: () =>
                askCoach(
                  `Build me a ${planOptions.days}-day training plan for ${gameOf(state.game).name}, ${planOptions.minutes} minutes a day. Goal: ${planGoal}. Focus areas: ${planOptions.focus.join(", ") || "fundamentals"}. Include a warm-up, one focused drill, a review block and a measurable pass standard for each day. End with how I should test whether the plan is working.`,
                  { send: true },
                ),
            },
            icon("sparkles", 14),
            "Full coaching plan",
          ),
        ),
      ),
    });

    return h(
      "div",
      { class: "split-main" },
      builder,
      h(
        "div",
        { class: "stack" },
        card({
          title: "Your scaffold",
          sub: planResult ? `${planResult.totalMinutes} minutes total` : "Nothing generated yet",
          iconName: "list",
          actions: [
            h(
              "button",
              { class: "btn sm ghost", type: "button", onclick: () => navigate("drills") },
              icon("target", 12),
              "Drills",
            ),
          ],
          body: planResult
            ? planOutput
            : emptyState({
                iconName: "wand",
                title: "Generate a plan",
                text: "Pick a length and focus, then build a local scaffold. The coach can turn it into a detailed plan with pass standards.",
                action: h("button", { class: "btn sm primary", type: "button", onclick: generate }, "Generate scaffold"),
                compact: true,
              }),
        }),
      ),
    );
  }

  // ---------------------------------------------------------------- meta
  function renderMeta() {
    const gameId = state.game;
    const game = gameOf(gameId);
    const textarea = h("textarea", {
      class: "textarea",
      rows: "12",
      placeholder: `Patch facts, rank, sensitivity, server rules, map callouts…`,
      value: state.metaNotes[gameId] || "",
      oninput: (event) => {
        countLabel.textContent = `${event.target.value.length} / 12000`;
      },
    });
    const countLabel = h("span", { class: "hint" }, `${(state.metaNotes[gameId] || "").length} / 12000`);
    const saveButton = h(
      "button",
      { class: "btn primary", type: "button" },
      icon("save", 14),
      "Save notes",
    );
    saveButton.addEventListener("click", async () => {
      saveButton.disabled = true;
      try {
        const payload = await api.saveKnowledge(gameId, textarea.value);
        state.metaNotes = {
          rivals: payload.notes?.rivals?.notes || "",
          minecraft: payload.notes?.minecraft?.notes || "",
        };
        emit("meta", state.metaNotes);
        toast("Meta notes saved. Every new answer uses them.", { kind: "good" });
      } catch (error) {
        toast(error.message, { kind: "bad" });
      } finally {
        saveButton.disabled = false;
      }
    });

    return h(
      "div",
      { class: "settings-grid" },
      card({
        title: `${game.name} meta notes`,
        sub: "Injected into every coaching and vision prompt for this game",
        iconName: "edit",
        body: h(
          "div",
          { class: "stack" },
          textarea,
          h(
            "div",
            { class: "row", style: "justify-content:space-between" },
            countLabel,
            h(
              "div",
              { class: "row", style: "gap:6px" },
              h(
                "button",
                {
                  class: "btn sm quiet",
                  type: "button",
                  onclick: () => {
                    textarea.value = game.metaNotesDefault || "";
                    countLabel.textContent = `${textarea.value.length} / 12000`;
                  },
                },
                "Insert template",
              ),
              saveButton,
            ),
          ),
          h(
            "div",
            { class: "hint" },
            "Be specific and honest: your rank, input device, mouse sensitivity, the maps you actually play, and any weapon or cooldown numbers that differ on your server. When your notes conflict with the built-in guide, the notes win.",
          ),
        ),
      }),
      card({
        title: "What the coach already knows",
        sub: "Built-in, patch-agnostic fundamentals",
        iconName: "shield",
        body: h(
          "div",
          { class: "stack", style: "gap:7px" },
          ...game.principles.map((principle) =>
            h(
              "div",
              { class: "kv" },
              h("span", { style: "color:var(--text)" }, principle.title),
              h("b", { style: "max-width:46%;text-align:right;font-weight:400" }, principle.detail.slice(0, 90) + "…"),
            ),
          ),
        ),
      }),
    );
  }

  renderTabs();
  renderContent();

  const off = on("game", () => {
    renderContent();
  });
  cleanups.push(off);

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

function paintFill(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const value = Number(input.value);
  input.style.setProperty("--fill", `${((value - min) / (max - min)) * 100}%`);
}
