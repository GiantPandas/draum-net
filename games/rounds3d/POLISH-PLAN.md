# Rounds 3D — style & feel plan

The living list of visual/feel opportunities. Status: `[ ]` open, `[~]` in progress, `[x]` done.
Rules that shape every item here: VFX are **local cosmetics** (never synced state, invariant 5), any
position an FX needs on a client comes from an authoritative snapshot row or broadcast event, and the
gates (`npm run check`, `npm run test:e2e:rounds`) stay green per commit.

## O. Character pipeline — rigged roster + character select — [x] landed 2026-12-16

Author, 2026-12-16: the studio grew a character pipeline while the arena was being polished; the next
dev to touch rounds3d should know what landed and what is sitting ready to use.

**Engine / plugin changes this batch (all committed, gates green):**
- **skap runtime: keyframed clips.** A clip may carry a `THREE.AnimationClip` instead of an
  `animate(root, t)` function. `pose()` scrubs it through an `AnimationMixer` (reset + play + setTime
  per frame — `reset()` because a LoopOnce action that reached its end is paused and `play()` does not
  clear paused); `bake()` samples it like any clip, so GLB export still works. Procedural clips
  (noodle included) are unaffected.
- **`draum skap import <glb-or-folder>`** turns rigged GLBs into skap assets: a generated
  `<name>.asset.js` (loads the GLB with GLTFLoader, budgets, renames duplicated node names) plus a
  `<name>.clips.js` holding every clip's keyframes, extracted at import time from the GLB's binary
  chunks. Folder mode imports every `.glb` in place. Re-run after replacing a GLB; generated files
  overwrite, viewer-pinned `<name>.params.json` survives.
- **Viewer:** subfolders are listed (so `assets/import/` shows up), and a large file landing mid-copy
  no longer kills the watcher (chokidar EBUSY is a warning now).
- Earlier in the same session, already adopted here: engine **`shadowAutoRange`** on `DirectionalLight3D`
  (opt-in shadow focus; the arena uses it) and **hide-HUD shots** (`draum see --hide-hud`,
  `t.shot(label, { hideHud })`).

**The player character changed:** the rounds3d player is now the **noodle** skap asset
(`assets/noodle.asset.js` + `scripts/noodle_avatar.js`), not the GLB rig: one sphere (cranium lid +
jawbowl), two-segment limbs with elbows and knees, and a Pac-Man mouth — the cranium hinges on the
smoothed voice level (`MOUTH_OPEN` 0.5 rad in the avatar), the friendslop rig's pattern. A `talk`
preview clip lets the viewer's timeline scrub the mouth. The GLB `RigAvatar` (`scripts/avatar.js`) is
kept as the archive path and as the source of the hat prototypes; cosmetics tint recipes key on
material names (`Body / tintable`, `Nose / tintable`, `Mouth / tintable`), which the noodle carries.

**Waiting for you — rigged models and an animation library:**
- `assets/import/` holds the imported set: **Raver, beefyTommy, coolduck, kite** — each ~12k tris,
  1 skin, **0 clips** (rest-pose rigs), `skap check` ok / problems none on all four. Their 73 bone
  names are **identical to SpaceChad's** (verified, not assumed), so SpaceChad's 84 clips play on
  them: load a character's asset, then run `spacechad.clips.js`'s AnimationClips through an
  `AnimationMixer` on that character's root — track names are bone names, so they bind as-is.
  Re-import with `draum skap import games/rounds3d/assets/import` if a GLB is replaced.
- `assets/spacechad.*` is imported: **84 keyframed clips** (walk/sprint/jog, punches, sword combos,
  pistol aim/shoot/reload, rolls, slides, sits, swims, farming, zombies; 31 looping) on a 71-bone rig.
