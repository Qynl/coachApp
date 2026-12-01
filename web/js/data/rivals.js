/**
 * Roblox Rivals (Nosniy Games, 2024) — real game knowledge.
 *
 * This is the actual game: a fast deathmatch FPS where you run a 4-weapon
 * loadout (primary · secondary · melee · utility), earn keys each round, and
 * buy your loadout before the next round in an economy/buy phase. Rounds are
 * first-to-5 eliminations. Coaching is built on the mechanics that actually
 * decide rounds — movement tech, the standing-still accuracy rule, utility
 * timing, trade discipline — not patch-specific stat numbers, which shift.
 * Weapon entries describe the real role and tactical trade-off.
 */

export const RIVALS = {
  name: "Roblox Rivals",
  short: "RIV",
  tagline: "a fast deathmatch FPS — win the movement, the buy, then the duel",
  brief:
    "Rivals is a fast-paced deathmatch shooter by Nosniy Games. You queue 1v1 up to 5v5, first to 5 rounds. Each round you earn keys, then spend them in the buy phase on a 4-weapon loadout — primary, secondary, melee and utility. The single most important mechanical rule: standing still gives pinpoint accuracy and moving heavily degrades it, so the fight is won by who holds still to shoot and who forces the other to move. Beyond aim, the game is decided by movement tech (slide-jump, rocket jumps), utility timing, trade discipline and the economy decision of when to full-buy and when to save.",
  principles: [
    {
      title: "Stand still to shoot",
      detail:
        "Accuracy is pinpoint when you are still and degrades sharply while moving. Every fight is a contest of who stops to shoot and who is forced to shoot on the move. Slide in, stop, fire, reset — never spray while strafing.",
    },
    {
      title: "Movement is a weapon",
      detail:
        "Slide-jump to close distance with a lower hitbox and canceled momentum, and rocket-jump off explosives for high ground and angle advantage. Movement tech creates the angle and the stop point that wins the duel before a shot is fired.",
    },
    {
      title: "Buy-phase discipline",
      detail:
        "Spend keys on a loadout that matches the map and your role every round. A saved round is a lost round if you under-buy; over-buying into a lost economy hands the next round to the enemy. Match the buy to the situation.",
    },
    {
      title: "Trade discipline",
      detail:
        "Take the trade, then reset cover. Winning the first elimination and chasing the second is the most common way to lose a won fight. Count the remaining enemies before you re-engage.",
    },
    {
      title: "Utility timing",
      detail:
        "Spend utility when it converts a position into pressure, not when it is banked. Flashbangs enable the push, smoke denies the angle, grenades flush campers, and the medkit heals mid-fight for a real HP advantage.",
    },
    {
      title: "Crosshair placement",
      detail:
        "Park the crosshair at head height on the edge of every corner before you swing. Pre-aim removes the first frame of reaction and turns the duel one-sided. Reload-cancel by swapping to your sidearm to keep pressure up.",
    },
  ],
  weapons: [
    {
      name: "Assault Rifle (primary)",
      range: "mid to long",
      role: "the reliable all-round primary and default site-control weapon",
      strength:
        "predictable vertical recoil, strong headshot damage, stable hip-fire, handles mid-to-long map fights cleanly",
      weakness: "loses the instant close-range fight to a shotgun or SMG push",
      counter:
        "pre-fire the close corner, or use utility/trade to deny the entry before the rifle can hold the angle",
    },
    {
      name: "Shotgun (primary)",
      range: "close",
      role: "room, hallway and close-angle control and entry punishment",
      strength:
        "devastating inside a few body widths, one-shot punishes a standing hold on a close corner",
      weakness: "falls off fast past mid-range and is useless through cover",
      counter:
        "do not peek a shotgun camper head-on; deny with utility, trade the entry, or pressure from long range to force a rotation",
    },
    {
      name: "SMG (primary)",
      range: "close to mid",
      role: "fast push, close-angle pressure and run-and-gun",
      strength: "high fire rate wins tight, close angles and peek-fights while moving between stops",
      weakness: "falls off at range and loses to a rifle on a held, still angle",
      counter: "hold the long angle, pre-aim, stop still, and punish the push with the first shot",
    },
    {
      name: "Sniper (primary)",
      range: "long",
      role: "long-lane control, entry denial and one-shot threat",
      strength: "one-shot at range, denies entries and holds wide sightlines from a still position",
      weakness: "vulnerable to close-range flanks and rotation, and useless while moving",
      counter:
        "pressure the long lane with a teammate, then take the close angle while the sniper is committed or reloading",
    },
    {
      name: "Sidearm / pistol (secondary)",
      range: "short to mid",
      role: "reliable backup, reload-cancel tool and close finisher",
      strength: "always available after a reload or primary swap, good for trades and finishing",
      weakness: "outclassed by a primary at range and in a sustained duel",
      counter:
        "use it to trade, finish, or cancel a reload — never to hold a primary lane alone",
    },
    {
      name: "Melee (katana / knife)",
      range: "very close",
      role: "finish, surprise and utility — the katana deflects bullets",
      strength:
        "katana deflects incoming shots back at the enemy and gives a permanent speed buff when drawn; knife backstabs for an instant takedown",
      weakness: "commitment with no range and no follow-up if the swing or deflect is missed",
      counter:
        "do not trade melee into a primary; time the katana deflect against single shots and use melee only where a finish or deflect is guaranteed",
    },
    {
      name: "Utility (grenade, flash, smoke, medkit)",
      range: "positional",
      role: "deny angles, enable pushes, force movement and heal mid-fight",
      strength:
        "flashbang blinds for the push, smoke denies the angle and extinguishes flame, grenades flush campers, medkit restores up to 70 HP between fights",
      weakness: "useless if banked or thrown with no follow-up plan",
      counter:
        "track the charges; punish a team that never spends utility by holding the angle and full-buying",
    },
  ],
  maps: [
    {
      name: "Open / long-sightline maps",
      detail:
        "Long lanes reward a sniper or rifle hold from a still position and punish blind entries. Take space deliberately, use smoke to deny the line, and rotate on the flank. Full-buy a long-range primary.",
    },
    {
      name: "Close-quarters / arena maps",
      detail:
        "Rooms, chokes and tight arenas reward shotguns, SMGs and melee. Pre-aim every corner, slide in and stop still to fire, and reset cover instead of re-peeking the same angle.",
    },
    {
      name: "Mixed / multi-lane layouts",
      detail:
        "Both open lanes and tight rooms. Split the focus — hold the open angle with utility while the close player pressures the choke. Do not stack both players on one lane.",
    },
  ],
  matchups: [
    {
      threat: "Shotgun camper",
      beatWith: "Utility then trade",
      plan:
        "The camper wins by holding a close corner still. Do not re-peek the same angle. Throw a grenade or flash to flush the corner, trade the entry, or pressure the long lane to force a rotation.",
      window: "the moment the entry is committed",
    },
    {
      threat: "Sniper hold",
      beatWith: "Deny the line, take close",
      plan:
        "The sniper denies the long lane from stillness. Do not walk the line. Use smoke or a body to deny the shot, then take the close angle while the sniper is committed, reloading or rotating.",
      window: "the sniper's reload and rotation",
    },
    {
      threat: "Aggressive slide-push",
      beatWith: "Pre-aim, stop still, trade",
      plan:
        "The pusher slides in fast and fires on the move, which costs accuracy. Hold the angle, pre-aim, stop still to take the first shot, and punish the over-extension with a trade. Do not chase — reset cover.",
      window: "the over-extension mid-slide",
    },
    {
      threat: "Katana deflector",
      beatWith: "Burst the deflect, punish the swing",
      plan:
        "The katana player deflects single shots and gains speed. Pour a burst or use utility to overwhelm the deflect, then punish the committed swing and the cooldown window with a trade.",
      window: "the katana swing and its cooldown",
    },
  ],
  metaNotesDefault:
    "RANK: \nMAPS PLAYED: \nINPUT: mouse + keyboard (DPI: , in-game sens: )\nCURRENT LOADOUT: primary / secondary / melee / utility\nCURRENT STRENGTH: \nRECURRING WEAKNESS: \nNOTES: any weapon, utility or movement numbers that differ on my server, plus the map callouts and buy-phase habits I rely on.",
};
