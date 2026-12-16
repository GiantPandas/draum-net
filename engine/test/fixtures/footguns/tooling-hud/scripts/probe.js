import { Input, Node3D } from 'draum';

// Counts the ticks the thrust and brake actions are held and thrust's presses, the canvas's pointermoves and the
// thrust button's clicks, sets styles both ways, and asks for a misspelt action. The brake button's pointerdown is
// cancelled, as touch buttons often do.
export class Probe extends Node3D {
  thrustTicks = 0;
  thrustPresses = 0;
  thrustReleases = 0;
  brakeTicks = 0;
  canvasMoves = 0;
  thrustClicks = 0;
  typo = 0;
  styles = '';

  ready() {
    const ui = this.tree.ui;
    this.tree.canvas.addEventListener('pointermove', () => this.canvasMoves++);
    ui.$('#thrust').addEventListener('click', () => this.thrustClicks++);
    ui.$('#brake').addEventListener('pointerdown', (e) => e.preventDefault());
    ui.style('#bar', 'backgroundColor', 'rgb(255, 0, 0)');
    ui.style('#bar', 'border-top-width', '3px');
    ui.style('#bar', '--glow', '2');
    const s = ui.$('#bar').style;
    this.styles = `${s.backgroundColor}|${s.borderTopWidth}|${s.getPropertyValue('--glow')}`;
  }

  physicsProcess() {
    if (Input.isActionPressed('thrust')) this.thrustTicks++;
    if (Input.isActionJustPressed('thrust')) this.thrustPresses++;
    if (Input.isActionJustReleased('thrust')) this.thrustReleases++;
    if (Input.isActionPressed('brake')) this.brakeTicks++;
    // habit-ok: unknown-action
    this.typo += Input.getActionStrength('jmup');
    // two names game.js does not have, in one call
    // habit-ok: unknown-action
    this.typo += Input.getVector('left', 'right', 'up', 'down').y;
  }
}
