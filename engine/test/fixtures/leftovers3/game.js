// Phase 3 leftovers. main: module state a hook changes. names: misspelt actions and sounds at one call site and asked
// every tick. throws: a hook and a setTimeout callback that throw. spawn: nodes made with `new` whose class has a
// field named like an engine member; scripts/saver.js is such an autoload class (the test adds it to autoload).
export const game = { format: 1, name: 'Leftovers 3', main: 'scenes/main.scene.js', seed: 3, view: [640, 360] };

export const input = { jump: ['Space'], restart: ['KeyR'] };

export const sounds = { jump: [1, , 440, , 0.05, 0.2] };
