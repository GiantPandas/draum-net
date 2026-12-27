# BRAINSTORM.md — the game menu

> **For any agent (or human) pointed at this studio who wants to make a game but has no wishlist.**
> This is the *options space*: a menu of proven plugins, engine capabilities and game shapes. Read it,
> mix it, and propose concrete concepts — the goal is *"here are three games you could ship this
> week."* It is not a feature request; it is the raw material ideas get assembled from.

## How to use this menu (agent instructions)

1. **Scan the plugin toolbox (§1)** — what each plugin *enables*, not just what it is.
2. **Pick a game shape (§2)** or mix freely — the two shipped games prove what the engine does well.
3. **Assemble a concept (§3 recipes are examples, not limits)** — a concept is a plugin combo + a rule
   loop + a tuning choice. If every part is already proven, the concept is cheap; if it needs a new
   mechanic, say so and estimate whether the mechanic is small.
4. **Tune it (§4)** — player count, round length, coop-vs-versus, juice level, practice emphasis.
5. **Propose 2–4 concrete concepts to the human.** For each give: a name, a one-line pitch, the
   plugin combo, what's *reused* vs *new*, and a ship-this-week verdict. Do not ask "what do you
   want?" — offer options.
6. **When the human picks one, file it as a `REQ-` ticket in `INTAKE.md`** (the board is where chosen
   ideas go; this menu is where they come from). Then scaffold per `docs/new-game.md`.

A good concept reuses the most and invents the least. "Collect coins but they're magnetized to the
nearest rival" reuses the collectathon shape wholesale and adds one force — that's a ship-this-week game.
"Open-world survival with crafting" invents five mechanics — that's not, and say so.

## 1. The plugin toolbox

Each is opt-in; a game imports only what it uses (`npm run sync` vendors them). Full contract in
`packages/features/README.md`.

| Plugin | What it *enables* | Pairs with |
| --- | --- | --- |
| `controller` | real movement — walk/jump/gravity via the friendslop motor model, authority-integrated, gamepad-ready | any game with a moving player |
| `rig` | a *visible* player: rigged avatar, per-player tint, jaw babble from voice, procedural hats | controller, voice, cosmetics |
| `voice` | proximity push-to-talk voice over WebRTC — you hear the players near you | rig (mouth moves), any social/party game |
| `chat` | sanitized, rate-limited, sender-stamped room chat with a join backlog | rooms, social, trash-talk |
| `interp` | smooth remote-player motion between 20 Hz snapshots — kills chase-jitter | controller, any fast-moving game |
| `vfx` | pooled sparks/rings/world-numbers burst on events (pickup, hit, score) | combat, collecting, any juice |
| `sounds` | normalized ZzFX sound-effect tables (no clipping) | everything — audio is free juice |
| `cosmetics` | skins + hats locker economy; ownership enforced on equip | rig, progression/meta hooks |
| `sandbox` | `?sandbox=1` practice range with a bounded respawn scheduler | any competitive game (warm-up) |
| `bloom` | post-process glow — tracers, explosions, emissive materials pop instead of reading flat | `vfx`, `sounds` — any game that wants juice |
| `coords` | letterbox-safe coordinate mapping — client px ↔ view units ↔ world projection, so a reticle or aim point never drifts by the stage bars | any game with a cursor/reticle or aim; e2e harnesses |

**Always on (core bridge, `packages/net`):** room codes with no accounts, membership, authority
routing, reconnect tokens, ping/RTT telemetry, stale-input expiry. You don't import these; they're
the floor every game stands on.

## 2. Proven game shapes (what's already shipped)

- **Collectathon / party.** 2–8 players gather coins on a timer; scoreboard
  HUD; round-winner event. Proves: pickups, scoring, rounds, HUD, respawn, rig avatars, voice, coin
  burst VFX, interp. *The reference shape — copy it, don't reinvent it.*
- **Arena elimination / party shooter — `games/rounds3d/`.** Isometric card-building arena shooter;
  elimination rounds, losers draft a card (builds stack), first to N across 6 arenas; block-bubble
  parry; proximity voice; cosmetics locker; solo practice range. Proves: projectiles, hit detection,
  parry/deflect, card draft, multi-arena, spectator baseline, pitch aiming. *The combat shape.*

## 3. Recipes — games you could ship this week

Each is a concrete concept. "Reused" = already proven; "new" = the only real work.

1. **Social hangout / lobby.** `voice` + `rig` + `cosmetics` + `sandbox` + `chat`.
   *Pitch:* "Customize your avatar, talk to who's nearby, warm up in the practice range — a game
   where nothing wins and everyone shows up." *Reused:* the rig/voice/cosmetics path whole.
   *New:* nothing structural — it's a game with no win condition. **Ship this week.**
