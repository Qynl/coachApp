/**
 * Minecraft knowledge (Java Edition).
 *
 * Core mechanics use verified Java values and are presented as coaching
 * heuristics — confirm version-specific numbers in your own install. The
 * coaching focus is the mechanical layer (bridging, combos, spacing, tool
 * timing) and the strategic layer (kits, win-conditions, economy).
 */

export const MINECRAFT = {
  name: "Minecraft",
  short: "MC",
  tagline: "a timing-and-spacing fight — win the micro, then the macro",
  brief:
    "Minecraft PvP is decided by the mechanical layer first: bridging, combos, spacing and tool timing. The strategic layer — kits, win-conditions and economy — only matters once those inputs are honest and repeatable. Coach here treats every duel as a sequence of micro-decisions (when to swing, when to shield, when to reposition) that compound into the win.",
  principles: [
    {
      title: "Win the micro first",
      detail:
        "Bridging, spacing and combo timing are the floor. A perfect plan fails if the first hit is missed or the bridge breaks. Drill the physical inputs before relying on strategy.",
    },
    {
      title: "First hit wins the duel",
      detail:
        "The player who lands the first hit almost always takes the fight. Set up the engagement so the first strike is guaranteed, then extend the combo before the opponent can respond.",
    },
    {
      title: "Combo discipline",
      detail:
        "Build and extend the combo, then re-space before the opponent's counter. A broken combo is a free hit — protect it with spacing, not by chasing.",
    },
    {
      title: "Shield as economy",
      detail:
        "The shield is a resource, not a wall. Use it to deny a swing or recover, then punish the shield drop. Banking it forever drains your tool and your patience.",
    },
    {
      title: "Tool timing",
      detail:
        "Every tool has a cooldown and a role. Swap to the win-condition item before the fight starts, save the charge for the peak of the swing, and never commit mid-cooldown.",
    },
    {
      title: "Kit win-condition",
      detail:
        "A kit is only a win-condition if the right item is in hand when contact starts. Build the kit, identify the finisher, and select it before the engagement.",
    },
  ],
  versions: [
    {
      name: "1.9+",
      detail:
        "Introduced attack cooldowns, the shield, and combo bonuses. Timing and spacing became the core of PvP; raw spam no longer wins duels.",
    },
    {
      name: "1.16+ (Netherite)",
      detail:
        "Netherite tools and weapons with higher durability and knockback. Mace and the wind-charge heavy attack reward range and saved charges.",
    },
    {
      name: "1.21+",
      detail:
        "Modern PvP with trimmed armor, the mace's wind charges, and tighter combat feel. Combo spacing and tool timing remain the deciding factors.",
    },
  ],
  numbers: [
    { label: "Sword attack speed", value: "1.6 (≈0.6s cooldown)" },
    { label: "Mace attack speed", value: "0.6 (slow, high damage)" },
    { label: "Combo bonus", value: "+1 per hit, up to +4 on the 4th" },
    { label: "Combo window", value: "≈0.75–1s before the bonus decays" },
    { label: "Shield damage reduction", value: "60% while blocking" },
    { label: "Melee reach", value: "3.0 blocks" },
    { label: "Sprint speed", value: "5.6 m/s (vs 4.3 walking)" },
    { label: "Jump height", value: "≈1.25 blocks" },
    { label: "Sprint-bridge pace", value: "≈1.3 blocks per tick" },
  ],
  kits: [
    {
      name: "Crystal PvP kit",
      gear: "End crystal, sword, axe, shield, boots",
      win:
        "Force the opponent into the crystal's area damage, or land a combo while they are committed to the crystal, then finish with the sword.",
      avoid:
        "Do not stand on the crystal you are trying to use — it damages you too. Keep the crystal between you and the opponent, not under your feet.",
    },
    {
      name: "Shield turtle kit",
      gear: "Shield, sword, axe, ranged weapon, armor",
      win:
        "Hold the shield to deny swings, bait the opponent into over-committing, then punish the shield drop with a quick combo.",
      avoid:
        "Never bank the shield forever — it drains your tool and hands the tempo to the opponent. Drop it on purpose when the punish is ready.",
    },
    {
      name: "Mace burst kit",
      gear: "Mace, sword, shield, boots, wind-charge charges",
      win:
        "Hold max mace range, save the wind-charge heavy attack for the peak of the swing, and re-space before the opponent closes in.",
      avoid:
        "Do not swing the mace at close range with no charge — the long cooldown leaves you open. Save the charge; do not waste it.",
    },
    {
      name: "Bridge and combo kit",
      gear: "Sword, axe, shield, pearl, armor",
      win:
        "Bridge fast and straight, land the first hit on arrival, and extend the combo before the opponent can react or reset their bridge.",
      avoid:
        "Do not look down while bridging and do not swing mid-bridge — keep the camera forward and land the hit cleanly on arrival.",
    },
  ],
  matchups: [
    {
      threat: "Shield turtle",
      beatWith: "Force the shield drop",
      plan:
        "The turtle denies swings with the shield. Pressure without over-committing, force the shield drop, then punish the recovery window with a quick combo.",
      window: "the shield-drop recovery",
    },
    {
      threat: "Mace burst",
      beatWith: "Close range or shield through",
      plan:
        "The mace player wants range and saved charges. Close the distance to deny the charge, or re-space and shield through the burst, then punish the cooldown.",
      window: "the mace cooldown after the burst",
    },
    {
      threat: "Aggressive bridger",
      beatWith: "Set up your first hit",
      plan:
        "The aggressive bridger takes the first hit by arriving first. Set up your own first strike from range, or punish their over-extension on the bridge.",
      window: "the over-extended bridge",
    },
  ],
  metaNotesDefault:
    "VERSION: \nKIT PLAYED: \nINPUT: mouse + keyboard (DPI: , in-game sens: )\nBRIDGE PACE: \nCURRENT STRENGTH: \nRECURRING WEAKNESS: \nNOTES: any cooldown or enchantment numbers that differ on my server, plus the kits I actually run.",
};
