# Notes on the game

Written by the draum dev page: each note is pinned to a node (or the game) at a moment of play, with a screenshot
and the recording up to that moment. See it with `draum see --replay note:<n>`.
Close a note once it is dealt with: `draum feedback --done <n> --reply "what changed"`.

## #1 · done · "Main/Turnpike" · 2026-12-12 01:44

At 17.85 s (tick 1071), point (-1.63, -0.06, 54.89). Screenshot: .draum/feedback/note-1.png Recording: .draum/feedback/note-1.json

trucks headlights seems to be pointing backwards

> reply: Fixed: the engine clones the built asset and three.js clones do not re-link SpotLight.target, so each headlight aimed at the world origin (backwards once driving). Truck.ready() now re-links HeadTargetL/R inside the instantiated model. Verified at your note's moment: beams land on the road ahead of the nose.
