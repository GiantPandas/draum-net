# Notes on the game

Written by the draum dev page: each note is pinned to a node (or the game) at a moment of play, with a screenshot
and the recording up to that moment. See it with `draum see --replay note:<n>`.
Close a note once it is dealt with: `draum feedback --done <n> --reply "what changed"`.

## #1 · done · "Main/Island" · 2026-12-15 22:30

At 246.35 s (tick 14781), point (2.21, 0, -2.68). Screenshot: .draum/feedback/note-1.png Recording: .draum/feedback/note-1.json

has shadow. Look at next note

> reply: Shadow box follows cameraPos+forward*12 with a default 20m range, so the far half of the arena lost shadows and the gap moved as the camera orbited. shadowRange raised to 50 — whole island + satellites covered from every angle.

## #2 · done · "Main/Island" · 2026-12-15 22:31

At 255.62 s (tick 15337), point (3.69, 0, -2.63). Screenshot: .draum/feedback/note-2.png Recording: .draum/feedback/note-2.json

HAlf shadown

> reply: Same fix as note 1: shadowRange 50 now covers the mid-distance band that was clipping in and out.

## #3 · done · "Main/Island" · 2026-12-15 22:31

At 258.53 s (tick 15512), point (5.41, 0, -6.71). Screenshot: .draum/feedback/note-3.png Recording: .draum/feedback/note-3.json

no shadown

> reply: Same fix as note 1: pillars and everything near the south satellite cast shadows at every orbit angle now.

## #4 · done · "Main/Arena_ring" · 2026-12-16 16:11

At 8.58 s (tick 515), point (-14.44, 2.95, 10.35). Screenshot: .draum/feedback/note-4.png Recording: .draum/feedback/note-4.json

This column on ring map needs to scoot in so it's not clipping into the wall.

> reply: Scooted in: pillar moved ~1u toward center (post-scale corner 16.9u vs curb limit 17.55u); a grammar test now pins every arena's pillar corners clear of the rim curb

## #5 · done · "Main/Arena_fortress" · 2026-12-16 17:03

At 29.35 s (tick 1761), point (2.22, 2.51, -2.7). Screenshot: .draum/feedback/note-5.png Recording: .draum/feedback/note-5.json

Standing on this platform and firing at yellow. Bulelt passes over head. Same thing happened when I fired at red, but I'm not fast enough to click fire and the note button in time to catch it for a screenshot. You can see the bullet over and slightly behind yellows head in this shot though.

> reply: Fixed — the first pitch pass only armed when the cursor hovered a deck top, so shooting at a GROUNDED player from a deck still fired flat over their head. Now every cursor hit carries a 3D aim point and shots pitch to it; the e2e gate proves it with a real cursor on a grounded dummy from the upper deck (HP drops).
