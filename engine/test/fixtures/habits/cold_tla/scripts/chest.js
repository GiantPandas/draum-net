import { Area3D } from 'draum';

/** The goal: the player walking into it opens the chest and wins the level. */
export class Chest extends Area3D {
  opened = false;

  ready() {
    this.model = this.$('Model');
    this.on('bodyEntered', (body) => {
      if (body.name !== 'Player' || this.opened) return;
      this.opened = true;
      this.model.play('open');
      this.tree.find('Level').win();
    });
  }
}
