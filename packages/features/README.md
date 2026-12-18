# Feature plugins

Optional capabilities that wire into a game's net glue without touching the core bridge or each
other. The core (`packages/net`) stays minimal and generic; everything beyond membership, routing
and encoding lives here — games import **only what they use**, so unused plugins are pure disk.

## The contract

A feature is a folder with an `index.js` exporting one attach function:

```js
// packages/features/<name>/index.js
export function attach<Name>(game, opts) {
  // game: the game's net-glue object (role, code, members, host/client handles, positions…)
  // opts: feature-specific options from the game
  return { diag, dispose }; // plain-object diagnostics + teardown
}
```

Rules (same invariants as the core, AGENTS.md):

1. **Browser-safe** — no node APIs; runs inside a game tab.
2. **No game rules** — a feature never decides scores, wins or pickups; it transports capability
   (voice audio, controller movement) and reports through plain diagnostics.
3. **Inputs, not positions** — anything a feature sends over the wire follows the same
   authority-first validation as game messages (versioned via the core protocol helpers).
4. **Plain diagnostics** — `diag` must be serializable; harnesses read it through `page.evaluate`.
5. **Dispose cleanly** — closing connections/timers so a room teardown leaks nothing.
6. **Callbacks live on both sides** — opts may override, but the documented default is the game
   object (`game.onStatus`, …): a callback that never fires is invisible unless a gate asserts it
   (PLAN.md phase-3 bug 4: voice status sat silently dead until the talk-relay gate caught it).

## Using one in a game

```js
import { attachVoice } from '../vendor/features/voice/index.js';
// in the net glue, once the room handle exists:
this.voice = attachVoice(this, { pttKey: 'KeyV', range: 12 });
```

`npm run sync` copies every feature folder into each game's `vendor/features/`; `mp check` verifies
byte-freshness. The feature imports whatever core API it needs from `../../net/src/index.js`
resolved relatively inside vendor (`../net/index.js` after sync).

## Existing and planned features

| Feature | What it adds | Status |
| --- | --- | --- |
| `voice` | push-to-talk proximity voice over native WebRTC: pair lifecycle, mic gating, PTT/mute, RMS speaking edges, HRTF gain by distance | landed — gate green (`test:e2e:voice`) |
| `controller` | friendslop motor model (exponential velocity approach, tiers, gravity/jump) for authority integration; pure math | landed — unit-tested |
| `chat` | sanitized, rate-limited, sender-stamped room chat with a bounded join backlog (`AuthorityChat`, not an attach function — the game owns the wire) | landed — gate green (`test:e2e`) |
| `interp` | snapshot interpolation between received pairs at a bounded delay — kills the chase-jitter class; pure math, clock injected | landed — unit-tested ×8, e2e asserts buffer fill |
| `vfx` | pooled sparks/rings/world-numbers with drop-don't-grow pools and cached canvas text; imports bare `three`/`draum` (import-map resolved in vendor) so gates prove it in-browser only | landed — lifted from rounds3d, e2e asserts the burst call |
| `sounds` | ZzFX table normalization: the engine builds samples at gain 1 while upstream applies a 0.3 master scale as playback gain — author tables through `normalizedSounds()`, lint with `soundTableProblems()`; pure math, no browser imports | landed — unit-tested ×7 incl. a gate on coin-rally's real table |
| `cosmetics` | sanitized looks + local locker economy: `sanitizeCosmetics`/`attachCosmetics` (authority stamps claims, rejects are counted no-ops), `createLocker` with injected storage (equip enforces ownership, tampered blobs re-sanitized AND re-owned); locker UI stays an html recipe per game | landed — unit-tested ×4, no browser imports |
| `sandbox` | test-range plumbing: `?sandbox=1` detection, bounded dt-driven respawn scheduler (one fire per schedule, overflow dropped+counted), dummy marking; dummy *semantics* stay game rules | landed — unit-tested ×4, pure dt math |
| `rig` | the friendslop common-worker rigged avatar: GLB template + skeleton-safe clones, tint recipe, driven-bone repose/hinge, jaw babble from voice level, procedural hats, hysteresis animation-feel stack; MIT asset copied in (asset ownership was the only blocker) | landed — lifted from rounds3d, adopted by coin-rally, e2e asserts rigsBuilt=8 **and a headless boot of the built Pages site** |
| `bloom` | single-pass post-process glow (bright-pass threshold + golden-angle spiral blur + additive composite) so tracers/explosions/emissive materials pop; a screen shader mounted as `node(Bloom, …)`, dials threshold/intensity/radius/taps | landed — `draum check` compiles the shader (all param variants) + headless mount proven (coin-rally scene 49→50 nodes, 2 s run, 0 errors) |
| `coords` | stage/letterbox coordinate mapping: `canvasToView`/`viewToCanvas` (client px ↔ view/HUD units) + `ndcToCanvas` (the world→screen half, after three's `Vector3.project`) — retires the hand-rolled rect math every reticle/aim hook re-derives; pure math, no browser imports | landed — unit-tested ×4 (letterbox offset, round-trip, `__screenOf` match) |
| `anim-layers` | the rigged-avatar base/overlay channel split (REQ-011's proven code, lifted per REQ-012): waist-line track filter for one-shot clips, `overlayWeight` envelope with cancel-on-trigger `OverlayChannel`, Godot-style blend math (w = a/(1−a), peak ≈ 5.67 at a = 0.85), pure locomotion base resolver — legs never freeze under a one-shot; pure math, no browser imports | landed — lifted from rounds3d, unit-tested (tests/anim-layers.test.mjs, real clip library) |

Reconnect tokens, ping/RTT and stale-input expiry are **core bridge** behavior (packages/net), not
plugins — safety applies to every game. Remaining ideas: particles-as-events on authority coordinates,
HUD store pattern (Mavon ports that earn their place).