- Wiring a character into the game follows the noodle's pattern: `loadSafe` the asset module per
  player (so tints/hats never leak), `scene.add(asset.root)`, then either `asset.bake(names)` + an
  `AnimationMixer` on the root for keyframed playback (the RigAvatar's mixer pattern) or
  `asset.pose(clip, t)` per frame for driven animation. Hats/tints reuse the cosmetics recipes.
- The noodle stays the default player; imported characters are opt-in swaps per player/slot.
- Gates that must stay green with any of this: `npm run check`, `npm run test:e2e:rounds`, and
  `draum skap check` on each touched asset.

**Landed 2026-12-16 (character-select session) — the roster is in the game, gates green:**
- **Character select screen** (`ui.html` picker, main menu only): six cards — Noodle (default),
  SpaceChad, Raver, Kite, Cool Duck, Beefy Tommy — gold ring on the pick, persisted to
  `localStorage` and seeded from `?char=`. Locked once hosting/joining (no lobby change).
- **Roster** (`scripts/characters.js`): `sanitizeChar`/`charById`/`CHARACTERS`; the four rest-pose
  rigs + SpaceChad are the "rigged" entries. All purely cosmetic (no stat deltas).
- **Rigged avatar** (`scripts/rigged_avatar.js`): one state machine over SpaceChad's 84-clip library
  for all five rigged bodies (locomotion, jump arc, armed pistol idle/shoot/reload, shield loop, hit,
  death, talking idle, dance). Height-normalized to PLAYER_H at build; the weapon rides the
  `ik_hand_gun` bone (every clip animates it). **Grounding is skinned-AABB aware** — `setFromObject`
  ignores bones and the idle root track lifts the body, so the build measures the *posed* skinned box
  and drops the inner group (the duck floated ~0.26u before this). Per-player material clones; a
  slot-colour ID ring disambiguates same-character players (imported mats carry no tint names).
- **Wire** rides the cosmetics pattern: `{t:'ch'}` request → authority `sanitizeChar` → additive `ch`
  snapshot field + `fy` (floorY) → client rebuilds the slot body on change. **No PROTO_VERSION bump**
  (additive-field policy, invariant 6). `diag.chars` proves every tab agrees on every body.
- **Gun** is a skap weapon asset (`assets/gun.asset.js`, 528 tris, 3 draws) mounted on the socket and,
  for the noodle, on the scene's floating gun node (`scripts/scene_gun.js`), hidden while rigged.
- Cosmetics/hats are no-ops on the rigged five (their mats lack the tint names) — §O follow-up:
  rescale hat prototypes for the UE head if that ever matters.

## N. Arena verticality + height-aware aiming — [~] in review

Author asks 2026-12-16: "things low enough to jump onto. Maybe stairs? … jump pads too", then the
follow-up that motivated this batch: bullets flew FLAT over a jumped player ("the bullet also goes
over the player… instead of shooting at an angle to hit").

Design decisions (author-confirmed shapes, physics constants untouched):
- **Decks = one-way platforms.** Jump up through them from below; land falling from above. Pure
  resolution fn `snapGround(x,z,prevY,y)` in level.js (island plane keeps y≤0 semantics). No side
  collision — decks never trap or block movement; bullets fly through them too (one-way applies to
  feet only, with the exception that pitched rounds DOWN pop on the top surface they cross).
- **Heights do NOT ride the ×1.5 arena scale.** Jump apex (~1.8u) is physics; a scaled deck becomes
  unjumpable scenery. Positions/footprints scale, heights stay put (the scaling pass knows decks/pads).
- **Stairs** are just adjacent jumpable tiers (Δh ≤ ~0.7 each; apex margin is wide).
- **Pads**: PAD_V 15 (apex ≈4.5u — clears every deck in the game), PAD_CD 0.6s per player so
  standing doesn't machine-gun launches, trigger only when grounded, rising whoosh sound riding an
  additive `pad` event to client tabs.

- [x] Deck/pad data in all six arenas (levels.js), grammar-tested: on-island, pillar-disjoint,
      spawn-clear, h ≤ 1.55, pads clear of spawns/cover
- [x] Sim: height-aware ground snap, deck-hop + pad-fire diag counters, `__testPlace` QA hook,
      respawn resets footing/cooldown; positions diag gained its additive third slot (feet y)
- [x] Scene: decks wear the pillars' light-stone cap (grass tops blended into the island and read as
      nothing — probe-caught), pads get amber disc + rim torus so they don't read as spawn circles
- [x] Aiming: cursor ray now tests deck faces under the aim-plane hit; a nearer deck hit records an
      additive `aimP` world point (input field + validation), and `_shoot` pitches vy to it with the
      slope clamped at ±0.85 so total speed stays w.speed. Bots aim at chest height, the sandbox
      shooter dummy too, and parry relaunches pitch in 3D (the catcher may be on a deck)
- [x] Pitched rounds integrate vy authority-side and pop on deck tops / island plane crossings.
      Nothing new needed on the wire for the arc: snapshot rows already carry x/y/z, client views
      smooth toward the authoritative curve and their tails derive from rendered motion — pitched
      tracers read correctly in every tab with zero view changes
- [x] Unit lane: snapGround one-way semantics + pad contact/apex math (69 tests green)
- [x] e2e verticality leg — landing exactly at deck height + pad fire on the ring pad page
- [x] NOTE #5 CLOSED (author, 2026-12-16, studio recording on fortress): "standing on this platform
      and firing at yellow — bullet passes over head". The first pitch pass only armed when the
      cursor hovered a DECK TOP, so aiming at a GROUNDED player from a deck still fired flat
      (muzzle 2.45u over a 1.6u capsule). Fix: EVERY valid cursor hit records a 3D point — the
      plane hit pitches the shot down to the cursor's ground point (ground-vs-ground it is a
      near-flat droop; the plane sits at chest height). Stick aim synthesizes a chest-height point
      8u ahead instead of staying flat. `__screenOf` QA hook + e2e leg: real cursor on a grounded
      dummy from the upper deck must drop its HP. Gate lesson (probe-caught): the FIRST pitch leg
      failed picking the nearest dummy — it sat behind the SE pillar and the round legitimately
      died on cover (`chips 0→1`). A leg that aims at the nearest target must check line-of-fire
      against cover geometry, or it proves the pillar, not the mechanic