2. **Co-op collectathon.** the collectathon shape + `voice` + `vfx` + `sounds`.
   *Pitch:* "Gather coins *together* — a shared goal, and every pickup pops confetti the whole room
   hears." *Reused:* the collectathon shape almost as-is. *New:* shared-team scoring + a celebration burst.
   **Ship this week.**
3. **Competitive mini-game night.** rounds3d's round loop + `chat` + scoreboard + `controller`
   (gamepad) + `vfx`. *Pitch:* "An elimination party with trash talk and full pad support — best of
   N, losers talk, winners pick the next mini-game." *Reused:* rounds3d rounds, chat, the
   collectathon scoreboard. *New:* variety of mini-game rules (each one small). **Ship this week if the mini-games
   stay simple.**
4. **Tag / chase.** `controller` + `interp` + `rig` + `sandbox`. *Pitch:* "Fast, smooth pursuit — the
   practice range *is* the map; tag runs, the tagged join the seekers." *Reused:* controller movement,
   interp smoothing, sandbox map. *New:* tag rules (trivial). **Ship this week.**
5. **Team objective (domination-lite).** collectathon pickups + rounds3d rounds + `chat` + `rig`.
   *Pitch:* "Two teams hold points; holding zones scores ticks; rounds decide the match." *Reused:*
   both games' cores. *New:* team assignment + objective zones (Area3D triggers). **Ship this week
   if zones are simple circles.**
6. **Hidden-role social deduction** *(stretch — flag the new work).* `voice` + `chat` + `rig` + a
   hidden-role rule layer. *Pitch:* "Among us, but 3D and proximity-chat." *Reused:* voice/chat/rig.
   *New:* role assignment, task/win logic, the deduction rule set — this is the one place the menu
   stops being cheap. **Not a ship-this-week; scope it as a real project.**

## 4. Tuning dials

Turn these to reshape any concept above:

- **Player count** — 2–8 (the bridge bounds the table).
- **Match shape** — timed rounds vs first-to-N vs endless.
- **Coop vs versus vs social** — the single biggest feel lever.
- **Voice mode** — proximity (default, hear who's near) vs global; PTT vs open-mic.
- **Practice emphasis** — `sandbox` on (warm-up range) or off (pure competition).
- **Juice level** — `vfx` + `sounds` intensity, plus `bloom` to make bright VFX glow; a collectathon
  with bursts and bloom feels different than one without.
- **Meta progression** — `cosmetics` locker on (earn skins/hats across matches) or off (pick at menu).

## 5. Engine capabilities you get for free

Beyond plugins, the draum engine + skap stack (all in-repo) hands you:

- **Physics** — `CharacterBody3D` with `moveAndSlide`, `Area3D` triggers, raycasts. Authority-side
  truth; a client's local overlap is an action *request*, never a truth claim (invariant 1).
- **Audio** — ZzFX sound effects; author tables through the `sounds` plugin so they don't clip.
- **Input** — keyboard / gamepad / mouse bindings, stick axes with deadzones, `data-action` HUD
  buttons. Movement actions gain pad support by adding bindings — zero code.
- **Camera** — follow-camera and damped orbit rigs; camera is pure client state, never synced.
- **HUD** — `ui.html` overlay (menu + scoreboard + prompts).
- **Scenes** — Godot-style nodes built as plain JS (`node(Type, props, children)`); static geometry
  lives in the shared scene file, identical in every tab.
- **Custom 3D assets** — `skap` (the in-tree asset tool): an agent writes a plain three.js asset
  file and a CLI renders/checks/exports it. This is how a game gets a chest, a weapon, a creature
  that isn't a box.

## 6. From concept to shipped

1. Human picks a concept → file it as a `REQ-` ticket in `INTAKE.md`.
2. Create the game's own repo from the studio's mechanics (see README — games ship as their own repos; the old in-repo scaffold flow is superseded).
3. Attach plugins — import only what the concept uses.
4. Gate: `npm test` + `npm run check`, then the game's own e2e harness in its repo (e.g. `test:e2e:rounds` for rounds3d).
5. Ship: `npm run release` (friend zip) or push to deploy the Pages site.

## Guardrails (read before building anything)

The menu generates ideas; **`AGENTS.md` makes them honest multiplayer.** The invariants are
non-negotiable: clients send *inputs, never positions*; only the authority simulates truth; synced
state is declared once; protocol changes are versioned. A concept that fights an invariant is a
concept to reshape, not to route around.