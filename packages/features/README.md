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
| `voice` | push-to-talk proximity voice: pair lifecycle, mic gating, gain by distance | in progress (friendslop port) |
| `controller` | accelerated movement model (accel/friction/max-speed) for authority integration | planned |
| reconnect tickets, rate limits/queue caps, chat | phase 4 hardening + extras | planned |