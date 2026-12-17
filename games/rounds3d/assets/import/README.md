# Drop characters here

Drop a rigged `.glb` into this folder, then run:

    draum skap import games/rounds3d/assets/import

Every `.glb` in here becomes a skap asset beside itself: `<name>.asset.js`
(loads the GLB with GLTFLoader) and `<name>.clips.js` (its keyframed clips,
extracted at import time). Re-run the import whenever you drop or replace a
file — generated files are overwritten; a `<name>.params.json` you pin in the
viewer is left alone.

- The viewer on this folder's parent (`draum skap view games/rounds3d/assets`,
  port 3081) lists everything in here too — it walks subfolders.
- The loop flag is guessed from each clip's name (loops say "loop"); fix it in
  `<name>.clips.js` if a clip should not loop.
- A GLB with no animations imports fine as a rigged-only character.
- One file, custom name: `draum skap import some.glb --out <folder> --name Hero`.
- `draum check games/rounds3d` checks every asset in here like any other.