- [ ] Feel knobs after live playtest: PAD_V, PAD_CD, deck heights are all one-line data changes

## M. Controller support — [x] gameplay complete, UI partial

Player ask: "full controller support audit". The engine's action API covers keyboard/mouse/pad with
analog half-axes and a 0.2 deadzone; game.js gained the missing bindings and two small subsystems.

- [x] Movement/fire/block/jump/camera were already bound (`pad:lx±/ly±/rt/lt/a/lb/rb`) — audit confirmed
      every combat verb has a pad path, including analog stick strength (not just 0/1)
- [x] **Twin-stick aim**: right stick's `rx±/ry±` half-axes as pseudo-actions (`aimleft…aimdown`),
      composed through the same camera basis as movement — stick up aims screen-up after any orbit.
      Deflecting the stick takes aim over from the cursor; centring it hands back (Wish C-6 logs the
      ergonomic gap: four bindings where one vector read belongs)
- [x] **Voice on the pad**: `pad:x` = push-to-talk, `pad:select` = mute — edge-driven shim drives the
      plugin's gate (`setTalk`/`muted`); the plugin's own KeyV/KeyM listeners stay untouched, so both
      devices work side by side. Zero vendor edits
- [x] **Draft digit picks**: 1–N badge on each card face, `Digit*` keydown fires the matching button
      (engine preventDefault does not stop our listener; disabled buttons ignore `.click()`, so post-pick
      digits are inert). Keyboard parity now; the action surface a future d-pad binding rides
- [x] Gate: fake-pad stub (`navigator.getGamepads` override — the engine reads it every tick, so the
      stub IS the hardware): stick moves + trigger fires, right stick swings the authority aim vector
      (dot < 0 across left/right), x/select drive the talk/mute gate. The parry proof rides this page:
      human-input sandbox keeps the player still, so the shooter dummy's fixed-cadence volleys land on a
      stationary target with a 250ms block-pulse loop keeping bubbles live — geometry-guaranteed, and the
      fight leg's block check narrows to its honest claim (the press bit crosses the wire)
- [ ] DOM navigation on pads (menus, settings inputs): browser focus is Tab-only — pad users reach the
      game via URL params (`?host=`, `?sandbox=1`) or keyboard help. Engine wish C-7 logs the honest ask;
      until then this stays partial by design
- [ ] Wheel zoom has no pad binding (wheel token wish C-5); pad zoom would need an orbit-zoom action —
      parked with C-5

## L. Multiple arenas — [x] done (6 levels, host-picked)

Player ask: "a few more levels". Layout lives in `scripts/levels.js` as pure data — island, satellites,
pillars, spawn ring per level; `level.js` exposes the live footprint as bindings (`ISLAND`/`SATS`/
`PILLARS`/`SPAWNS`) that `setActiveLevel(id)` swaps.

- [x] 6 arenas: The Ring (original), Crossfire (compass sats), The Maze (lane walls, no sats),
      Highlands (throne + far platforms), Fortress (wide keep, corner bastions), Quarry (rim cover ring)
      — every spawn ring verified against pillar boxes + player radius; jump gaps ≤ 4.5u everywhere
- [x] Scene builds EVERY variant once under the `arena` group, hidden except the active one; swapping
      is visibility + `setActiveLevel`, driven by ONE additive snapshot scalar (`lv`) — no per-node
      layout sync, all tabs derive identical geometry from identical data (invariant 5)
- [x] Host menu arena picker + `?level=` URL param + localStorage persistence alongside wins/offers;
      clients adopt `lv` with the same clamp-on-receipt discipline as match settings
- [x] e2e: sandbox boots on `?level=quarry` (non-default proves the swap end-to-end), authority and
      client mirror the same `lv` value
- [x] ×1.5 arena scale-up (author ask 2026-12-16: "more room to run around and dodge"): one
      normalization pass in levels.js scales island/pillars/spawn radii uniformly — clearances stay
      proportional — while satellite centers clamp their edge gap back under one jump (uniform scaling
      would make them unreachable scenery). The bullet world bound went 30u → 36u with it (Fortress's
      farthest sat sits ~30.5u out). Unit grammar tests (jump gaps, pillars on-island, slot overlap)
      validate every level after the pass; probe-proven live on The Ring
