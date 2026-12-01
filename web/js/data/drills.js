/**
 * The drill library. Each drill is a self-contained, measurable rep with a
 * pass standard. `category` groups drills into the four training pillars the
 * warm-up generator and progress focus-suggestions rely on:
 *   Aim · Mechanics · Movement · Game sense
 *
 * `steps` is an ordered, executable sequence. `metric` is the pass standard —
 * the number that tells the player the rep was real.
 */

export const DRILL_CATEGORIES = ["Aim", "Mechanics", "Movement", "Game sense"];

export const DRILLS = [
  // ------------------------------------------------------------------ Rivals
  {
    id: "corner-slice",
    game: "rivals",
    title: "Corner slice with angle change",
    category: "Mechanics",
    minutes: 6,
    metric: "10 clean reps with a one-body-width shift before every re-peek.",
    why:
      "Repeat peeks from the same pixel hand the enemy a free pre-aim. This drill forces a body-width shift between peeks so the re-peek is unreadable.",
    steps: [
      "Set up at a doorway or corner you know well. Park the crosshair at neck height on the edge.",
      "Peeking out, fire a short burst, then step back one full body width along the wall.",
      "Re-peek from the new position with a different body height (crouch or jump) and fire again.",
      "Count a rep only when the shift and re-peek both happened before the second shot.",
    ],
  },
  {
    id: "crosshair-height",
    game: "rivals",
    title: "Neck-height pre-aim holds",
    category: "Aim",
    minutes: 5,
    metric: "Hold neck-height on every corner for a full 5 minutes without drifting.",
    why:
      "A crosshair that lives at chest height costs the first frame of the fight. This drill turns correct pre-aim height into an automatic habit on every rotation.",
    steps: [
      "Walk a familiar route and stop at every corner and doorway.",
      "Place the crosshair at neck height on the far edge before you swing the angle.",
      "Swing only when the crosshair is already set — do not correct height mid-swing.",
      "Note each time you catch the crosshair drifting low and reset before continuing.",
    ],
  },
  {
    id: "strafe-stop",
    game: "rivals",
    title: "Strafe-stop then fire",
    category: "Mechanics",
    minutes: 6,
    metric: "Fire only after two ticks of stillness on 12 of 15 reps.",
    why:
      "Shooting mid-strafe spreads the burst and loses the first-shot advantage. This drill builds the stop-then-fire reflex that wins close-range fights.",
    steps: [
      "Approach a target (a wall or corner) with a steady strafe.",
      "Abruptly stop completely still, then take the shot once the crosshair settles.",
      "Reset and strafe again; do not fire while still moving sideways.",
      "Score the rep by whether the shot landed after a visible stillness.",
    ],
  },
  {
    id: "utility-on-space",
    game: "rivals",
    title: "Utility within five seconds of space",
    category: "Game sense",
    minutes: 8,
    metric: "Spend one utility charge within 5 seconds of taking 5 different angles.",
    why:
      "Banked utility loses rounds. This drill trains the habit of converting a new angle into pressure immediately, before the enemy can reset.",
    steps: [
      "Take a new angle or piece of space in a practice round.",
      "Within five seconds of holding it, commit one utility charge to deny the reset.",
      "Do not bank — if you have a charge and space, throw it.",
      "Track how often the throw denies the re-position instead of whiffing.",
    ],
  },
  {
    id: "trade-discipline",
    game: "rivals",
    title: "Trade and reset drill",
    category: "Game sense",
    minutes: 7,
    metric: "Never over-extend: 3 consecutive reps where a trade is taken then the angle resets.",
    why:
      "Winning the first kill then chasing the second costs the round. This drill trains the discipline to take the trade, reset cover, and re-engage on your terms.",
    steps: [
      "Engage and take the first elimination in a practice setup.",
      "Immediately break to cover instead of chasing the second opponent.",
      "Reset the angle, re-aim, and only re-engage when the information is fresh.",
      "Score the rep by whether you reset cover before the next fight starts.",
    ],
  },
  {
    id: "angle-economy",
    game: "rivals",
    title: "Two angles, one entry",
    category: "Game sense",
    minutes: 8,
    metric: "Hold two simultaneous angles for 3 reps without exposing a third.",
    why:
      "Holding more angles than you can cover leaks flanks. This drill trains the economy of committing only the angles you can actually defend.",
    steps: [
      "Identify the two angles that dominate the site or room.",
      "Set crosshair and cover so both can be held without leaving a flank open.",
      "Shift weight between the two without exposing a third, unwatched angle.",
      "Score the rep by whether no flank opened during the hold.",
    ],
  },
  {
    id: "first-fight-read",
    game: "rivals",
    title: "First-fight read and punish",
    category: "Movement",
    minutes: 7,
    metric: "Punish the over-extension within 1 second on 4 of 6 reps.",
    why:
      "The first fight of a round decides the tempo. This drill trains reading an aggressive first push and punishing the over-extension instantly.",
    steps: [
      "Wait for an opponent to commit the first push in a practice round.",
      "Read the commit, then punish the over-extension with a quick, clean trade.",
      "Do not pre-fire blindly — read the direction of the push first.",
      "Score the rep by the speed and cleanliness of the punish.",
    ],
  },

  // ---------------------------------------------------------------- Minecraft
  {
    id: "bridge-and-combo",
    game: "minecraft",
    title: "Bridging with combo resets",
    category: "Mechanics",
    minutes: 8,
    metric: "Land 40 jumps in a straight line without falling or losing combo.",
    why:
      "A broken bridge or a lost combo hands the first hit to the opponent. This drill builds the straight, fast bridge and the ability to carry a combo across it.",
    steps: [
      "Set a straight line of blocks or a gap and bridge across it at a steady pace.",
      "Keep the jump spacing consistent and the camera locked forward.",
      "Land a hit immediately on arrival and build the combo before the opponent recovers.",
      "Reset and repeat; count only clean bridges with a landed hit.",
    ],
  },
  {
    id: "sword-spacing",
    game: "minecraft",
    title: "Sword spacing and hit timing",
    category: "Mechanics",
    minutes: 6,
    metric: "Land 4 consecutive hits at max combo range without taking a hit.",
    why:
      "Sword duels are decided by who lands the combo first and who takes the hit. This drill trains spacing and hit timing so you hit first and get hit last.",
    steps: [
      "Approach an opponent at max sword reach and strike at the edge of that range.",
      "Keep the distance so your next strike lands but theirs does not.",
      "Chain hits to build combo; reset spacing if the opponent closes in.",
      "Score the rep by consecutive hits landed without taking damage.",
    ],
  },
  {
    id: "shield-bait",
    game: "minecraft",
    title: "Shield bait and punish",
    category: "Game sense",
    minutes: 6,
    metric: "Punish the shield drop within 1 hit on 5 of 7 reps.",
    why:
      "A shield that stays up all fight drains your axe and your patience. This drill trains forcing the shield down and punishing the recovery window.",
    steps: [
      "Press an opponent holding a shield, keeping pressure without over-committing.",
      "Force them to drop the shield or backpedal; punish the moment it lowers.",
      "Use the axe cooldown to land one clean hit in the recovery window.",
      "Score the rep by landing the punish hit inside the shield-down window.",
    ],
  },
  {
    id: "mace-spacing",
    game: "minecraft",
    title: "Mace spacing and wind charges",
    category: "Mechanics",
    minutes: 7,
    metric: "Land 3 heavy wind-charge hits from max range without being closed on.",
    why:
      "The mace rewards range and timing. This drill trains holding the right distance, saving the wind charge, and landing the heavy hit at the peak of the swing.",
    steps: [
      "Hold max mace range and keep the opponent at that distance.",
      "Charge a wind-charge heavy attack and release it at the peak of the swing arc.",
      "Re-space immediately after the swing to avoid the close-range counter.",
      "Score the rep by landing the heavy hit from range without getting closed on.",
    ],
  },
  {
    id: "kit-timing",
    game: "minecraft",
    title: "Kit swap and win-condition timing",
    category: "Game sense",
    minutes: 8,
    metric: "Switch to the win-condition item before the fight starts on 4 of 5 reps.",
    why:
      "A kit is only a win-condition if it is in hand when the fight starts. This drill trains the swap and the timing that turns a built kit into a finished fight.",
    steps: [
      "Build or hold your kit and identify the single item that wins the fight.",
      "Swap to that item before the engagement begins — never mid-fight.",
      "Commit the fight only once the win-condition is selected and ready.",
      "Score the rep by whether the right item was in hand before contact.",
    ],
  },
  {
    id: "first-hit-setup",
    game: "minecraft",
    title: "First-hit setup and combo lock",
    category: "Movement",
    minutes: 7,
    metric: "Land the first hit and extend the combo to 3+ before the opponent responds.",
    why:
      "Winning the first hit wins the duel. This drill trains the setup that guarantees the first strike and the combo that follows before the opponent can react.",
    steps: [
      "Set up the engagement from range so the first hit is guaranteed.",
      "Land the first strike, then immediately extend the combo without pausing.",
      "Keep the spacing that prevents the opponent's counter before they recover.",
      "Score the rep by the combo length reached after the first guaranteed hit.",
    ],
  },
];

const BY_ID = new Map(DRILLS.map((drill) => [drill.id, drill]));

export function drillById(id) {
  if (id && BY_ID.has(id)) return BY_ID.get(id);
  return null;
}

export function drillsFor(game) {
  if (!game) return DRILLS.slice();
  return DRILLS.filter((drill) => drill.game === game);
}
