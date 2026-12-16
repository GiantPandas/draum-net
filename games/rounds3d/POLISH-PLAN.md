# Rounds 3D — style & feel plan

The living list of visual/feel opportunities. Status: `[ ]` open, `[~]` in progress, `[x]` done.
Rules that shape every item here: VFX are **local cosmetics** (never synced state, invariant 5), any
position an FX needs on a client comes from an authoritative snapshot row or broadcast event, and the
gates (`npm run check`, `npm run test:e2e:rounds`) stay green per commit.

## I. Block & parry — the defensive verb (Rounds2d.md §1) — [x] done

The mechanic we never built ("how did we miss that?"). Hold RMB (or pad LT): incoming rounds that
enter your front catch-volume freeze into your stack; pulling the trigger relaunches one caught round
at your cursor, faster and harder. Authority decides every catch (invariant 1); wire changes are
additive only (bit 8 held / bit 16 parried on snapshot bullet `k`, `block` input field, `catch`/
`parry` events — no PROTO_VERSION bump, invariant 6 policy).

- [x] Catch sphere in front along aim (`level.js` BLOCK knobs: radius/reach/expiry 1.2s/stack cap 3),
  checked before body hits in the bullet substep loop; blocking slows you (×0.8 — a decision, not free)
- [x] Parry: fresh bullet from the catch point at ×2 weapon speed / ×1.5 damage / ×1.35 knockback, card
  flags ride along (parried explosive still explodes); new bullet id so views never warp across the swap
- [x] Feedback: shield-blue held shimmer on caught rounds, hot-gold parry tracers, catch sparks + tok,
  parry pop + swish, recoil on the parrier; client tabs render all of it from events/snapshot bits
- [x] Cleanup: catches scatter on death/departure, stack resets on respawn/round start, RMB context menu suppressed
- [x] Sandbox shooter dummy (Dummy 1 fires at you at practice cadence) — catch/parry feel testable solo
- [x] Gate: e2e block leg forces Bob's block while Ada's bot shoots — `caught>=1`, `parried>=1` asserted authority-side; verified visually via probe (held shimmer + catch sparks)
- [ ] Feel pass in live playtests: cone size, expiry, slowMul, parry stats are all knobs — tune after real fights
- [ ] Blocker readability for OTHER players: snapshot bit + rim tint so you can see who's blocking at range
- [ ] Parry-streak flourish? (e.g. third consecutive parry in a round gets a special burst) — decide after playtest

## H. Test range & menu — [x] done

- [x] **Test range** (menu button + `?sandbox=1`): solo authority session, 5 dummy targets on ring
  slots, no lobby/round/draft flow, everything else identical to a real match — same sim paths, so
  damage numbers/VFX/feel you test here are what players get online
- [x] Instant card grants: click any of the 12 cards to stack it into your build; Full heal / Clear build buttons
- [x] Auto-respawn: dummies (and you) return at full HP 2s after dying — ring-out testing keeps the flow
- [x] HUD: `TEST RANGE` pill, dummies on the scoreboard with live HP
- [x] Gate leg: sandbox boots with dummies, card grant applies, no errors (e2e asserts it, screenshot captured)
- [x] **Menu redesign**: gradient wordmark, glass card, primary/ghost button hierarchy, SOLO divider, kbd chips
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

## E. Round-flow juice — [ ] open

- [ ] Spawn-pad pulse ring on round start (shockwave at each pad, local cosmetic)
- [ ] Sudden-death read: HUD timer turns hot red + island rim emissive pulses while `sd` is true
- [ ] Round-win sting gets a brief color wash on the winner's avatar (gold glow pulse)
- [ ] Kill feed line(s) under the scoreboard (who dropped whom, from `die` events with cause)
- [ ] Draft pick confirm flourish in the HUD (card flash + tick sound already exists)

## F. Camera & impact — [ ] open (test carefully; P2 asymmetry risk)

- [ ] Tiny shake on nearby explosion / own death — authority tab and client tab must shake equally (drive from events, not local sim)
- [ ] FOV kick on sprint? NO — camera motion differences between tabs violate the "same feel" promise; leave camera alone unless proven symmetric

## G. Sound completion — [~] partial

- [x] All SFX normalized ~0.25–0.3 effective peak (buildSamples skips ZzFX master scale)
- [x] New `boom` sound for explosions (normalized, positional on client tabs via event coords)
- [ ] Poison tick: very soft wet blip, throttled to 1/s per victim (both tabs infer from HP drops)

## Later ideas (not scheduled)

- Hitmarker on the attacker's reticle when THEIR bullet lands (needs a small authoritative `hitfx` echo — decide after playtest whether damage numbers suffice)
- Tracer bounce sparkle on ricochet impacts (authority-only sparks first, then decide if clients need an event)
- Weather/ time-of-day arena variants; card art icons in the HUD
- Ring-out slow-mo moment for the final kill of a round (global phase change = authority-owned, safe)

## Verification per commit

`node --check` on edited files → `npm run check` → `npm run test:e2e:rounds` (must stay 24/24 + any new assertions) → throwaway probe screenshots for anything visual (delete probes after).