- [x] Test-range arena picker (author ask 2026-12-16): panel select swaps the practice ground live —
      geometry + physics bindings flip via `_swapSandboxLevel`, every member re-seats on the new spawn
      ring (`_home` follows so dummy respawns stay on-island), stale airborne state and bullets clear,
      cfg remembers the pick for the next boot. Live matches never hot-swap mid-round (practice tool
      only); e2e proves the panel path to crossfire after the `?level=` boot proof
- [ ] Arena-specific card interactions or hazards (moving platforms, portals) — that's sim territory,
      its own design pass; today every level is pure walkable-jump-cover geometry the sim already speaks
- [ ] Per-level ambience (sky/fog tint per arena id) — cosmetic, cheap, wants a playtest look first

## K. Card expansion batch — [x] done (pool 13 → 27)

Player ask: "lots and lots of cards" — roster cross-surveyed from ROUNDS-cardmod/INSPIRATION.md
(ZenCards, CR's reload-trigger family, Keys' crit/deadeye, poppycars' gravity jumps, GearUp's
knock immovables). Every card is pure stat data in `computeStats` — ZERO wire changes (builds already
sync via snapshot `cards`; effects are derived identically in every tab, authority applies them).

New p-bag vocabulary (multipliers start 1 and compound; additive start 0): regen, crit/critMul,
knockResist, lowHpSpeed, gravMul, deadeye, reloadHeal, parryDmg, blockR (+ existing speedAdd/jumpMul/
lifetap/maxhp/heal/blockT/blockRl/blockBank/reloadCharge).

- [x] 14 new cards: Beetle (regen), Killer Instinct (crits — gold damage numbers), Immovable Object
      (knock taken ×0.25 — direct+splash), Unstoppable Force (knock dealt ×1.8, pure w-rule), Second
      Wind (+35% speed below half HP), Deadeye (up to +40% dmg as mag drains), Moon Boots (gravity
      ×0.7), Mending Reload (heal 10 per reload), Vengeance (parried rounds +60% dmg), Big Shield
      (bubble radius +40%), Quick Charge (block refill −30%), Backup Cell (+1 bank cap), Long Range
      (bullet life ×1.6, pure w-rule), Glass Cannon (+60% dmg / −30 maxHP — negative heal generalized
      in `_applyPick`, clamped to never kill you in the draft)
- [x] Heal application generalized: card data `p.heal` instead of the hardcoded extrahealth branch
- [x] Dead-card guards: table-driven unit tests derive every card's documented numbers (stacking
      included — multipliers compound, additions accumulate); pool renderability test (unique ids,
      name+desc on each — the art renderer will require it too)
- [x] e2e covers a new-pool grant path through `data-card` handles (sandbox leg grants Moon Boots)
- [ ] Sim-application gate coverage beyond derivation — scripted sandbox effects (e.g. grant Beetle,
      chip HP, watch regen) are the next layer; until then playtest is the proof
- [ ] Status vocabulary part 2 (stun on impact, slow field) — needs an additive snapshot bit + FX
      vocabulary; parked for a deliberate design pass
