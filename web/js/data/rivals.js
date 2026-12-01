/**
 * Roblox Rivals knowledge.
 *
 * Coaching is built on durable archetypes — pre-fight discipline, angle
 * changes, utility timing, trade discipline — not patch-specific weapon
 * numbers, which shift between updates. Weapon entries describe the role and
 * the tactical trade-off, not a stat that will be stale next patch.
 */

export const RIVALS = {
  name: "Roblox Rivals",
  short: "RIV",
  tagline: "a fast team FPS — win the pre-fight, then the aim duel",
  brief:
    "Rivals is a fast-paced team shooter where rounds are decided in the first two seconds: who took which angle, who spent utility, and who held the first shot. Mechanically the aim duel is the floor — the game is won by information and tempo, not raw tracking. Coach here treats every round as a sequence of pre-fight decisions followed by mechanical execution.",
  principles: [
    {
      title: "Pre-fight discipline",
      detail:
        "Before any shot, decide the angle, the cover, the escape and the utility. The player who has already decided wins the fight; the player who improvises mid-engage loses it.",
    },
    {
      title: "Angle economy",
      detail:
        "Hold only the angles you can cover. An angle you watch is an angle you do not leak; committing to more angles than you can defend is how flanks happen.",
    },
    {
      title: "Tempo control",
      detail:
        "Dictate the pace. Take space deliberately, force the enemy to react to you, and punish the over-extension. Hesitation and blind aggression both hand the tempo to the other team.",
    },
    {
      title: "Trade discipline",
      detail:
        "Take the trade, then reset cover. Winning the first elimination and chasing the second is the most common way to lose a won fight.",
    },
    {
      title: "Utility timing",
      detail:
        "Spend utility when it converts a position into pressure, not when it is banked. A charge held for ninety seconds is a charge that did not flip a round.",
    },
    {
      title: "Crosshair placement",
      detail:
        "Park the crosshair at neck height on the edge of every corner before you swing. Pre-aim removes the first frame of reaction from the fight and makes the duel one-sided.",
    },
  ],
  weapons: [
    {
      name: "Rifle",
      range: "mid to long",
      role: "primary dueling weapon and site control",
      strength: "consistent, all-range, strong at medium distance",
      weakness: "loses the instant fight at very close range to a shotgun",
      counter: "pre-fire the corner at the close range, or trade the first shot and reset",
    },
    {
      name: "Shotgun",
      range: "close",
      role: "room and hallway control, entry punishment",
      strength: "devastating inside a few body widths, one-shot punishes holds",
      weakness: "useless past mid-range and useless through cover",
      counter: "do not peek a shotgun camper head-on; use utility, trade, or long-range pressure",
    },
    {
      name: "SMG",
      range: "close to mid",
      role: "fast push and rotation pressure",
      strength: "high fire rate wins tight, close angles and peek-fights",
      weakness: "falls off at range and loses to a rifle on a held angle",
      counter: "hold the long angle, pre-aim, and punish the push with the first shot",
    },
    {
      name: "Sniper",
      range: "long",
      role: "long-lane control and entry denial",
      strength: "one-shot at range, denies entries and holds wide lanes",
      weakness: "vulnerable to close-range flanks and rotation",
      counter: "pressure the long lane with a teammate, then take the close angle while it reloads",
    },
    {
      name: "Sidearm / pistol",
      range: "short to mid",
      role: "backup weapon and utility after a reset",
      strength: "always available after a reload, good for trades and close finishes",
      weakness: "outclassed by a primary at range",
      counter: "use it to trade or finish, never to hold a primary lane alone",
    },
    {
      name: "Utility (grenades / smoke)",
      range: "positional",
      role: "deny angles, force movement, take space",
      strength: "converts a position into pressure and resets a lost angle",
      weakness: "useless if banked or thrown with no follow-up plan",
      counter: "track the charges; punish a team that never spends utility by holding the angle",
    },
    {
      name: "Melee",
      range: "very close",
      role: "finish and surprise in tight spaces",
      strength: "instant finish on a nearly-dead opponent or a blind corner",
      weakness: "commitment with no range and no follow-up if missed",
      counter: "do not trade melee into a primary; use it only where a finish is guaranteed",
    },
  ],
  maps: [
    {
      name: "Open sites",
      detail:
        "Long sightlines reward a sniper or rifle hold and punish blind entries. Take space deliberately, use utility to deny the line, and rotate on the flank.",
    },
    {
      name: "Close quarters",
      detail:
        "Rooms and chokes reward shotguns and SMGs. Pre-aim every corner, trade the first shot, and reset cover instead of re-peeking the same angle.",
    },
    {
      name: "Mixed layouts",
      detail:
        "Both open lanes and tight rooms. The winning team holds the open angle with utility while the close player pressures the choke. Split the focus; do not stack both.",
    },
  ],
  matchups: [
    {
      threat: "Shotgun camper",
      beatWith: "Utility then trade",
      plan:
        "The camper wins by holding a close corner. Do not re-peek the same angle. Use utility to deny the corner, trade the entry, or pressure the long lane to force a rotation.",
      window: "the moment the entry is committed",
    },
    {
      threat: "Sniper hold",
      beatWith: "Deny the line, take close",
      plan:
        "The sniper denies the long lane. Do not walk the line. Use smoke or a body to deny the shot, then take the close angle while the sniper is committed to the long lane.",
      window: "the sniper's reload and rotation",
    },
    {
      threat: "Aggressive push",
      beatWith: "Pre-aim and trade",
      plan:
        "The pusher takes space fast. Hold the angle, pre-aim, and punish the over-extension with a trade. Do not chase — reset cover and let the push run into your angle.",
      window: "the over-extension itself",
    },
  ],
  metaNotesDefault:
    "RANK: \nMAPS PLAYED: \nINPUT: mouse + keyboard (DPI: , in-game sens: )\nCURRENT STRENGTH: \nRECURRING WEAKNESS: \nNOTES: any weapon, utility or cooldown numbers that differ on my server, plus map callouts I rely on.",
};
