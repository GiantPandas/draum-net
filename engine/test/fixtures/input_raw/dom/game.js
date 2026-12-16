// Plain DOM habits: a drag that captures the pointer (as three's TransformControls does), a HUD panel with a button
// and a labelled checkbox, keypress, auxclick, hover, a trackpad pinch, and a pointerdown that aims through the canvas.
export const game = { format: 1, name: 'Input DOM', main: 'scenes/main.scene.js', seed: 1, view: [640, 360] };

export const input = {
  right: ['KeyD'],
  fire: ['mouse:left'],
};