- [ ] Pick-phase manipulation (rerolls, conditional offers à la GearUp's charm cards) — big surface,
      wants its own plan

## J. Ammunition & auto-reload — [x] done (phase 2)

Rounds2d.md §3 lifecycle stage 1 names ammunition; we had fire-cooldown only. Magazines now exist:
firing drains rounds (a barrage volley drains its own count), an empty mag refills itself after
`reloadT`, and the trigger is dead while reloading. Deflected rounds never consume ammo — a parry
relaunches the attacker's own round, not fresh lead.

- [x] `WEAPON.mag` 12 / `WEAPON.reloadT` 1.2 (weapon stats — future cards scale them; reload-triggered
      card family from the INSPIRATION shortlist lands in phase 3+)
- [x] Additive snapshot fields `am`/`rl`; no new event kind — clients play the reload clack on the rl
      bit's 1→0 transition (inference from an authoritative fact, invariant-5-clean)
- [x] HUD pips bottom-centre (`●●●●…  ⛨⛨` + `⟳ RELOADING…`), mine-only, hidden outside a live round —
      mag pips then banked block charges, the whole combat economy in one glance
- [x] Authority diag `reloads`; e2e proves it on the sandbox leg (auto=fight sustained combat — the
      fight leg's bot rounds end before one magazine empties)
- [ ] Manual reload (R) as a feel option — decide after playtest; auto is the v1 call
- [ ] Ammo HUD styling pass once card-fed magazines (>16 rounds) land — pips overflow guard exists

## I. Block bubble — the defensive verb (Rounds2d.md §1) — [x] done

The mechanic we never built ("how did we miss that?"), redesigned per player direction: **the bubble
is the parry**. Right-click (or pad LT) pops an omnidirectional shield around your fighter for a
split second; any round touching it is relaunched back at its shooter automatically — no separate
parry input, no held stack, no trigger-pull mechanic anywhere. **Cooldown and reload are one system:**
you spawn with 1 banked charge, a pop spends one, and the bank refills at a reload cadence (5s per
charge by default) — cards read exactly like weapon cards (window adds, reload seconds multiply, bank
capacity adds). Authority decides every activation and catch (invariant 1); wire changes additive only
(`bc`/`bl` snapshot fields, bullet kind bit 16 parried, `block` input field, `block`/`blockhit`
events — no PROTO_VERSION bump, invariant 6 policy).

- [x] Activation: edge-triggered press spends a banked charge (`level.js` BLOCK knobs: r 1.6 /
  t 0.35s bubble / rl 5s reload per charge / bank 1); the bank refills on its own
  timer, no separate cooldown anywhere — cards scale `stats.p.blockT/blockRl/blockBank`, pure data
  in computeStats (phase-3 card family ready)
- [x] Deflect: every round inside the active bubble relaunches at its shooter's current position
  at the SAME speed and stats (author call 2026-12-16: "same stats coming and going" — the old ×2
  relaunch is gone, `BLOCK.speedMul` deleted; Vengeance's damage boost stays as a card effect),
  card flags ride along; fresh bullet id
  so client views pop a gold tracer instead of warping; shooter gone → flies back along its path
- [x] Feedback: shield-blue activation burst + pressurised pop, catch sparks + tok at the stop point,
  hot-gold relaunch tracer + recoil on the parrier; all client tabs render from `block`/`blockhit`
  events and snapshot bits only (invariant 5)
- [x] Reset: bank resets full and the refill clock stops on respawn and round start; RMB context menu suppressed
- [x] Sandbox shooter dummy (fires at you at practice cadence) — bubble timing testable solo
- [x] Gate: e2e pulses Bob's block (`__forceBlock` one-tick pulses, edge-triggered hook) while Ada's
  bot shoots him — `blocks>=1`, `caught>=1` asserted authority-side
- [ ] Feel pass in live playtests: radius/window/reload/bank are all knobs — tune after real fights
- [x] Bubble readability — DONE after the first human playtest reported "blocked but never deflected":
  the shield had NO visible form anywhere, so a missed window was just damage and silence. Every tab now
  renders a translucent shield-blue shell (breathing scale, `bl` bit feeds client tabs) for the whole
  active window — you can see your own bubble and everyone else's
- [~] Empty-bank behavior — AUTHOR DECISION (2026-12-16): the window is brutal ON PURPOSE and a
  mistimed block leaves you naked as punishment. A press on an empty bank does NOTHING, full stop;
  the 0.6s buffer that briefly shipped was rejected as "goofy" and reverted (bank 1 / t 0.35s restored).
  The HUD `⛨ …recharging` hint stays — it explains state without acting on intent
- [x] Instrumented finding (2026-12-16, two-tab probe): wire block transport works (client taps opened
  9 authority-side bubbles), parry mechanics work when a round arrives inside the live window
  (sandbox economy proof). The loop's honesty: bank 1 + 5s refill = most presses land on an empty bank;
  a charged press covers only 0.35s — a round arriving after the shell fades hits you, by design.
- [x] "Shunted in the direction of the shooter" — ROOT-CAUSED AND FIXED (2026-12-16): the reporter's
  instinct ("as if it is getting parried, but still hits me on its way back") was exact. `_parryBullet`
  swapped ownership with `b.o = blocker.id`, but pstate member records carry no `.id` — the id lives
  only as the map key. The swap silently set `o: undefined`: the collision skip never fired, the
  relaunch spawned 0.6u ahead (a collider's width from the chest), hit its OWN catcher on the next
  substep, and knocked them along travel — toward whoever was shooting them. E2e missed it because
  `caught` increments either way; probe-shield reproduced it deterministically (hp 100→50 with
  `parried:true`, no owner) and confirmed the fix (0 hits over 25s, 12 catches). The gate now asserts
  it: an always-live bubble must record zero hits.
- [x] First version of that net was itself buggy twice over (both fixed same day) — the traps are
  worth remembering: (1) `diag.minHp` was GLOBAL, so the shooter dummy dying to its own parried
  round (~every 4s — correct game behavior at point-blank) read as "the bubble bit the catcher";
  it is now player-scoped. (2) The pad leg's movement hold ran off the island rim (spawn ring
  r=8.5 on a r=12 island; a 1.2s hold is 9.7u — into the void), and the ring-out death froze aim0,
  reading as a phantom right-stick failure; the hold is now 0.3s (~2.4u) with a recentre before
  aim. Lesson for future gate work: assert per-player truth on quiet ranges, and know where the rim is.
- [x] Shooter dummy toggle (player ask): panel checkbox gates the practice fire without killing the
  target; defaults OFF (author call 2026-12-16) — opt in from the panel, and the e2e parry leg opts
  in explicitly for its deterministic proof
- [ ] Block cards proper (longer window / faster reload / +1 bank) in CARD_POOL — computeStats hooks done
      ✅ first of the family shipped: **Battery** (+1 block charge per weapon reload, `p.reloadCharge`)
- [ ] Parry-streak flourish? (e.g. third deflect in a round gets a special burst) — decide after playtest
- [x] Test-range seam (2026-12-16): block refill is 0.2s in sandbox only, so the solo practice loop can
      keep pulsing while the shooter dummy fires at its 1.6s cadence — the e2e parry proof stands on it
      (matches only; the live economy is untouched)

## H. Test range & menu — [x] done

- [x] **Test range** (menu button + `?sandbox=1`): solo authority session, 5 dummy targets on ring
  slots, no lobby/round/draft flow, everything else identical to a real match — same sim paths, so
  damage numbers/VFX/feel you test here are what players get online
- [x] Instant card grants: click any pool card (27, each with its glyph chip) to stack it into your
      build; Full heal / Clear build buttons
- [x] Auto-respawn: dummies (and you) return at full HP 2s after dying — ring-out testing keeps the flow
- [x] HUD: `TEST RANGE` pill, dummies on the scoreboard with live HP
- [x] Gate leg: sandbox boots with dummies, card grant applies, no errors (e2e asserts it, screenshot captured)
- [x] **Menu redesign**: gradient wordmark, glass card, primary/ghost button hierarchy, SOLO divider, kbd chips
- [x] **Offline host stub** (2026-12-16): the sandbox never needed a room — `_startAuthority` now skips
      `hostGame` entirely for solo runs (a vacuous broadcast/sendTo/room.members stand-in). Practice
      boots instantly with zero network, and `draum playtest` (whose pages carry no URL and whose
      renderer blocks outside requests — W2) reaches the range through a one-shot localStorage door
- [x] **Scripted playtests** (`playtests/sandbox.test.js`, 5/5 green): boot into the fight, walk, jump
      apex ≈1.8u (the constant every satellite gap was tuned against), magazine + reload, cfg level
      boots as the live arena with scene visibility toggled — node-level facts, trace/replayable, no tabs
- [ ] Dummy HP bar floating over each dummy (scoreboard covers it for now)
- [ ] More sandbox controls: dummy movement toggle, knockback strength slider

## Balance retune — [x] done

- [x] Base HP 50 → **100**, base weapon damage 10 → **50** (two-hit kills; card modifiers land on numbers you can feel)
- [ ] Pass over card numbers against the new pool: poison DOT (8 total) and Extra Health need a look once playtest data lands

## A. Level style & texture — [x] done (verified by probe screenshots)

- [x] Procedural tileable textures baked by `scripts/make-textures.mjs` (grass/rock/stone, deterministic, committed PNGs)
- [x] Textured island top + satellites; faceted low-segment rocky underside (`flatShading`)
- [x] Arena rim curb (torus) — the ring-out boundary is now *visible*, not implied
- [x] Spawn pads tinted per player slot color
- [x] Pillars get plinth + cap so they read as built cover
- [x] Fog band for depth; drifting cloud ring + bobbing rock shards (`scripts/decor.js`, pure cosmetic)
- [ ] Satellite undersides get a subtle up-light hint (emissive underside plane) — maybe, test first
- [ ] Sky polish: second gradient stop / sun disc billboard — only if probe shows it helps

## B. Bullet legibility ("boring looking") — [x] done

- [x] Kind-colored tracer set: amber plain / red explosive / violet homing / cyan pierce (`KIND_COLORS`)
- [x] Emissive core + additive glow sprite + tapered velocity tail (length scales with speed)
- [x] Spawn flash pop on assignment; homing bullets shimmer-pulse
- [x] Explosive reads chunky (1.25×), pierce reads slivery (0.72× wide, 1.5× long tail)
- [ ] Tracer ribbon for fastball cards specifically (longer, thinner — the speed card should look fast)

## C. Combat feedback VFX ("strategize during a fight") — [x] done

Spawned per tab from authoritative facts; nothing FX-related ever rides client→authority.

- [x] `scripts/vfx.js`: pooled additive sprites + expanding rings; API `muzzle/impact/explosion/deathBurst/drip/number`
- [x] Muzzle flash at the gun for every shot — authority in `_shoot`, clients on the existing `shoot` event
- [x] **Explosive rounds visibly explode**: authority broadcasts `{kind:'boom', x,y,z}` (additive wire field, no version bump); all tabs play boom FX + a new normalized `boom` sound. This was the report: "no visual with that upgrade"
- [x] Hit sparks at impact (authority spawns; clients spawn from HP-drop inference below)
- [x] Victim hit-flash: white emissive pulse on the struck avatar — every tab infers it locally from the victim's HP falling between snapshots (no wire change)
- [x] **Damage numbers** floating above victims (ROUNDS-style) — same HP-drop inference; clients color small drops green (poison ticks), big ones white (hits); authority numbers use the true damage value with orange for blasts
- [x] Death burst in the victim's slot color; hot and wide for `boom` deaths (`die` event gained x/y/z)
- [x] Poison status: snapshot row gains additive `po` bit → green drip particles + faint green rim on the poisoned avatar ("back off or finish them" reads at a glance)
- [ ] Lifetap feedback: brief green mote drift toward the shooter when their HP tops up (authority-side inference only)
- [ ] Knockback read: struck players get a brief speed-line streak along the knock vector

## D. Animation feel ("janky") — [x] done

- [x] Airborne hysteresis in the avatar (enter >0.15u, exit <0.04u + min airtime) — interpolated y no longer flip-flops Jump/Idle
- [x] Walk-entry/exit speed hysteresis (>0.6 enter / <0.3 release) — kills Idle↔Walk chatter
- [x] Smoothed clip timeScale (lerp toward target rate, dt*8) — foot cycle ramps instead of snapping
- [x] Longer crossfades (0.25s) between stance clips
- [x] Run lean: body tips into movement direction, eased in/out (~0.13 rad at full speed)
- [x] Recoil kick: gun-arm hinge twitch per shot (driven bone, ~140 ms) — both tabs see it
- [ ] Landing squash-dip on hard falls + dust puff (authority-spawned; client y-inference)

## E. Round-flow juice — [x] done (2026-12-17, all five landed)

- [x] Spawn-pad pulse ring on round start (shockwave at each pad, local cosmetic) — `round_juice.js`
  pool of additive rings, fired from `_flashGo` (the one per-tab moment every round start reaches:
  authority from `_startRound`, clients from `round_start`), so all screens kick off together.
- [x] Sudden-death read: HUD timer turns hot red + island rim emissive pulses while `sd` is true —
  `#timer.hot` + a breathing additive rim ring hugging the curb (scales against the LIVE island
  binding; sits at y 0.36, above the curb's top — at ground level the glow torus is buried inside
  the curb mesh and never renders, probe-caught 2026-12-17). Fixed a real gap: clients only ever
  saw the `sd` banner — their `sudden` flag was never set, so their HUD never read sudden death;
  the client `sd` case now sets it (render-only) and the next GO clears flag + glow.
- [x] Round-win sting gets a brief color wash on the winner's avatar (gold glow pulse) — avatar
  `hitFlash(color, rate)` parameterized (colour RESETS per call — no wash leaking into hit flashes);
  `actor.wash()` on both tabs at the round_end winner. Probe-verified tunings (2026-12-17): the
  wash adds a **diffuse-channel lerp** (`bodyLerp`, base albedos captured lazily + restored at
  flash end) because emissive alone rolls off to warm white under the scene light, and the colour
  is a **saturated amber `#ffb300`** — the pale `#ffd75e` tone-mapped back to cream and was
  invisible against the pale bodies.
- [x] Kill feed line(s) under the scoreboard (who dropped whom, from `die` events with cause) —
  `#killfeed` under the scoreboard in a right-hand flex column (feed flows below the variable-height
  scores); cause-aware lines (dropped/blew up/fell/poisoned/sudden death); authority feeds itself
  (it never hears its own broadcast); entries expire ~4.5s, cap 6; `diag.feed` counter is the gate
  hook (e2e asserts it, DOM entries would be timing-flaky).
- [x] Draft pick confirm flourish in the HUD — picked card flashes gold (`.cf.picked`, opacity
  restored over `:disabled` by source order) + the existing tick at low volume as the confirm.

## F. Camera & impact — [~] partial (test carefully; P2 asymmetry risk)

- [x] Bullet threat juice (author ask 2026-12-16, "look more and more threatening as they scale"):
  every bullet carries a threat scalar `th` = damage ÷ base (`dm` additive snapshot field); the view
  grows it up to +50%, lerps its tint toward ember red (capped 45% so kind colors stay legible),
  brightens emissive/halo and quickens its pulse — all clamped past ×3 so stacked builds stay
  dramatic, never strobing. Probe-proven with a Glass grant; Vengeance returns re-read heavier too —
  and the HIT burst scales with the same scalar: the vfx plugin's `hitPop` throws more/faster/fatter
  sparks + a wider white core than base impact, plus a ground shockwave ring once t ≥ 0.4 (Glass+),
  so big hits LOOK like big hits; crits ride through the effective damage and pop harder too
  (`diag.hitFx` is the harness hook)
- [x] Pillar pops: rounds dying on pillars burst in their own kind tint (parried gold chips gold);
  ricochets get a small chip pop too — bounces were silent. Count scales with threat. Client tabs
  never simulate bullets, so the pop rides an additive `chip` event (coords + color + count computed
  authority-side once); `diag.chips` is the harness hook
- [ ] Tiny shake on nearby explosion / own death — authority tab and client tab must shake equally (drive from events, not local sim)
- [ ] FOV kick on sprint? NO — camera motion differences between tabs violate the "same feel" promise; leave camera alone unless proven symmetric

## G. Sound completion — [~] partial

- [x] All SFX normalized ~0.25–0.3 effective peak (buildSamples skips ZzFX master scale)
- [x] FPS-gun rework + death normalization (author report 2026-12-16: "blooy and harsh … death noise
      is crazy loud"): root cause measured offline with `ZZFX.buildSamples` in node — every combat
      sound had a POSITIVE slide (frequency rises while playing = upward chirp) and ~0.26 eff RMS for
      100–450ms; that sustained bloom read as harsh, and `die` was 450ms at eff peak 0.30 played at
      volume 0.6. New tables: 1ms-attack pitch-down transients (negative slide/pitchJump =
      crack-then-thump), lowpass for fizz, sustainVolume < 1 for bodies; shoot 61ms / hit thwack /
      die halved peak + quarter sustained energy AND call volume 0.6→0.45 / boom weight without the
      swell. Combat eff peaks ~0.20-0.21, stings unchanged above them. A unit test now pins the
      discipline: no positive slide/deltaSlide on combat sounds, nothing unnormalized (param0 > 0.6),
      die stays the quietest buffer in the set
- [x] Wall-impact click + block clang (author 2026-12-16: "bullet impacts were silent… a clang for a
      successful block"): new `tick` — a quiet 26ms click the authority plays on every pillar chip
      and ricochet, and client tabs hear it riding the same additive `chip` event (they never
      simulate bullets); deliberately the softest sound in the game since ricochets fire it per
      bounce under autofire. `catch` grew from a 67ms tok into a 182ms metallic ring at sting-band
      loudness (call volumes 0.45→0.6 / 0.4→0.55) — the parry payoff now announces itself
- [x] New `boom` sound for explosions (normalized, positional on client tabs via event coords)
- [ ] Poison tick: very soft wet blip, throttled to 1/s per victim (both tabs infer from HP drops)

## Later ideas (not scheduled)

- [~] Reticle hitmarker when THEIR bullet lands — REJECTED by author 2026-12-16 ("we dont need a hit
  marker, dont add that"). Do not schedule it without a new ask. (The `hitfx` event machinery below
  would have been the transport if it ever returned.)
- [ ] Client-tab combat-feedback parity — **scope updated 2026-12-17, author decision needed**:
  the item's premise is stale. Clients are NOT feedback-less today: the client snapshot path infers
  a damage number (poison-green ≤3, white above), fixed-size impact sparks, victim flash + hit
  reaction from every hp drop (`drop > 3`). The remaining gap is fidelity, not absence: clients
  lose the authority's threat-scaled `hitPop`, the crit-gold/explosive-orange number colors, and
  pay ~100ms of snapshot delay. The `chip` event (authority computes color+count, clients render
  verbatim + positional tick) is the proven transport if the author wants full parity — it would
  REPLACE the hp-drop inference, not stack on it. Was bundled with the hitmarker decision above
  (rejected — "do not schedule without a new ask"), so this stays parked until a new ask.
- [x] Tracer bounce sparkle on ricochet impacts — DONE under F above: authority chip pop + additive
  `chip` event so every tab renders it; the "decide later" was answered by making the client path
  part of the first version (it's one small event)
- Weather/ time-of-day arena variants; card art icons in the HUD
- Ring-out slow-mo moment for the final kill of a round (global phase change = authority-owned, safe)

## Verification per commit

`node --check` on edited files → `npm run check` → `npm run test:e2e:rounds` (must stay green + any
new assertions — the baseline grows as legs land; it was 49 at §E, 50 with the kill-feed check) →
throwaway probe screenshots for anything visual (delete probes after).